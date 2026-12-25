import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  AppNotification,
  AssignedJob,
  Assignment,
  AssignmentResponse,
  AssignmentResponseStatus,
  AvailabilityAccessStatus,
  AvailabilityResult,
  CrewMember,
  CrewPaymentInfo,
  LinkedProfileInfo,
  Job,
  JobPaymentStatus,
  JobWithAssignments,
  MutualBalance,
  PaymentStatus,
  PriceItem,
  PriceCategory,
  Profile,
} from "./types";
import { asText, normalizePhone, normalizeVi, pick, toNumber } from "./utils";
import { DbError } from "./errors";

/* ------------------------------------------------------------------ */
/* Query error logging (server console)                                */
/* ------------------------------------------------------------------ */

interface PgErrorLike {
  message: string;
  code?: string | null;
  details?: string | null;
  hint?: string | null;
}

/** In đầy đủ error.message + mã Postgres ra console server rồi trả lại DbError kèm mã ngắn. */
function dbError(code: string, scope: string, error: PgErrorLike): DbError {
  const meta = [
    error.code ? `pg_code=${error.code}` : "",
    error.details ? `details=${error.details}` : "",
    error.hint ? `hint=${error.hint}` : "",
  ].filter(Boolean);
  console.error(`[CrewSync DB] ${code} · ${scope} · ${error.message}${meta.length ? ` · ${meta.join(" · ")}` : ""}`);
  return new DbError(code, error.message);
}

/* ------------------------------------------------------------------ */
/* Row mappers (PostgREST may return numerics as strings)              */
/* ------------------------------------------------------------------ */

function mapProfileRow(row: Record<string, unknown>): Profile {
  const visibility = asText(row.schedule_visibility);
  return {
    id: String(row.id ?? ""),
    email: asText(row.email),
    full_name: asText(row.full_name),
    phone: asText(row.phone),
    phone_normalized: asText(row.phone_normalized) ?? normalizePhone(row.phone),
    main_role: asText(row.main_role),
    working_area: asText(row.working_area),
    bank_name: asText(row.bank_name),
    bank_account_number: asText(row.bank_account_number),
    bank_account_name: asText(row.bank_account_name),
    schedule_visibility:
      visibility === "everyone" || visibility === "private" ? visibility : "contacts_only",
  };
}

function mapCrewRow(row: Record<string, unknown>): CrewMember {
  return {
    id: String(row.id ?? ""),
    owner_id: String(row.owner_id ?? ""),
    full_name: asText(row.full_name) ?? "Chưa đặt tên",
    email: asText(row.email),
    phone: asText(row.phone),
    phone_normalized: asText(row.phone_normalized) ?? normalizePhone(row.phone),
    main_role: asText(row.main_role) ?? (Array.isArray(row.main_roles) ? asText(row.main_roles[0]) : null),
    main_roles: Array.isArray(row.main_roles)
      ? row.main_roles.map(asText).filter((role): role is string => Boolean(role))
      : asText(row.main_role)
        ? [asText(row.main_role) as string]
        : [],
    working_area: asText(row.working_area),
    notes: asText(row.notes),
    bank_name: asText(row.bank_name),
    bank_account_number: asText(row.bank_account_number),
    bank_account_name: asText(row.bank_account_name),
  };
}

function mapPriceRow(row: Record<string, unknown>): PriceItem {
  return {
    id: String(row.id ?? ""),
    owner_id: String(row.owner_id ?? ""),
    category: (asText(row.category) ?? "service") as PriceCategory,
    code: asText(row.code),
    name: asText(row.name) ?? "Hạng mục",
    description: asText(row.description),
    price: toNumber(row.price),
    crew_cost: toNumber(row.crew_cost),
    gift_cost: toNumber(row.gift_cost),
    gas_cost: toNumber(row.gas_cost),
    food_cost: toNumber(row.food_cost),
    unit: asText(row.unit),
  };
}

export function normalizeJobPaymentStatus(value: unknown): JobPaymentStatus {
  const v = asText(value)?.toLowerCase();
  return v === "deposited" || v === "paid" ? v : "unpaid";
}

export function normalizeResponseStatus(value: unknown): AssignmentResponseStatus {
  const v = asText(value)?.toLowerCase();
  return v === "accepted" || v === "declined" ? v : "pending";
}

function mapJobRow(row: Record<string, unknown>): Job {
  return {
    id: String(row.id ?? ""),
    owner_id: String(row.owner_id ?? ""),
    job_date: asText(row.job_date)?.slice(0, 10) ?? "",
    end_date: asText(row.end_date)?.slice(0, 10) ?? null,
    time_range: asText(row.time_range),
    area_code: asText(row.area_code),
    package_code: asText(row.package_code),
    title: asText(row.title) ?? "(Chưa đặt tên job)",
    location: asText(row.location),
    maps_url: asText(row.maps_url),
    total_price: toNumber(row.total_price),
    deposit: toNumber(row.deposit),
    other_expenses: toNumber(row.other_expenses),
    commission_amount: toNumber(row.commission_amount),
    payment_status: normalizeJobPaymentStatus(row.payment_status),
    status: asText(row.status),
    notes: asText(row.notes),
    calendar_event_id: asText(row.calendar_event_id),
    source: asText(row.source),
    needs_details: row.needs_details === true,
  };
}

