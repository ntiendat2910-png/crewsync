import type { FunctionDeclaration } from "@google/genai";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Assignment, CrewMember, JobWithAssignments, PriceItem } from "./types";
import { PAYMENT_PAID, PAYMENT_UNPAID } from "./types";
import {
  checkAvailability,
  fetchMutualBalance,
  mapAssignmentRow,
  mapCrewRow,
  mapJobRow,
  mapPriceRow,
} from "./db";
import {
  errorMessage,
  isCancelledStatus,
  isNegotiatedPackage,
  jobEndDate,
  matchServicePrice,
  normalizePhone,
  normalizeVi,
  parseMoneyFromText,
  PACKAGE_NEGOTIATED,
  toISODate,
  toNumber,
  todayVN,
} from "./utils";
import { DbError } from "./errors";
import { normalizeAreaCodeInput } from "./areaCodes";

/* ------------------------------------------------------------------ */
/* Function declarations for Gemini                                    */
/* ------------------------------------------------------------------ */

export const toolDeclarations: FunctionDeclaration[] = [
  {
    name: "list_crew",
    description:
      "Lấy danh bạ AE (crew_directory) của chủ job: họ tên, email, số điện thoại, vai trò chính, ghi chú. Dùng để biết email AE trước khi kiểm tra lịch, phân công hoặc đối soát công nợ.",
    parametersJsonSchema: { type: "object", properties: {} },
  },
  {
    name: "check_worker_availability",
    description:
      "BẮT BUỘC gọi khi người dùng hỏi lịch rảnh/bận và đã nêu ngày. Dùng SĐT chuẩn hóa trước email dự phòng. Nếu quyền riêng tư không cho phép thì giải thích lý do và tuyệt đối không kết luận Rảnh/Bận. Nếu được phép, chỉ trả trạng thái và khung giờ, không trả thông tin chi tiết job.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Tên AE trong danh bạ" },
        email: { type: "string", description: "Email AE (chỉ dùng nếu không khớp được SĐT)" },
        phone: { type: "string", description: "Số điện thoại AE, ưu tiên khớp trước email" },
        start_date: { type: "string", description: "Ngày bắt đầu, định dạng YYYY-MM-DD" },
        end_date: { type: "string", description: "Ngày kết thúc, định dạng YYYY-MM-DD (mặc định bằng start_date)" },
      },
      required: ["start_date"],
    },
  },
  {
    name: "list_price_items",
    description:
      "Xem bảng giá (price_items): gói cưới (package), dịch vụ (service), định mức chi phí (expense_norm) kèm giá và các định mức công AE, quà, xăng xe, ăn uống.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        category: {
          type: "string",
          enum: ["package", "service", "expense_norm"],
          description: "Lọc theo nhóm (bỏ trống để lấy tất cả)",
        },
      },
    },
  },
  {
    name: "list_jobs",
    description:
      "Liệt kê job của chủ job kèm danh sách phân công AE và trạng thái thanh toán. Dùng để tra cứu lịch sắp tới (from_date = hôm nay), tìm job_id trước khi sửa, hoặc tìm theo tên/địa điểm.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        from_date: { type: "string", description: "Lọc job_date >= from_date (YYYY-MM-DD)" },
        to_date: { type: "string", description: "Lọc job_date <= to_date (YYYY-MM-DD)" },
        status: { type: "string", description: "Lọc gần đúng theo trạng thái job" },
        query: { type: "string", description: "Từ khóa tìm trong tên job, địa điểm, khu vực, mã gói" },
        limit: { type: "number", description: "Số job tối đa trả về (mặc định 20, tối đa 50)" },
      },
    },
  },
  {
    name: "get_finance_summary",
    description:
      "Tính tổng hợp tài chính của chủ job trong khoảng ngày (hoặc toàn bộ): tổng doanh thu, tiền công AE, đã trả, chưa trả, chi phí khác, thực nhận.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        from_date: { type: "string", description: "Từ ngày (YYYY-MM-DD)" },
        to_date: { type: "string", description: "Đến ngày (YYYY-MM-DD)" },
      },
    },
  },
  {
    name: "get_mutual_balance",
    description:
      "Tra cứu công nợ cấn trừ 2 chiều với một AE (RPC get_mutual_balance): số tiền bạn nợ AE (i_owe_them), số tiền AE nợ bạn (they_owe_me), chênh lệch sau cấn trừ (net_balance).",
    parametersJsonSchema: {
      type: "object",
      properties: {
        partner_email: { type: "string", description: "Email của AE (chỉ dùng khi không tìm thấy tài khoản theo SĐT)" },
        partner_phone: { type: "string", description: "Số điện thoại AE, được ưu tiên khớp trước email" },
        partner_name: { type: "string", description: "Tên AE trong danh bạ; hệ thống lấy SĐT để đối soát" },
      },
    },
  },
  {
    name: "create_job",
    description:
      "Tạo job mới trong bảng jobs kèm phân công AE trong bảng assignments. Nếu truyền package_code (GC-01..GC-04), hệ thống tự tra bảng giá để áp giá gói, định mức chi phí khác và chia định mức công AE cho các phân công chưa có đơn giá. Tự động kiểm tra trùng lịch AE trước khi tạo; nếu AE bận sẽ KHÔNG tạo job mà trả về busy_workers + suggestions.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Tên job, ví dụ 'Cưới Minh Anh - Tuấn Kiệt'" },
        job_date: { type: "string", description: "Ngày job bắt đầu, YYYY-MM-DD" },
        end_date: { type: "string", description: "Ngày kết thúc nếu job kéo dài nhiều ngày (YYYY-MM-DD)" },
        time_range: { type: "string", description: "Khung giờ, ví dụ '08:00 - 17:00'" },
        area_code: { type: "string", description: "Mã khu vực, ví dụ 'Q1', 'TD', 'BT'" },
        package_code: {
          type: "string",
          description:
            "Mã gói: 'THỎA THUẬN' (job nhận lẻ, mặc định) hoặc 'GC-01'..'GC-04' khi người dùng nói rõ gói cưới",
        },
        location: { type: "string", description: "Địa chỉ cụ thể để dẫn đường Google Maps" },
        maps_url: { type: "string", description: "Link Google Maps (nếu người dùng cung cấp)" },
        total_price: { type: "number", description: "Giá trị hợp đồng (bỏ trống để tự lấy theo gói)" },
        deposit: { type: "number", description: "Tiền cọc khách đã đưa" },
        other_expenses: { type: "number", description: "Chi phí khác (bỏ trống để tự lấy định mức quà + xăng + ăn theo gói)" },
        status: { type: "string", description: "Trạng thái job (chỉ truyền khi người dùng nêu rõ)" },
        notes: { type: "string", description: "Ghi chú cho ekip" },
        assignments: {
          type: "array",
          description: "Danh sách AE được phân công",
          items: {
            type: "object",
            properties: {
              worker_name: { type: "string", description: "Tên AE" },
              worker_email: { type: "string", description: "Email AE (tùy chọn, chỉ dùng dự phòng khi không khớp SĐT)" },
              worker_phone: { type: "string", description: "Số điện thoại AE, ưu tiên liên kết trước email" },
              role: { type: "string", description: "Vai trò, ví dụ 'Thợ chính', 'Thợ phụ', 'Makeup'" },
              quantity: { type: "number", description: "Số lượng / số người (mặc định 1)" },
              unit_price: { type: "number", description: "Đơn giá công một người (bỏ trống để tự áp theo dịch vụ/định mức gói)" },
              notes: { type: "string" },
            },
            required: ["worker_name"],
          },
        },
        allow_busy: { type: "boolean", description: "Chỉ đặt true khi người dùng xác nhận vẫn muốn phân công AE đang bận trùng lịch" },
      },
      required: ["title", "job_date", "location"],
    },
  },
  {
    name: "update_job",
    description:
      "Cập nhật thông tin job: tên, ngày giờ, địa chỉ, maps_url, khu vực, gói, giá, cọc, chi phí khác, trạng thái, ghi chú. Đặt apply_package_defaults=true để áp lại giá/định mức theo package_code.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        job_id: { type: "string", description: "ID job cần sửa" },
        title: { type: "string" },
        job_date: { type: "string", description: "YYYY-MM-DD" },
        end_date: { type: "string", description: "YYYY-MM-DD" },
        time_range: { type: "string" },
        area_code: { type: "string" },
        package_code: { type: "string" },
        apply_package_defaults: { type: "boolean", description: "Tự áp giá gói và định mức chi phí theo package_code (không ghi đè trường nào bạn truyền tường minh)" },
        location: { type: "string" },
        maps_url: { type: "string" },
        total_price: { type: "number" },
        deposit: { type: "number" },
        other_expenses: { type: "number" },
        status: { type: "string" },
        notes: { type: "string" },
      },
      required: ["job_id"],
    },
  },
  {
    name: "delete_job",
    description:
      "Xóa vĩnh viễn một job kèm toàn bộ phân công AE (gỡ lịch bên tài khoản AE). CHỈ gọi khi người dùng đã xác nhận rõ ràng muốn xóa vĩnh viễn. Nếu người dùng chỉ muốn hủy kèo giữ lịch sử/công nợ thì dùng update_job với status='Đã hủy'.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        job_id: { type: "string", description: "ID job cần xóa (lấy từ list_jobs)" },
        confirm: { type: "boolean", description: "Chỉ đặt true khi người dùng đã xác nhận rõ muốn xóa vĩnh viễn job này" },
      },
      required: ["job_id", "confirm"],
    },
  },
  {
    name: "add_assignment",
    description:
      "Thêm một AE vào job đã có. Tự kiểm tra trùng lịch bảo mật theo ngày của job; nếu AE bận sẽ không thêm và trả về busy_workers + suggestions gợi ý AE khác.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        job_id: { type: "string", description: "ID job" },
        worker_name: { type: "string", description: "Tên AE" },
        worker_email: { type: "string", description: "Email AE (tùy chọn, chỉ dùng dự phòng khi không khớp SĐT)" },
        worker_phone: { type: "string", description: "Số điện thoại AE, ưu tiên liên kết trước email" },
        role: { type: "string", description: "Vai trò trong job" },
        quantity: { type: "number", description: "Số lượng (mặc định 1)" },
        unit_price: { type: "number", description: "Đơn giá công (bỏ trống để tự tra bảng giá dịch vụ)" },
        notes: { type: "string" },
        allow_busy: { type: "boolean", description: "Chỉ đặt true khi người dùng xác nhận vẫn muốn thêm AE đang bận" },
      },
      required: ["job_id"],
    },
  },
  {
    name: "update_assignment",
    description:
      "Sửa phân công AE: đổi vai trò, số lượng, đơn giá, ghi chú, đổi AE khác (ưu tiên worker_phone, worker_email tùy chọn) hoặc đổi trạng thái thanh toán payment_status thành 'Đã trả' / 'Chưa trả'.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        assignment_id: { type: "string", description: "ID phân công (lấy từ job.assignments)" },
        role: { type: "string" },
        quantity: { type: "number" },
        unit_price: { type: "number" },
        payment_status: { type: "string", enum: ["Chưa trả", "Đã trả"] },
        notes: { type: "string" },
        worker_email: { type: "string", description: "Email AE mới (tùy chọn, chỉ dự phòng khi không khớp SĐT)" },
        worker_phone: { type: "string", description: "Số điện thoại AE mới, ưu tiên liên kết trước email" },
        worker_name: { type: "string", description: "Tên AE mới (khi đổi người hoặc sửa tên)" },
        allow_busy: { type: "boolean", description: "Chỉ đặt true khi người dùng xác nhận vẫn muốn đổi sang AE đang bận" },
      },
      required: ["assignment_id"],
    },
  },
  {
    name: "remove_assignment",
    description: "Xóa một AE khỏi job (hủy phân công).",
    parametersJsonSchema: {
      type: "object",
      properties: {
        assignment_id: { type: "string", description: "ID phân công cần xóa" },
      },
      required: ["assignment_id"],
    },
  },
];

