import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { GOOGLE_SHEETS_SCOPE, getValidAccessToken, type GoogleCalendarConnection } from "@/lib/googleCalendar";
import { normalizePhone } from "@/lib/utils";

const SHEETS_API = "https://sheets.googleapis.com/v4/spreadsheets";
const CREW_HEADERS = ["crew_id", "Họ và tên", "Số điện thoại", "Vai trò chính", "Email", "Ghi chú"];

export class GoogleSheetsError extends Error {
  code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "GoogleSheetsError";
    this.code = code;
  }
}

interface SheetsContext {
  admin: SupabaseClient;
  userId: string;
  connection: GoogleCalendarConnection;
  accessToken: string;
  spreadsheetId: string | null;
  tabName: string | null;
}

interface ConfiguredSheetsContext extends SheetsContext {
  spreadsheetId: string;
  tabName: string;
}

interface SheetGrid {
  values: unknown[][];
  columns: Map<string, number>;
  sheetNumericId: number;
}

interface SheetCrewRow {
  id: string;
  full_name: string;
  phone: string | null;
  phone_normalized: string | null;
  main_role: string | null;
  main_roles: string[];
  email: string | null;
  notes: string | null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : value == null ? "" : String(value).trim();
}

function sheetRange(tabName: string, range: string): string {
  return `'${tabName.replace(/'/g, "''")}'!${range}`;
}

function columnName(index: number): string {
  let n = index + 1;
  let name = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    name = String.fromCharCode(65 + rem) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

function spreadsheetIdFromInput(raw: string): string {
  const value = raw.trim();
  const match = /\/spreadsheets\/d\/([A-Za-z0-9_-]+)/.exec(value);
  const id = match?.[1] ?? value;
  if (!/^[A-Za-z0-9_-]{5,}$/.test(id)) {
    throw new GoogleSheetsError("INVALID_SPREADSHEET_ID", "Link hoặc ID Google Sheet không hợp lệ.");
  }
  return id;
}

async function googleRequest<T>(accessToken: string, url: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...((init.headers as Record<string, string> | undefined) ?? {}),
    },
    cache: "no-store",
  });
  const raw = await response.text();
  let data: unknown = null;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    const message =
      data && typeof data === "object" && "error" in data
        ? text((data.error as Record<string, unknown>)?.message) || text(data.error)
        : raw || `HTTP ${response.status}`;
    throw new GoogleSheetsError("GOOGLE_SHEETS_API", `Google Sheets trả lỗi: ${message}`);
  }
  return data as T;
}

async function getContext(userId: string, allowUnconfigured = false): Promise<SheetsContext | null> {
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("google_calendar_connections")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(`Không đọc được kết nối Google: ${error.message}`);
  if (!data) {
    if (allowUnconfigured) return null;
    throw new GoogleSheetsError("GOOGLE_NOT_CONNECTED", "Chưa kết nối Google. Hãy kết nối Google để đồng bộ Sheet.");
  }
  const connection = data as GoogleCalendarConnection;
  if (!(connection.granted_scopes ?? "").split(/\s+/).includes(GOOGLE_SHEETS_SCOPE)) {
    throw new GoogleSheetsError(
      "SHEETS_SCOPE_REQUIRED",
      "Tài khoản Google hiện chưa cấp quyền truy cập Sheets. Hãy kết nối lại Google để cấp quyền Sheets."
    );
  }
  if ((!connection.sheet_id || !connection.sheet_tab_name) && !allowUnconfigured) {
    throw new GoogleSheetsError("SHEET_NOT_CONFIGURED", "Chưa kết nối Google Sheet cho danh bạ AE.");
  }
  const accessToken = await getValidAccessToken(admin, connection);
  return {
    admin,
    userId,
    connection,
    accessToken,
    spreadsheetId: connection.sheet_id,
    tabName: connection.sheet_tab_name,
  };
}

function requireSheet(context: SheetsContext): asserts context is ConfiguredSheetsContext {
  if (!context.spreadsheetId || !context.tabName) {
    throw new GoogleSheetsError("SHEET_NOT_CONFIGURED", "Chưa kết nối Google Sheet cho danh bạ AE.");
  }
}

