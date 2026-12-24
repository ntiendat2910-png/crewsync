import { GoogleGenAI, Type, type Schema } from "@google/genai";
import { mapCrewRow, mapPriceRow } from "@/lib/db";
import { authenticateRequest, jsonError } from "@/lib/server-auth";
import type { CrewMember, PriceItem } from "@/lib/types";
import type { ImportJobDraft, ImportParseMethod, ImportParseResponse } from "@/lib/import-types";
import { coerceImportJob, finalizeImportDrafts, parseSheetHeuristic } from "@/lib/sheet-parse";
import { errorMessage, formatMoney, todayVN, weekdayVN } from "@/lib/utils";

export const maxDuration = 60;

const MODEL = "gemini-3.5-flash-lite";
const MAX_INPUT_CHARS = 40_000;
const MAX_GEMINI_CHARS = 18_000;

const assignmentSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    worker_name: { type: Type.STRING, description: "Tên AE" },
    worker_email: { type: Type.STRING, nullable: true, description: "Email AE nếu có trong dữ liệu/danh bạ" },
    role: { type: Type.STRING, nullable: true, description: "Vai trò: Thợ chính, Thợ phụ, Makeup, Trợ lý…" },
    quantity: { type: Type.NUMBER, nullable: true, description: "Số lượng/số người, mặc định 1" },
    unit_price: { type: Type.NUMBER, nullable: true, description: "Đơn giá công MỘT người (VND), null nếu dữ liệu không có" },
    notes: { type: Type.STRING, nullable: true },
  },
  required: ["worker_name"],
  propertyOrdering: ["worker_name", "worker_email", "role", "quantity", "unit_price", "notes"],
};

const jobSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING, description: "Tên job/khách" },
    job_date: { type: Type.STRING, description: "Ngày job, YYYY-MM-DD" },
    end_date: { type: Type.STRING, nullable: true, description: "Ngày kết thúc YYYY-MM-DD hoặc null" },
    time_range: { type: Type.STRING, nullable: true, description: "Khung giờ, vd '07:00 - 17:00'" },
    area_code: { type: Type.STRING, nullable: true, description: "Khu vực/quận" },
    package_code: { type: Type.STRING, nullable: true, description: "GC-01..GC-04 nếu nhận ra, ngược lại null" },
    location: { type: Type.STRING, description: "Địa chỉ đầy đủ nhất có thể" },
    maps_url: { type: Type.STRING, nullable: true },
    total_price: { type: Type.NUMBER, nullable: true },
    deposit: { type: Type.NUMBER, nullable: true },
    other_expenses: { type: Type.NUMBER, nullable: true },
    status: { type: Type.STRING, nullable: true },
    notes: { type: Type.STRING, nullable: true },
    assignments: { type: Type.ARRAY, items: assignmentSchema },
  },
  required: ["title", "job_date", "location", "assignments"],
  propertyOrdering: [
    "title",
    "job_date",
    "end_date",
    "time_range",
    "area_code",
    "package_code",
    "location",
    "maps_url",
    "total_price",
    "deposit",
    "other_expenses",
    "status",
    "notes",
    "assignments",
  ],
};

const responseSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    jobs: { type: Type.ARRAY, items: jobSchema },
  },
  required: ["jobs"],
};

function briefReason(msg: string): string {
  const lower = msg.toLowerCase();
  if (lower.includes("api key") || lower.includes("api_key")) return "khóa API không hợp lệ";
  if (lower.includes("quota") || lower.includes("resource_exhausted") || lower.includes("429")) return "hết hạn mức";
  if (lower.includes("not found") && lower.includes("model")) return "không tìm thấy model";
  if (lower.includes("fetch failed") || lower.includes("network") || lower.includes("econn")) return "lỗi kết nối";
  return msg.slice(0, 120);
}

interface GenTextResponse {
  text?: string;
  candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
}

function extractModelText(response: unknown): string {
  const resp = response as GenTextResponse | undefined;
  const parts = resp?.candidates?.[0]?.content?.parts ?? [];
  const joined = parts
    .filter((p) => typeof p.text === "string" && !p.thought)
    .map((p) => p.text ?? "")
    .join("")
    .trim();
  return joined || (resp?.text ?? "").trim();
}

function stripCodeFence(text: string): string {
  const t = text.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(t);
  return fence ? fence[1].trim() : t;
}