/* ------------------------------------------------------------------ */
/* Execution context                                                   */
/* ------------------------------------------------------------------ */

export interface ToolContext {
  supabase: SupabaseClient;
  userId: string;
  userEmail: string | null;
  jobCards: Map<string, JobWithAssignments>;
  crewCache?: CrewMember[];
  priceCache?: PriceItem[];
}

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

function str(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  return s.length ? s : null;
}

function numOrNull(v: unknown): number | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") {
    const cleaned = v.replace(/[^\d.-]/g, "");
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function bool(v: unknown): boolean {
  if (typeof v === "boolean") return v;
  if (typeof v === "string") return ["true", "1", "yes", "co"].includes(v.trim().toLowerCase());
  return false;
}

interface PgErrorLike {
  message: string;
  code?: string | null;
  details?: string | null;
  hint?: string | null;
}

/** In chi tiết lỗi PostgREST/RPC ra console server, trả lại message ngắn để đưa vào kết quả tool. */
function logDbError(code: string, op: string, error: PgErrorLike, ctx: ToolContext): string {
  const meta = [
    error.code ? `pg_code=${error.code}` : "",
    error.details ? `details=${error.details}` : "",
    error.hint ? `hint=${error.hint}` : "",
  ].filter(Boolean);
  console.error(
    `[CrewSync AI] ${code} · ${op} · user=${ctx.userId} · ${error.message}${meta.length ? ` · ${meta.join(" · ")}` : ""}`
  );
  return error.message;
}

function dbFail(code: string, op: string, error: PgErrorLike, ctx: ToolContext): never {
  throw new DbError(code, logDbError(code, op, error, ctx));
}

async function getCrew(ctx: ToolContext): Promise<CrewMember[]> {
  if (!ctx.crewCache) {
    const { data, error } = await ctx.supabase
      .from("crew_directory")
      .select("*")
      .eq("owner_id", ctx.userId)
      .order("full_name", { ascending: true });
    if (error) dbFail("DB_CREW_DIRECTORY", "select crew_directory", error, ctx);
    ctx.crewCache = ((data ?? []) as Record<string, unknown>[]).map(mapCrewRow);
  }
  return ctx.crewCache;
}

async function getPrices(ctx: ToolContext): Promise<PriceItem[]> {
  if (!ctx.priceCache) {
    const { data, error } = await ctx.supabase
      .from("price_items")
      .select("*")
      .eq("owner_id", ctx.userId)
      .order("code", { ascending: true });
    if (error) dbFail("DB_PRICE_ITEMS", "select price_items", error, ctx);
    ctx.priceCache = ((data ?? []) as Record<string, unknown>[]).map(mapPriceRow);
  }
  return ctx.priceCache;
}

function findPackage(prices: PriceItem[], code: string): PriceItem | null {
  if (isNegotiatedPackage(code)) return null;
  const cn = normalizeVi(code);
  return (
    prices.find((p) => p.category === "package" && p.code && normalizeVi(p.code) === cn) ??
    prices.find((p) => p.category === "package" && p.code && normalizeVi(p.name).includes(cn)) ??
    null
  );
}