function mapAssignmentRow(row: Record<string, unknown>): Assignment {
  return {
    id: String(row.id ?? ""),
    job_id: String(row.job_id ?? ""),
    owner_id: String(row.owner_id ?? ""),
    worker_id: asText(row.worker_id),
    worker_email: asText(row.worker_email),
    worker_phone: asText(row.worker_phone),
    worker_phone_normalized: asText(row.worker_phone_normalized) ?? normalizePhone(row.worker_phone),
    worker_name: asText(row.worker_name),
    role: asText(row.role),
    quantity: toNumber(row.quantity) || 1,
    unit_price: toNumber(row.unit_price),
    total_wage: toNumber(row.total_wage),
    payment_status: asText(row.payment_status) ?? "Chưa trả",
    notes: asText(row.notes),
    email_sent_at: asText(row.email_sent_at),
    response_status: normalizeResponseStatus(row.response_status),
    decline_reason: asText(row.decline_reason),
    hidden_by_crew: row.hidden_by_crew === true,
  };
}

/** Normalizes an email for assignments.worker_email / crew_directory.email (trim + lowercase). */
export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim().toLowerCase();
  return value.length ? value : null;
}

export { mapAssignmentRow, mapCrewRow, mapJobRow, mapPriceRow };

/* ------------------------------------------------------------------ */
/* Full snapshot for the owner's workspace                             */
/* ------------------------------------------------------------------ */

export interface DataSnapshot {
  profile: Profile;
  jobs: JobWithAssignments[];
  crew: CrewMember[];
  prices: PriceItem[];
}

export async function loadSnapshot(
  supabase: SupabaseClient,
  userId: string,
  userEmail: string | null,
  metaFullName: string,
  metaPhone: string
): Promise<DataSnapshot> {
  const [profileRes, jobsRes, assignmentsRes, crewRes, pricesRes] = await Promise.all([
    supabase
      .from("profiles")
      .select("id,email,full_name,phone,phone_normalized,main_role,working_area,bank_name,bank_account_number,bank_account_name,schedule_visibility")
      .eq("id", userId)
      .maybeSingle(),
    supabase.from("jobs").select("*").eq("owner_id", userId).order("job_date", { ascending: false }),
    supabase.from("assignments").select("*").eq("owner_id", userId),
    supabase.from("crew_directory").select("*").eq("owner_id", userId).order("full_name", { ascending: true }),
    supabase.from("price_items").select("*").eq("owner_id", userId).order("code", { ascending: true }),
  ]);

  const checks: Array<[string, string, PgErrorLike | null]> = [
    ["DB_PROFILES", "loadSnapshot · select profiles", profileRes.error],
    ["DB_JOBS", "loadSnapshot · select jobs", jobsRes.error],
    ["DB_ASSIGNMENTS", "loadSnapshot · select assignments", assignmentsRes.error],
    ["DB_CREW_DIRECTORY", "loadSnapshot · select crew_directory", crewRes.error],
    ["DB_PRICE_ITEMS", "loadSnapshot · select price_items", pricesRes.error],
  ];
  const firstError = checks.find(([, , err]) => Boolean(err));
  if (firstError) throw dbError(firstError[0], firstError[1], firstError[2] as PgErrorLike);

  let profile: Profile | null = profileRes.data ? mapProfileRow(profileRes.data as Record<string, unknown>) : null;
  if (!profile) {
    profile = {
      id: userId,
      email: userEmail,
      full_name: metaFullName || (userEmail ? userEmail.split("@")[0] : "Người dùng"),
      phone: metaPhone || null,
      phone_normalized: normalizePhone(metaPhone),
      main_role: "Chủ job",
      working_area: null,
      bank_name: null,
      bank_account_number: null,
      bank_account_name: null,
      schedule_visibility: "contacts_only",
    };
    const { error: insertProfileError } = await supabase.from("profiles").insert({
      id: profile.id,
      full_name: profile.full_name,
      phone: profile.phone,
      phone_normalized: profile.phone_normalized,
      main_role: profile.main_role,
    });
    if (insertProfileError) {
      throw dbError("DB_PROFILES", "loadSnapshot · insert profile fallback", insertProfileError);
    }
  }

  const assignments = ((assignmentsRes.data ?? []) as Record<string, unknown>[]).map(mapAssignmentRow);
  const byJob = new Map<string, Assignment[]>();
  for (const a of assignments) {
    const list = byJob.get(a.job_id);
    if (list) list.push(a);
    else byJob.set(a.job_id, [a]);
  }

  const jobs: JobWithAssignments[] = ((jobsRes.data ?? []) as Record<string, unknown>[])
    .map(mapJobRow)
    .map((job) => ({ ...job, assignments: byJob.get(job.id) ?? [] }))
    .sort((a, b) => {
      if (a.job_date === b.job_date) return a.title.localeCompare(b.title, "vi");
      return a.job_date < b.job_date ? 1 : -1;
    });

  const crew = ((crewRes.data ?? []) as Record<string, unknown>[])
    .map(mapCrewRow)
    .sort((a, b) => a.full_name.localeCompare(b.full_name, "vi"));

  const prices = ((pricesRes.data ?? []) as Record<string, unknown>[])
    .map(mapPriceRow)
    .sort((a, b) => {
      const ca = a.category === "package" ? 0 : a.category === "service" ? 1 : 2;
      const cb = b.category === "package" ? 0 : b.category === "service" ? 1 : 2;
      if (ca !== cb) return ca - cb;
      return (a.code ?? "").localeCompare(b.code ?? "", "vi");
    });

  return { profile, jobs, crew, prices };
}

