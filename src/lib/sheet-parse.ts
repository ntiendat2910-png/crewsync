import type { CrewMember, PriceItem } from "./types";
import type { ImportAssignmentDraft, ImportJobDraft } from "./import-types";
import { formatMoney, isNegotiatedPackage, matchServicePrice, normalizeVi, toNumber, todayVN } from "./utils";

/* ------------------------------------------------------------------ */
/* Giá trị tiền / ngày                                                */
/* ------------------------------------------------------------------ */

/** Đọc số tiền kiểu Việt Nam: "12.500.000", "12.500.000đ", "12tr5", "500k", "1,5 triệu" → number VND. */
export function parseMoneyLoose(input: unknown): number | null {
  if (typeof input === "number") return Number.isFinite(input) ? Math.round(input) : null;
  if (input == null) return null;
  let s = String(input).trim().toLowerCase();
  if (!s) return null;
  s = s.replace(/\s+/g, "");
  s = s.replace(/vnđ|vnd|đồng|dong|đ/g, "");
  if (!s) return null;

  const shorthand = /^(\d+(?:[.,]\d+)?)tr(\d)?$/.exec(s);
  if (shorthand) {
    const base = Number(shorthand[1].replace(",", "."));
    const frac = shorthand[2] ? Number(shorthand[2]) * 100_000 : 0;
    return Number.isFinite(base) ? Math.round(base * 1_000_000 + frac) : null;
  }

  let mult = 1;
  if (/(trieu|triệu|tr)$/.test(s)) {
    mult = 1_000_000;
    s = s.replace(/(trieu|triệu|tr)$/, "");
  } else if (/k$/.test(s) && /\d/.test(s)) {
    mult = 1_000;
    s = s.replace(/k$/, "");
  }
  if (!s) return null;
  if (mult > 1) {
    const n = Number(s.replace(/,/g, ".").replace(/[^\d.]/g, ""));
    return Number.isFinite(n) ? Math.round(n * mult) : null;
  }
  const digits = s.replace(/[^\d]/g, "");
  if (!digits) return null;
  const n = Number(digits);
  return Number.isFinite(n) ? n : null;
}