function packageNormOther(pkg: PriceItem): number {
  return toNumber(pkg.gift_cost) + toNumber(pkg.gas_cost) + toNumber(pkg.food_cost);
}

interface ResolvedWorker {
  worker_id: string | null;
  worker_email: string | null;
  worker_phone: string | null;
  worker_name: string;
  crew: CrewMember | null;
}

async function resolveWorker(
  ctx: ToolContext,
  input: { name?: string | null; email?: string | null; phone?: string | null }
): Promise<ResolvedWorker> {
  const email = str(input.email)?.trim().toLowerCase() || null;
  const phone = normalizePhone(input.phone);
  const name = str(input.name);
  const crewList = await getCrew(ctx);

  let crew: CrewMember | null = null;
  if (phone) crew = crewList.find((c) => c.phone_normalized === phone || normalizePhone(c.phone) === phone) ?? null;
  if (!crew && email) crew = crewList.find((c) => c.email && c.email.trim().toLowerCase() === email) ?? null;
  if (!crew && name) {
    crew = crewList.find((c) => normalizeVi(c.full_name) === normalizeVi(name)) ?? null;
    if (!crew && name.length >= 3) {
      const n = normalizeVi(name);
      crew = crewList.find((c) => normalizeVi(c.full_name).includes(n)) ?? null;
    }
  }

  const worker_email = email ?? crew?.email?.trim().toLowerCase() ?? null;
  const worker_phone = phone ?? crew?.phone ?? null;
  const worker_name = name ?? crew?.full_name ?? (worker_email ? worker_email.split("@")[0] : "AE");

  let worker_id: string | null = null;
  if (worker_email || worker_phone) {
    try {
      if (worker_phone) {
        const { data, error } = await ctx.supabase
          .from("profiles")
          .select("id")
          .eq("phone_normalized", normalizePhone(worker_phone))
          .limit(1)
          .maybeSingle();
        if (error) logDbError("DB_PROFILES", "select profiles by phone (worker lookup)", error, ctx);
        if (data?.id) worker_id = String(data.id);
      }
      if (!worker_id && worker_email) {
        const pattern = worker_email.replace(/[\\%_]/g, "\\$&");
        const { data, error } = await ctx.supabase
          .from("profiles")
          .select("id")
          .ilike("email", pattern)
          .limit(1)
          .maybeSingle();
        if (error) logDbError("DB_PROFILES", "select profiles by email (worker lookup)", error, ctx);
        if (data?.id) worker_id = String(data.id);
      }
    } catch (e) {
      console.error(`[CrewSync AI] DB_PROFILES · select profiles (worker lookup) · user=${ctx.userId} · ${errorMessage(e)}`);
      // The database contact trigger also resolves the profile without exposing its email.
    }
  }

  return { worker_id, worker_email, worker_phone, worker_name, crew };
}

async function suggestAlternates(
  ctx: ToolContext,
  excludeContacts: Array<{ email: string | null; phone: string | null }>,
  startDate: string,
  endDate: string
): Promise<Array<{ name: string; email: string; main_role: string | null; phone: string | null }>> {
  const crew = await getCrew(ctx);
  const excludedEmails = new Set(excludeContacts.flatMap((c) => c.email ? [c.email.toLowerCase()] : []));
  const excludedPhones = new Set(excludeContacts.flatMap((c) => {
    const phone = normalizePhone(c.phone);
    return phone ? [phone] : [];
  }));
  const candidates = crew.filter((c) => {
    const phone = normalizePhone(c.phone);
    return (c.email || phone) &&
      !(c.email && excludedEmails.has(c.email.toLowerCase())) &&
      !(phone && excludedPhones.has(phone));
  }).slice(0, 10);
  const checked = await Promise.all(
    candidates.map(async (c) => {
      try {
        const av = await checkAvailability(ctx.supabase, c.email, c.phone, startDate, endDate);
        if (!av.canView || av.isBusy) return null;
        return { name: c.full_name, email: c.email ?? "", main_role: c.main_role, phone: c.phone };
      } catch {
        return null;
      }
    })
  );
  return checked.filter((x): x is { name: string; email: string; main_role: string | null; phone: string | null } => x !== null).slice(0, 6);
}

async function fetchJobCard(ctx: ToolContext, jobId: string): Promise<JobWithAssignments | null> {
  const { data: jobRow, error } = await ctx.supabase
    .from("jobs")
    .select("*")
    .eq("id", jobId)
    .eq("owner_id", ctx.userId)
    .maybeSingle();
  if (error) dbFail("DB_JOBS", "select jobs (job card)", error, ctx);
  if (!jobRow) return null;

  const { data: assignRows, error: aErr } = await ctx.supabase
    .from("assignments")
    .select("*")
    .eq("job_id", jobId)
    .eq("owner_id", ctx.userId);
  if (aErr) dbFail("DB_ASSIGNMENTS", "select assignments (job card)", aErr, ctx);

  const job: JobWithAssignments = {
    ...mapJobRow(jobRow as Record<string, unknown>),
    assignments: ((assignRows ?? []) as Record<string, unknown>[]).map(mapAssignmentRow),
  };
  ctx.jobCards.set(job.id, job);
  return job;
}

async function hydrateJobs(ctx: ToolContext, jobRows: Record<string, unknown>[]): Promise<JobWithAssignments[]> {
  const jobs = jobRows.map(mapJobRow);
  const ids = jobs.map((j) => j.id);
  let assignments: Assignment[] = [];
  if (ids.length > 0) {
    const { data, error } = await ctx.supabase
      .from("assignments")
      .select("*")
      .eq("owner_id", ctx.userId)
      .in("job_id", ids);
    if (error) dbFail("DB_ASSIGNMENTS", "select assignments (hydrate jobs)", error, ctx);
    assignments = ((data ?? []) as Record<string, unknown>[]).map(mapAssignmentRow);
  }
  return jobs.map((job) => ({ ...job, assignments: assignments.filter((a) => a.job_id === job.id) }));
}

const BUSY_GUIDANCE =
  "Chưa thực hiện vì AE bận. Chỉ nêu tên, trạng thái liên kết, ngày và các khung giờ có trong busy_slots; tuyệt đối không suy đoán hoặc tiết lộ tên khách, địa chỉ, giá tiền hay chi tiết job. Gợi ý AE rảnh trong suggestions và hỏi người dùng muốn chọn ai hoặc có muốn giữ AE đang bận không.";

function availabilityAccessWarning(name: string, status: string): string {
  if (status === "private") return `Không thể kiểm tra lịch của ${name}: người này đã tắt chia sẻ trạng thái lịch.`;
  if (status === "contacts_only") {
    return `Không thể kiểm tra lịch của ${name}: người này chỉ cho phép AE có trong danh bạ của họ xem lịch.`;
  }
  return `Không thể kiểm tra lịch của ${name} do quyền riêng tư.`;
}

/* ------------------------------------------------------------------ */
/* Tool implementations                                                */
/* ------------------------------------------------------------------ */

async function toolListCrew(ctx: ToolContext) {
  const crew = await getCrew(ctx);
  return {
    ok: true,
    count: crew.length,
    crew: crew.map((c) => ({
      id: c.id,
      full_name: c.full_name,
      email: c.email,
      phone: c.phone,
      main_role: c.main_role,
      notes: c.notes,
    })),
  };
}