/* ------------------------------------------------------------------ */
/* RPC wrappers                                                        */
/* ------------------------------------------------------------------ */

function firstRow(data: unknown): Record<string, unknown> {
  if (Array.isArray(data)) {
    const first = data[0];
    return first && typeof first === "object" ? (first as Record<string, unknown>) : {};
  }
  if (data && typeof data === "object") return data as Record<string, unknown>;
  return {};
}

function toBool(v: unknown): boolean {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v > 0;
  if (typeof v === "string") return ["true", "t", "1", "yes"].includes(v.trim().toLowerCase());
  return false;
}

export async function checkAvailability(
  supabase: SupabaseClient,
  email: string | null,
  phone: string | null,
  startDate: string,
  endDate: string,
  excludeJobId: string | null = null
): Promise<AvailabilityResult> {
  const { data, error } = await supabase.rpc("check_worker_availability_by_contact", {
    p_email: email,
    p_phone: phone,
    p_start_date: startDate,
    p_end_date: endDate,
    p_exclude_job_id: excludeJobId,
  });
  if (error) throw dbError("RPC_AVAILABILITY", "rpc check_worker_availability_by_contact", error);
  const row = firstRow(data);
  if (
    typeof row.linked !== "boolean" ||
    typeof row.is_busy !== "boolean" ||
    typeof row.target_date !== "string" ||
    !Array.isArray(row.busy_slots) ||
    row.busy_slots.some((slot) => typeof slot !== "string") ||
    typeof row.can_view !== "boolean" ||
    !["allowed", "unlinked", "private", "contacts_only"].includes(String(row.access_status))
  ) {
    throw new DbError(
      "RPC_AVAILABILITY_SHAPE",
      "RPC kiểm tra lịch trả dữ liệu không đúng cấu trúc. Hãy chạy migration quyền riêng tư lịch mới trên Supabase."
    );
  }
  return {
    linked: row.linked,
    isBusy: row.is_busy,
    targetDate: row.target_date,
    busySlots: row.busy_slots as string[],
    canView: row.can_view,
    accessStatus: row.access_status as AvailabilityAccessStatus,
  };
}

export async function isProfilePhoneAvailable(supabase: SupabaseClient, phone: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("is_profile_phone_available", { p_phone: phone });
  if (error) throw dbError("RPC_PROFILE_PHONE", "rpc is_profile_phone_available", error);
  if (typeof data !== "boolean") {
    throw new DbError(
      "RPC_PROFILE_PHONE_SHAPE",
      "RPC kiểm tra số điện thoại trả dữ liệu không đúng cấu trúc. Hãy chạy migration bảo mật tài khoản mới trên Supabase."
    );
  }
  return data;
}

export async function fetchCrewAccountLinks(supabase: SupabaseClient): Promise<Map<string, boolean>> {
  const { data, error } = await supabase.rpc("get_crew_account_links");
  if (error) throw dbError("RPC_CREW_ACCOUNT_LINKS", "rpc get_crew_account_links", error);
  const rows = Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
  const links = new Map<string, boolean>();
  for (const row of rows) {
    const crewId = String(row.crew_id ?? "");
    if (crewId) links.set(crewId, row.linked === true);
  }
  return links;
}

export async function fetchCrewPaymentInfo(
  supabase: SupabaseClient,
  phone: string
): Promise<CrewPaymentInfo> {
  const normalizedPhone = normalizePhone(phone);
  if (!normalizedPhone) throw new DbError("CREW_PAYMENT_PHONE", "Số điện thoại AE không hợp lệ.");
  const { data, error } = await supabase.rpc("get_crew_payment_info", {
    p_phone_normalized: normalizedPhone,
  });
  if (error) throw dbError("RPC_CREW_PAYMENT_INFO", "rpc get_crew_payment_info", error);
  const row = firstRow(data);
  return {
    bank_name: asText(row.bank_name),
    bank_account_number: asText(row.bank_account_number),
    bank_account_name: asText(row.bank_account_name),
  };
}