async function getSheetGrid(context: SheetsContext): Promise<SheetGrid> {
  requireSheet(context);
  const [valuesResult, metadata] = await Promise.all([
    googleRequest<{ values?: unknown[][] }>(
      context.accessToken,
      `${SHEETS_API}/${encodeURIComponent(context.spreadsheetId)}/values/${encodeURIComponent(sheetRange(context.tabName, "A1:ZZ"))}`
    ),
    googleRequest<{ sheets?: Array<{ properties?: { sheetId?: number; title?: string } }> }>(
      context.accessToken,
      `${SHEETS_API}/${encodeURIComponent(context.spreadsheetId)}?fields=sheets.properties(sheetId,title)`
    ),
  ]);
  const values = valuesResult.values ?? [];
  const headers = (values[0] ?? []).map((item) => text(item).toLocaleLowerCase("vi"));
  const columns = new Map<string, number>();
  for (const header of CREW_HEADERS) {
    const index = headers.indexOf(header.toLocaleLowerCase("vi"));
    if (index < 0) throw new GoogleSheetsError("SHEET_HEADER_MISMATCH", `Google Sheet thiếu cột "${header}".`);
    columns.set(header, index);
  }
  const sheet = (metadata.sheets ?? []).find((item) => item.properties?.title === context.tabName);
  if (typeof sheet?.properties?.sheetId !== "number") {
    throw new GoogleSheetsError("SHEET_TAB_NOT_FOUND", `Không tìm thấy tab "${context.tabName}" trong Google Sheet.`);
  }
  return { values, columns, sheetNumericId: sheet.properties.sheetId };
}

function valuesForCrew(member: SheetCrewRow): string[] {
  return [
    member.id,
    member.full_name,
    member.phone ?? "",
    (member.main_roles.length ? member.main_roles : member.main_role ? [member.main_role] : []).join(", "),
    member.email ?? "",
    member.notes ?? "",
  ];
}

function rowValues(member: SheetCrewRow, grid: SheetGrid): unknown[] {
  const width = Math.max(...grid.columns.values()) + 1;
  const values: unknown[] = Array.from({ length: width }, () => "");
  const crewValues = valuesForCrew(member);
  CREW_HEADERS.forEach((header, index) => {
    const column = grid.columns.get(header);
    if (column !== undefined) values[column] = crewValues[index];
  });
  return values;
}

function findCrewRow(grid: SheetGrid, id: string, phoneNormalized: string | null): number {
  const idColumn = grid.columns.get("crew_id") as number;
  const phoneColumn = grid.columns.get("Số điện thoại") as number;
  const idRow = grid.values.findIndex((row, index) => index > 0 && text(row[idColumn]) === id);
  if (idRow > 0) return idRow;
  if (!phoneNormalized) return -1;
  return grid.values.findIndex((row, index) => index > 0 && normalizePhone(row[phoneColumn]) === phoneNormalized);
}