function buildIso(y: number, mo: number, d: number): string | null {
  if (!Number.isFinite(y) || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Đọc ngày linh hoạt: yyyy-mm-dd, dd/mm/yyyy, dd-mm-yy, "Thứ Bảy, 27/12/2026", "27/12" (năm hiện tại). */
export function parseLooseDate(input: unknown): string | null {
  if (input == null) return null;
  const raw = String(input).trim();
  if (!raw) return null;
  let m = /(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(raw);
  if (m) return buildIso(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/.exec(raw);
  if (m) {
    let y = Number(m[3]);
    if (y < 100) y += y >= 70 ? 1900 : 2000;
    return buildIso(y, Number(m[2]), Number(m[1]));
  }
  if (raw.length <= 24) {
    m = /(\d{1,2})[-/.](\d{1,2})/.exec(raw);
    if (m) return buildIso(Number(todayVN().slice(0, 4)), Number(m[2]), Number(m[1]));
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* CSV / TSV từ Google Sheet                                           */
/* ------------------------------------------------------------------ */

function countOutsideQuotes(line: string, ch: string): number {
  let n = 0;
  let inQuotes = false;
  for (const c of line) {
    if (c === '"') inQuotes = !inQuotes;
    else if (!inQuotes && c === ch) n += 1;
  }
  return n;
}

function pickDelimiter(line: string): string {
  const options: Array<[string, number]> = [
    ["\t", countOutsideQuotes(line, "\t")],
    [";", countOutsideQuotes(line, ";")],
    [",", countOutsideQuotes(line, ",")],
  ];
  options.sort((a, b) => b[1] - a[1]);
  return options[0][1] > 0 ? options[0][0] : ",";
}

/** Tách CSV/TSV có hỗ trợ ô trong ngoặc kép, xuống dòng trong ô, và tự nhận dấu phân cách (tab/;/,). */
export function parseDelimitedRows(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const firstLine = clean.split("\n").find((l) => l.trim().length > 0) ?? "";
  const delim = pickDelimiter(firstLine);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  const pushRow = () => {
    row.push(cell);
    if (row.some((c) => c.trim().length > 0)) rows.push(row.map((c) => c.trim()));
    row = [];
    cell = "";
  };

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && cell.trim() === "") {
      inQuotes = true;
      cell = "";
      continue;
    }
    if (ch === delim) {
      row.push(cell);
      cell = "";
      continue;
    }
    if (ch === "\n") {
      pushRow();
      continue;
    }
    cell += ch;
  }
  pushRow();
  return rows;
}

/* ------------------------------------------------------------------ */
/* Nhận diện tiêu đề cột                                               */
/* ------------------------------------------------------------------ */

type HeaderField =
  | "job_date"
  | "end_date"
  | "time_range"
  | "title"
  | "location"
  | "area_code"
  | "package_code"
  | "total_price"
  | "deposit"
  | "other_expenses"
  | "status"
  | "notes"
  | "crew"
  | "maps_url"
  | "worker_name"
  | "worker_email"
  | "role"
  | "unit_price"
  | "quantity";

const HEADER_RULES: Array<[HeaderField, string[]]> = [
  ["maps_url", ["link map", "google map", "maps url", "map url", "maps", "ban do", "map"]],
  ["worker_email", ["email ae", "email tho", "email nhan su", "email"]],
  ["end_date", ["ngay ket thuc", "ngay xong", "den ngay", "ngay tra", "end date", "date end", "ngay ve"]],
  [
    "job_date",
    ["ngay chup", "ngay quay", "ngay job", "ngay di", "ngay thuc hien", "ngay lam", "job date", "start date", "ngay"],
  ],
  ["deposit", ["tien coc", "dat coc", "coc"]],
  ["other_expenses", ["chi phi khac", "chi phi", "phu phi", "expense"]],
  ["quantity", ["so luong", "so nguoi", "quantity", "qty"]],
  ["unit_price", ["don gia", "cong ae", "tien cong", "luong", "wage", "unit price", "rate"]],
  [
    "total_price",
    ["tong tien", "thanh tien", "gia tri hop dong", "gia hop dong", "gia job", "gia goi", "gia tri", "gia", "total", "price"],
  ],
  ["package_code", ["ma goi", "goi chup", "goi cuoi", "ten goi", "goi", "package"]],
  ["area_code", ["khu vuc", "area", "quan", "district", "zone"]],
  ["time_range", ["khung gio", "thoi gian", "gio chup", "gio quay", "gio lam", "gio", "time"]],
  ["status", ["trang thai", "status"]],
  ["notes", ["ghi chu", "note", "luu y", "yeu cau"]],
  ["location", ["dia diem", "dia chi", "noi chup", "noi quay", "location", "address", "place"]],
  ["role", ["vai tro", "role", "vi tri", "chuc danh"]],
  ["worker_name", ["ten ae", "ten tho", "ten nhan su", "ten thanh vien", "nhan su", "worker", "ae", "tho"]],
  ["crew", ["ekip", "phu trach", "crew", "team", "danh sach ae"]],
  ["title", ["ten job", "ten khach", "khach hang", "ten du an", "ten show", "job", "title", "su kien", "ten"]],
];

function detectHeaderField(cell: string): HeaderField | null {
  const h = normalizeVi(cell);
  if (!h) return null;
  for (const [field, keys] of HEADER_RULES) {
    if (keys.some((k) => h === k || h.includes(k))) return field;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Bóc tách ô Ekip / AE                                                */
/* ------------------------------------------------------------------ */

const ROLE_HINTS = [
  "tho chinh",
  "tho phu",
  "tho anh",
  "tho quay",
  "tho makeup",
  "quay phim",
  "pho nhay",
  "chup anh",
  "makeup",
  "make up",
  "trang diem",
  "tro ly",
  "assistant",
  "hau ky",
  "chinh anh",
  "dung phim",
  "chu nhiem",
  "giam sat",
  "phu quay",
  "phu chup",
  "nhom truong",
  "bts",
  "drone",
  "flycam",
];

function compact(value: string): string {
  return normalizeVi(value).replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
}

function looksLikeRole(value: string): boolean {
  const n = compact(value);
  if (!n || n.length > 40) return false;
  if (n.split(" ").length > 5) return false;
  return ROLE_HINTS.some((r) => n === r || n.startsWith(`${r} `) || n.endsWith(` ${r}`) || n.includes(r));
}

function containsRoleHint(value: string): boolean {
  const n = compact(value);
  if (!n) return false;
  return ROLE_HINTS.some((r) => n.includes(r));
}

const PLACEHOLDER_CREW = new Set([
  "ekip",
  "ae",
  "nhan su",
  "crew",
  "team",
  "chua co",
  "chua xep",
  "dang cap nhat",
  "trong",
  "khong",
  "na",
  "n a",
  "tbd",
  "x",
  "-",
  "--",
  "—",
  "–",
  "...",
]);

function isPlaceholderCrew(name: string): boolean {
  const n = compact(name);
  return !n || PLACEHOLDER_CREW.has(n);
}

function pushNames(namesRaw: string, roleRaw: string | null, out: ImportAssignmentDraft[]) {
  const role = roleRaw ? roleRaw.trim().replace(/\s+/g, " ") : null;
  const names = namesRaw
    .split(/,|&|\/|\s+và\s+|\s+va\s+/i)
    .map((s) => s.replace(/^[\s\-–•*]+|[\s\-–•*]+$/g, "").trim())
    .filter((s) => s.length > 0 && !isPlaceholderCrew(s));
  for (const worker_name of names) {
    out.push({ worker_name, worker_email: null, role, quantity: 1, unit_price: null, notes: null });
  }
}

/** "Thợ chính: Minh, Lan (Makeup)" → Minh (Thợ chính), Lan (Makeup). */
function pushNamesWithDefaultRole(namesRaw: string, defaultRole: string, out: ImportAssignmentDraft[]) {
  const items = namesRaw
    .split(/,|&|\s+và\s+|\s+va\s+/i)
    .map((s) => s.replace(/^[\s\-–•*]+|[\s\-–•*]+$/g, "").trim())
    .filter(Boolean);
  for (const item of items) {
    if (isPlaceholderCrew(item)) continue;
    const paren = /^(.+?)\s*\((.+?)\)\s*$/.exec(item);
    if (paren && looksLikeRole(paren[2])) {
      pushNames(paren[1], paren[2], out);
    } else if (paren && isPlaceholderCrew(paren[1])) {
      continue;
    } else {
      pushNames(item.replace(/\s*\([^)]*\)\s*$/, ""), defaultRole, out);
    }
  }
}

/** "Minh (Thợ chính)" / "Minh - Thợ chính" → assignment. */
function parseInlineCrewItem(item: string, out: ImportAssignmentDraft[]) {
  const paren = /^(.+?)\s*\((.+?)\)\s*$/.exec(item);
  if (paren && looksLikeRole(paren[2])) {
    pushNames(paren[1], paren[2], out);
    return;
  }
  const sep = splitAtFirstSeparator(item);
  if (sep) {
    const [left, right] = sep;
    if (looksLikeRole(right)) {
      pushNames(left, right, out);
      return;
    }
    if (looksLikeRole(left)) {
      pushNames(right, left, out);
      return;
    }
  }
  pushNames(item, null, out);
}

function splitCrewItems(grouped: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let buf = "";
  for (let i = 0; i < grouped.length; i += 1) {
    const ch = grouped[i];
    if (ch === "(") depth += 1;
    if (ch === ")") depth = Math.max(0, depth - 1);
    if (depth === 0 && (ch === "," || ch === "&" || ch === "/")) {
      parts.push(buf);
      buf = "";
      continue;
    }
    buf += ch;
  }
  parts.push(buf);
  return parts.map((s) => s.replace(/^[\s\-–•*]+|[\s\-–•*]+$/g, "").trim()).filter(Boolean);
}

function splitAtFirstSeparator(s: string): [string, string] | null {
  const m =
    /^([^:–—-]+?)\s*[:–—-]\s+(.+)$/.exec(s) ??
    /^([^:]+?)\s*:\s*(.+)$/.exec(s) ??
    /^([^–—-]+?)\s*[–—-]\s*(.+)$/.exec(s);
  if (!m) return null;
  return [m[1].trim(), m[2].trim()];
}

function matchLeadingRole(s: string): { role: string; name: string } | null {
  const words = s.split(/\s+/);
  for (let n = Math.min(4, words.length - 1); n >= 1; n -= 1) {
    const candidate = words.slice(0, n).join(" ");
    if (looksLikeRole(candidate)) {
      const name = words.slice(n).join(" ").trim();
      if (name) return { role: candidate, name };
    }
  }
  return null;
}

function parseCrewChunk(rawChunk: string, out: ImportAssignmentDraft[]) {
  const cleaned = rawChunk.replace(/^(ekip|ae|nhan su|crew|team)\s*[:\-–]\s*/i, "").trim();
  if (!cleaned || isPlaceholderCrew(cleaned)) return;

  // "Thợ chính: Minh, Lan (Makeup)" / "Thợ chính - Minh"
  const sep = splitAtFirstSeparator(cleaned);
  if (sep) {
    const [left, right] = sep;
    if (looksLikeRole(left) && right) {
      pushNamesWithDefaultRole(right, left, out);
      return;
    }
    if (looksLikeRole(right) && left) {
      pushNamesWithDefaultRole(left, right, out);
      return;
    }
  }

  // "Minh (thợ chính), Lan (makeup)" hoặc "Minh - Thợ chính, Lan"
  const items = splitCrewItems(cleaned);
  if (items.length > 1) {
    const anyStructured = items.some((p) => /\([^)]*\)/.test(p) || splitAtFirstSeparator(p) !== null);
    if (anyStructured) {
      for (const p of items) parseInlineCrewItem(p, out);
      return;
    }
  }

  // "Minh (Thợ chính)"
  const paren = /^(.+?)\s*\((.+?)\)\s*$/.exec(cleaned);
  if (paren) {
    const left = paren[1].trim();
    const right = paren[2].trim();
    if (looksLikeRole(right)) {
      pushNames(left, right, out);
      return;
    }
    if (looksLikeRole(left)) {
      pushNames(right, left, out);
      return;
    }
  }

  // "Thợ chính Minh"
  const leading = matchLeadingRole(cleaned);
  if (leading) {
    pushNames(leading.name, leading.role, out);
    return;
  }

  pushNames(cleaned, null, out);
}

/** Bóc ô Ekip: "Thợ chính: Minh, Lan; Makeup: Hoa" → 3 phân công. */
export function parseCrewCell(cell: string): ImportAssignmentDraft[] {
  const out: ImportAssignmentDraft[] = [];
  if (!cell || !cell.trim()) return out;
  const chunks = cell
    .split(/\n|;|\||\+/g)
    .map((s) => s.trim())
    .filter(Boolean);
  for (const chunk of chunks) parseCrewChunk(chunk, out);
  return out;
}

/* ------------------------------------------------------------------ */
/* Parser dự phòng (không cần Gemini)                                  */
/* ------------------------------------------------------------------ */

function cellAt(row: string[], idx: number | undefined): string {
  if (idx == null) return "";
  return (row[idx] ?? "").trim();
}

function emptyDraft(partial: Partial<ImportJobDraft>): ImportJobDraft {
  return {
    title: "",
    job_date: "",
    end_date: null,
    time_range: null,
    area_code: null,
    package_code: null,
    location: "",
    maps_url: null,
    total_price: null,
    deposit: null,
    other_expenses: null,
    status: null,
    notes: null,
    assignments: [],
    warnings: [],
    auto_filled: [],
    ...partial,
  };
}

function extractAssignmentFromRow(row: string[], map: Partial<Record<HeaderField, number>>): ImportAssignmentDraft[] {
  const name = cellAt(row, map.worker_name);
  const email = cellAt(row, map.worker_email);
  if (!email && (!name || isPlaceholderCrew(name))) return [];
  const qty = parseMoneyLoose(cellAt(row, map.quantity));
  return [
    {
      worker_name: name,
      worker_email: email ? email.toLowerCase() : null,
      role: cellAt(row, map.role) || null,
      quantity: qty != null && qty > 0 ? Math.max(1, Math.round(qty)) : 1,
      unit_price: parseMoneyLoose(cellAt(row, map.unit_price)),
      notes: null,
    },
  ];
}

function parseWithHeader(rows: string[][], map: Partial<Record<HeaderField, number>>): ImportJobDraft[] {
  const jobs: ImportJobDraft[] = [];
  let lastJob: ImportJobDraft | null = null;
  const hasWorkerColumn = map.worker_name !== undefined || map.worker_email !== undefined;

  for (const row of rows) {
    if (row.every((c) => !c.trim())) continue;
    const jobDateRaw = cellAt(row, map.job_date);
    const title = cellAt(row, map.title);
    const location = cellAt(row, map.location);
    const crewCell = cellAt(row, map.crew);
    const rowAssignments = hasWorkerColumn ? extractAssignmentFromRow(row, map) : [];
    const incoming = [...(crewCell ? parseCrewCell(crewCell) : []), ...rowAssignments];
    const hasIdentity = Boolean(jobDateRaw || title || location);

    const continuesLast =
      lastJob !== null &&
      (!jobDateRaw || jobDateRaw === lastJob.job_date) &&
      (!title || normalizeVi(title) === normalizeVi(lastJob.title)) &&
      (!location || normalizeVi(location) === normalizeVi(lastJob.location));

    if (lastJob && continuesLast) {
      lastJob.end_date = lastJob.end_date ?? (cellAt(row, map.end_date) || null);
      lastJob.time_range = lastJob.time_range ?? (cellAt(row, map.time_range) || null);
      lastJob.area_code = lastJob.area_code ?? (cellAt(row, map.area_code) || null);
      lastJob.package_code = lastJob.package_code ?? (cellAt(row, map.package_code) || null);
      lastJob.maps_url = lastJob.maps_url ?? (cellAt(row, map.maps_url) || null);
      lastJob.deposit = lastJob.deposit ?? parseMoneyLoose(cellAt(row, map.deposit));
      lastJob.other_expenses = lastJob.other_expenses ?? parseMoneyLoose(cellAt(row, map.other_expenses));
      lastJob.notes = lastJob.notes ?? (cellAt(row, map.notes) || null);
      lastJob.assignments.push(...incoming);
      continue;
    }

    if (!hasIdentity) {
      if (lastJob) lastJob.assignments.push(...incoming);
      continue;
    }

    const job = emptyDraft({
      title,
      job_date: jobDateRaw,
      end_date: cellAt(row, map.end_date) || null,
      time_range: cellAt(row, map.time_range) || null,
      area_code: cellAt(row, map.area_code) || null,
      package_code: cellAt(row, map.package_code) || null,
      location,
      maps_url: cellAt(row, map.maps_url) || null,
      total_price: parseMoneyLoose(cellAt(row, map.total_price)),
      deposit: parseMoneyLoose(cellAt(row, map.deposit)),
      other_expenses: parseMoneyLoose(cellAt(row, map.other_expenses)),
      status: cellAt(row, map.status) || null,
      notes: cellAt(row, map.notes) || null,
      assignments: incoming,
    });
    jobs.push(job);
    lastJob = job;
  }
  return jobs;
}

function isTimeRangeCell(cell: string): boolean {
  const s = cell.trim();
  return (
    /^\d{1,2}(?:h\d{0,2}|:\d{2})?\s*[-–>]\s*\d{1,2}(?:h\d{0,2}|:\d{2})?$/i.test(s) ||
    /^\d{1,2}h\d{0,2}$/i.test(s)
  );
}

function looksLikeMoneyCell(cell: string): boolean {
  const s = cell.trim().toLowerCase();
  if (!s || !/\d/.test(s)) return false;
  if (/^(?:gc[\s_-]*0?[1-4]|goi\s*\d)$/i.test(s)) return false;
  if (/đ|vnd|trieu|triệu|tr$|k$/i.test(s)) return true;
  const digits = s.replace(/[^\d]/g, "");
  return digits.length >= 4 && /^[\d.,\s]+$/.test(s);
}

function parseWithoutHeader(rows: string[][]): ImportJobDraft[] {
  const jobs: ImportJobDraft[] = [];
  let lastJob: ImportJobDraft | null = null;

  for (const row of rows) {
    const cells = row.map((c) => c.trim()).filter(Boolean);
    if (cells.length === 0) continue;

    let jobDate = "";
    let title = "";
    let location = "";
    let timeRange: string | null = null;
    let packageCode: string | null = null;
    let mapsUrl: string | null = null;
    let notes: string | null = null;
    const money: number[] = [];
    const assignments: ImportAssignmentDraft[] = [];

    for (const cell of cells) {
      if (/^https?:\/\//i.test(cell)) {
        if (/map/i.test(cell)) mapsUrl = cell;
        continue;
      }
      if (!jobDate) {
        const d = parseLooseDate(cell);
        if (d && !isTimeRangeCell(cell) && !looksLikeMoneyCell(cell)) {
          jobDate = cell;
          continue;
        }
      }
      if (/^(?:gc[\s_-]*0?[1-4]|goi\s*\d)$/i.test(cell)) {
        packageCode = cell;
        continue;
      }
      if (!timeRange && isTimeRangeCell(cell)) {
        timeRange = cell;
        continue;
      }
      if (
        (cell.includes(":") || cell.includes(";") || /\([^)]*\)/.test(cell) || containsRoleHint(cell)) &&
        !isTimeRangeCell(cell)
      ) {
        const parsed = parseCrewCell(cell);
        if (parsed.length > 0 && (containsRoleHint(cell) || /\([^)]*\)/.test(cell) || cell.includes(":"))) {
          assignments.push(...parsed);
          continue;
        }
      }
      const moneyVal = looksLikeMoneyCell(cell) ? parseMoneyLoose(cell) : null;
      if (moneyVal != null && moneyVal > 0) {
        money.push(moneyVal);
        continue;
      }
      if (!title) {
        title = cell;
        continue;
      }
      if (!location) {
        location = cell;
        continue;
      }
      if (!notes) notes = cell;
    }

    if (!jobDate && !title && !location) {
      if (lastJob) lastJob.assignments.push(...assignments);
      continue;
    }

    const job = emptyDraft({
      title,
      job_date: jobDate,
      time_range: timeRange,
      package_code: packageCode,
      location,
      maps_url: mapsUrl,
      total_price: money[0] ?? null,
      deposit: money[1] ?? null,
      other_expenses: money[2] ?? null,
      notes,
      assignments,
    });
    jobs.push(job);
    lastJob = job;
  }
  return jobs;
}

/** Bóc bảng CSV/TSV bằng luật tiêu đề cột; dự phòng khi Gemini không khả dụng hoặc thất bại. */
export function parseSheetHeuristic(text: string): ImportJobDraft[] {
  const rows = parseDelimitedRows(text);
  if (rows.length === 0) return [];

  let headerIdx = -1;
  let colMap: Partial<Record<HeaderField, number>> = {};
  const scanLimit = Math.min(3, rows.length);
  for (let i = 0; i < scanLimit; i += 1) {
    const map: Partial<Record<HeaderField, number>> = {};
    let hits = 0;
    rows[i].forEach((cell, idx) => {
      const f = detectHeaderField(cell);
      if (f && map[f] === undefined) {
        map[f] = idx;
        hits += 1;
      }
    });
    const hasAnchor = (["job_date", "title", "location", "worker_name", "crew"] as HeaderField[]).some(
      (k) => map[k] !== undefined
    );
    if (hits >= 2 && hasAnchor) {
      headerIdx = i;
      colMap = map;
      break;
    }
  }

  const dataRows = headerIdx >= 0 ? rows.slice(headerIdx + 1) : rows;
  if (dataRows.length === 0) return [];
  return headerIdx >= 0 ? parseWithHeader(dataRows, colMap) : parseWithoutHeader(dataRows);
}

/* ------------------------------------------------------------------ */
/* Chuẩn hoá output Gemini                                             */
/* ------------------------------------------------------------------ */

function asStr(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  return s ? s : null;
}

function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
}

/** Ép JSON Gemini trả về thành đúng cấu trúc ImportJobDraft (chưa kiểm tra/điền giá). */
export function coerceImportJob(raw: unknown): ImportJobDraft {
  const obj = asObj(raw);
  const rawAssignments = Array.isArray(obj.assignments) ? obj.assignments : [];
  const assignments: ImportAssignmentDraft[] = rawAssignments.map((item) => {
    const a = asObj(item);
    const qty = parseMoneyLoose(a.quantity);
    return {
      worker_name: asStr(a.worker_name ?? a.name) ?? "",
      worker_email: asStr(a.worker_email ?? a.email)?.toLowerCase() ?? null,
      role: asStr(a.role),
      quantity: qty != null && qty > 0 ? Math.max(1, Math.round(qty)) : 1,
      unit_price: parseMoneyLoose(a.unit_price ?? a.wage),
      notes: asStr(a.notes),
    };
  });
  return emptyDraft({
    title: asStr(obj.title ?? obj.name) ?? "",
    job_date: asStr(obj.job_date ?? obj.date) ?? "",
    end_date: asStr(obj.end_date),
    time_range: asStr(obj.time_range ?? obj.time),
    area_code: asStr(obj.area_code),
    package_code: asStr(obj.package_code ?? obj.package),
    location: asStr(obj.location ?? obj.address) ?? "",
    maps_url: asStr(obj.maps_url),
    total_price: parseMoneyLoose(obj.total_price),
    deposit: parseMoneyLoose(obj.deposit),
    other_expenses: parseMoneyLoose(obj.other_expenses),
    status: asStr(obj.status),
    notes: asStr(obj.notes),
    assignments,
  });
}

/* ------------------------------------------------------------------ */
/* Kiểm tra + điền giá/đơn giá theo bảng giá & danh bạ                 */
/* ------------------------------------------------------------------ */

export interface ImportEnrichContext {
  crew: CrewMember[];
  prices: PriceItem[];
}

export interface FinalizeImportResult {
  jobs: ImportJobDraft[];
  skipped: string[];
}

const MAX_IMPORT_JOBS = 80;

function findPackageDraft(prices: PriceItem[], code: string): PriceItem | null {
  const cn = normalizeVi(code);
  return (
    prices.find((p) => p.category === "package" && p.code && normalizeVi(p.code) === cn) ??
    prices.find((p) => p.category === "package" && normalizeVi(p.name).includes(cn)) ??
    null
  );
}

function normalizePackageCode(raw: string | null, prices: PriceItem[]): { code: string | null; pkg: PriceItem | null } {
  if (!raw) return { code: null, pkg: null };
  const trimmed = raw.trim();
  if (!trimmed) return { code: null, pkg: null };
  // "THỎA THUẬN", "Job lẻ", "không theo gói"… → job nhận lẻ, không áp định mức gói.
  if (isNegotiatedPackage(trimmed)) return { code: null, pkg: null };
  let candidate = trimmed;
  const gc = /^gc[\s_-]*0?([1-4])$/i.exec(trimmed) ?? /^(?:goi[\s_-]*)?([1-4])$/i.exec(normalizeVi(trimmed));
  if (gc) candidate = `GC-0${gc[1]}`;
  const pkg = findPackageDraft(prices, candidate) ?? findPackageDraft(prices, trimmed);
  if (!pkg) {
    // Chỉ giữ lại mã dạng GC-0x; chuỗi khác coi như job thỏa thuận.
    return /^gc[\s_-]*0?[1-4]$/i.test(candidate) ? { code: candidate.toUpperCase(), pkg: null } : { code: null, pkg: null };
  }
  return { code: pkg.code ?? candidate.toUpperCase(), pkg };
}

function matchCrew(crew: CrewMember[], name: string | null, email: string | null): CrewMember | null {
  if (email) {
    const e = email.toLowerCase();
    const byEmail = crew.find((c) => c.email && c.email.toLowerCase() === e);
    if (byEmail) return byEmail;
  }
  if (name) {
    const n = normalizeVi(name);
    if (n) {
      const exact = crew.find((c) => normalizeVi(c.full_name) === n);
      if (exact) return exact;
      if (n.length >= 3) {
        const partial = crew.find((c) => {
          const cn = normalizeVi(c.full_name);
          if (cn.length < 3) return false;
          return cn.includes(n) || n.includes(cn);
        });
        if (partial) return partial;
      }
    }
  }
  return null;
}

function packageNormOther(pkg: PriceItem): number {
  return toNumber(pkg.gift_cost) + toNumber(pkg.gas_cost) + toNumber(pkg.food_cost);
}

export function finalizeImportDrafts(drafts: ImportJobDraft[], ctx: ImportEnrichContext): FinalizeImportResult {
  const out: ImportJobDraft[] = [];
  const skipped: string[] = [];
  const byKey = new Map<string, ImportJobDraft>();

  for (const draft of drafts) {
    const warnings: string[] = [...(draft.warnings ?? [])];
    const autoFilled: string[] = [...(draft.auto_filled ?? [])];

    const rawTitle = (draft.title ?? "").trim();
    const jobDate = parseLooseDate(draft.job_date);
    if (!jobDate) {
      skipped.push(`${rawTitle || "(dòng không tên)"}: không đọc được ngày job`);
      continue;
    }
    const title = rawTitle || `Job import #${out.length + 1}`;
    if (!rawTitle) warnings.push("Thiếu tên job — tạm đặt tên tự động, bạn nên chỉnh lại sau.");

    let endDate = parseLooseDate(draft.end_date);
    if (endDate) {
      if (endDate < jobDate) {
        warnings.push("Ngày kết thúc nhỏ hơn ngày bắt đầu — đã bỏ qua ngày kết thúc.");
        endDate = null;
      } else if (endDate === jobDate) {
        endDate = null;
      }
    }

    const location = (draft.location ?? "").trim();
    if (!location) warnings.push("Thiếu địa điểm — job vẫn được lưu nhưng chưa có địa chỉ để dẫn đường.");

    const { code: packageCode, pkg } = normalizePackageCode(draft.package_code, ctx.prices);
    let totalPrice = draft.total_price != null ? Math.round(draft.total_price) : null;
    let otherExpenses = draft.other_expenses != null ? Math.round(draft.other_expenses) : null;
    const deposit = draft.deposit != null ? Math.round(draft.deposit) : null;

    if (pkg) {
      if (totalPrice == null && pkg.price > 0) {
        totalPrice = pkg.price;
        autoFilled.push(`Giá job theo gói ${pkg.code}: ${formatMoney(pkg.price)}`);
      }
      if (otherExpenses == null) {
        const normOther = packageNormOther(pkg);
        if (normOther > 0) {
          otherExpenses = normOther;
          autoFilled.push(`Chi phí khác theo định mức gói ${pkg.code}: ${formatMoney(normOther)}`);
        }
      }
    }

    const assignments: ImportAssignmentDraft[] = [];
    for (const a of draft.assignments ?? []) {
      const nameIn = (a.worker_name ?? "").trim();
      const emailIn = (a.worker_email ?? "").trim().toLowerCase() || null;
      if (!nameIn && !emailIn) continue;
      const crew = matchCrew(ctx.crew, nameIn || null, emailIn);
      const worker_name = nameIn || crew?.full_name || (emailIn ? emailIn.split("@")[0] : "AE");
      const worker_email = emailIn ?? (crew?.email ? crew.email.toLowerCase() : null);
      const role = (a.role ?? "").trim() || crew?.main_role || null;
      const quantity = a.quantity && a.quantity > 0 ? Math.max(1, Math.round(a.quantity)) : 1;
      let unitPrice = a.unit_price != null ? Math.round(a.unit_price) : null;

      if (unitPrice == null && role) {
        const svc = matchServicePrice(ctx.prices, role);
        if (svc) {
          unitPrice = svc.price;
          autoFilled.push(`Đơn giá ${worker_name} (${role}) theo bảng giá dịch vụ: ${formatMoney(svc.price)}`);
        }
      }
      assignments.push({
        worker_name,
        worker_email,
        role,
        quantity,
        unit_price: unitPrice,
        notes: (a.notes ?? "").trim() || null,
        warning: a.warning ?? null,
      });
    }

    if (pkg && pkg.crew_cost > 0) {
      const unpriced = assignments.filter((a) => a.unit_price == null);
      if (unpriced.length > 0) {
        const totalQty = assignments.reduce((sum, a) => sum + a.quantity, 0);
        const perUnit = Math.round(pkg.crew_cost / Math.max(1, totalQty));
        for (const a of unpriced) a.unit_price = perUnit;
        autoFilled.push(
          `Chia định mức công AE gói ${pkg.code} (${formatMoney(pkg.crew_cost)}) cho ${totalQty} người: ${formatMoney(perUnit)}/người`
        );
      }
    }

    for (const a of assignments) {
      if (a.unit_price == null) {
        a.unit_price = 0;
        a.warning = a.warning ?? `Chưa có đơn giá công cho ${a.worker_name} — tạm để 0đ, bạn chỉnh lại sau nếu cần.`;
      }
    }

    const mapsRaw = (draft.maps_url ?? "").trim();
    const merged: ImportJobDraft = {
      title,
      job_date: jobDate,
      end_date: endDate,
      time_range: (draft.time_range ?? "").trim() || null,
      area_code: (draft.area_code ?? "").trim() || null,
      package_code: packageCode,
      location,
      maps_url: /^https?:\/\//i.test(mapsRaw) ? mapsRaw : null,
      total_price: totalPrice,
      deposit,
      other_expenses: otherExpenses,
      status: (draft.status ?? "").trim() || null,
      notes: (draft.notes ?? "").trim() || null,
      assignments,
      warnings,
      auto_filled: autoFilled,
    };

    const key = `${merged.job_date}|${normalizeVi(merged.title)}|${normalizeVi(merged.location)}`;
    const existing = byKey.get(key);
    if (existing) {
      for (const a of merged.assignments) {
        const dup = existing.assignments.some(
          (x) =>
            (x.worker_email && a.worker_email && x.worker_email === a.worker_email) ||
            (normalizeVi(x.worker_name) === normalizeVi(a.worker_name) && (x.role ?? "") === (a.role ?? ""))
        );
        if (!dup) existing.assignments.push(a);
      }
      for (const w of merged.warnings) if (!existing.warnings.includes(w)) existing.warnings.push(w);
      for (const f of merged.auto_filled) if (!existing.auto_filled.includes(f)) existing.auto_filled.push(f);
      existing.total_price = existing.total_price ?? merged.total_price;
      existing.deposit = existing.deposit ?? merged.deposit;
      existing.other_expenses = existing.other_expenses ?? merged.other_expenses;
      existing.notes = existing.notes ?? merged.notes;
      existing.time_range = existing.time_range ?? merged.time_range;
      continue;
    }

    if (out.length >= MAX_IMPORT_JOBS) {
      skipped.push(`${title}: vượt giới hạn ${MAX_IMPORT_JOBS} job mỗi lần import`);
      continue;
    }
    byKey.set(key, merged);
    out.push(merged);
  }

  return { jobs: out, skipped };
}