function buildImportPrompt(opts: {
  today: string;
  weekday: string;
  crew: CrewMember[];
  prices: PriceItem[];
}): string {
  const crewHint =
    opts.crew.length > 0
      ? opts.crew
          .slice(0, 80)
          .map((c) => `- ${c.full_name}${c.main_role ? ` (${c.main_role})` : ""}${c.email ? ` <${c.email}>` : ""}`)
          .join("\n")
      : "(chưa có)";
  const packages = opts.prices.filter((p) => p.category === "package");
  const priceHint =
    packages.length > 0
      ? packages
          .map(
            (p) =>
              `- ${p.code}: ${p.name} | giá ${formatMoney(p.price)} | định mức công AE ${formatMoney(p.crew_cost)}`
          )
          .join("\n")
      : "(chưa có)";

  return `Bạn là bộ bóc tách dữ liệu lịch quay chụp của studio ảnh cưới Việt Nam. Nhiệm vụ: đọc văn bản CSV / TSV / các dòng copy từ Google Sheet và trích xuất thành danh sách job kèm phân công AE.

THỜI GIAN HIỆN TẠI: giờ Việt Nam (UTC+7). Hôm nay là ${opts.today} (${opts.weekday}).

QUY TẮC:
- Chỉ trả JSON đúng schema, không giải thích, không thêm chữ ngoài JSON.
- Mỗi job: title (tên job/khách), job_date (YYYY-MM-DD), end_date, time_range (vd "07:00 - 17:00" hoặc "7h-17h"), area_code, package_code (chỉ GC-01..GC-04 nếu nhận ra, không thì null), location (địa chỉ đầy đủ nhất có thể), maps_url, total_price, deposit, other_expenses, status, notes, assignments[].
- Ngày: dd/mm/yyyy → yyyy-mm-dd. Thiếu năm thì lấy năm ${opts.today.slice(0, 4)}. Có chữ thứ trong tuần thì vẫn quy ra ngày cụ thể theo mốc hôm nay nếu tính được.
- Tiền: quy về số VND, ví dụ "12.500.000" → 12500000, "12tr5" → 12500000, "500k" → 500000. Không có trong dữ liệu thì để null, KHÔNG tự bịa.
- Nhiều dòng có cùng ngày + tên job + địa điểm là các AE/đầu việc của CÙNG một job → gộp thành MỘT job, mỗi AE/thành viên thành một phần tử assignments. Dòng bị trống ngày/tên job nằm ngay dưới một job thường là phân công tiếp theo của job đó → gắn vào job phía trên.
- Phân công: bóc từ cột Ekip/AE/Nhân sự/Phụ trách hoặc từ dòng riêng. "Thợ chính: Minh, Makeup: Lan" → 2 phần tử: {worker_name:"Minh", role:"Thợ chính"} và {worker_name:"Lan", role:"Makeup"}. Không rõ vai trò thì role = null. Nhiều tên cùng vai trò thì tách từng người.
- Tham khảo danh bạ AE bên dưới: nếu tên hoặc email khớp thì điền worker_email và có thể điền role theo main_role khi dữ liệu không nêu vai trò. Không tự thêm AE không có trong dữ liệu.
- Bỏ qua dòng tiêu đề, dòng tổng cộng, dòng trống, ghi chú không phải job.
- quantity mặc định 1. unit_price là đơn giá công của MỘT người; nếu cột giá là tổng công của nhiều người thì chia đều cho quantity.

DANH BẠ AE HIỆN CÓ (tên (vai trò chính) <email>):
${crewHint}

GÓI CƯỚI HIỆN CÓ (mã: tên | giá | công AE):
${priceHint}`;
}

async function geminiParse(
  apiKey: string,
  text: string,
  opts: { today: string; weekday: string; crew: CrewMember[]; prices: PriceItem[]; truncated: boolean }
): Promise<ImportJobDraft[]> {
  const ai = new GoogleGenAI({ apiKey });
  const clipped = text.length > MAX_GEMINI_CHARS ? text.slice(0, MAX_GEMINI_CHARS) : text;
  const userText = opts.truncated
    ? `DỮ LIỆU CẦN BÓC TÁCH (đã cắt còn ${MAX_GEMINI_CHARS} ký tự đầu):\n${clipped}`
    : `DỮ LIỆU CẦN BÓC TÁCH:\n${clipped}`;

  const response = await ai.models.generateContent({
    model: MODEL,
    contents: [{ role: "user", parts: [{ text: userText }] }],
    config: {
      systemInstruction: buildImportPrompt(opts),
      temperature: 0.1,
      maxOutputTokens: 8192,
      responseMimeType: "application/json",
      responseSchema,
    },
  });

  const rawText = extractModelText(response);
  if (!rawText) throw new Error("Gemini trả về nội dung rỗng");
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripCodeFence(rawText));
  } catch {
    throw new Error("Gemini trả về JSON không hợp lệ");
  }
  const rawJobs = Array.isArray((parsed as { jobs?: unknown })?.jobs) ? (parsed as { jobs: unknown[] }).jobs : [];
  return rawJobs.map((item) => coerceImportJob(item));
}