async function writeCrewRow(context: ConfiguredSheetsContext, grid: SheetGrid, member: SheetCrewRow): Promise<void> {
  const existingRow = findCrewRow(grid, member.id, member.phone_normalized);
  const rowValuesForWrite = rowValues(member, grid);
  if (existingRow > 0) {
    const data = CREW_HEADERS.map((header) => {
      const column = grid.columns.get(header) as number;
      return {
        range: sheetRange(context.tabName, `${columnName(column)}${existingRow + 1}`),
        values: [[rowValuesForWrite[column]]],
      };
    });
    await googleRequest(
      context.accessToken,
      `${SHEETS_API}/${encodeURIComponent(context.spreadsheetId)}/values:batchUpdate`,
      { method: "POST", body: JSON.stringify({ valueInputOption: "RAW", data }) }
    );
  } else {
    await googleRequest(
      context.accessToken,
      `${SHEETS_API}/${encodeURIComponent(context.spreadsheetId)}/values/${encodeURIComponent(sheetRange(context.tabName, "A:F"))}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
      { method: "POST", body: JSON.stringify({ values: [rowValuesForWrite] }) }
    );
  }
}

async function deleteSheetRows(context: ConfiguredSheetsContext, sheetId: number, rowIndexes: number[]): Promise<void> {
  if (rowIndexes.length === 0) return;
  await googleRequest(
    context.accessToken,
    `${SHEETS_API}/${encodeURIComponent(context.spreadsheetId)}:batchUpdate`,
    {
      method: "POST",
      body: JSON.stringify({
        requests: rowIndexes
          .sort((a, b) => b - a)
          .map((index) => ({
            deleteDimension: {
              range: { sheetId, dimension: "ROWS", startIndex: index, endIndex: index + 1 },
            },
          })),
      }),
    }
  );
}

async function saveCrewLink(context: ConfiguredSheetsContext, crewId: string): Promise<void> {
  const { error } = await context.admin.from("google_sheet_crew_links").upsert(
    { user_id: context.userId, spreadsheet_id: context.spreadsheetId, crew_id: crewId, updated_at: new Date().toISOString() },
    { onConflict: "user_id,spreadsheet_id,crew_id" }
  );
  if (error) throw new Error(`Không lưu được liên kết AE với Sheet: ${error.message}`);
}

function mapCrewRow(row: Record<string, unknown>): SheetCrewRow {
  const roles = Array.isArray(row.main_roles) ? row.main_roles.map(text).filter(Boolean) : [];
  const mainRole = text(row.main_role) || roles[0] || "";
  return {
    id: text(row.id),
    full_name: text(row.full_name),
    phone: text(row.phone) || null,
    phone_normalized: text(row.phone_normalized) || normalizePhone(row.phone),
    main_role: mainRole || null,
    main_roles: roles.length ? roles : mainRole ? [mainRole] : [],
    email: text(row.email) || null,
    notes: text(row.notes) || null,
  };
}

export async function saveGoogleSheetSettings(userId: string, rawId: string, rawTabName: string): Promise<void> {
  const context = await getContext(userId, true);
  if (!context) throw new GoogleSheetsError("GOOGLE_NOT_CONNECTED", "Hãy kết nối Google trước khi chọn Sheet.");
  const spreadsheetId = spreadsheetIdFromInput(rawId);
  const tabName = rawTabName.trim() || "Sheet1";
  const candidate = { ...context, spreadsheetId, tabName };
  await getSheetGrid(candidate);
  const { error } = await context.admin
    .from("google_calendar_connections")
    .update({ sheet_id: spreadsheetId, sheet_tab_name: tabName })
    .eq("user_id", userId);
  if (error) throw new Error(`Không lưu được cài đặt Google Sheet: ${error.message}`);
}

export async function createGoogleCrewSheet(userId: string): Promise<{ spreadsheetId: string; url: string; tabName: string }> {
  const context = await getContext(userId, true);
  if (!context) throw new GoogleSheetsError("GOOGLE_NOT_CONNECTED", "Hãy kết nối Google trước khi tạo Sheet.");
  const tabName = "Danh sách AE";
  const created = await googleRequest<{
    spreadsheetId?: string;
    spreadsheetUrl?: string;
  }>(context.accessToken, SHEETS_API, {
    method: "POST",
    body: JSON.stringify({
      properties: { title: "CrewSync - Danh bạ AE" },
      sheets: [{ properties: { title: tabName } }],
    }),
  });
  const spreadsheetId = text(created.spreadsheetId);
  if (!spreadsheetId) throw new GoogleSheetsError("SHEET_CREATE_FAILED", "Google không trả mã Google Sheet vừa tạo.");
  await googleRequest(
    context.accessToken,
    `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(sheetRange(tabName, "A1:F1"))}?valueInputOption=RAW`,
    { method: "PUT", body: JSON.stringify({ values: [CREW_HEADERS] }) }
  );
  const { error } = await context.admin
    .from("google_calendar_connections")
    .update({ sheet_id: spreadsheetId, sheet_tab_name: tabName })
    .eq("user_id", userId);
  if (error) throw new Error(`Đã tạo Sheet nhưng không lưu được liên kết: ${error.message}`);

  const { data, error: crewError } = await context.admin
    .from("crew_directory")
    .select("id,full_name,phone,phone_normalized,main_role,main_roles,email,notes")
    .eq("owner_id", userId);
  if (crewError) throw new Error(`Đã tạo Sheet nhưng không đọc được danh bạ: ${crewError.message}`);
  const savedContext: ConfiguredSheetsContext = { ...context, spreadsheetId, tabName };
  const grid = await getSheetGrid(savedContext);
  for (const raw of (data ?? []) as Record<string, unknown>[]) {
    const member = mapCrewRow(raw);
    await writeCrewRow(savedContext, grid, member);
    await saveCrewLink(savedContext, member.id);
  }
  return { spreadsheetId, url: created.spreadsheetUrl ?? `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`, tabName };
}

export async function syncCrewMemberToGoogleSheet(userId: string, rawMember: unknown): Promise<void> {
  if (!rawMember || typeof rawMember !== "object") throw new Error("Thiếu dữ liệu AE để đồng bộ.");
  const member = mapCrewRow(rawMember as Record<string, unknown>);
  if (!member.id) throw new Error("Thiếu mã AE để đồng bộ Google Sheet.");
  const context = await getContext(userId);
  if (!context) return;
  requireSheet(context);
  const grid = await getSheetGrid(context);
  await writeCrewRow(context, grid, member);
  await saveCrewLink(context, member.id);
}

export async function deleteCrewMemberFromGoogleSheet(
  userId: string,
  crewId: string,
  phone: string | null
): Promise<void> {
  const context = await getContext(userId);
  if (!context) return;
  requireSheet(context);
  const grid = await getSheetGrid(context);
  const index = findCrewRow(grid, crewId, normalizePhone(phone));
  if (index > 0) await deleteSheetRows(context, grid.sheetNumericId, [index]);
  const { error } = await context.admin
    .from("google_sheet_crew_links")
    .delete()
    .eq("user_id", userId)
    .eq("spreadsheet_id", context.spreadsheetId)
    .eq("crew_id", crewId);
  if (error) throw new Error(`Đã xóa AE khỏi Sheet nhưng không xóa được liên kết đồng bộ: ${error.message}`);
}

export async function syncGoogleSheetToCrew(userId: string): Promise<{
  created: number;
  updated: number;
  deleted: number;
  skipped: number;
}> {
  const context = await getContext(userId);
  if (!context) throw new GoogleSheetsError("SHEET_NOT_CONFIGURED", "Chưa cấu hình Google Sheet danh bạ AE.");
  requireSheet(context);
  const grid = await getSheetGrid(context);
  const { data: existingRows, error: crewError } = await context.admin
    .from("crew_directory")
    .select("id,full_name,phone,phone_normalized,main_role,main_roles,email,notes")
    .eq("owner_id", userId);
  if (crewError) throw new Error(`Không đọc được danh bạ AE: ${crewError.message}`);
  const localRows = ((existingRows ?? []) as Record<string, unknown>[]).map(mapCrewRow);
  const localById = new Map(localRows.map((member) => [member.id, member]));
  const { data: initialLinks, error: initialLinksError } = await context.admin
    .from("google_sheet_crew_links")
    .select("crew_id")
    .eq("user_id", userId)
    .eq("spreadsheet_id", context.spreadsheetId);
  if (initialLinksError) throw new Error(`Không đọc được liên kết AE-Sheet: ${initialLinksError.message}`);
  const linkedIds = new Set(((initialLinks ?? []) as Array<{ crew_id: string }>).map((row) => row.crew_id));
  const localByPhone = new Map<string, SheetCrewRow[]>();
  for (const member of localRows) {
    if (!member.phone_normalized) continue;
    const matches = localByPhone.get(member.phone_normalized) ?? [];
    matches.push(member);
    localByPhone.set(member.phone_normalized, matches);
  }
  const columns = grid.columns;
  const idColumn = columns.get("crew_id") as number;
  const nameColumn = columns.get("Họ và tên") as number;
  const phoneColumn = columns.get("Số điện thoại") as number;
  const roleColumn = columns.get("Vai trò chính") as number;
  const emailColumn = columns.get("Email") as number;
  const notesColumn = columns.get("Ghi chú") as number;
  const idsPresent = new Set<string>();
  const idCells: Array<{ range: string; values: string[][] }> = [];
  let created = 0;
  let updated = 0;
  let skipped = 0;
  let invalidRows = false;
  let deleted = 0;
  const staleLinkedRowIndexes: number[] = [];
  const staleLinkedIds: string[] = [];
  const sheetIdsSeen = new Set<string>();
  const sheetPhonesSeen = new Set<string>();

  for (let index = 1; index < grid.values.length; index += 1) {
    const row = grid.values[index] ?? [];
    const id = text(row[idColumn]);
    const fullName = text(row[nameColumn]);
    const phone = text(row[phoneColumn]);
    const normalizedPhone = normalizePhone(phone);
    const roleNames = text(row[roleColumn]).split(/[,;\n]/).map((item) => item.trim()).filter(Boolean);
    const email = text(row[emailColumn]).toLowerCase() || null;
    const notes = text(row[notesColumn]) || null;
    if (!id && !fullName && !phone && !email && !text(row[roleColumn]) && !notes) continue;
    if (!fullName || !normalizedPhone) {
      skipped += 1;
      invalidRows = true;
      continue;
    }
    if (id && !localById.has(id) && linkedIds.has(id)) {
      staleLinkedRowIndexes.push(index);
      staleLinkedIds.push(id);
      sheetIdsSeen.add(id);
      sheetPhonesSeen.add(normalizedPhone);
      continue;
    }
    if ((id && sheetIdsSeen.has(id)) || sheetPhonesSeen.has(normalizedPhone)) {
      skipped += 1;
      invalidRows = true;
      continue;
    }
    if (id) sheetIdsSeen.add(id);
    sheetPhonesSeen.add(normalizedPhone);

    let existing = id ? localById.get(id) ?? null : null;
    if (!existing) {
      const matches = localByPhone.get(normalizedPhone) ?? [];
      if (matches.length > 1) {
        skipped += 1;
        invalidRows = true;
        continue;
      }
      existing = matches[0] ?? null;
    }
    if (roleNames.length > 0) {
      const { error: rolesError } = await context.admin
        .from("crew_roles")
        .upsert(roleNames.map((role) => ({ user_id: userId, role })), { onConflict: "user_id,role" });
      if (rolesError) throw new Error(`Không lưu được vai trò "${roleNames[0]}" từ Sheet: ${rolesError.message}`);
    }
    const values = {
      owner_id: userId,
      full_name: fullName,
      phone,
      email,
      main_role: roleNames[0] ?? null,
      main_roles: roleNames,
      notes,
    };
    let crewId = existing?.id ?? "";
    if (existing) {
      const { error } = await context.admin.from("crew_directory").update(values).eq("id", existing.id).eq("owner_id", userId);
      if (error) throw new Error(`Không cập nhật được ${fullName} từ Sheet: ${error.message}`);
      updated += 1;
    } else {
      const { data, error } = await context.admin.from("crew_directory").insert(values).select("id").single();
      if (error) throw new Error(`Không thêm được ${fullName} từ Sheet: ${error.message}`);
      crewId = String(data.id);
      created += 1;
    }
    idsPresent.add(crewId);
    if (id !== crewId) {
      idCells.push({ range: sheetRange(context.tabName, `${columnName(idColumn)}${index + 1}`), values: [[crewId]] });
    }
    const { error: linkError } = await context.admin.from("google_sheet_crew_links").upsert(
      { user_id: userId, spreadsheet_id: context.spreadsheetId, crew_id: crewId, updated_at: new Date().toISOString() },
      { onConflict: "user_id,spreadsheet_id,crew_id" }
    );
    if (linkError) throw new Error(`Không lưu được liên kết AE-Sheet: ${linkError.message}`);
  }

  if (idCells.length > 0) {
    await googleRequest(
      context.accessToken,
      `${SHEETS_API}/${encodeURIComponent(context.spreadsheetId)}/values:batchUpdate`,
      { method: "POST", body: JSON.stringify({ valueInputOption: "RAW", data: idCells }) }
    );
  }

  if (staleLinkedRowIndexes.length > 0) {
    await deleteSheetRows(context, grid.sheetNumericId, staleLinkedRowIndexes);
    const { error: staleLinksError } = await context.admin
      .from("google_sheet_crew_links")
      .delete()
      .eq("user_id", userId)
      .eq("spreadsheet_id", context.spreadsheetId)
      .in("crew_id", staleLinkedIds);
    if (staleLinksError) throw new Error(`Đã xóa dòng AE khỏi Google Sheet nhưng không xóa được liên kết: ${staleLinksError.message}`);
    deleted += staleLinkedRowIndexes.length;
  }

  if (!invalidRows) {
    const { data: linkedRows, error: linksError } = await context.admin
      .from("google_sheet_crew_links")
      .select("crew_id")
      .eq("user_id", userId)
      .eq("spreadsheet_id", context.spreadsheetId);
    if (linksError) throw new Error(`Không đọc được liên kết AE-Sheet: ${linksError.message}`);
    const removedIds = ((linkedRows ?? []) as Array<{ crew_id: string }>)
      .map((row) => row.crew_id)
      .filter((crewId) => !idsPresent.has(crewId));
    for (const crewId of removedIds) {
      const { error: deleteError } = await context.admin
        .from("crew_directory")
        .delete()
        .eq("id", crewId)
        .eq("owner_id", userId);
      if (deleteError) throw new Error(`Không xóa được AE ${crewId} theo Sheet: ${deleteError.message}`);
      const { error: linkDeleteError } = await context.admin
        .from("google_sheet_crew_links")
        .delete()
        .eq("user_id", userId)
        .eq("spreadsheet_id", context.spreadsheetId)
        .eq("crew_id", crewId);
      if (linkDeleteError) throw new Error(`Đã xóa AE khỏi CrewSync nhưng không xóa được liên kết: ${linkDeleteError.message}`);
      deleted += 1;
    }
  }
  return { created, updated, deleted, skipped };
}