async function toolCheckAvailability(args: Record<string, unknown>, ctx: ToolContext) {
  const email = str(args.email)?.toLowerCase() ?? null;
  const inputPhone = normalizePhone(str(args.phone));
  const name = str(args.name);
  const crew = await getCrew(ctx);
  const member =
    crew.find(
      (c) =>
        inputPhone &&
        (normalizePhone(c.phone_normalized) === inputPhone || normalizePhone(c.phone) === inputPhone)
    ) ??
    (name ? crew.find((c) => normalizeVi(c.full_name) === normalizeVi(name)) : undefined) ??
    (email ? crew.find((c) => c.email?.toLowerCase() === email) : undefined) ??
    null;
  const phone = inputPhone ?? normalizePhone(member?.phone);
  const workerName = member?.full_name ?? name ?? "AE";
  const start = toISODate(args.start_date);
  if (!start) return { ok: true, needs_date: true, name: workerName };
  const endRaw = toISODate(args.end_date);
  const end = endRaw && endRaw >= start ? endRaw : start;
  if (!phone && !email) return { ok: false, error: "Cần tên AE trong danh bạ, số điện thoại hoặc email để kiểm tra lịch." };
  const av = await checkAvailability(ctx.supabase, email, phone, start, end);
  return {
    ok: true,
    name: workerName,
    linked: av.linked,
    is_busy: av.isBusy,
    target_date: av.targetDate,
    busy_slots: av.busySlots,
    can_view: av.canView,
    access_status: av.accessStatus,
  };
}

async function toolListPriceItems(args: Record<string, unknown>, ctx: ToolContext) {
  const prices = await getPrices(ctx);
  const cat = str(args.category);
  const items = cat ? prices.filter((p) => p.category === cat) : prices;
  return {
    ok: true,
    count: items.length,
    items: items.map((p) => ({
      code: p.code,
      category: p.category,
      name: p.name,
      description: p.description,
      price: p.price,
      crew_cost: p.crew_cost,
      gift_cost: p.gift_cost,
      gas_cost: p.gas_cost,
      food_cost: p.food_cost,
      unit: p.unit,
    })),
  };
}

async function toolListJobs(args: Record<string, unknown>, ctx: ToolContext) {
  const limitRaw = numOrNull(args.limit);
  const limit = Math.min(50, Math.max(1, Math.round(limitRaw ?? 20)));
  const from = toISODate(args.from_date);
  const to = toISODate(args.to_date);
  const status = str(args.status);
  const query = str(args.query);

  let q = ctx.supabase.from("jobs").select("*").eq("owner_id", ctx.userId);
  if (from) q = q.gte("job_date", from);
  if (to) q = q.lte("job_date", to);
  if (status) q = q.ilike("status", `%${status.replace(/[%_\\]/g, "\\$&")}%`);
  if (query) {
    const safe = query.replace(/[,()%_\\]/g, " ").replace(/\s+/g, " ").trim();
    if (safe) {
      q = q.or(
        `title.ilike.%${safe}%,location.ilike.%${safe}%,area_code.ilike.%${safe}%,package_code.ilike.%${safe}%,notes.ilike.%${safe}%`
      );
    }
  }
  q = q.order("job_date", { ascending: Boolean(from) }).order("title", { ascending: true }).limit(limit);

  const { data, error } = await q;
  if (error) dbFail("DB_JOBS", "select jobs (list_jobs)", error, ctx);
  const jobs = await hydrateJobs(ctx, (data ?? []) as Record<string, unknown>[]);
  return {
    ok: true,
    today: todayVN(),
    count: jobs.length,
    jobs,
  };
}

async function toolGetFinanceSummary(args: Record<string, unknown>, ctx: ToolContext) {
  const from = toISODate(args.from_date);
  const to = toISODate(args.to_date);
  let q = ctx.supabase.from("jobs").select("*").eq("owner_id", ctx.userId);
  if (from) q = q.gte("job_date", from);
  if (to) q = q.lte("job_date", to);
  const { data, error } = await q;
  if (error) dbFail("DB_JOBS", "select jobs (finance summary)", error, ctx);
  const jobs = await hydrateJobs(ctx, (data ?? []) as Record<string, unknown>[]);

  let totalRevenue = 0;
  let totalDeposit = 0;
  let totalOtherExpenses = 0;
  let totalCrewCost = 0;
  let paidWages = 0;
  let cancelled = 0;

  for (const job of jobs) {
    if (isCancelledStatus(job.status)) {
      cancelled += 1;
      continue;
    }
    totalRevenue += job.total_price;
    totalDeposit += job.deposit;
    totalOtherExpenses += job.other_expenses;
    for (const a of job.assignments) {
      if (a.response_status === "declined") continue;
      totalCrewCost += a.total_wage;
      if (a.payment_status === PAYMENT_PAID) paidWages += a.total_wage;
    }
  }
  const unpaidWages = totalCrewCost - paidWages;

  return {
    ok: true,
    today: todayVN(),
    period: { from_date: from, to_date: to },
    job_count: jobs.length,
    cancelled_jobs_excluded: cancelled,
    total_revenue: totalRevenue,
    total_deposit_collected: totalDeposit,
    total_crew_cost: totalCrewCost,
    paid_wages: paidWages,
    unpaid_wages: unpaidWages,
    total_other_expenses: totalOtherExpenses,
    net_profit: totalRevenue - totalCrewCost - totalOtherExpenses,
    note: "total_revenue = tổng giá trị job (không tính job đã hủy). net_profit = total_revenue - total_crew_cost - total_other_expenses. Đơn vị: VND.",
  };
}

async function toolGetMutualBalance(args: Record<string, unknown>, ctx: ToolContext) {
  let email = str(args.partner_email)?.toLowerCase() ?? null;
  let phone = normalizePhone(str(args.partner_phone));
  const nameArg = str(args.partner_name);
  let partnerName: string | null = null;
  const crew = await getCrew(ctx);

  if (nameArg) {
    const c =
      crew.find((m) => normalizeVi(m.full_name) === normalizeVi(nameArg)) ??
      crew.find((m) => normalizeVi(m.full_name).includes(normalizeVi(nameArg)));
    if (!c) {
      return {
        ok: false,
        error: `Không tìm thấy AE "${nameArg}" trong danh bạ. Hãy hỏi số điện thoại hoặc dùng list_crew.`,
      };
    }
    phone = phone ?? normalizePhone(c.phone);
    email = email ?? c.email?.toLowerCase() ?? null;
    partnerName = c.full_name;
  }
  if (!email && !phone) return { ok: false, error: "Cần partner_phone, partner_email hoặc partner_name của AE." };
  if (!partnerName) {
    const c = crew.find((m) =>
      (phone && m.phone_normalized === phone) ||
      (email && m.email?.toLowerCase() === email)
    );
    partnerName = c?.full_name ?? null;
  }

  const bal = await fetchMutualBalance(ctx.supabase, email, phone);
  return {
    ok: true,
    partner: { name: partnerName },
    i_owe_them: bal.iOweThem,
    they_owe_me: bal.theyOweMe,
    net_balance: bal.netBalance,
    meaning:
      "i_owe_them = số tiền bạn đang nợ AE; they_owe_me = số tiền AE đang nợ bạn; net_balance = chênh lệch sau cấn trừ 2 chiều. Đơn vị: VND.",
  };
}

interface PreparedAssignment {
  worker_id: string | null;
  worker_email: string | null;
  worker_phone: string | null;
  worker_name: string;
  role: string;
  quantity: number;
  unit_price: number | null;
  explicitPrice: boolean;
  notes: string | null;
}