function mapLinkedProfileRow(row: Record<string, unknown>): LinkedProfileInfo | null {
  const phone = asText(row.phone_normalized);
  if (row.linked !== true || !phone) return null;
  return {
    linked: true,
    phone_normalized: phone,
    full_name: asText(row.full_name),
    main_role: asText(row.main_role),
    working_area: asText(row.working_area),
    bank_name: asText(row.bank_name),
    bank_account_number: asText(row.bank_account_number),
    bank_account_name: asText(row.bank_account_name),
    updated_at: asText(row.updated_at),
  };
}

export async function fetchLinkedProfileByPhone(
  supabase: SupabaseClient,
  phone: string
): Promise<LinkedProfileInfo | null> {
  const normalizedPhone = normalizePhone(phone);
  if (!normalizedPhone) return null;
  const { data, error } = await supabase.rpc("lookup_linked_profile_by_phone", {
    p_phone_normalized: normalizedPhone,
  });
  if (error) throw dbError("RPC_LINKED_PROFILE", "rpc lookup_linked_profile_by_phone", error);
  const row = firstRow(data);
  return mapLinkedProfileRow(row);
}

export async function fetchLinkedProfilesByPhones(
  supabase: SupabaseClient,
  phones: string[]
): Promise<Map<string, LinkedProfileInfo>> {
  const normalizedPhones = Array.from(
    new Set(phones.map((phone) => normalizePhone(phone)).filter((phone): phone is string => Boolean(phone)))
  );
  const linked = new Map<string, LinkedProfileInfo>();
  if (normalizedPhones.length === 0) return linked;
  const { data, error } = await supabase.rpc("get_linked_profiles_by_phones", {
    p_phone_normalized: normalizedPhones,
  });
  if (error) throw dbError("RPC_LINKED_PROFILES", "rpc get_linked_profiles_by_phones", error);
  const rows = Array.isArray(data) ? data as Record<string, unknown>[] : [];
  for (const row of rows) {
    const profile = mapLinkedProfileRow(row);
    if (profile) linked.set(profile.phone_normalized, profile);
  }
  return linked;
}

export async function fetchMutualBalance(
  supabase: SupabaseClient,
  partnerEmail: string | null,
  partnerPhone: string | null
): Promise<MutualBalance> {
  const { data, error } = await supabase.rpc("get_mutual_balance", {
    p_partner_phone: normalizePhone(partnerPhone),
    p_partner_email: normalizeEmail(partnerEmail),
  });
  if (error) throw dbError("RPC_MUTUAL_BALANCE", "rpc get_mutual_balance", error);
  const row = firstRow(data);
  return {
    iOweThem: toNumber(pick(row, ["i_owe_them", "iOweThem"])),
    theyOweMe: toNumber(pick(row, ["they_owe_me", "theyOweMe"])),
    netBalance: toNumber(pick(row, ["net_balance", "netBalance"])),
  };
}

function nestedText(value: unknown, keys: string[]): string | null {
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    for (const k of keys) {
      const t = asText(obj[k]);
      if (t) return t;
    }
    return null;
  }
  return asText(value);
}

/** Normalizes rows returned by `get_my_assigned_jobs()` across likely column aliases. */
export function normalizeAssignedRows(data: unknown): AssignedJob[] {
  if (!Array.isArray(data)) return [];
  return data
    .filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === "object")
    .map((row, index) => {
      const quantity = toNumber(pick(row, ["quantity", "qty", "so_luong"])) || 1;
      const unitPrice = toNumber(pick(row, ["unit_price", "don_gia"]));
      const wagePick = pick(row, ["total_wage", "wage", "my_wage", "salary", "cong", "thanh_tien"]);
      const totalWage = wagePick !== undefined ? toNumber(wagePick) : quantity * unitPrice;

      let paymentStatus = asText(pick(row, ["payment_status", "paid_status", "trang_thai_tt", "payment"]));
      let jobStatus = asText(pick(row, ["job_status", "job_state", "status"]));
      const paidFlag = pick(row, ["paid", "is_paid"]);
      if (!paymentStatus && paidFlag !== undefined) paymentStatus = toBool(paidFlag) ? "Đã trả" : "Chưa trả";
      if (!paymentStatus && (jobStatus === "Đã trả" || jobStatus === "Chưa trả")) {
        paymentStatus = jobStatus;
        jobStatus = null;
      }

      const jobId = asText(pick(row, ["job_id", "jobId", "job_uuid", "jobs_id", "id"])) ?? "";
      const assignmentId = asText(pick(row, ["assignment_id", "assignmentId"]));
      const rawId = asText(row.id);

      return {
        key: assignmentId ?? (rawId && rawId !== jobId ? rawId : `${jobId || "row"}-${index}`),
        jobId,
        assignmentId: assignmentId ?? (rawId && rawId !== jobId ? rawId : null),
        title: asText(pick(row, ["title", "job_title", "job_name", "name"])) ?? "(Chưa đặt tên job)",
        jobDate: (asText(pick(row, ["job_date", "date", "start_date", "job_day"])) ?? "").slice(0, 10) || null,
        endDate: (asText(pick(row, ["end_date", "finish_date", "job_end_date"])) ?? "").slice(0, 10) || null,
        timeRange: asText(pick(row, ["time_range", "job_time", "time_slot", "time", "hours"])),
        location: asText(pick(row, ["location", "address", "job_location", "dia_diem", "place"])),
        mapsUrl: asText(pick(row, ["maps_url", "map_url", "google_maps_url", "maps_link", "location_url"])),
        areaCode: asText(pick(row, ["area_code", "area", "district", "zone"])),
        jobStatus,
        ownerName: nestedText(pick(row, ["owner_name", "owner_full_name", "owner", "owner_info", "chu_job"]), [
          "full_name",
          "name",
        ]),
        ownerEmail: nestedText(pick(row, ["owner_email", "owner_mail", "email_owner", "owner"]), ["email"]),
        role: asText(pick(row, ["role", "worker_role", "position", "vai_tro"])),
        quantity,
        unitPrice,
        totalWage,
        paymentStatus: paymentStatus ?? "Chưa trả",
        notes: asText(pick(row, ["notes", "assignment_notes", "note", "ghi_chu"])),
        jobNotes: asText(pick(row, ["job_notes", "job_note", "job_description"])),
      };
    });
}