export async function POST(request: Request): Promise<Response> {
  const authResult = await authenticateRequest(request);
  if (!authResult.ok) {
    return jsonError(authResult.status, authResult.code, authResult.message);
  }
  const { supabase, userId } = authResult.auth;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, "BAD_REQUEST", "Dữ liệu gửi lên không hợp lệ.");
  }
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text) {
    return jsonError(400, "EMPTY_INPUT", "Chưa có dữ liệu. Hãy tải file CSV hoặc dán các dòng từ Google Sheet vào ô nội dung.");
  }
  if (text.length > MAX_INPUT_CHARS) {
    return jsonError(
      413,
      "INPUT_TOO_LARGE",
      `Dữ liệu quá dài (${text.length.toLocaleString("vi-VN")} ký tự, tối đa ${MAX_INPUT_CHARS.toLocaleString("vi-VN")}). Hãy chia nhỏ bảng rồi import từng phần.`
    );
  }

  const warnings: string[] = [];

  // Đọc danh bạ AE + bảng giá để điền email/vai trò/đơn giá; lỗi được log lại nhưng không chặn bóc tách.
  const [crewRes, priceRes] = await Promise.all([
    supabase.from("crew_directory").select("*").eq("owner_id", userId).order("full_name", { ascending: true }),
    supabase.from("price_items").select("*").eq("owner_id", userId).order("code", { ascending: true }),
  ]);
  let crew: CrewMember[] = [];
  let prices: PriceItem[] = [];
  if (crewRes.error) {
    console.error(
      `[CrewSync Import] DB_CREW_DIRECTORY · user=${userId} · ${crewRes.error.message}${
        crewRes.error.code ? ` · pg_code=${crewRes.error.code}` : ""
      }`
    );
    warnings.push("Không đọc được danh bạ AE (DB_CREW_DIRECTORY) — vẫn phân tích tiếp nhưng chưa tự điền được email/vai trò AE.");
  } else {
    crew = ((crewRes.data ?? []) as Record<string, unknown>[]).map(mapCrewRow);
  }
  if (priceRes.error) {
    console.error(
      `[CrewSync Import] DB_PRICE_ITEMS · user=${userId} · ${priceRes.error.message}${
        priceRes.error.code ? ` · pg_code=${priceRes.error.code}` : ""
      }`
    );
    warnings.push("Không đọc được bảng giá (DB_PRICE_ITEMS) — chưa tự điền được giá gói/đơn giá công.");
  } else {
    prices = ((priceRes.data ?? []) as Record<string, unknown>[]).map(mapPriceRow);
  }

  const apiKey = (process.env.GEMINI_API_KEY ?? "").trim();
  const hasKey = Boolean(apiKey) && !apiKey.startsWith("PASTE_");
  const today = todayVN();
  const truncated = text.length > MAX_GEMINI_CHARS;

  let drafts: ImportJobDraft[] = [];
  let method: ImportParseMethod = "heuristic";
  let geminiEmpty = false;

  if (hasKey) {
    try {
      drafts = await geminiParse(apiKey, text, { today, weekday: weekdayVN(today), crew, prices, truncated });
      if (drafts.length > 0) {
        method = "gemini";
        if (truncated) {
          warnings.push(
            `Dữ liệu dài hơn ${MAX_GEMINI_CHARS.toLocaleString("vi-VN")} ký tự — Gemini chỉ đọc phần đầu. Nếu thiếu job, hãy chia nhỏ bảng rồi import tiếp.`
          );
        }
      } else {
        geminiEmpty = true;
      }
    } catch (e) {
      const msg = errorMessage(e);
      console.error(`[CrewSync Import] GEMINI_PARSE_FAILED · user=${userId} · ${msg}`);
      warnings.push(`Gemini chưa bóc tách được (${briefReason(msg)}) — đã chuyển sang bộ phân tích CSV nội bộ.`);
    }
  } else {
    warnings.push("Chưa cấu hình GEMINI_API_KEY — đang dùng bộ phân tích CSV nội bộ. Bảng có dòng tiêu đề rõ ràng sẽ cho kết quả chính xác nhất.");
  }

  if (drafts.length === 0) {
    try {
      drafts = parseSheetHeuristic(text);
      method = "heuristic";
      if (geminiEmpty) {
        warnings.push("Gemini không tìm thấy job nào trong dữ liệu — đã thử bộ phân tích CSV nội bộ.");
      }
    } catch (e) {
      console.error(`[CrewSync Import] HEURISTIC_FAILED · user=${userId} · ${errorMessage(e)}`);
      return jsonError(500, "PARSE_FAILED", `Không phân tích được dữ liệu: ${errorMessage(e)}`);
    }
  }

  const { jobs, skipped } = finalizeImportDrafts(drafts, { crew, prices });
  if (skipped.length > 0) {
    const head = skipped.slice(0, 5).join("; ");
    warnings.push(
      `Đã bỏ qua ${skipped.length} dòng thiếu/không đọc được ngày: ${head}${skipped.length > 5 ? "; …" : ""}`
    );
  }
  if (jobs.length === 0) {
    warnings.push(
      "Không nhận diện được job nào. Hãy kiểm tra dữ liệu có dòng tiêu đề (Ngày, Tên job, Địa điểm, Gói, Giá, Ekip…) và ngày đúng định dạng dd/mm/yyyy hoặc yyyy-mm-dd."
    );
  }

  const payload: ImportParseResponse = { jobs, method, warnings };
  return Response.json(payload);
}