async function toolCreateJob(args: Record<string, unknown>, ctx: ToolContext) {
  const title = str(args.title);
  const job_date = toISODate(args.job_date);
  const location = str(args.location);
  if (!title || !job_date || !location) {
    return { ok: false, error: "Thiếu thông tin bắt buộc: title (tên job), job_date (YYYY-MM-DD), location (địa chỉ)." };
  }
  const endRaw = toISODate(args.end_date);
  if (endRaw && endRaw < job_date) return { ok: false, error: "end_date không được nhỏ hơn job_date." };
  const end_date = endRaw && endRaw !== job_date ? endRaw : null;
  const rangeStart = job_date;
  const rangeEnd = end_date ?? job_date;
  const allowBusy = bool(args.allow_busy);

  const prices = await getPrices(ctx);
  const warnings: string[] = [];
  const applied: Record<string, unknown> = {};

  const packageInput = str(args.package_code);
  let pkg: PriceItem | null = null;
  let package_code: string;
  if (!packageInput || isNegotiatedPackage(packageInput)) {
    package_code = PACKAGE_NEGOTIATED;
  } else {
    pkg = findPackage(prices, packageInput);
    package_code = pkg?.code ?? packageInput;
    if (!pkg) {
      warnings.push(`Không tìm thấy gói "${packageInput}" trong bảng giá; job vẫn được tạo nhưng chưa áp định mức gói.`);
    }
  }

  let total_price = numOrNull(args.total_price);
  const titlePrice = parseMoneyFromText(title);
  if ((total_price == null || total_price <= 0) && titlePrice != null) {
    total_price = titlePrice;
    applied.total_price = titlePrice;
  }
  let other_expenses = numOrNull(args.other_expenses);
  const deposit = numOrNull(args.deposit) ?? 0;
  if (pkg) {
    if (total_price == null && pkg.price > 0) {
      total_price = pkg.price;
      applied.total_price = pkg.price;
    }
    const normOther = packageNormOther(pkg);
    if (other_expenses == null && normOther > 0) {
      other_expenses = normOther;
      applied.other_expenses = normOther;
    }
    applied.package = {
      code: pkg.code,
      name: pkg.name,
      unit: pkg.unit,
      price: pkg.price,
      crew_cost: pkg.crew_cost,
      gift_cost: pkg.gift_cost,
      gas_cost: pkg.gas_cost,
      food_cost: pkg.food_cost,
    };
  }
  total_price = total_price ?? 0;
  other_expenses = other_expenses ?? 0;

  const rawAssignments = Array.isArray(args.assignments)
    ? (args.assignments.filter((item) => item && typeof item === "object") as Record<string, unknown>[])
    : [];

  const prepared: PreparedAssignment[] = [];
  const resolvedAssignments = await Promise.all(
    rawAssignments.map(async (item) => {
      const nameIn = str(item.worker_name);
      const emailIn = str(item.worker_email);
      const phoneIn = str(item.worker_phone);
      if (!nameIn && !emailIn && !phoneIn) return null;
      const worker = await resolveWorker(ctx, { name: nameIn, email: emailIn, phone: phoneIn });
      if (!worker.worker_phone) {
        warnings.push(`Bỏ qua phân công "${worker.worker_name}" vì chưa có số điện thoại trong danh bạ AE.`);
        return null;
      }
      const role = str(item.role) ?? worker.crew?.main_role ?? "AE";
      const qtyRaw = numOrNull(item.quantity);
      const quantity = qtyRaw != null && qtyRaw > 0 ? Math.max(1, Math.round(qtyRaw)) : 1;
      const explicit = numOrNull(item.unit_price);
      let unit_price: number | null = explicit;
      if (unit_price == null) {
        const svc = matchServicePrice(prices, role);
        if (svc) unit_price = svc.price;
      }
      return {
        worker_id: worker.worker_id,
        worker_email: worker.worker_email,
        worker_phone: worker.worker_phone,
        worker_name: worker.worker_name,
        role,
        quantity,
        unit_price,
        explicitPrice: explicit != null,
        notes: str(item.notes),
      };
    })
  );
  for (const row of resolvedAssignments) {
    if (!row) {
      continue;
    }
    prepared.push(row);
  }

  if (!allowBusy) {
    const unique = new Map<string, PreparedAssignment>();
    for (const p of prepared) {
      const key = normalizePhone(p.worker_phone) ?? p.worker_email;
      if (key && !unique.has(key)) unique.set(key, p);
    }
    const checks = await Promise.all(
      Array.from(unique.values()).map(async (p) => {
        try {
          const av = await checkAvailability(ctx.supabase, p.worker_email, p.worker_phone, rangeStart, rangeEnd);
          if (!av.canView) {
            return { busy: null, warn: availabilityAccessWarning(p.worker_name, av.accessStatus) };
          }
          if (av.isBusy) {
            return {
              busy: {
                name: p.worker_name,
                phone: p.worker_phone,
                linked: av.linked,
                target_date: av.targetDate,
                busy_slots: av.busySlots,
              },
              warn: null as string | null,
            };
          }
          return { busy: null, warn: null as string | null };
        } catch (e) {
          return { busy: null, warn: `Không kiểm tra được lịch của ${p.worker_name}: ${errorMessage(e)}` };
        }
      })
    );
    const busy: Array<{
      name: string;
      phone: string | null;
      linked: boolean;
      target_date: string;
      busy_slots: string[];
    }> = [];
    for (const c of checks) {
      if (c.warn) warnings.push(c.warn);
      if (c.busy) busy.push(c.busy);
    }
    if (busy.length > 0) {
      const suggestions = await suggestAlternates(
        ctx,
        busy.map((b) => ({ email: null, phone: b.phone })),
        rangeStart,
        rangeEnd
      );
      return { ok: false, busy_workers: busy, suggestions, message: BUSY_GUIDANCE };
    }
  }

  const unpriced = prepared.filter((p) => p.unit_price == null);
  if (unpriced.length > 0 && pkg && pkg.crew_cost > 0) {
    const totalQty = prepared.reduce((sum, p) => sum + p.quantity, 0);
    const perUnit = Math.round(pkg.crew_cost / Math.max(1, totalQty));
    for (const p of unpriced) p.unit_price = perUnit;
    applied.crew_norm_split = {
      source: `Định mức công AE của gói ${pkg.code}`,
      crew_cost: pkg.crew_cost,
      total_quantity: totalQty,
      unit_price_each: perUnit,
    };
  }
  for (const p of prepared) {
    if (p.unit_price == null) {
      p.unit_price = 0;
      if (!p.explicitPrice) {
        warnings.push(
          `Phân công "${p.worker_name}" (${p.role}) chưa có đơn giá — tạm để 0đ. Hãy hỏi người dùng đơn giá hoặc cập nhật sau bằng update_assignment.`
        );
      }
    }
  }

  const status = str(args.status);
  const area_code = normalizeAreaCodeInput(str(args.area_code), location) || "KHÁC";
  const jobInsert: Record<string, unknown> = {
    owner_id: ctx.userId,
    title,
    job_date,
    end_date,
    time_range: str(args.time_range),
    area_code,
    package_code,
    location,
    maps_url: str(args.maps_url),
    total_price,
    deposit,
    other_expenses,
    notes: str(args.notes),
  };
  if (status) jobInsert.status = status;

  const { data: jobRow, error: jobErr } = await ctx.supabase.from("jobs").insert(jobInsert).select("*").single();
  if (jobErr) {
    return {
      ok: false,
      error: `Không tạo được job: ${logDbError("DB_JOBS_INSERT", "insert jobs", jobErr, ctx)}`,
      code: "DB_JOBS_INSERT",
    };
  }
  const jobId = String((jobRow as Record<string, unknown>).id);

  if (prepared.length > 0) {
    const rows = prepared.map((p) => ({
      job_id: jobId,
      owner_id: ctx.userId,
      worker_id: p.worker_id,
      worker_email: p.worker_email,
      worker_phone: p.worker_phone,
      worker_name: p.worker_name,
      role: p.role,
      quantity: p.quantity,
      unit_price: p.unit_price ?? 0,
      payment_status: PAYMENT_UNPAID,
      notes: p.notes,
    }));
    const { error: aErr } = await ctx.supabase.from("assignments").insert(rows);
    if (aErr) {
      const msg = logDbError("DB_ASSIGNMENTS_INSERT", "insert assignments (create_job)", aErr, ctx);
      const { error: rollbackErr } = await ctx.supabase.from("jobs").delete().eq("id", jobId).eq("owner_id", ctx.userId);
      if (rollbackErr) {
        logDbError("DB_JOBS_DELETE", `rollback delete jobs id=${jobId}`, rollbackErr, ctx);
      }
      return {
        ok: false,
        error: `Không lưu được phân công AE (job đã được hoàn tác): ${msg}`,
        code: "DB_ASSIGNMENTS_INSERT",
      };
    }
  }

  const job = await fetchJobCard(ctx, jobId);
  return {
    ok: true,
    job,
    applied_norms: applied,
    warnings,
    note: "Job đã được tạo. Thẻ job sẽ tự hiển thị trong khung chat của người dùng — chỉ cần tóm tắt ngắn gọn.",
  };
}