export async function fetchMyAssignedJobs(supabase: SupabaseClient): Promise<AssignedJob[]> {
  const { data, error } = await supabase.rpc("get_my_assigned_jobs_by_contact");
  if (error) throw dbError("RPC_MY_ASSIGNED_JOBS", "rpc get_my_assigned_jobs_by_contact", error);
  return normalizeAssignedRows(data);
}

function mapAssignmentResponseRow(row: Record<string, unknown>): AssignmentResponse {
  return {
    assignment_id: String(row.assignment_id ?? ""),
    job_id: String(row.job_id ?? ""),
    response_status: normalizeResponseStatus(row.response_status),
    decline_reason: asText(row.decline_reason),
    hidden_by_crew: row.hidden_by_crew === true,
  };
}

/** Phản hồi (đồng ý / từ chối / đã ẩn) của chính AE cho các phân công gắn với email đăng nhập. */
export async function fetchMyAssignmentResponses(supabase: SupabaseClient): Promise<AssignmentResponse[]> {
  const { data, error } = await supabase.rpc("get_my_assignment_responses");
  if (error) throw dbError("RPC_MY_ASSIGNMENT_RESPONSES", "rpc get_my_assignment_responses", error);
  const rows = Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
  return rows.filter(Boolean).map(mapAssignmentResponseRow);
}

function mapNotificationRow(row: Record<string, unknown>): AppNotification {
  return {
    id: String(row.id ?? ""),
    recipient_id: String(row.recipient_id ?? ""),
    actor_id: asText(row.actor_id),
    actor_name: asText(row.actor_name),
    actor_email: asText(row.actor_email),
    type: asText(row.type) ?? "assignment_response",
    title: asText(row.title) ?? "Thông báo",
    body: asText(row.body),
    job_id: asText(row.job_id),
    assignment_id: asText(row.assignment_id),
    is_read: row.is_read === true,
    created_at: asText(row.created_at) ?? "",
  };
}

export async function fetchNotifications(
  supabase: SupabaseClient,
  userId: string,
  limit = 30
): Promise<{ items: AppNotification[]; unread: number }> {
  const [listRes, countRes] = await Promise.all([
    supabase
      .from("notifications")
      .select("*")
      .eq("recipient_id", userId)
      .order("created_at", { ascending: false })
      .limit(limit),
    supabase.from("notifications").select("id", { count: "exact", head: true }).eq("recipient_id", userId).eq("is_read", false),
  ]);
  if (listRes.error) throw dbError("DB_NOTIFICATIONS", "select notifications", listRes.error);
  if (countRes.error) throw dbError("DB_NOTIFICATIONS", "count unread notifications", countRes.error);
  return {
    items: ((listRes.data ?? []) as Record<string, unknown>[]).map(mapNotificationRow),
    unread: countRes.count ?? 0,
  };
}

export interface NotificationTabCounts {
  jobAssigned: number;
  assignmentResponse: number;
}

export async function fetchNotificationTabCounts(
  supabase: SupabaseClient,
  userId: string
): Promise<NotificationTabCounts> {
  const [assignedRes, responseRes] = await Promise.all([
    supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("recipient_id", userId)
      .eq("is_read", false)
      .in("type", ["job_assigned", "assignment_received"]),
    supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("recipient_id", userId)
      .eq("is_read", false)
      .eq("type", "assignment_response"),
  ]);
  if (assignedRes.error) throw dbError("DB_NOTIFICATIONS", "count unread assigned-job notifications", assignedRes.error);
  if (responseRes.error) throw dbError("DB_NOTIFICATIONS", "count unread assignment-response notifications", responseRes.error);
  return {
    jobAssigned: assignedRes.count ?? 0,
    assignmentResponse: responseRes.count ?? 0,
  };
}

