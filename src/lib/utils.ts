import type { CrewMember, JobWithAssignments, PriceItem } from "./types";

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

/** Lowercase + strip Vietnamese diacritics so "nguyen van a" matches "Nguyễn Văn A". */
export function normalizeVi(value: unknown): string {
  if (value == null) return "";
  return String(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Keeps phone digits and converts Vietnam's +84/84 prefix to a local leading zero. */
export function normalizePhone(value: unknown): string | null {
  if (value == null) return null;
  const digits = String(value).replace(/\D/g, "");
  if (!digits) return null;
  return digits.startsWith("84") ? `0${digits.slice(2)}` : digits;
}

export function toNumber(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value === "string") {
    const cleaned = value.replace(/[^\d.-]/g, "");
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function parseMoneyNumber(raw: string): number | null {
  const compact = raw.replace(/\s/g, "");
  if (!/^\d+(?:[.,]\d+)*$/.test(compact)) return null;
  const separators = compact.match(/[.,]/g) ?? [];
  const parts = compact.split(/[.,]/);
  const isGrouped =
    separators.length > 0 &&
    parts[0].length <= 3 &&
    parts.slice(1).every((part) => part.length === 3) &&
    separators.every((separator) => separator === separators[0]);
  const value = isGrouped
    ? Number(parts.join(""))
    : separators.length <= 1
      ? Number(compact.replace(",", "."))
      : Number.NaN;
  return Number.isFinite(value) ? value : null;
}

/** Parse common Vietnamese VND shorthand without treating dates, times, or phone numbers as prices. */
export function parseMoneyFromText(text: unknown): number | null {
  if (text == null) return null;
  const source = String(text);
  const leftBoundary = String.raw`(?<![\p{L}\p{N}.,])`;
  const rightBoundary = String.raw`(?![\p{L}\p{N}])`;
  const groupedNumber = String.raw`\d{1,3}(?:(?:[.,]\d{3})+|(?:\s+\d{3})+)`;
  const number = String.raw`(?:\d{1,3}(?:(?:[.,]\d{3})+|(?:\s+\d{3})+)|\d+(?:[.,]\d+)?)`;
  const candidates: Array<{ index: number; length: number; amount: number }> = [];
  const addCandidates = (
    expression: RegExp,
    getAmount: (match: RegExpExecArray) => number | null
  ) => {
    for (let match = expression.exec(source); match; match = expression.exec(source)) {
      const amount = getAmount(match);
      if (amount != null && Number.isFinite(amount) && amount > 0) {
        candidates.push({ index: match.index, length: match[0].length, amount: Math.round(amount) });
      }
    }
  };
  const parseAmount = (raw: string, multiplier: number): number | null => {
    const digits = raw.replace(/\D/g, "");
    if (
      (digits.length >= 6 && digits.startsWith("0")) ||
      (digits.length === 11 && digits.startsWith("84"))
    ) {
      return null;
    }
    const value = parseMoneyNumber(raw);
    return value == null ? null : value * multiplier;
  };

  addCandidates(
    new RegExp(`${leftBoundary}(${number})\\s*(?:triệu|tr)(\\d{1,3})?${rightBoundary}`, "giu"),
    (match) => {
      const base = parseAmount(match[1], 1_000_000);
      if (base == null) return null;
      const suffix = match[2];
      if (!suffix) return base;
      return base + (Number(suffix) * 1_000_000) / 10 ** suffix.length;
    }
  );
  addCandidates(
    new RegExp(`${leftBoundary}(${number})\\s*(?:k|nghìn|ngàn)${rightBoundary}`, "giu"),
    (match) => parseAmount(match[1], 1_000)
  );
  addCandidates(
    new RegExp(`${leftBoundary}(${number})\\s*(?:vnd|vnđ|đồng|đ)${rightBoundary}`, "giu"),
    (match) => parseAmount(match[1], 1)
  );
  addCandidates(
    new RegExp(`${leftBoundary}(${groupedNumber})(?![\\p{L}\\p{N}.,])`, "giu"),
    (match) => {
      const amount = parseAmount(match[1], 1);
      return amount != null && amount >= 100_000 ? amount : null;
    }
  );

  candidates.sort((a, b) => a.index - b.index || b.length - a.length);
  return candidates[0]?.amount ?? null;
}

/** Read the first defined key from a raw row (handles RPCs with slightly different column names). */
export function pick(row: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    const v = row[key];
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return undefined;
}

export function asText(value: unknown): string | null {
  if (value == null) return null;
  const s = String(value).trim();
  return s.length ? s : null;
}

export function formatMoney(value: number | null | undefined): string {
  const n = Number.isFinite(Number(value)) ? Number(value) : 0;
  const rounded = Math.round(n);
  const sign = rounded < 0 ? "-" : "";
  return `${sign}${new Intl.NumberFormat("vi-VN").format(Math.abs(rounded))}đ`;
}

const WEEKDAYS = ["Chủ nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];

export function parseISODate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "Thứ Bảy, 27/12/2026" */
export function formatDateVN(value: string | null | undefined): string {
  const d = parseISODate(value);
  if (!d) return "Chưa có ngày";
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${WEEKDAYS[d.getUTCDay()]}, ${dd}/${mm}/${d.getUTCFullYear()}`;
}

/** "27/12/2026" */
export function formatDateShort(value: string | null | undefined): string {
  const d = parseISODate(value);
  if (!d) return "—";
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${d.getUTCFullYear()}`;
}

/** Today's date in Vietnam time as YYYY-MM-DD. */
export function todayVN(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
}

export function weekdayVN(value: string | null | undefined): string {
  const d = parseISODate(value);
  return d ? WEEKDAYS[d.getUTCDay()] : "";
}

/** Accepts YYYY-MM-DD (also full ISO timestamps or DD/MM/YYYY) and returns YYYY-MM-DD or null. */
export function toISODate(value: unknown): string | null {
  if (value == null) return null;
  const s = String(value).trim();
  if (!s) return null;
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) {
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    return Number.isNaN(d.getTime()) ? null : `${m[1]}-${m[2]}-${m[3]}`;
  }
  m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (m) {
    const dd = Number(m[1]);
    const mm = Number(m[2]);
    if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
    return `${m[3]}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
  }
  return null;
}

export function jobEndDate(job: { job_date: string; end_date?: string | null }): string {
  return job.end_date && job.end_date >= job.job_date ? job.end_date : job.job_date;
}

export function isCancelledStatus(status: string | null | undefined): boolean {
  const n = normalizeVi(status);
  return n.includes("huy") || n.includes("cancel");
}

export function googleJobDetailsLabel(job: {
  source?: string | null;
  needs_details?: boolean;
  notes?: string | null;
  total_price?: number | null;
  assignments?: readonly unknown[];
}): string | null {
  const importedFromGoogle =
    job.source === "google_calendar" ||
    job.needs_details === true ||
    (job.notes ?? "").includes("Tạo tự động từ Google Lịch");
  if (!importedFromGoogle) return null;

  const missingPrice = !(Number(job.total_price) > 0);
  const missingCrew = (job.assignments?.length ?? 0) === 0;
  if (!missingPrice && !missingCrew) return null;
  if (missingPrice && missingCrew) return "Từ Google Lịch — chờ bổ sung giá/AE";
  return missingPrice ? "Từ Google Lịch — chờ bổ sung giá" : "Từ Google Lịch — chờ bổ sung AE";
}

export const PACKAGE_NEGOTIATED = "THỎA THUẬN";

/** Job nhận lẻ / thỏa thuận (hoặc chưa chọn gói) — không áp định mức gói GC-01..GC-04. */
export function isNegotiatedPackage(code: string | null | undefined): boolean {
  const n = normalizeVi(code);
  if (!n) return true;
  return (
    n.includes("thoa thuan") ||
    n.includes("khong theo goi") ||
    n === "le" ||
    n === "job le" ||
    n === "khong goi"
  );
}

/** Giờ bắt đầu dạng "HH:MM" từ chuỗi khung giờ ("7h-17h", "07:00 - 11:30", "17h30"). */
export function parseTimeStart(timeRange: string | null | undefined): string | null {
  if (!timeRange) return null;
  const m = /(\d{1,2})\s*(?:[:hH]\s*(\d{2})?|giờ\s*(\d{2})?)/.exec(timeRange.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2] ?? m[3] ?? 0);
  if (!Number.isFinite(h) || h < 0 || h > 23 || !Number.isFinite(mi) || mi < 0 || mi > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(Math.round(mi)).padStart(2, "0")}`;
}

export function isDoneStatus(status: string | null | undefined): boolean {
  const n = normalizeVi(status);
  return n.includes("hoan thanh") || n.includes("xong") || n.includes("done");
}

/** One-tap Google Maps directions: prefer the saved maps_url, otherwise navigate to the address. */
export function buildMapsUrl(location: string | null | undefined, mapsUrl?: string | null): string | null {
  const saved = (mapsUrl ?? "").trim();
  if (saved && /^https?:\/\//i.test(saved)) return saved;
  const addr = (location ?? "").trim();
  if (!addr) return null;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(addr)}`;
}

/** Keyless Google Maps embed used for the address preview. */
export function mapsEmbedUrl(location: string): string {
  return `https://www.google.com/maps?q=${encodeURIComponent(location)}&output=embed`;
}

/** Thực nhận của chủ job = Giá trị job − Hoa hồng − Tổng tiền công AE − Chi phí khác. */
export function jobNetReceived(job: JobWithAssignments, commissionOverride?: number): number {
  const wage = job.assignments.reduce(
    (sum, a) => sum + (a.response_status === "declined" ? 0 : Number(a.total_wage) || 0),
    0
  );
  const commission = commissionOverride ?? (Number(job.commission_amount) || 0);
  return (Number(job.total_price) || 0) - commission - wage - (Number(job.other_expenses) || 0);
}

/** Clean schedule text for sharing with the crew — deliberately contains no prices or wages. */
export function buildCleanScheduleText(job: JobWithAssignments, crew: CrewMember[] = []): string {
  const lines: string[] = [];
  lines.push(`📸 LỊCH QUAY CHỤP — ${job.title || "Job"}`);

  const dateLine =
    job.end_date && job.end_date !== job.job_date
      ? `${formatDateVN(job.job_date)} → ${formatDateVN(job.end_date)}`
      : formatDateVN(job.job_date);
  lines.push(`🗓 ${dateLine}${job.time_range ? ` · ${job.time_range}` : ""}`);

  if (job.location) {
    lines.push(`📍 ${job.location}${job.area_code ? ` (Khu vực ${job.area_code})` : ""}`);
  } else if (job.area_code) {
    lines.push(`📍 Khu vực ${job.area_code}`);
  }

  if (job.package_code && !isNegotiatedPackage(job.package_code)) lines.push(`🎁 Gói: ${job.package_code}`);

  const members = job.assignments.filter((a) => a.worker_name || a.worker_email);
  if (members.length > 0) {
    lines.push("👥 Ekip:");
    for (const a of members) {
      const name = a.worker_name || a.worker_email || "AE";
      const qty = Number(a.quantity) > 1 ? ` ×${a.quantity}` : "";
      const role = a.role ? ` — ${a.role}${qty}` : qty ? ` —${qty}` : "";
      const crewMatch = crew.find(
        (c) =>
          (c.email && a.worker_email && c.email.toLowerCase() === a.worker_email.toLowerCase()) ||
          normalizeVi(c.full_name) === normalizeVi(name)
      );
      const phone = crewMatch?.phone ? ` · ${crewMatch.phone}` : "";
      lines.push(`   • ${name}${role}${phone}`);
    }
  }

  if (job.notes && job.notes.trim()) lines.push(`📝 Ghi chú: ${job.notes.trim()}`);

  return lines.join("\n");
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to legacy fallback
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-1000px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function initials(name: string | null | undefined): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  if (err && typeof err === "object" && "message" in err) return String((err as { message: unknown }).message);
  return "Có lỗi không xác định";
}

export const PROFILE_PHONE_CONFLICT_MESSAGE = "Số điện thoại này đã được đăng ký bởi một tài khoản khác.";

export function isProfilePhoneUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const value = error as Record<string, unknown>;
  const code = typeof value.code === "string" ? value.code : "";
  const details = [value.message, value.details, value.hint, value.constraint]
    .filter((part): part is string => typeof part === "string")
    .join(" ")
    .toLowerCase();
  return code === "23505" || details.includes("profiles_phone_normalized_uidx");
}

/** Translate common Supabase auth errors into Vietnamese. */
export function translateAuthError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("invalid login credentials")) return "Email hoặc mật khẩu không đúng.";
  if (m.includes("email not confirmed")) return "Email chưa được xác nhận. Vui lòng kiểm tra hộp thư.";
  if (m.includes("user already registered") || m.includes("already been registered"))
    return "Email này đã được đăng ký. Hãy chuyển sang Đăng nhập.";
  if (m.includes("password should be at least")) return "Mật khẩu phải có ít nhất 6 ký tự.";
  if (m.includes("unable to validate email") || m.includes("invalid email")) return "Email không hợp lệ.";
  if (m.includes("rate limit") || m.includes("too many")) return "Bạn thao tác quá nhanh, vui lòng thử lại sau ít phút.";
  if (m.includes("failed to fetch") || m.includes("network")) return "Không kết nối được máy chủ. Kiểm tra mạng hoặc cấu hình Supabase.";
  return message;
}

const CORE_ROLES = ["Quay chính", "Chụp chính", "Quay phụ", "Chụp phụ", "Flycam", "Makeup", "Edit", "Livestream"];
export function defaultRoles(): string[] {
  return CORE_ROLES;
}

/** Finds the `service` price item whose code/name best matches a role label like "Thợ phụ" or "Makeup". */
export function matchServicePrice(prices: PriceItem[], role: string | null | undefined): PriceItem | null {
  const rn = normalizeVi(role);
  if (!rn) return null;
  const services = prices.filter((p) => p.category === "service" && p.price > 0);
  const byCode = services.find((p) => p.code && normalizeVi(p.code) === rn);
  if (byCode) return byCode;
  const exact = services.find((p) => normalizeVi(p.name) === rn);
  if (exact) return exact;
  const partial = services.find((p) => {
    const nn = normalizeVi(p.name);
    if (!nn) return false;
    if (rn.length < 3 || nn.length < 3) return false;
    return nn.includes(rn) || rn.includes(nn);
  });
  return partial ?? null;
}