async function toolUpdateJob(args: Record<string, unknown>, ctx: ToolContext) {
  const jobId = str(args.job_id);
  if (!jobId) return { ok: false, error: "Thiếu job_id." };

  const { data: existingRow, error: exErr } = await ctx.supabase
    .from("jobs")
    .select("*")
    .eq("id", jobId)
    .eq("owner_id", ctx.userId)
    .maybeSingle();
  if (exErr) {
    return { ok: false, error: logDbError("DB_JOBS", "select jobs (update_job)", exErr, ctx), code: "DB_JOBS" };
  }
  if (!existingRow) return { ok: false, error: "Không tìm thấy job (hoặc bạn không phải chủ job này)." };
  const existing = mapJobRow(existingRow as Record<string, unknown>);

  const patch: Record<string, unknown> = {};
  const warnings: string[] = [];
  const applied: Record<string, unknown> = {};

  if ("title" in args && args.title !== undefined) {
    const t = str(args.title);
    if (!t) return { ok: false, error: "title không được để trống." };
    patch.title = t;
  }
  for (const field of ["time_range", "area_code", "location", "maps_url", "notes", "status"] as const) {
    if (field in args && args[field] !== undefined) {
      patch[field] = args[field] === null ? null : str(args[field]);
    }
  }
  for (const field of ["job_date", "end_date"] as const) {
    if (field in args && args[field] !== undefined) {
      if (args[field] === null || args[field] === "") {
        if (field === "job_date") return { ok: false, error: "job_date không được để trống." };
        patch[field] = null;
      } else {
        const iso = toISODate(args[field]);
        if (!iso) return { ok: false, error: `${field} không hợp lệ (cần YYYY-MM-DD).` };
        patch[field] = iso;
      }
    }
  }
  for (const field of ["total_price", "deposit", "other_expenses"] as const) {
    if (field in args && args[field] !== undefined) {
      const n = numOrNull(args[field]);
      if (n == null) return { ok: false, error: `${field} không hợp lệ.` };
      patch[field] = n;
    }
  }

  const effectiveStart = (patch.job_date as string | undefined) ?? existing.job_date;
  const effectiveEnd =
    "end_date" in patch ? (patch.end_date as string | null) : existing.end_date;
  if (effectiveEnd && effectiveStart && effectiveEnd < effectiveStart) {
    return { ok: false, error: "end_date không được nhỏ hơn job_date." };
  }

  const prices = await getPrices(ctx);
  let pkg: PriceItem | null = null;
  if ("package_code" in args && args.package_code !== undefined) {
    const pc = str(args.package_code);
    if (!pc) {
      patch.package_code = null;
    } else if (isNegotiatedPackage(pc)) {
      patch.package_code = PACKAGE_NEGOTIATED;
    } else {
      pkg = findPackage(prices, pc) ?? findPackage(prices, pc.toUpperCase());
      if (pkg) patch.package_code = pkg.code;
      else {
        patch.package_code = pc;
        warnings.push(`Không tìm thấy gói "${pc}" trong bảng giá.`);
      }
    }
  } else if (existing.package_code && !isNegotiatedPackage(existing.package_code)) {
    pkg = findPackage(prices, existing.package_code);
  }

  if (bool(args.apply_package_defaults)) {
    if (!pkg) {
      const currentCode = ("package_code" in patch ? (patch.package_code as string | null) : existing.package_code) ?? null;
      warnings.push(
        isNegotiatedPackage(currentCode)
          ? "Job THỎA THUẬN không có định mức gói để áp."
          : "Không tìm thấy gói trong bảng giá nên không áp được định mức."
      );
    } else {
      if (!("total_price" in patch) && pkg.price > 0) {
        patch.total_price = pkg.price;
        applied.total_price = pkg.price;
      }
      if (!("other_expenses" in patch)) {
        const normOther = packageNormOther(pkg);
        if (normOther > 0) {
          patch.other_expenses = normOther;
          applied.other_expenses = normOther;
        }
      }
      applied.package = { code: pkg.code, name: pkg.name, unit: pkg.unit, price: pkg.price, crew_cost: pkg.crew_cost };
    }
  }

  if ("location" in patch && !("area_code" in patch)) {
    const derivedArea = normalizeAreaCodeInput(null, (patch.location as string | null) ?? "");
    if (derivedArea) patch.area_code = derivedArea;
  }
  if ("area_code" in patch) {
    const locText = ("location" in patch ? patch.location : existing.location) as string | null;
    patch.area_code =
      normalizeAreaCodeInput(patch.area_code as string | null, locText) || existing.area_code || "KHÁC";
  }

  if ("location" in patch && (patch.location as string | null) !== existing.location && !("maps_url" in patch)) {
    patch.maps_url = null;
    warnings.push("Địa chỉ đã đổi nên maps_url cũ đã được xóa để nút dẫn đường dùng địa chỉ mới.");
  }

  if (Object.keys(patch).length === 0) {
    return { ok: true, job: await fetchJobCard(ctx, jobId), warnings: ["Không có trường nào thay đổi."] };
  }

  const { error: upErr } = await ctx.supabase.from("jobs").update(patch).eq("id", jobId).eq("owner_id", ctx.userId);
  if (upErr) {
    return {
      ok: false,
      error: `Không cập nhật được job: ${logDbError("DB_JOBS_UPDATE", "update jobs (update_job)", upErr, ctx)}`,
      code: "DB_JOBS_UPDATE",
    };
  }

  const job = await fetchJobCard(ctx, jobId);
  return {
    ok: true,
    job,
    applied_norms: applied,
    warnings,
    changed_fields: Object.keys(patch),
    note: "Job đã được cập nhật; thẻ job mới sẽ tự hiển thị trong khung chat.",
  };
}