export async function markNotificationRead(supabase: SupabaseClient, id: string): Promise<void> {
  const { error } = await supabase.from("notifications").update({ is_read: true }).eq("id", id);
  if (error) throw dbError("DB_NOTIFICATIONS_UPDATE", "update notifications.is_read", error);
}

export async function markAllNotificationsRead(supabase: SupabaseClient, userId: string): Promise<void> {
  const { error } = await supabase
    .from("notifications")
    .update({ is_read: true })
    .eq("recipient_id", userId)
    .eq("is_read", false);
  if (error) throw dbError("DB_NOTIFICATIONS_UPDATE", "update notifications.is_read (all)", error);
}

export async function seedInitialData(supabase: SupabaseClient): Promise<void> {
  const { error } = await supabase.rpc("seed_initial_data");
  if (error) throw dbError("RPC_SEED_INITIAL_DATA", "rpc seed_initial_data", error);
}

/* ------------------------------------------------------------------ */
/* Mutations                                                           */
/* ------------------------------------------------------------------ */

function describeWriteError(action: string, error: PgErrorLike): string {
  const code = String(error.code ?? "");
  const msg = String(error.message ?? "");
  const lower = msg.toLowerCase();
  if (
    code === "42501" ||
    lower.includes("row-level security") ||
    lower.includes("permission denied") ||
    lower.includes("violates row-level")
  ) {
    return `Supabase từ chối quyền ${action}: chỉ chủ job sở hữu mới được thao tác (RLS chặn).`;
  }
  if (code === "23503" || lower.includes("foreign key")) {
    return `Không thể ${action} vì còn dữ liệu liên kết (khóa ngoại) trong cơ sở dữ liệu.`;
  }
  if (code === "PGRST301" || lower.includes("jwt")) {
    return `Phiên đăng nhập không hợp lệ hoặc đã hết hạn khi ${action}. Vui lòng đăng nhập lại.`;
  }
  return `Không thể ${action}: ${msg || "lỗi không xác định"}`;
}

/** Xóa vĩnh viễn job: xóa phân công AE của job trước (nếu chưa cascade), rồi xóa job kèm owner_id. */
export async function deleteJobPermanently(supabase: SupabaseClient, jobId: string, ownerId: string): Promise<void> {
  const { error: aErr } = await supabase.from("assignments").delete().eq("job_id", jobId).eq("owner_id", ownerId);
  if (aErr) {
    console.error(
      `[CrewSync DB] DB_ASSIGNMENTS_DELETE · delete assignments for job=${jobId} · ${aErr.message}${
        aErr.code ? ` · pg_code=${aErr.code}` : ""
      }`
    );
    throw new DbError("DB_ASSIGNMENTS_DELETE", describeWriteError("xóa phân công AE của job", aErr));
  }
  const { data: deleted, error: jErr } = await supabase
    .from("jobs")
    .delete()
    .eq("id", jobId)
    .eq("owner_id", ownerId)
    .select("id");
  if (jErr) {
    console.error(
      `[CrewSync DB] DB_JOBS_DELETE · delete job=${jobId} · ${jErr.message}${jErr.code ? ` · pg_code=${jErr.code}` : ""}`
    );
    throw new DbError("DB_JOBS_DELETE", describeWriteError("xóa job", jErr));
  }
  if (!deleted || deleted.length === 0) {
    throw new DbError(
      "DB_JOBS_DELETE",
      "Không tìm thấy job hoặc bạn không có quyền xóa job này (chỉ chủ job sở hữu mới được xóa)."
    );
  }
}

/** Chuyển job sang trạng thái "Đã hủy" (giữ lại lịch sử và công nợ). */
export async function cancelJob(supabase: SupabaseClient, jobId: string, ownerId: string): Promise<void> {
  const { data: updated, error } = await supabase
    .from("jobs")
    .update({ status: "Đã hủy" })
    .eq("id", jobId)
    .eq("owner_id", ownerId)
    .select("id");
  if (error) {
    console.error(
      `[CrewSync DB] DB_JOBS_UPDATE · cancel job=${jobId} · ${error.message}${error.code ? ` · pg_code=${error.code}` : ""}`
    );
    throw new DbError("DB_JOBS_UPDATE", describeWriteError("hủy job", error));
  }
  if (!updated || updated.length === 0) {
    throw new DbError("DB_JOBS_UPDATE", "Không tìm thấy job hoặc bạn không có quyền hủy job này.");
  }
}

export async function updateAssignmentPayment(
  supabase: SupabaseClient,
  assignmentId: string,
  status: PaymentStatus
): Promise<void> {
  const { error } = await supabase.from("assignments").update({ payment_status: status }).eq("id", assignmentId);
  if (error) throw dbError("DB_ASSIGNMENTS_UPDATE", "update assignments.payment_status", error);
}