async function toolDeleteJob(args: Record<string, unknown>, ctx: ToolContext) {
  const jobId = str(args.job_id);
  if (!jobId) return { ok: false, error: "Thiếu job_id." };

  if (!bool(args.confirm)) {
    const card = await fetchJobCard(ctx, jobId);
    if (!card) return { ok: false, error: "Không tìm thấy job (hoặc bạn không phải chủ job này)." };
    ctx.jobCards.delete(jobId);
    return {
      ok: false,
      needs_confirmation: true,
      job_summary: {
        title: card.title,
        job_date: card.job_date,
        end_date: card.end_date,
        time_range: card.time_range,
        assignments_count: card.assignments.length,
      },
      message:
        "CHƯA xóa. Hãy nêu rõ tên job + ngày giờ và hỏi người dùng xác nhận muốn xóa vĩnh viễn hay chỉ chuyển sang Đã hủy trước khi gọi lại.",
    };
  }

  const { data: jobRow, error: jSelErr } = await ctx.supabase
    .from("jobs")
    .select("id,title,job_date,end_date,time_range")
    .eq("id", jobId)
    .eq("owner_id", ctx.userId)
    .maybeSingle();
  if (jSelErr) {
    return { ok: false, error: logDbError("DB_JOBS", "select jobs (delete_job)", jSelErr, ctx), code: "DB_JOBS" };
  }
  if (!jobRow) return { ok: false, error: "Không tìm thấy job (hoặc bạn không phải chủ job này)." };
  const target = mapJobRow(jobRow as Record<string, unknown>);

  let existingCard: JobWithAssignments | null = null;
  try {
    existingCard = await fetchJobCard(ctx, jobId);
  } catch {
    existingCard = null;
  }

  const { error: aDelErr } = await ctx.supabase.from("assignments").delete().eq("job_id", jobId).eq("owner_id", ctx.userId);
  if (aDelErr) {
    return {
      ok: false,
      error: `Không xóa được phân công AE của job: ${logDbError("DB_ASSIGNMENTS_DELETE", "delete assignments (delete_job)", aDelErr, ctx)}`,
      code: "DB_ASSIGNMENTS_DELETE",
    };
  }

  const { data: deletedRows, error: jDelErr } = await ctx.supabase
    .from("jobs")
    .delete()
    .eq("id", jobId)
    .eq("owner_id", ctx.userId)
    .select("id");
  if (jDelErr) {
    return {
      ok: false,
      error: `Không xóa được job: ${logDbError("DB_JOBS_DELETE", "delete jobs (delete_job)", jDelErr, ctx)}`,
      code: "DB_JOBS_DELETE",
    };
  }
  if (!deletedRows || deletedRows.length === 0) {
    return { ok: false, error: "Không tìm thấy job hoặc bạn không có quyền xóa job này.", code: "DB_JOBS_DELETE" };
  }

  const removedAssignmentIds = (existingCard?.assignments ?? []).map((a) => a.id);
  if (existingCard) {
    ctx.jobCards.set(jobId, { ...existingCard, status: "Đã xóa", assignments: [] });
  }
  return {
    ok: true,
    deleted_job: {
      job_id: jobId,
      title: target.title,
      job_date: target.job_date,
      end_date: target.end_date,
      time_range: target.time_range,
      assignments_removed: existingCard?.assignments.length ?? 0,
      assignment_ids: removedAssignmentIds,
    },
    note: "Đã xóa vĩnh viễn job khỏi lịch và gỡ lịch bên tài khoản AE. Thẻ job trong khung chat sẽ tự cập nhật trạng thái Đã xóa.",
  };
}

async function toolAddAssignment(args: Record<string, unknown>, ctx: ToolContext) {
  const jobId = str(args.job_id);
  if (!jobId) return { ok: false, error: "Thiếu job_id." };
  const { data: jobRow, error: jobErr } = await ctx.supabase
    .from("jobs")
    .select("id,job_date,end_date,package_code")
    .eq("id", jobId)
    .eq("owner_id", ctx.userId)
    .maybeSingle();
  if (jobErr) {
    return { ok: false, error: logDbError("DB_JOBS", "select jobs (add_assignment)", jobErr, ctx), code: "DB_JOBS" };
  }
  if (!jobRow) return { ok: false, error: "Không tìm thấy job." };
  const jobInfo = mapJobRow(jobRow as Record<string, unknown>);

  const nameIn = str(args.worker_name);
  const emailIn = str(args.worker_email);
  const phoneIn = str(args.worker_phone);
  if (!nameIn && !emailIn && !phoneIn) return { ok: false, error: "Cần worker_name, worker_email hoặc worker_phone của AE." };

  const worker = await resolveWorker(ctx, { name: nameIn, email: emailIn, phone: phoneIn });
  if (!worker.worker_phone) return { ok: false, error: `Cần lưu số điện thoại của ${worker.worker_name} trong danh bạ AE trước khi xếp lịch.` };
  const role = str(args.role) ?? worker.crew?.main_role ?? "AE";
  const quantity = Math.max(1, Math.round(numOrNull(args.quantity) ?? 1));
  const allowBusy = bool(args.allow_busy);
  const warnings: string[] = [];

  const rangeStart = jobInfo.job_date;
  const rangeEnd = jobEndDate(jobInfo);
  if (!allowBusy) {
    try {
      const av = await checkAvailability(ctx.supabase, worker.worker_email, worker.worker_phone, rangeStart, rangeEnd);
      if (!av.canView) {
        warnings.push(availabilityAccessWarning(worker.worker_name, av.accessStatus));
      } else if (av.isBusy) {
        const suggestions = await suggestAlternates(ctx, [{ email: worker.worker_email, phone: worker.worker_phone }], rangeStart, rangeEnd);
        return {
          ok: false,
          busy_workers: [{
            name: worker.worker_name,
            phone: worker.worker_phone,
            linked: av.linked,
            target_date: av.targetDate,
            busy_slots: av.busySlots,
          }],
          suggestions,
          message: BUSY_GUIDANCE,
        };
      }
    } catch (e) {
      warnings.push(`Không kiểm tra được lịch của ${worker.worker_name}: ${errorMessage(e)}`);
    }
  }

  const prices = await getPrices(ctx);
  let unit_price = numOrNull(args.unit_price);
  let appliedSource: string | null = null;
  if (unit_price == null) {
    const svc = matchServicePrice(prices, role);
    if (svc) {
      unit_price = svc.price;
      appliedSource = `Bảng giá dịch vụ: ${svc.name}`;
    }
  }
  if (unit_price == null) {
    unit_price = 0;
    warnings.push("Chưa có đơn giá cho phân công này (tạm để 0đ). Hãy hỏi người dùng hoặc cập nhật unit_price.");
  }

  const row = {
    job_id: jobId,
    owner_id: ctx.userId,
    worker_id: worker.worker_id,
    worker_email: worker.worker_email,
    worker_phone: worker.worker_phone,
    worker_name: worker.worker_name,
    role,
    quantity,
    unit_price,
    payment_status: PAYMENT_UNPAID,
    notes: str(args.notes),
  };
  const { error } = await ctx.supabase.from("assignments").insert(row);
  if (error) {
    return {
      ok: false,
      error: `Không thêm được AE: ${logDbError("DB_ASSIGNMENTS_INSERT", "insert assignments (add_assignment)", error, ctx)}`,
      code: "DB_ASSIGNMENTS_INSERT",
    };
  }

  const job = await fetchJobCard(ctx, jobId);
  return {
    ok: true,
    job,
    applied: appliedSource ? { unit_price, source: appliedSource } : undefined,
    warnings,
    note: "Đã thêm AE vào job; thẻ job cập nhật sẽ tự hiển thị trong khung chat.",
  };
}

async function toolUpdateAssignment(args: Record<string, unknown>, ctx: ToolContext) {
  const id = str(args.assignment_id);
  if (!id) return { ok: false, error: "Thiếu assignment_id." };

  const { data: existingRow, error: exErr } = await ctx.supabase
    .from("assignments")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (exErr) {
    return {
      ok: false,
      error: logDbError("DB_ASSIGNMENTS", "select assignments (update_assignment)", exErr, ctx),
      code: "DB_ASSIGNMENTS",
    };
  }
  if (!existingRow) return { ok: false, error: "Không tìm thấy phân công." };
  const existing = mapAssignmentRow(existingRow as Record<string, unknown>);

  const patch: Record<string, unknown> = {};
  const warnings: string[] = [];

  if ("role" in args && args.role !== undefined) {
    const r = str(args.role);
    if (!r) return { ok: false, error: "role không được để trống." };
    patch.role = r;
  }
  if ("notes" in args && args.notes !== undefined) {
    patch.notes = args.notes === null ? null : str(args.notes) || null;
  }
  if ("payment_status" in args && args.payment_status !== undefined) {
    const raw = str(args.payment_status);
    const norm = normalizeVi(raw);
    if (norm === "da tra" || norm === "paid") patch.payment_status = PAYMENT_PAID;
    else if (norm === "chua tra" || norm === "unpaid") patch.payment_status = PAYMENT_UNPAID;
    else return { ok: false, error: "payment_status chỉ nhận 'Chưa trả' hoặc 'Đã trả'." };
  }

  if ("quantity" in args && args.quantity !== undefined) {
    const q = numOrNull(args.quantity);
    if (q == null || q < 1) return { ok: false, error: "quantity phải >= 1." };
    patch.quantity = Math.round(q);
  }
  if ("unit_price" in args && args.unit_price !== undefined) {
    const p = numOrNull(args.unit_price);
    if (p == null || p < 0) return { ok: false, error: "unit_price không hợp lệ." };
    patch.unit_price = p;
  }

  if ("worker_email" in args || "worker_phone" in args || "worker_name" in args) {
    const worker = await resolveWorker(ctx, {
      name: str(args.worker_name) ?? existing.worker_name,
      email: str(args.worker_email) ?? existing.worker_email,
      phone: str(args.worker_phone) ?? existing.worker_phone,
    });
    if (!worker.worker_phone) return { ok: false, error: `Cần lưu số điện thoại của ${worker.worker_name} trong danh bạ AE trước khi xếp lịch.` };
    const emailChanged =
      (worker.worker_email ?? "") !== (existing.worker_email ?? "").toLowerCase() ||
      (worker.worker_phone ?? "") !== normalizePhone(existing.worker_phone) ||
      (worker.worker_name ?? "") !== (existing.worker_name ?? "");
    if (emailChanged && !bool(args.allow_busy)) {
      const { data: jobRow, error: jErr } = await ctx.supabase
        .from("jobs")
        .select("job_date,end_date")
        .eq("id", existing.job_id)
        .eq("owner_id", ctx.userId)
        .maybeSingle();
      if (jErr) logDbError("DB_JOBS", "select jobs (availability check on reassign)", jErr, ctx);
      if (jobRow) {
        const j = mapJobRow(jobRow as Record<string, unknown>);
        const start = j.job_date;
        const end = jobEndDate(j);
        try {
          const av = await checkAvailability(ctx.supabase, worker.worker_email, worker.worker_phone, start, end);
          if (!av.canView) {
            warnings.push(availabilityAccessWarning(worker.worker_name, av.accessStatus));
          } else if (av.isBusy) {
            const suggestions = await suggestAlternates(ctx, [{ email: worker.worker_email, phone: worker.worker_phone }], start, end);
            return {
              ok: false,
              busy_workers: [{
                name: worker.worker_name,
                phone: worker.worker_phone,
                linked: av.linked,
                target_date: av.targetDate,
                busy_slots: av.busySlots,
              }],
              suggestions,
              message: BUSY_GUIDANCE,
            };
          }
        } catch (e) {
          warnings.push(`Không kiểm tra được lịch của ${worker.worker_name}: ${errorMessage(e)}`);
        }
      }
    }
    patch.worker_id = worker.worker_id;
    patch.worker_email = worker.worker_email;
    patch.worker_phone = worker.worker_phone;
    patch.worker_name = worker.worker_name;
  }

  if (Object.keys(patch).length === 0) {
    return { ok: false, error: "Không có trường nào để cập nhật." };
  }

  const { error: upErr } = await ctx.supabase.from("assignments").update(patch).eq("id", id);
  if (upErr) {
    return {
      ok: false,
      error: `Không cập nhật được phân công: ${logDbError("DB_ASSIGNMENTS_UPDATE", "update assignments (update_assignment)", upErr, ctx)}`,
      code: "DB_ASSIGNMENTS_UPDATE",
    };
  }

  const job = await fetchJobCard(ctx, existing.job_id);
  const assignment = job?.assignments.find((a) => a.id === id) ?? null;
  return {
    ok: true,
    job,
    assignment,
    warnings,
    note: "Phân công đã được cập nhật; thẻ job mới sẽ tự hiển thị trong khung chat.",
  };
}

async function toolRemoveAssignment(args: Record<string, unknown>, ctx: ToolContext) {
  const id = str(args.assignment_id);
  if (!id) return { ok: false, error: "Thiếu assignment_id." };
  const { data: existingRow, error: exErr } = await ctx.supabase
    .from("assignments")
    .select("id,job_id,worker_name,role")
    .eq("id", id)
    .maybeSingle();
  if (exErr) {
    return { ok: false, error: logDbError("DB_ASSIGNMENTS", "select assignments (remove_assignment)", exErr, ctx), code: "DB_ASSIGNMENTS" };
  }
  if (!existingRow) return { ok: false, error: "Không tìm thấy phân công." };
  const existing = mapAssignmentRow(existingRow as Record<string, unknown>);

  const { error } = await ctx.supabase.from("assignments").delete().eq("id", id);
  if (error) {
    return {
      ok: false,
      error: `Không xóa được phân công: ${logDbError("DB_ASSIGNMENTS_DELETE", "delete assignments", error, ctx)}`,
      code: "DB_ASSIGNMENTS_DELETE",
    };
  }

  const job = await fetchJobCard(ctx, existing.job_id);
  return {
    ok: true,
    job,
    removed: { assignment_id: id, worker_name: existing.worker_name, role: existing.role },
    note: "Đã xóa AE khỏi job; thẻ job mới sẽ tự hiển thị trong khung chat.",
  };
}

/* ------------------------------------------------------------------ */
/* Dispatcher                                                          */
/* ------------------------------------------------------------------ */

export async function executeTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolContext
): Promise<Record<string, unknown>> {
  try {
    switch (name) {
      case "list_crew":
        return await toolListCrew(ctx);
      case "check_worker_availability":
        return await toolCheckAvailability(args, ctx);
      case "list_price_items":
        return await toolListPriceItems(args, ctx);
      case "list_jobs":
        return await toolListJobs(args, ctx);
      case "get_finance_summary":
        return await toolGetFinanceSummary(args, ctx);
      case "get_mutual_balance":
        return await toolGetMutualBalance(args, ctx);
      case "create_job":
        return await toolCreateJob(args, ctx);
      case "update_job":
        return await toolUpdateJob(args, ctx);
      case "delete_job":
        return await toolDeleteJob(args, ctx);
      case "add_assignment":
        return await toolAddAssignment(args, ctx);
      case "update_assignment":
        return await toolUpdateAssignment(args, ctx);
      case "remove_assignment":
        return await toolRemoveAssignment(args, ctx);
      default:
        return { ok: false, error: `Công cụ không tồn tại: ${name}`, code: "UNKNOWN_TOOL" };
    }
  } catch (e) {
    if (e instanceof DbError) {
      return { ok: false, error: e.message, code: e.code };
    }
    console.error(`[CrewSync AI] TOOL_ERROR · ${name} · user=${ctx.userId} · ${errorMessage(e)}`);
    return { ok: false, error: errorMessage(e), code: "TOOL_ERROR" };
  }
}