export async function deleteDeclinedAssignment(supabase: SupabaseClient, assignmentId: string): Promise<void> {
  const { data, error } = await supabase.rpc("delete_declined_assignment", { p_assignment_id: assignmentId });
  if (error) throw dbError("RPC_DELETE_DECLINED_ASSIGNMENT", "rpc delete_declined_assignment", error);
  if (data !== true) throw new DbError("RPC_DELETE_DECLINED_ASSIGNMENT", "Không tìm thấy AE đã từ chối trong job này.");
}

export async function replaceDeclinedAssignment(
  supabase: SupabaseClient,
  assignmentId: string,
  crewId: string,
  unitPrice: number
): Promise<string> {
  const { data, error } = await supabase.rpc("replace_declined_assignment", {
    p_assignment_id: assignmentId,
    p_crew_id: crewId,
    p_unit_price: Math.max(0, Math.round(unitPrice)),
  });
  if (error) throw dbError("RPC_REPLACE_DECLINED_ASSIGNMENT", "rpc replace_declined_assignment", error);
  if (typeof data !== "string" || !data) {
    throw new DbError("RPC_REPLACE_DECLINED_ASSIGNMENT", "Không nhận được mã phân công của AE thay thế.");
  }
  return data;
}

/** Đổi nhanh trạng thái thanh toán của job (Chưa trả tiền / Đã cọc / Đã trả đủ). */
export async function updateJobPaymentStatus(
  supabase: SupabaseClient,
  jobId: string,
  ownerId: string,
  status: JobPaymentStatus
): Promise<void> {
  const { data, error } = await supabase
    .from("jobs")
    .update({ payment_status: status })
    .eq("id", jobId)
    .eq("owner_id", ownerId)
    .select("id");
  if (error) throw dbError("DB_JOBS_UPDATE", "update jobs.payment_status", error);
  if (!data || data.length === 0) {
    throw new DbError("DB_JOBS_UPDATE", "Không tìm thấy job hoặc bạn không có quyền cập nhật job này.");
  }
}

/** Lưu tiền hoa hồng / chiết khấu của job — chỉ chủ job thấy được. */
export async function updateJobCommission(
  supabase: SupabaseClient,
  jobId: string,
  ownerId: string,
  amount: number
): Promise<void> {
  const { data, error } = await supabase
    .from("jobs")
    .update({ commission_amount: Math.max(0, Math.round(amount)) })
    .eq("id", jobId)
    .eq("owner_id", ownerId)
    .select("id");
  if (error) throw dbError("DB_JOBS_UPDATE", "update jobs.commission_amount", error);
  if (!data || data.length === 0) {
    throw new DbError("DB_JOBS_UPDATE", "Không tìm thấy job hoặc bạn không có quyền cập nhật job này.");
  }
}

export interface CrewInput {
  full_name: string;
  email: string | null;
  phone: string | null;
  main_role: string | null;
  main_roles: string[];
  working_area: string | null;
  notes: string | null;
  bank_name: string | null;
  bank_account_number: string | null;
  bank_account_name: string | null;
}

export async function saveCrewMember(
  supabase: SupabaseClient,
  ownerId: string,
  input: CrewInput,
  id?: string
): Promise<string> {
  const phone = input.phone?.trim() || null;
  const normalizedRoles = input.main_roles.map((role) => role.trim()).filter(Boolean);
  const values = {
    ...input,
    phone,
    main_roles: normalizedRoles,
    main_role: normalizedRoles[0] ?? null,
  };
  if (id) {
    const { data, error } = await supabase
      .from("crew_directory")
      .update(values)
      .eq("id", id)
      .eq("owner_id", ownerId)
      .select("id")
      .single();
    if (error) throw dbError("DB_CREW_DIRECTORY_UPDATE", "update crew_directory", error);
    return String(data.id);
  } else {
    const { data, error } = await supabase
      .from("crew_directory")
      .insert({ ...values, owner_id: ownerId })
      .select("id")
      .single();
    if (error) throw dbError("DB_CREW_DIRECTORY_INSERT", "insert crew_directory", error);
    return String(data.id);
  }
}

export async function fetchCrewRoles(supabase: SupabaseClient, userId: string): Promise<string[]> {
  const { data, error } = await supabase.from("crew_roles").select("role").eq("user_id", userId).order("role");
  if (error) throw dbError("DB_CREW_ROLES", "select crew_roles", error);
  if ((data ?? []).length > 0) return data.map((row) => String(row.role));
  const roles = ["Quay chính", "Chụp chính", "Quay phụ", "Chụp phụ", "Flycam", "Makeup", "Edit", "Livestream"];
  const { error: insertError } = await supabase
    .from("crew_roles")
    .upsert(roles.map((role) => ({ user_id: userId, role })), { onConflict: "user_id,role", ignoreDuplicates: true });
  if (insertError) throw dbError("DB_CREW_ROLES", "seed default crew_roles", insertError);
  const { data: seeded, error: selectError } = await supabase.from("crew_roles").select("role").eq("user_id", userId).order("role");
  if (selectError) throw dbError("DB_CREW_ROLES", "select seeded crew_roles", selectError);
  return (seeded ?? []).map((row) => String(row.role));
}

export async function addCrewRole(supabase: SupabaseClient, userId: string, role: string): Promise<void> {
  const value = role.trim();
  if (!value) throw new Error("Tên vai trò không được để trống.");
  const { error } = await supabase.from("crew_roles").upsert({ user_id: userId, role: value }, { onConflict: "user_id,role" });
  if (error) throw dbError("DB_CREW_ROLES", "upsert crew_roles", error);
}

export async function deleteCrewRole(supabase: SupabaseClient, userId: string, role: string): Promise<void> {
  const { data, error: lookupError } = await supabase
    .from("crew_directory")
    .select("id,main_roles,main_role")
    .eq("owner_id", userId);
  if (lookupError) throw dbError("DB_CREW_ROLES", "find crew using role", lookupError);
  for (const row of data ?? []) {
    const roles = Array.isArray(row.main_roles) ? row.main_roles.map(String) : row.main_role ? [String(row.main_role)] : [];
    if (!roles.includes(role)) continue;
    const remaining = roles.filter((item) => item !== role);
    const { error: updateError } = await supabase
      .from("crew_directory")
      .update({ main_roles: remaining, main_role: remaining[0] ?? null })
      .eq("id", row.id)
      .eq("owner_id", userId);
    if (updateError) throw dbError("DB_CREW_ROLES", "remove role from crew", updateError);
  }
  const { error } = await supabase.from("crew_roles").delete().eq("user_id", userId).eq("role", role);
  if (error) throw dbError("DB_CREW_ROLES", "delete crew_roles", error);
}

export async function deleteCrewMember(supabase: SupabaseClient, id: string): Promise<void> {
  const { error } = await supabase.from("crew_directory").delete().eq("id", id);
  if (error) throw dbError("DB_CREW_DIRECTORY_DELETE", "delete crew_directory", error);
}

export interface AssignmentEmailInput {
  assignmentId: string;
  ownerId: string;
  email: string;
  saveToCrew: boolean;
  workerName: string | null;
  role: string | null;
}

/** Bổ sung Gmail cho một phân công AE (chuẩn hóa trim + lowercase), tùy chọn lưu luôn vào danh bạ AE. */
export async function updateAssignmentEmail(supabase: SupabaseClient, input: AssignmentEmailInput): Promise<string> {
  const email = normalizeEmail(input.email);
  if (!email) throw new Error("Email không hợp lệ.");

  const { error } = await supabase
    .from("assignments")
    .update({ worker_email: email })
    .eq("id", input.assignmentId)
    .eq("owner_id", input.ownerId);
  if (error) throw dbError("DB_ASSIGNMENTS_UPDATE", "update assignments.worker_email", error);

  if (input.saveToCrew) {
    try {
      const { data: crewRows, error: crewErr } = await supabase
        .from("crew_directory")
        .select("id,full_name,email")
        .eq("owner_id", input.ownerId);
      if (crewErr) {
        console.error(`[CrewSync DB] DB_CREW_DIRECTORY · lookup for quick email · ${crewErr.message}`);
      } else {
        const rows = (crewRows ?? []) as Array<Record<string, unknown>>;
        const nameKey = normalizeVi(input.workerName ?? "");
        const existing =
          rows.find((r) => normalizeVi(asText(r.full_name) ?? "") === nameKey && nameKey.length > 0) ??
          rows.find((r) => normalizeEmail(asText(r.email)) === email) ??
          null;
        if (existing) {
          const id = String(existing.id ?? "");
          if (id && normalizeEmail(asText(existing.email)) !== email) {
            const { error: upErr } = await supabase
              .from("crew_directory")
              .update({ email })
              .eq("id", id)
              .eq("owner_id", input.ownerId);
            if (upErr) console.error(`[CrewSync DB] DB_CREW_DIRECTORY_UPDATE · ${upErr.message}`);
          }
        } else {
          const { error: insErr } = await supabase.from("crew_directory").insert({
            owner_id: input.ownerId,
            full_name: (input.workerName ?? "").trim() || email,
            email,
            main_role: input.role?.trim() || null,
          });
          if (insErr) console.error(`[CrewSync DB] DB_CREW_DIRECTORY_INSERT · ${insErr.message}`);
        }
      }
    } catch (e) {
      console.error(`[CrewSync DB] lưu danh bạ AE thất bại: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  return email;
}

/** Đánh dấu đã gửi mail thông báo lịch; bỏ qua an toàn nếu DB chưa có cột email_sent_at. */
export async function markAssignmentEmailSent(
  supabase: SupabaseClient,
  ownerId: string,
  assignmentId: string,
  sentAt: string
): Promise<boolean> {
  const { error } = await supabase
    .from("assignments")
    .update({ email_sent_at: sentAt })
    .eq("id", assignmentId)
    .eq("owner_id", ownerId);
  if (error) {
    console.error(`[CrewSync DB] DB_ASSIGNMENTS_EMAIL_SENT · ${error.message}`);
    return false;
  }
  return true;
}

export { normalizeVi };
