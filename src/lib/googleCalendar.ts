import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseAdmin, isSupabaseAdminConfigured } from "./supabaseAdmin";
import { createUserScopedClient } from "./server-auth";
import { mapAssignmentRow, mapJobRow } from "./db";
import { resolveAreaCode } from "./areaCodes";
import type { Assignment, Job, JobWithAssignments } from "./types";
import {
  PACKAGE_NEGOTIATED,
  asText,
  buildMapsUrl,
  errorMessage,
  formatDateVN,
  formatMoney,
  parseMoneyFromText,
  isNegotiatedPackage,
  normalizePhone,
  normalizeVi,
} from "./utils";

export const GOOGLE_TIMEZONE = "Asia/Ho_Chi_Minh";
export const DEFAULT_SYNC_PREFIXES = ["[SN]", "[SG]", "[ĐN]", "[NT]", "[JOB]"];
export const GOOGLE_SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets";
export const OAUTH_SCOPES = `https://www.googleapis.com/auth/calendar openid email ${GOOGLE_SHEETS_SCOPE}`;

const GOOGLE_CALENDAR_API = "https://www.googleapis.com/calendar/v3";
const GOOGLE_OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v3/userinfo";
const STATE_TTL_MS = 10 * 60 * 1000;
const TOKEN_SKEW_MS = 2 * 60 * 1000;
const JOB_TABLE = "jobs";

export type SyncMode = "dedicated" | "prefix_filter" | "all";

export class GoogleCalendarConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GoogleCalendarConfigError";
  }
}

export class GoogleApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "GoogleApiError";
    this.status = status;
  }
}

/* ------------------------------------------------------------------ */
/* Config & OAuth state                                                */
/* ------------------------------------------------------------------ */

function isRealValue(value: string | undefined): boolean {
  if (!value) return false;
  const v = value.trim();
  return Boolean(v) && !v.startsWith("PASTE_") && !v.includes("YOUR_");
}

export function isGoogleCalendarConfigured(): boolean {
  return (
    isRealValue(process.env.GOOGLE_CLIENT_ID) &&
    isRealValue(process.env.GOOGLE_CLIENT_SECRET) &&
    isRealValue(process.env.GOOGLE_CALENDAR_WEBHOOK_SECRET)
  );
}

export function getWebhookSecret(): string {
  const secret = (process.env.GOOGLE_CALENDAR_WEBHOOK_SECRET ?? "").trim();
  if (!isRealValue(secret)) {
    throw new GoogleCalendarConfigError(
      "Chưa cấu hình GOOGLE_CALENDAR_WEBHOOK_SECRET. Hãy thêm biến môi trường này rồi khởi động lại ứng dụng."
    );
  }
  return secret;
}

export function getGoogleOAuthConfig(requestOrigin?: string) {
  const clientId = (process.env.GOOGLE_CLIENT_ID ?? "").trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET ?? "").trim();
  if (!isRealValue(clientId) || !isRealValue(clientSecret)) {
    throw new GoogleCalendarConfigError(
      "Chưa cấu hình GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET. Hãy thêm vào biến môi trường rồi khởi động lại ứng dụng."
    );
  }
  const envRedirect = (process.env.GOOGLE_REDIRECT_URI ?? "").trim();
  const redirectUri =
    isRealValue(envRedirect) || envRedirect.startsWith("http")
      ? envRedirect
      : `${(requestOrigin ?? "").replace(/\/$/, "")}/api/google-calendar/callback`;
  if (!redirectUri || !/^https?:\/\//i.test(redirectUri)) {
    throw new GoogleCalendarConfigError(
      "Thiếu GOOGLE_REDIRECT_URI (hoặc không xác định được domain công khai của ứng dụng)."
    );
  }
  return { clientId, clientSecret, redirectUri };
}

function signHmac(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

export function createOAuthState(userId: string): string {
  const secret = getWebhookSecret();
  const payload = Buffer.from(
    JSON.stringify({ uid: userId, exp: Date.now() + STATE_TTL_MS, nonce: randomBytes(8).toString("hex") })
  ).toString("base64url");
  return `${payload}.${signHmac(payload, secret)}`;
}

export function verifyOAuthState(state: string): { userId: string } | null {
  try {
    const secret = getWebhookSecret();
    const [payload, signature] = state.split(".");
    if (!payload || !signature) return null;
    const expected = signHmac(payload, secret);
    const a = Buffer.from(signature);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      uid?: unknown;
      exp?: unknown;
    };
    if (typeof parsed.uid !== "string" || typeof parsed.exp !== "number") return null;
    if (parsed.exp < Date.now()) return null;
    return { userId: parsed.uid };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Public base URL helper                                              */
/* ------------------------------------------------------------------ */

export function normalizePublicBaseUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return null;
    const host = url.hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1" || host === "0.0.0.0" || host.endsWith(".local")) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function getPublicBaseUrlFromRequest(request: Request): string | null {
  const fromEnv = getPublicBaseUrlFromEnv();
  if (fromEnv) return fromEnv;
  try {
    const reqUrl = new URL(request.url);
    const proto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || reqUrl.protocol.replace(":", "");
    const host = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || request.headers.get("host") || reqUrl.host;
    return normalizePublicBaseUrl(`${proto}://${host}`);
  } catch {
    return null;
  }
}

export function getPublicBaseUrlFromEnv(): string | null {
  const candidates = [
    process.env.GOOGLE_CALENDAR_WEBHOOK_URL,
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.APP_URL,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "",
  ];
  for (const c of candidates) {
    const normalized = normalizePublicBaseUrl(c);
    if (normalized) return normalized;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* HTTP helpers                                                        */
/* ------------------------------------------------------------------ */

async function googleJson<T>(accessToken: string, url: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    ...(init.body ? { "Content-Type": "application/json" } : {}),
    ...((init.headers as Record<string, string> | undefined) ?? {}),
  };
  const res = await fetch(url, { ...init, headers, cache: "no-store" });
  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }
  if (!res.ok) {
    let message = text || `HTTP ${res.status}`;
    if (parsed && typeof parsed === "object") {
      const errObj = parsed as { error?: { message?: string } | string; error_description?: string };
      if (typeof errObj.error === "object" && errObj.error?.message) message = errObj.error.message;
      else if (typeof errObj.error === "string") message = errObj.error_description || errObj.error;
    }
    throw new GoogleApiError(res.status, message);
  }
  return (parsed ?? null) as T;
}

/* ------------------------------------------------------------------ */
/* Connection rows                                                     */
/* ------------------------------------------------------------------ */

export interface GoogleCalendarConnection {
  user_id: string;
  google_email: string | null;
  calendar_id: string | null;
  calendar_name: string | null;
  sync_mode: SyncMode;
  sync_prefixes: string[];
  sync_assigned_jobs: boolean;
  granted_scopes: string | null;
  sheet_id: string | null;
  sheet_tab_name: string | null;
  access_token: string | null;
  refresh_token: string | null;
  token_expires_at: string | null;
  sync_token: string | null;
  channel_id: string | null;
  channel_resource_id: string | null;
  channel_expiration: string | null;
  last_synced_at: string | null;
  last_error: string | null;
}

export interface EventLinkRow {
  user_id: string;
  entity_type: "job" | "assignment" | string;
  entity_id: string;
  calendar_id: string;
  google_event_id: string;
  last_etag: string | null;
  last_synced_at: string | null;
}

function normalizeSyncMode(raw: unknown): SyncMode {
  const v = String(raw ?? "").trim();
  if (v === "dedicated" || v === "prefix_filter" || v === "all") return v;
  return "prefix_filter";
}

export function normalizePrefixes(raw: unknown): string[] {
  let arr: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return DEFAULT_SYNC_PREFIXES;
    if (trimmed.startsWith("[")) {
      try {
        arr = JSON.parse(trimmed);
      } catch {
        arr = trimmed.split(",");
      }
    } else if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
      // Postgres array literal: {"[SN]","[SG]"} hoặc {[SN],[SG]}
      arr = trimmed
        .slice(1, -1)
        .split(",")
        .map((x) => x.trim().replace(/^"(.*)"$/, "$1"));
    } else {
      arr = trimmed.split(",");
    }
  }
  if (!Array.isArray(arr)) return DEFAULT_SYNC_PREFIXES;
  const list = arr
    .map((x) => String(x ?? "").trim().replace(/^"(.*)"$/, "$1").trim())
    .filter(Boolean);
  return list.length > 0 ? list : DEFAULT_SYNC_PREFIXES;
}

function mapConnectionRow(row: Record<string, unknown>): GoogleCalendarConnection {
  return {
    user_id: String(row.user_id ?? ""),
    google_email: asText(row.google_email),
    calendar_id: asText(row.calendar_id),
    calendar_name: asText(row.calendar_name),
    sync_mode: normalizeSyncMode(row.sync_mode),
    sync_prefixes: normalizePrefixes(row.sync_prefixes),
    sync_assigned_jobs: row.sync_assigned_jobs === false ? false : true,
    granted_scopes: asText(row.granted_scopes),
    sheet_id: asText(row.sheet_id),
    sheet_tab_name: asText(row.sheet_tab_name),
    access_token: asText(row.access_token),
    refresh_token: asText(row.refresh_token),
    token_expires_at: asText(row.token_expires_at),
    sync_token: asText(row.sync_token),
    channel_id: asText(row.channel_id),
    channel_resource_id: asText(row.channel_resource_id),
    channel_expiration: asText(row.channel_expiration),
    last_synced_at: asText(row.last_synced_at),
    last_error: asText(row.last_error),
  };
}

function mapLinkRow(row: Record<string, unknown>): EventLinkRow {
  return {
    user_id: String(row.user_id ?? ""),
    entity_type: String(row.entity_type ?? "job"),
    entity_id: String(row.entity_id ?? ""),
    calendar_id: String(row.calendar_id ?? ""),
    google_event_id: String(row.google_event_id ?? ""),
    last_etag: asText(row.last_etag),
    last_synced_at: asText(row.last_synced_at),
  };
}

/* ------------------------------------------------------------------ */
/* DB helpers — KHÔNG BAO GIỜ bỏ qua `error` trả về từ Supabase         */
/* ------------------------------------------------------------------ */

interface PgErrorLike {
  message: string;
  code?: string | null;
  details?: string | null;
  hint?: string | null;
}

type DbResult = { data: unknown; error: PgErrorLike | null };

export interface SyncOptions {
  /** JWT của người dùng đang đăng nhập — dùng client theo RLS cho bảng app (jobs/assignments/profiles). */
  token?: string | null;
  /** user_id để ghi lỗi vào google_calendar_connections.last_error khi không đọc được job. */
  userId?: string | null;
  /** Bỏ qua sync_token cũ, quét lại toàn bộ cửa sổ -30 ngày → +365 ngày. */
  fullSync?: boolean;
}

export interface SyncDebug {
  google_events: number;
  google_pages: number;
  used_sync_token: boolean;
  full_sync: boolean;
  sync_mode: SyncMode;
  sync_prefixes: string[];
  local_jobs: number;
  local_assignments: number;
  used_user_scoped_db: boolean;
}

export interface PushResult {
  ok: boolean;
  job_pushed: boolean;
  assignments: number;
  errors: string[];
}

function pgErrorText(error: PgErrorLike): string {
  const meta = [error.code ? `pg=${error.code}` : "", error.details ?? "", error.hint ?? ""].filter(Boolean);
  return `${error.message}${meta.length ? ` (${meta.join(" · ")})` : ""}`;
}

function logDbError(label: string, error: PgErrorLike, client: "service_role" | "user" = "service_role"): string {
  const text = `${label}: ${pgErrorText(error)}`;
  console.error(`[CrewSync GoogleCalendar] ${text} · client=${client}`);
  return text;
}

/** Ghi lỗi vào google_calendar_connections.last_error (nếu biết user) và trả text để hiện lên giao diện. */
async function recordDbError(
  admin: SupabaseClient,
  userId: string | null | undefined,
  label: string,
  error: PgErrorLike,
  client: "service_role" | "user" = "service_role"
): Promise<string> {
  const text = logDbError(label, error, client);
  if (userId) await markConnectionError(admin, userId, text);
  return text;
}

function resolveAppDb(token?: string | null): SupabaseClient | null {
  const t = (token ?? "").trim();
  if (!t) return null;
  try {
    return createUserScopedClient(t);
  } catch (e) {
    console.error(`[CrewSync GoogleCalendar] không tạo được user-scoped client: ${errorMessage(e)}`);
    return null;
  }
}

/**
 * Chạy một câu truy vấn trên bảng app (jobs/assignments/profiles).
 * `prefer="app"` → thử client theo RLS của người dùng trước (không phụ thuộc quyền service_role),
 * `prefer="admin"` → thử service_role trước (cần cho dữ liệu chéo chủ sở hữu).
 * Lỗi của lần thử đầu luôn được log; lỗi cuối cùng được trả về cho caller.
 */
async function runAppQuery(
  admin: SupabaseClient,
  appDb: SupabaseClient | null,
  label: string,
  prefer: "app" | "admin",
  build: (client: SupabaseClient) => PromiseLike<DbResult>
): Promise<DbResult> {
  const order: Array<{ client: SupabaseClient; kind: "user" | "service_role" }> =
    prefer === "app"
      ? [
          ...(appDb ? [{ client: appDb, kind: "user" as const }] : []),
          { client: admin, kind: "service_role" as const },
        ]
      : [
          { client: admin, kind: "service_role" as const },
          ...(appDb ? [{ client: appDb, kind: "user" as const }] : []),
        ];
  let last: DbResult = { data: null, error: null };
  for (const entry of order) {
    const res = await build(entry.client);
    if (!res.error) return { data: res.data ?? null, error: null };
    logDbError(label, res.error, entry.kind);
    last = { data: null, error: res.error };
  }
  return last;
}

async function loadConnection(userId: string, admin?: SupabaseClient): Promise<GoogleCalendarConnection | null> {
  const client = admin ?? getSupabaseAdmin();
  const { data, error } = await client
    .from("google_calendar_connections")
    .select("*")
    .eq("user_id", userId)
    .limit(1);
  if (error) {
    console.error(`[CrewSync GoogleCalendar] DB_CONNECTION_SELECT · user=${userId} · ${pgErrorText(error)}`);
    return null;
  }
  const row = (data ?? [])[0] as Record<string, unknown> | undefined;
  return row ? mapConnectionRow(row) : null;
}

async function markConnectionError(admin: SupabaseClient, userId: string, message: string): Promise<void> {
  const text = (message || "Lỗi đồng bộ Google Lịch").slice(0, 900);
  try {
    const { error } = await admin
      .from("google_calendar_connections")
      .update({ last_error: text })
      .eq("user_id", userId);
    if (error) console.error(`[CrewSync GoogleCalendar] DB_LAST_ERROR_UPDATE · user=${userId} · ${pgErrorText(error)}`);
  } catch (e) {
    console.error(`[CrewSync GoogleCalendar] DB_LAST_ERROR_UPDATE ngoại lệ · user=${userId} · ${errorMessage(e)}`);
  }
}

async function clearConnectionError(admin: SupabaseClient, userId: string): Promise<void> {
  try {
    const { error } = await admin
      .from("google_calendar_connections")
      .update({ last_error: null })
      .eq("user_id", userId);
    if (error) console.error(`[CrewSync GoogleCalendar] DB_LAST_ERROR_CLEAR · user=${userId} · ${pgErrorText(error)}`);
  } catch (e) {
    console.error(`[CrewSync GoogleCalendar] DB_LAST_ERROR_CLEAR ngoại lệ · user=${userId} · ${errorMessage(e)}`);
  }
}

/* ------------------------------------------------------------------ */
/* Token refresh                                                       */
/* ------------------------------------------------------------------ */

async function refreshAccessToken(
  admin: SupabaseClient,
  conn: GoogleCalendarConnection
): Promise<string> {
  if (!conn.refresh_token) {
    const msg = "Thiếu refresh_token của Google — hãy ngắt kết nối và kết nối lại Google Lịch.";
    await markConnectionError(admin, conn.user_id, msg);
    throw new Error(msg);
  }
  const { clientId, clientSecret } = getGoogleOAuthConfig();
  const res = await fetch(GOOGLE_OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: conn.refresh_token,
      grant_type: "refresh_token",
    }),
    cache: "no-store",
  });
  const text = await res.text();
  let data: Record<string, unknown> | null = null;
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    data = null;
  }
  if (!res.ok || !data || typeof data.access_token !== "string") {
    const detail =
      (data && (asText(data.error_description) || asText(data.error))) || text || `HTTP ${res.status}`;
    const msg = `Không làm mới được token Google Lịch: ${detail}`;
    await markConnectionError(admin, conn.user_id, msg);
    throw new Error(msg);
  }
  const expiresAt = new Date(Date.now() + (Number(data.expires_in) || 3600) * 1000).toISOString();
  const patch: Record<string, unknown> = {
    access_token: data.access_token,
    token_expires_at: expiresAt,
    last_error: null,
  };
  if (typeof data.refresh_token === "string" && data.refresh_token.trim()) {
    patch.refresh_token = data.refresh_token;
  }
  const { error } = await admin.from("google_calendar_connections").update(patch).eq("user_id", conn.user_id);
  if (error) {
    console.error(`[CrewSync GoogleCalendar] DB_TOKEN_UPDATE · user=${conn.user_id} · ${error.message}`);
  }
  conn.access_token = data.access_token;
  conn.token_expires_at = expiresAt;
  if (typeof patch.refresh_token === "string") conn.refresh_token = patch.refresh_token;
  return data.access_token;
}

/** Trả về access_token còn hạn; tự refresh khi sắp hết hạn (trừ hao 2 phút). */
export async function getValidAccessToken(
  admin: SupabaseClient,
  conn: GoogleCalendarConnection
): Promise<string> {
  const expiresAt = conn.token_expires_at ? Date.parse(conn.token_expires_at) : NaN;
  if (conn.access_token && Number.isFinite(expiresAt) && expiresAt > Date.now() + TOKEN_SKEW_MS) {
    return conn.access_token;
  }
  return refreshAccessToken(admin, conn);
}

/* ------------------------------------------------------------------ */
/* OAuth flow                                                          */
/* ------------------------------------------------------------------ */

export function buildGoogleAuthUrl(state: string, requestOrigin?: string): string {
  const { clientId, redirectUri } = getGoogleOAuthConfig(requestOrigin);
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: OAUTH_SCOPES,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export interface GoogleTokenBundle {
  access_token: string;
  refresh_token: string | null;
  expires_in: number;
  id_token: string | null;
  scope: string | null;
}

export async function exchangeCodeForTokens(code: string, requestOrigin?: string): Promise<GoogleTokenBundle> {
  const { clientId, clientSecret, redirectUri } = getGoogleOAuthConfig(requestOrigin);
  const res = await fetch(GOOGLE_OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
    cache: "no-store",
  });
  const text = await res.text();
  let data: Record<string, unknown> | null = null;
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    data = null;
  }
  if (!res.ok || !data || typeof data.access_token !== "string") {
    const detail =
      (data && (asText(data.error_description) || asText(data.error))) || text || `HTTP ${res.status}`;
    throw new Error(`Google từ chối đổi mã OAuth: ${detail}`);
  }
  return {
    access_token: data.access_token,
    refresh_token: typeof data.refresh_token === "string" ? data.refresh_token : null,
    expires_in: Number(data.expires_in) || 3600,
    id_token: typeof data.id_token === "string" ? data.id_token : null,
    scope: typeof data.scope === "string" ? data.scope : null,
  };
}

function decodeIdTokenEmail(idToken: string | null): string | null {
  if (!idToken) return null;
  try {
    const parts = idToken.split(".");
    if (parts.length < 2) return null;
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as { email?: unknown };
    return typeof payload.email === "string" ? payload.email : null;
  } catch {
    return null;
  }
}

export async function fetchGoogleUserEmail(accessToken: string, idToken: string | null): Promise<string | null> {
  try {
    const data = await googleJson<{ email?: string }>(accessToken, GOOGLE_USERINFO_URL);
    if (data?.email) return data.email;
  } catch {
    // fallback to id_token below
  }
  return decodeIdTokenEmail(idToken);
}

export interface GoogleCalendarListEntry {
  id: string;
  summary: string;
  primary?: boolean;
  timeZone?: string | null;
  accessRole?: string | null;
  backgroundColor?: string | null;
}

export async function listGoogleCalendars(accessToken: string): Promise<GoogleCalendarListEntry[]> {
  const out: GoogleCalendarListEntry[] = [];
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({ maxResults: "250", minAccessRole: "writer" });
    if (pageToken) params.set("pageToken", pageToken);
    const data = await googleJson<{
      items?: Array<Record<string, unknown>>;
      nextPageToken?: string;
    }>(accessToken, `${GOOGLE_CALENDAR_API}/users/me/calendarList?${params.toString()}`);
    for (const item of data.items ?? []) {
      const id = String(item.id ?? "");
      if (!id) continue;
      out.push({
        id,
        summary: String(item.summaryOverride ?? item.summary ?? id),
        primary: item.primary === true,
        timeZone: asText(item.timeZone),
        accessRole: asText(item.accessRole),
        backgroundColor: asText(item.backgroundColor),
      });
    }
    pageToken = data.nextPageToken;
  } while (pageToken);
  return out;
}

export async function createGoogleCalendar(accessToken: string, summary = "JobSync Jobs"): Promise<GoogleCalendarListEntry> {
  const data = await googleJson<Record<string, unknown>>(accessToken, `${GOOGLE_CALENDAR_API}/calendars`, {
    method: "POST",
    body: JSON.stringify({ summary, timeZone: GOOGLE_TIMEZONE }),
  });
  const id = String(data.id ?? "");
  if (!id) throw new Error("Google không trả về mã lịch mới.");
  return {
    id,
    summary: String(data.summary ?? summary),
    primary: false,
    timeZone: asText(data.timeZone),
    accessRole: "owner",
  };
}

export async function getGoogleCalendarMeta(
  accessToken: string,
  calendarId: string
): Promise<{ id: string; summary: string; timeZone: string | null }> {
  const data = await googleJson<Record<string, unknown>>(
    accessToken,
    `${GOOGLE_CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}`
  );
  return {
    id: String(data.id ?? calendarId),
    summary: String(data.summary ?? calendarId),
    timeZone: asText(data.timeZone),
  };
}

export async function stopWatchChannel(
  accessToken: string,
  channelId: string,
  resourceId: string
): Promise<void> {
  try {
    await googleJson(accessToken, `${GOOGLE_CALENDAR_API}/channels/stop`, {
      method: "POST",
      body: JSON.stringify({ id: channelId, resourceId }),
    });
  } catch (e) {
    console.warn(`[CrewSync GoogleCalendar] stop channel thất bại (bỏ qua): ${errorMessage(e)}`);
  }
}

export async function ensureWatchChannel(
  admin: SupabaseClient,
  conn: GoogleCalendarConnection,
  baseUrl: string
): Promise<{ ok: boolean; error?: string }> {
  if (!conn.calendar_id) return { ok: true };
  const webhookSecret = getWebhookSecret();
  const token = await getValidAccessToken(admin, conn);
  if (conn.channel_id && conn.channel_resource_id) {
    await stopWatchChannel(token, conn.channel_id, conn.channel_resource_id);
  }
  const channelId = randomUUID();
  const address = `${baseUrl.replace(/\/$/, "")}/api/google-calendar/webhook`;
  try {
    const data = await googleJson<{ id?: string; resourceId?: string; expiration?: string }>(
      token,
      `${GOOGLE_CALENDAR_API}/calendars/${encodeURIComponent(conn.calendar_id)}/events/watch`,
      {
        method: "POST",
        body: JSON.stringify({
          id: channelId,
          type: "web_calendar",
          address,
          token: webhookSecret,
          params: { ttl: "604800" },
        }),
      }
    );
    const expirationMs = Number(data.expiration);
    const expiration = Number.isFinite(expirationMs) && expirationMs > Date.now()
      ? new Date(expirationMs).toISOString()
      : new Date(Date.now() + 7 * 86400000).toISOString();
    const channel = {
      channel_id: data.id || channelId,
      channel_resource_id: data.resourceId ?? null,
      channel_expiration: expiration,
      last_error: null,
    };
    const { error } = await admin.from("google_calendar_connections").update(channel).eq("user_id", conn.user_id);
    if (error) {
      console.error(`[CrewSync GoogleCalendar] DB_CHANNEL_UPDATE · user=${conn.user_id} · ${error.message}`);
      return { ok: false, error: error.message };
    }
    conn.channel_id = channel.channel_id;
    conn.channel_resource_id = channel.channel_resource_id;
    conn.channel_expiration = channel.channel_expiration;
    return { ok: true };
  } catch (e) {
    const msg = `Không đăng ký được webhook Google Lịch: ${errorMessage(e)}`;
    await markConnectionError(admin, conn.user_id, msg);
    return { ok: false, error: msg };
  }
}

export interface OAuthUpsertResult {
  status: GoogleCalendarStatus;
  hasDedicatedCalendar: boolean;
}

export async function upsertConnectionFromOAuth(input: {
  userId: string;
  tokens: GoogleTokenBundle;
  googleEmail: string | null;
}): Promise<OAuthUpsertResult> {
  const admin = getSupabaseAdmin();
  const { userId, tokens } = input;
  const existing = await loadConnection(userId, admin);
  const expiresAt = new Date(Date.now() + tokens.expires_in * 1000).toISOString();

  let calendarId = existing?.calendar_id ?? null;
  let calendarName = existing?.calendar_name ?? null;
  let syncMode: SyncMode = existing?.sync_mode ?? "prefix_filter";
  let hasDedicatedCalendar = false;

  if (!calendarId) {
    try {
      const calendars = await listGoogleCalendars(tokens.access_token);
      const dedicated = calendars.find((c) =>
        ["crewsync jobs", "jobsync jobs"].includes(c.summary.trim().toLowerCase())
      );
      if (dedicated) {
        hasDedicatedCalendar = true;
        calendarId = dedicated.id;
        calendarName = dedicated.summary;
        syncMode = "dedicated";
      }
    } catch (e) {
      console.warn(`[CrewSync GoogleCalendar] không liệt kê được lịch khi kết nối: ${errorMessage(e)}`);
    }
  }

  const row = {
    user_id: userId,
    google_email: input.googleEmail ?? existing?.google_email ?? null,
    calendar_id: calendarId,
    calendar_name: calendarName,
    sync_mode: syncMode,
    sync_prefixes: existing?.sync_prefixes ?? DEFAULT_SYNC_PREFIXES,
    sync_assigned_jobs: existing?.sync_assigned_jobs ?? true,
    granted_scopes: tokens.scope ?? existing?.granted_scopes ?? null,
    sheet_id: existing?.sheet_id ?? null,
    sheet_tab_name: existing?.sheet_tab_name ?? null,
    access_token: tokens.access_token,
    refresh_token: tokens.refresh_token ?? existing?.refresh_token ?? null,
    token_expires_at: expiresAt,
    sync_token: existing && existing.calendar_id === calendarId ? existing.sync_token : null,
    last_error: null,
  };

  const { error } = await admin.from("google_calendar_connections").upsert(row, { onConflict: "user_id" });
  if (error) {
    console.error(`[CrewSync GoogleCalendar] DB_CONNECTION_UPSERT · user=${userId} · ${error.message}`);
    throw new Error(`Không lưu được kết nối Google Lịch: ${error.message}`);
  }
  const status = await getGoogleCalendarStatus(userId);
  return { status, hasDedicatedCalendar };
}

export interface GoogleCalendarStatus {
  connected: boolean;
  configured: boolean;
  google_email: string | null;
  calendar_id: string | null;
  calendar_name: string | null;
  sync_mode: SyncMode;
  sync_prefixes: string[];
  sync_assigned_jobs: boolean;
  last_synced_at: string | null;
  last_error: string | null;
  channel_expiration: string | null;
  has_sheets_scope: boolean;
  sheet_id: string | null;
  sheet_tab_name: string | null;
}

export async function getGoogleCalendarStatus(userId: string): Promise<GoogleCalendarStatus> {
  const configured = isGoogleCalendarConfigured() && isSupabaseAdminConfigured();
  const base = {
    connected: false,
    configured,
    google_email: null as string | null,
    calendar_id: null as string | null,
    calendar_name: null as string | null,
    sync_mode: "prefix_filter" as SyncMode,
    sync_prefixes: DEFAULT_SYNC_PREFIXES,
    sync_assigned_jobs: true,
    last_synced_at: null as string | null,
    last_error: null as string | null,
    channel_expiration: null as string | null,
    has_sheets_scope: false,
    sheet_id: null as string | null,
    sheet_tab_name: null as string | null,
  };
  if (!isSupabaseAdminConfigured()) return base;
  const conn = await loadConnection(userId);
  if (!conn) return base;
  return {
    connected: true,
    configured,
    google_email: conn.google_email,
    calendar_id: conn.calendar_id,
    calendar_name: conn.calendar_name,
    sync_mode: conn.sync_mode,
    sync_prefixes: conn.sync_prefixes,
    sync_assigned_jobs: conn.sync_assigned_jobs,
    last_synced_at: conn.last_synced_at,
    last_error: conn.last_error,
    channel_expiration: conn.channel_expiration,
    has_sheets_scope: (conn.granted_scopes ?? "").split(/\s+/).includes(GOOGLE_SHEETS_SCOPE),
    sheet_id: conn.sheet_id,
    sheet_tab_name: conn.sheet_tab_name,
  };
}

/* ------------------------------------------------------------------ */
/* Settings / disconnect / renew                                       */
/* ------------------------------------------------------------------ */

export interface CalendarSettingsInput {
  action?: string;
  calendar_id?: string;
  calendar_name?: string;
  sync_mode?: string;
  sync_prefixes?: unknown;
  sync_assigned_jobs?: boolean;
}

export async function applyCalendarSettings(
  userId: string,
  input: CalendarSettingsInput,
  baseUrl: string | null
): Promise<{ status: GoogleCalendarStatus; warning?: string }> {
  const admin = getSupabaseAdmin();
  const conn = await loadConnection(userId, admin);
  if (!conn) throw new Error("Chưa kết nối Google Lịch. Hãy bấm “Kết nối Google Lịch” trước.");
  const token = await getValidAccessToken(admin, conn);

  let calendarId = conn.calendar_id;
  let calendarName = conn.calendar_name;
  let syncMode: SyncMode = conn.sync_mode;
  let prefixes = conn.sync_prefixes;
  let syncAssigned = conn.sync_assigned_jobs;
  let warning: string | undefined;

  if (input.action === "create_dedicated") {
    const created = await createGoogleCalendar(token, "JobSync Jobs");
    calendarId = created.id;
    calendarName = created.summary;
    syncMode = "dedicated";
    prefixes = conn.sync_prefixes.length ? conn.sync_prefixes : DEFAULT_SYNC_PREFIXES;
  } else {
    const requestedId = (input.calendar_id ?? "").trim() || conn.calendar_id || "";
    if (!requestedId) throw new Error("Hãy chọn một lịch Google hoặc tạo lịch riêng JobSync Jobs.");
    let meta: { id: string; summary: string } | null = null;
    try {
      meta = await getGoogleCalendarMeta(token, requestedId);
    } catch (e) {
      throw new Error(`Không truy cập được lịch Google đã chọn: ${errorMessage(e)}`);
    }
    calendarId = meta.id;
    calendarName = (input.calendar_name ?? "").trim() || meta.summary || requestedId;
    if (input.sync_mode !== undefined) {
      const rawMode = String(input.sync_mode);
      if (rawMode !== "dedicated" && rawMode !== "prefix_filter" && rawMode !== "all") {
        throw new Error("Chế độ đồng bộ không hợp lệ.");
      }
      syncMode = rawMode;
    } else {
      syncMode = requestedId === conn.calendar_id ? conn.sync_mode : "prefix_filter";
    }
    if (input.sync_prefixes !== undefined) prefixes = normalizePrefixes(input.sync_prefixes);
    if (typeof input.sync_assigned_jobs === "boolean") syncAssigned = input.sync_assigned_jobs;
  }

  const calendarChanged = conn.calendar_id !== calendarId;
  const patch: Record<string, unknown> = {
    calendar_id: calendarId,
    calendar_name: calendarName,
    sync_mode: syncMode,
    sync_prefixes: prefixes,
    sync_assigned_jobs: syncAssigned,
    last_error: null,
  };

  if (calendarChanged) {
    patch.sync_token = null;
    patch.channel_id = null;
    patch.channel_resource_id = null;
    patch.channel_expiration = null;
    if (conn.channel_id && conn.channel_resource_id) {
      try {
        await stopWatchChannel(token, conn.channel_id, conn.channel_resource_id);
      } catch {
        // best effort
      }
    }
    if (conn.calendar_id) {
      const { error: linkDelErr } = await admin
        .from("google_calendar_event_links")
        .delete()
        .eq("user_id", userId)
        .neq("calendar_id", calendarId);
      if (linkDelErr) await recordDbError(admin, userId, "DB_LINKS_DELETE (đổi lịch)", linkDelErr);
    }
  }

  const { error } = await admin.from("google_calendar_connections").update(patch).eq("user_id", userId);
  if (error) {
    console.error(`[CrewSync GoogleCalendar] DB_SETTINGS_UPDATE · user=${userId} · ${error.message}`);
    throw new Error(`Không lưu được cài đặt Google Lịch: ${error.message}`);
  }

  if (calendarId && (calendarChanged || !conn.channel_id) && baseUrl) {
    const fresh = await loadConnection(userId, admin);
    if (fresh) {
      const watch = await ensureWatchChannel(admin, fresh, baseUrl);
      if (!watch.ok) warning = watch.error;
    }
  }

  return { status: await getGoogleCalendarStatus(userId), ...(warning ? { warning } : {}) };
}

export async function ensureWatchForUser(
  userId: string,
  baseUrl: string
): Promise<{ ok: boolean; error?: string }> {
  const admin = getSupabaseAdmin();
  const conn = await loadConnection(userId, admin);
  if (!conn?.calendar_id) return { ok: true };
  try {
    return await ensureWatchChannel(admin, conn, baseUrl);
  } catch (e) {
    const msg = errorMessage(e);
    await markConnectionError(admin, userId, msg);
    return { ok: false, error: msg };
  }
}

export async function disconnectGoogleCalendar(userId: string): Promise<void> {
  const admin = getSupabaseAdmin();
  const conn = await loadConnection(userId, admin);
  if (conn) {
    try {
      const token = await getValidAccessToken(admin, conn);
      if (conn.channel_id && conn.channel_resource_id) {
        await stopWatchChannel(token, conn.channel_id, conn.channel_resource_id);
      }
      // Thu hồi token (best effort) — không đụng tới sự kiện trên Google Lịch của người dùng.
      if (conn.refresh_token) {
        try {
          await fetch(`${GOOGLE_OAUTH_TOKEN_URL}/revoke?token=${encodeURIComponent(conn.refresh_token)}`, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            cache: "no-store",
          });
        } catch {
          // best effort
        }
      }
    } catch (e) {
      console.warn(`[CrewSync GoogleCalendar] disconnect cleanup lỗi (bỏ qua): ${errorMessage(e)}`);
    }
  }
  const [linksDel, connDel] = await Promise.all([
    admin.from("google_calendar_event_links").delete().eq("user_id", userId),
    admin.from("google_calendar_connections").delete().eq("user_id", userId),
  ]);
  if (linksDel.error) console.error(`[CrewSync GoogleCalendar] DB_LINKS_DELETE · ${linksDel.error.message}`);
  if (connDel.error) {
    console.error(`[CrewSync GoogleCalendar] DB_CONNECTION_DELETE · ${connDel.error.message}`);
    throw new Error(`Không ngắt được kết nối Google Lịch: ${connDel.error.message}`);
  }
}

export function safeEqualText(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export async function listCalendarsForUser(userId: string): Promise<GoogleCalendarListEntry[]> {
  const admin = getSupabaseAdmin();
  const conn = await loadConnection(userId, admin);
  if (!conn) throw new Error("Chưa kết nối Google Lịch.");
  const token = await getValidAccessToken(admin, conn);
  try {
    return await listGoogleCalendars(token);
  } catch (e) {
    await markConnectionError(admin, userId, errorMessage(e));
    throw e;
  }
}

export async function renewExpiringWatches(baseUrl: string): Promise<{ checked: number; renewed: number; failed: number }> {
  const admin = getSupabaseAdmin();
  const threshold = new Date(Date.now() + 48 * 3600 * 1000).toISOString();
  const { data, error } = await admin
    .from("google_calendar_connections")
    .select("*")
    .not("calendar_id", "is", null);
  if (error) throw new Error(`Không đọc được danh sách kết nối Google Lịch: ${error.message}`);
  const rows = ((data ?? []) as Record<string, unknown>[]).map(mapConnectionRow);
  const due = rows.filter((c) => !c.channel_expiration || c.channel_expiration < threshold);
  let renewed = 0;
  let failed = 0;
  for (const conn of due) {
    try {
      const res = await ensureWatchChannel(admin, conn, baseUrl);
      if (res.ok) renewed += 1;
      else failed += 1;
    } catch (e) {
      failed += 1;
      await markConnectionError(admin, conn.user_id, errorMessage(e));
    }
  }
  return { checked: due.length, renewed, failed };
}

/* ------------------------------------------------------------------ */
/* Event formatting (CrewSync -> Google Calendar)                      */
/* ------------------------------------------------------------------ */

function addDaysYmd(date: string, delta: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return date;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  d.setUTCDate(d.getUTCDate() + delta);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

function parseTimeRange(timeRange: string | null | undefined): { start: string | null; end: string | null } {
  if (!timeRange) return { start: null, end: null };
  const matches = Array.from(timeRange.matchAll(/(\d{1,2})\s*(?:[:hH]\s*(\d{2})?|giờ\s*(\d{2})?)/g));
  const times: string[] = [];
  for (const m of matches) {
    const h = Number(m[1]);
    const mi = Number(m[2] ?? m[3] ?? 0);
    if (!Number.isFinite(h) || h < 0 || h > 23 || !Number.isFinite(mi) || mi < 0 || mi > 59) continue;
    times.push(`${String(h).padStart(2, "0")}:${String(Math.round(mi)).padStart(2, "0")}`);
    if (times.length === 2) break;
  }
  return { start: times[0] ?? null, end: times[1] ?? null };
}

function addMinutesToTime(time: string, minutes: number): string {
  const [h, m] = time.split(":").map(Number);
  const total = ((h * 60 + m + minutes) % 1440 + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function formatDateRangeText(job: Pick<Job, "job_date" | "end_date" | "time_range">): string {
  const end = job.end_date && job.end_date >= job.job_date ? job.end_date : job.job_date;
  const dateText = end !== job.job_date ? `${formatDateVN(job.job_date)} → ${formatDateVN(end)}` : formatDateVN(job.job_date);
  return job.time_range ? `${dateText} · ${job.time_range}` : dateText;
}

function areaPrefixForJob(job: Pick<Job, "area_code" | "title" | "location">): string {
  const code = (job.area_code ?? "").trim() || resolveAreaCode(job.title) || resolveAreaCode(job.location) || "";
  return `[${code || "JOB"}]`;
}

export function buildOwnerEventResource(job: Job): Record<string, unknown> {
  const prefix = areaPrefixForJob(job);
  const startDate = job.job_date;
  const endInclusive =
    job.end_date && job.end_date >= job.job_date ? job.end_date : job.job_date;
  const times = parseTimeRange(job.time_range);
  let start: Record<string, string>;
  let end: Record<string, string>;
  if (times.start) {
    const endTime =
      times.end && !(endInclusive === startDate && times.end <= times.start)
        ? times.end
        : addMinutesToTime(times.start, 120);
    start = { dateTime: `${startDate}T${times.start}:00`, timeZone: GOOGLE_TIMEZONE };
    end = { dateTime: `${endInclusive}T${endTime}:00`, timeZone: GOOGLE_TIMEZONE };
  } else {
    start = { date: startDate };
    // Google Calendar all-day end.date là exclusive → +1 ngày so với end_date của CrewSync.
    end = { date: addDaysYmd(endInclusive, 1) };
  }

  const maps = buildMapsUrl(job.location, job.maps_url);
  const lines = [
    "Lịch từ JobSync",
    `Công việc: ${job.title}`,
    `Thời gian: ${formatDateRangeText(job)}`,
    job.location ? `Địa điểm: ${job.location}` : null,
    maps ? `Bản đồ: ${maps}` : null,
    job.area_code ? `Khu vực: ${job.area_code}` : null,
    job.package_code && !isNegotiatedPackage(job.package_code) ? `Gói: ${job.package_code}` : null,
    job.notes ? `Ghi chú: ${job.notes}` : null,
    job.status ? `Trạng thái: ${job.status}` : null,
  ].filter(Boolean);

  return {
    summary: `${prefix} ${job.title}`.trim(),
    description: lines.join("\n"),
    location: job.location || "",
    start,
    end,
    extendedProperties: {
      private: {
        crewsync_source: "1",
        crewsync_entity_type: "job",
        crewsync_entity_id: job.id,
      },
    },
  };
}

export function buildAssignmentEventResource(
  job: Job,
  assignment: Assignment,
  ownerName: string
): Record<string, unknown> {
  const prefix = areaPrefixForJob(job);
  const startDate = job.job_date;
  const endInclusive =
    job.end_date && job.end_date >= job.job_date ? job.end_date : job.job_date;
  const times = parseTimeRange(job.time_range);
  let start: Record<string, string>;
  let end: Record<string, string>;
  if (times.start) {
    const endTime =
      times.end && !(endInclusive === startDate && times.end <= times.start)
        ? times.end
        : addMinutesToTime(times.start, 120);
    start = { dateTime: `${startDate}T${times.start}:00`, timeZone: GOOGLE_TIMEZONE };
    end = { dateTime: `${endInclusive}T${endTime}:00`, timeZone: GOOGLE_TIMEZONE };
  } else {
    start = { date: startDate };
    end = { date: addDaysYmd(endInclusive, 1) };
  }

  const maps = buildMapsUrl(job.location, job.maps_url);
  const wage = assignment.total_wage;
  const lines = [
    "Lịch làm việc từ JobSync",
    `Công việc: ${job.title}`,
    `Vai trò: ${assignment.role || "AE"}`,
    `Chủ job: ${ownerName}`,
    `Thời gian: ${formatDateRangeText(job)}`,
    job.location ? `Địa điểm: ${job.location}` : null,
    maps ? `Bản đồ: ${maps}` : null,
    `Tiền công của bạn: ${formatMoney(wage)}${
      assignment.quantity > 1 ? ` (${assignment.quantity} × ${formatMoney(assignment.unit_price)})` : ""
    }`,
    assignment.notes ? `Ghi chú: ${assignment.notes}` : null,
  ].filter(Boolean);

  return {
    summary: `${prefix} [Được book] ${job.title}`.trim(),
    description: lines.join("\n"),
    location: job.location || "",
    start,
    end,
    extendedProperties: {
      private: {
        crewsync_source: "1",
        crewsync_entity_type: "assignment",
        crewsync_entity_id: assignment.id,
      },
    },
  };
}

/* ------------------------------------------------------------------ */
/* Event links CRUD                                                    */
/* ------------------------------------------------------------------ */

async function getLink(
  admin: SupabaseClient,
  userId: string,
  entityType: "job" | "assignment",
  entityId: string
): Promise<EventLinkRow | null> {
  const { data, error } = await admin
    .from("google_calendar_event_links")
    .select("*")
    .eq("user_id", userId)
    .eq("entity_type", entityType)
    .eq("entity_id", entityId)
    .limit(1);
  if (error) {
    await recordDbError(admin, userId, "DB_LINK_SELECT", error);
    return null;
  }
  const row = (data ?? [])[0] as Record<string, unknown> | undefined;
  return row ? mapLinkRow(row) : null;
}

async function getLinksForEntity(
  admin: SupabaseClient,
  entityType: "job" | "assignment",
  entityId: string
): Promise<EventLinkRow[]> {
  const { data, error } = await admin
    .from("google_calendar_event_links")
    .select("*")
    .eq("entity_type", entityType)
    .eq("entity_id", entityId);
  if (error) {
    logDbError("DB_LINKS_SELECT", error);
    return [];
  }
  return ((data ?? []) as Record<string, unknown>[]).map(mapLinkRow);
}

async function saveLink(
  admin: SupabaseClient,
  input: {
    user_id: string;
    entity_type: "job" | "assignment";
    entity_id: string;
    calendar_id: string;
    google_event_id: string;
    last_etag: string | null;
    last_synced_at: string;
  }
): Promise<void> {
  const existing = await getLink(admin, input.user_id, input.entity_type, input.entity_id);
  if (existing) {
    const { error } = await admin
      .from("google_calendar_event_links")
      .update({
        calendar_id: input.calendar_id,
        google_event_id: input.google_event_id,
        last_etag: input.last_etag,
        last_synced_at: input.last_synced_at,
      })
      .eq("user_id", input.user_id)
      .eq("entity_type", input.entity_type)
      .eq("entity_id", input.entity_id);
    if (error) await recordDbError(admin, input.user_id, "DB_LINK_UPDATE", error);
    return;
  }
  const { error } = await admin.from("google_calendar_event_links").insert(input);
  if (error) await recordDbError(admin, input.user_id, "DB_LINK_INSERT", error);
}

async function deleteLink(admin: SupabaseClient, link: EventLinkRow): Promise<void> {
  const { error } = await admin
    .from("google_calendar_event_links")
    .delete()
    .eq("user_id", link.user_id)
    .eq("entity_type", link.entity_type)
    .eq("entity_id", link.entity_id);
  if (error) await recordDbError(admin, link.user_id, "DB_LINK_DELETE", error);
}

async function updateLinkEtag(admin: SupabaseClient, link: EventLinkRow, etag: string | null): Promise<void> {
  const { error } = await admin
    .from("google_calendar_event_links")
    .update({ last_etag: etag, last_synced_at: new Date().toISOString() })
    .eq("user_id", link.user_id)
    .eq("entity_type", link.entity_type)
    .eq("entity_id", link.entity_id);
  if (error) await recordDbError(admin, link.user_id, "DB_LINK_ETAG_UPDATE", error);
}

/* ------------------------------------------------------------------ */
/* Google API push helpers                                             */
/* ------------------------------------------------------------------ */

async function deleteGoogleEventSilently(
  admin: SupabaseClient,
  conn: GoogleCalendarConnection,
  calendarId: string,
  eventId: string
): Promise<void> {
  try {
    const token = await getValidAccessToken(admin, conn);
    await googleJson(
      token,
      `${GOOGLE_CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
      { method: "DELETE" }
    );
  } catch (e) {
    if (e instanceof GoogleApiError && (e.status === 404 || e.status === 410)) return;
    await markConnectionError(admin, conn.user_id, errorMessage(e));
  }
}

async function pushEventForConnection(
  admin: SupabaseClient,
  conn: GoogleCalendarConnection,
  entityType: "job" | "assignment",
  entityId: string,
  body: Record<string, unknown>
): Promise<{ ok: boolean; error?: string }> {
  const calendarId = conn.calendar_id;
  if (!calendarId) return { ok: false, error: "Chưa chọn lịch Google." };
  try {
    const token = await getValidAccessToken(admin, conn);
    const link = await getLink(admin, conn.user_id, entityType, entityId);
    const now = new Date().toISOString();
    if (link?.google_event_id) {
      try {
        const patched = await googleJson<Record<string, unknown>>(
          token,
          `${GOOGLE_CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(link.google_event_id)}`,
          { method: "PATCH", body: JSON.stringify(body) }
        );
        await saveLink(admin, {
          user_id: conn.user_id,
          entity_type: entityType,
          entity_id: entityId,
          calendar_id: calendarId,
          google_event_id: String(patched.id ?? link.google_event_id),
          last_etag: asText(patched.etag),
          last_synced_at: now,
        });
        return { ok: true };
      } catch (e) {
        if (e instanceof GoogleApiError && (e.status === 404 || e.status === 410)) {
          await deleteLink(admin, link);
        } else {
          throw e;
        }
      }
    }
    const created = await googleJson<Record<string, unknown>>(
      token,
      `${GOOGLE_CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events`,
      { method: "POST", body: JSON.stringify(body) }
    );
    const eventId = String(created.id ?? "");
    if (!eventId) throw new Error("Google không trả về mã sự kiện.");
    await saveLink(admin, {
      user_id: conn.user_id,
      entity_type: entityType,
      entity_id: entityId,
      calendar_id: calendarId,
      google_event_id: eventId,
      last_etag: asText(created.etag),
      last_synced_at: now,
    });
    return { ok: true };
  } catch (e) {
    const msg = errorMessage(e);
    await markConnectionError(admin, conn.user_id, msg);
    return { ok: false, error: msg };
  }
}

async function deleteLinksAndEvents(
  admin: SupabaseClient,
  links: EventLinkRow[],
  connectionCache: Map<string, GoogleCalendarConnection | null>
): Promise<void> {
  for (const link of links) {
    if (!connectionCache.has(link.user_id)) {
      connectionCache.set(link.user_id, await loadConnection(link.user_id, admin));
    }
    const conn = connectionCache.get(link.user_id) ?? null;
    if (conn && link.google_event_id) {
      await deleteGoogleEventSilently(admin, conn, link.calendar_id, link.google_event_id);
    }
    await deleteLink(admin, link);
  }
}

async function reconcileAssignmentLinks(
  admin: SupabaseClient,
  assignmentId: string,
  targets: Array<{ conn: GoogleCalendarConnection; calendarId: string }>,
  connectionCache?: Map<string, GoogleCalendarConnection | null>
): Promise<void> {
  const links = await getLinksForEntity(admin, "assignment", assignmentId);
  const stale = links.filter(
    (link) => !targets.some((t) => t.conn.user_id === link.user_id && t.calendarId === link.calendar_id)
  );
  if (stale.length === 0) return;
  await deleteLinksAndEvents(admin, stale, connectionCache ?? new Map());
}

async function loadWorkerConnectionsForEmail(
  admin: SupabaseClient,
  workerEmail: string | null,
  workerPhone: string | null,
  excludeUserId: string
): Promise<GoogleCalendarConnection[]> {
  const email = workerEmail?.trim().toLowerCase() || null;
  const phone = normalizePhone(workerPhone);
  if (!email && !phone) return [];
  const { data, error } = await admin
    .from("google_calendar_connections")
    .select("*")
    .eq("sync_assigned_jobs", true);
  if (error) {
    console.error(`[CrewSync GoogleCalendar] DB_WORKER_CONNS · ${error.message}`);
    return [];
  }
  const profileIds = new Set<string>();
  if (email) {
    const { data: profiles, error: profileError } = await admin
      .from("profiles")
      .select("id")
      .ilike("email", email.replace(/[\\%_]/g, "\\$&"));
    if (profileError) {
      console.error(`[CrewSync GoogleCalendar] DB_WORKER_PROFILE_EMAIL · ${profileError.message}`);
    } else {
      for (const profile of profiles ?? []) profileIds.add(String(profile.id));
    }
  }
  if (phone) {
    const { data: profiles, error: profileError } = await admin
      .from("profiles")
      .select("id")
      .eq("phone_normalized", phone);
    if (profileError) {
      console.error(`[CrewSync GoogleCalendar] DB_WORKER_PROFILE_PHONE · ${profileError.message}`);
    } else {
      for (const profile of profiles ?? []) profileIds.add(String(profile.id));
    }
  }
  return ((data ?? []) as Record<string, unknown>[])
    .map(mapConnectionRow)
    .filter(
      (c) =>
        c.calendar_id &&
        c.user_id !== excludeUserId &&
        ((email && (c.google_email ?? "").trim().toLowerCase() === email) || profileIds.has(c.user_id))
    );
}

async function getOwnerDisplayName(
  admin: SupabaseClient,
  ownerId: string,
  appDb: SupabaseClient | null = null
): Promise<string> {
  const res = await runAppQuery(admin, appDb, `DB_PROFILE_SELECT owner=${ownerId}`, "app", (client) =>
    client.from("profiles").select("full_name,email").eq("id", ownerId).limit(1)
  );
  if (res.error) {
    await markConnectionError(admin, ownerId, logDbError("DB_PROFILE_SELECT", res.error));
    return "Chủ job";
  }
  const row = ((res.data ?? []) as Record<string, unknown>[])[0];
  return asText(row?.full_name) || asText(row?.email) || "Chủ job";
}

async function pushAssignmentToWorkerConnections(
  admin: SupabaseClient,
  job: Job,
  assignment: Assignment,
  ownerName: string
): Promise<void> {
  if (assignment.response_status === "declined" || assignment.hidden_by_crew) {
    await reconcileAssignmentLinks(admin, assignment.id, []);
    return;
  }
  if (!assignment.worker_email && !assignment.worker_phone) {
    // AE bị bỏ Gmail/đổi sang chưa có Gmail → gỡ lịch đã đẩy trước đó (nếu có).
    await reconcileAssignmentLinks(admin, assignment.id, []);
    return;
  }
  const targets = await loadWorkerConnectionsForEmail(admin, assignment.worker_email, assignment.worker_phone, job.owner_id);
  const targetList = targets.map((conn) => ({ conn, calendarId: conn.calendar_id as string }));
  await reconcileAssignmentLinks(admin, assignment.id, targetList);
  if (targetList.length === 0) return;
  const body = buildAssignmentEventResource(job, assignment, ownerName);
  for (const t of targetList) {
    const res = await pushEventForConnection(admin, t.conn, "assignment", assignment.id, body);
    if (res.ok) await clearConnectionError(admin, t.conn.user_id);
  }
}

/**
 * Đẩy job (và các phân công hiện tại) từ CrewSync sang Google Lịch của chủ job
 * cùng các AE đã kết nối Google Lịch và bật `sync_assigned_jobs`.
 * Mọi lỗi đều được log + ghi vào `last_error` và trả về trong `PushResult`.
 */
export async function pushJobAndAssignments(jobId: string, opts: SyncOptions = {}): Promise<PushResult> {
  const result: PushResult = { ok: true, job_pushed: false, assignments: 0, errors: [] };
  if (!isSupabaseAdminConfigured()) return result;
  try {
    const admin = getSupabaseAdmin();
    const appDb = resolveAppDb(opts.token);
    const jobRes = await runAppQuery(admin, appDb, `DB_JOB_SELECT (push) job=${jobId}`, "app", (client) =>
      client.from(JOB_TABLE).select("*").eq("id", jobId).limit(1)
    );
    if (jobRes.error) {
      const text = await recordDbError(admin, opts.userId ?? null, "DB_JOB_SELECT (push)", jobRes.error);
      result.ok = false;
      result.errors.push(text);
      return result;
    }
    const rawJob = ((jobRes.data ?? []) as Record<string, unknown>[])[0];
    if (!rawJob) return result;
    const job = mapJobRow(rawJob);
    const ownerId = opts.userId ?? job.owner_id;
    const ownerConn = await loadConnection(job.owner_id, admin);
    if (ownerConn?.calendar_id) {
      const res = await pushEventForConnection(admin, ownerConn, "job", job.id, buildOwnerEventResource(job));
      if (res.ok) {
        result.job_pushed = true;
        await clearConnectionError(admin, job.owner_id);
      } else {
        result.ok = false;
        if (res.error) result.errors.push(`Đẩy job lên Google Lịch thất bại: ${res.error}`);
      }
    }

    const [aRes, ownerName] = await Promise.all([
      runAppQuery(admin, appDb, `DB_ASSIGNMENTS_SELECT (push) job=${jobId}`, "app", (client) =>
        client.from("assignments").select("*").eq("job_id", jobId)
      ),
      getOwnerDisplayName(admin, job.owner_id, appDb),
    ]);
    if (aRes.error) {
      const text = await recordDbError(admin, ownerId, "DB_ASSIGNMENTS_SELECT (push)", aRes.error);
      result.ok = false;
      result.errors.push(text);
      return result;
    }
    const assignments = ((aRes.data ?? []) as Record<string, unknown>[]).map(mapAssignmentRow);
    result.assignments = assignments.length;
    for (const a of assignments) {
      await pushAssignmentToWorkerConnections(admin, job, a, ownerName);
    }
    return result;
  } catch (e) {
    const text = `pushJobAndAssignments lỗi · job=${jobId} · ${errorMessage(e)}`;
    console.error(`[CrewSync GoogleCalendar] ${text}`);
    result.ok = false;
    result.errors.push(text);
    return result;
  }
}

export async function pushAssignmentById(assignmentId: string, opts: SyncOptions = {}): Promise<PushResult> {
  const result: PushResult = { ok: true, job_pushed: false, assignments: 0, errors: [] };
  if (!isSupabaseAdminConfigured()) return result;
  try {
    const admin = getSupabaseAdmin();
    const appDb = resolveAppDb(opts.token);
    const aRes = await runAppQuery(admin, appDb, `DB_ASSIGNMENT_SELECT (push) id=${assignmentId}`, "app", (client) =>
      client.from("assignments").select("*").eq("id", assignmentId).limit(1)
    );
    if (aRes.error) {
      const text = await recordDbError(admin, opts.userId ?? null, "DB_ASSIGNMENT_SELECT (push)", aRes.error);
      result.ok = false;
      result.errors.push(text);
      return result;
    }
    const rawA = ((aRes.data ?? []) as Record<string, unknown>[])[0];
    if (!rawA) {
      await reconcileAssignmentLinks(admin, assignmentId, []);
      return result;
    }
    const assignment = mapAssignmentRow(rawA);
    const jRes = await runAppQuery(admin, appDb, `DB_JOB_SELECT (push assignment) job=${assignment.job_id}`, "app", (client) =>
      client.from(JOB_TABLE).select("*").eq("id", assignment.job_id).limit(1)
    );
    if (jRes.error) {
      const text = await recordDbError(admin, opts.userId ?? null, "DB_JOB_SELECT (push assignment)", jRes.error);
      result.ok = false;
      result.errors.push(text);
      return result;
    }
    const rawJ = ((jRes.data ?? []) as Record<string, unknown>[])[0];
    if (!rawJ) {
      await reconcileAssignmentLinks(admin, assignmentId, []);
      return result;
    }
    const job = mapJobRow(rawJ);
    const ownerName = await getOwnerDisplayName(admin, job.owner_id, appDb);
    result.assignments = 1;
    await pushAssignmentToWorkerConnections(admin, job, assignment, ownerName);
    return result;
  } catch (e) {
    const text = `pushAssignmentById lỗi · assignment=${assignmentId} · ${errorMessage(e)}`;
    console.error(`[CrewSync GoogleCalendar] ${text}`);
    result.ok = false;
    result.errors.push(text);
    return result;
  }
}

export async function removeAssignmentsFromGoogle(assignmentIds: string[]): Promise<void> {
  if (!isSupabaseAdminConfigured() || assignmentIds.length === 0) return;
  try {
    const admin = getSupabaseAdmin();
    const cache = new Map<string, GoogleCalendarConnection | null>();
    for (const id of assignmentIds) {
      await reconcileAssignmentLinks(admin, id, [], cache);
    }
  } catch (e) {
    console.error(`[CrewSync GoogleCalendar] removeAssignmentsFromGoogle lỗi · ${errorMessage(e)}`);
  }
}

export async function removeDeclinedAssignmentFromGoogle(
  assignmentId: string,
  workerUserId: string,
  jobTitle: string | null,
  jobDate: string | null
): Promise<void> {
  await removeAssignmentsFromGoogle([assignmentId]);
  if (!jobTitle || !jobDate || !isSupabaseAdminConfigured()) return;

  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from(JOB_TABLE)
    .select("id,title")
    .eq("owner_id", workerUserId)
    .eq("source", "google_calendar")
    .eq("job_date", jobDate);
  if (error) {
    console.error(`[CrewSync GoogleCalendar] DECLINED_SHADOW_LOOKUP_FAILED · assignment=${assignmentId} · ${error.message}`);
    return;
  }

  const normalizeTitle = (value: string) =>
    normalizeVi(value).replace(/\[[^\]]*\]/g, " ").replace(/\bdi phu\b/g, " ").replace(/\s+/g, " ").trim();
  const targetTitle = normalizeTitle(jobTitle);
  if (!targetTitle) return;

  for (const candidate of (data ?? []) as Array<{ id: string; title: string | null }>) {
    const title = candidate.title ?? "";
    if (!/\bdi phu\b/.test(normalizeVi(title))) continue;
    if (!normalizeTitle(title).includes(targetTitle)) continue;

    const { data: assignmentRows, error: assignmentError } = await admin
      .from("assignments")
      .select("id")
      .eq("job_id", candidate.id)
      .limit(1);
    if (assignmentError) {
      console.error(
        `[CrewSync GoogleCalendar] DECLINED_SHADOW_ASSIGNMENT_LOOKUP_FAILED · job=${candidate.id} · ${assignmentError.message}`
      );
      continue;
    }
    if ((assignmentRows ?? []).length > 0) continue;

    await removeJobFromGoogle(candidate.id);
    const { error: deleteError } = await admin
      .from(JOB_TABLE)
      .delete()
      .eq("id", candidate.id)
      .eq("owner_id", workerUserId)
      .eq("source", "google_calendar");
    if (deleteError) {
      console.error(
        `[CrewSync GoogleCalendar] DECLINED_SHADOW_DELETE_FAILED · job=${candidate.id} · ${deleteError.message}`
      );
    }
  }
}

export async function removeJobFromGoogle(jobId: string, assignmentIds: string[] = []): Promise<void> {
  if (!isSupabaseAdminConfigured()) return;
  try {
    const admin = getSupabaseAdmin();
    const cache = new Map<string, GoogleCalendarConnection | null>();
    const jobLinks = await getLinksForEntity(admin, "job", jobId);
    await deleteLinksAndEvents(admin, jobLinks, cache);
    for (const aid of assignmentIds) {
      await reconcileAssignmentLinks(admin, aid, [], cache);
    }
  } catch (e) {
    console.error(`[CrewSync GoogleCalendar] removeJobFromGoogle lỗi · job=${jobId} · ${errorMessage(e)}`);
  }
}

export async function pushAssignedJobsForConnection(
  conn: GoogleCalendarConnection,
  opts: SyncOptions = {}
): Promise<PushResult> {
  const result: PushResult = { ok: true, job_pushed: false, assignments: 0, errors: [] };
  if (!conn.sync_assigned_jobs || !conn.calendar_id || !conn.google_email) return result;
  try {
    const admin = getSupabaseAdmin();
    const appDb = resolveAppDb(opts.token);
    const email = conn.google_email.trim().toLowerCase();
    // Phân công của AE thuộc chủ job khác → ưu tiên service_role, fallback về client người dùng.
    const aRes = await runAppQuery(admin, appDb, `DB_ASSIGNED_SELECT email=${email}`, "admin", (client) =>
      client.from("assignments").select("*").ilike("worker_email", email)
    );
    if (aRes.error) {
      const text = await recordDbError(admin, conn.user_id, "DB_ASSIGNED_SELECT", aRes.error);
      result.ok = false;
      result.errors.push(text);
      return result;
    }
    const assignments = ((aRes.data ?? []) as Record<string, unknown>[]).map(mapAssignmentRow);
    const ownerNameCache = new Map<string, string>();
    for (const assignment of assignments) {
      if (assignment.response_status === "declined" || assignment.hidden_by_crew) {
        await reconcileAssignmentLinks(admin, assignment.id, []);
        continue;
      }
      const jRes = await runAppQuery(admin, appDb, `DB_JOB_SELECT (assigned) job=${assignment.job_id}`, "admin", (client) =>
        client.from(JOB_TABLE).select("*").eq("id", assignment.job_id).limit(1)
      );
      if (jRes.error) {
        const text = await recordDbError(admin, conn.user_id, "DB_JOB_SELECT (assigned)", jRes.error);
        result.ok = false;
        result.errors.push(text);
        continue;
      }
      const rawJ = ((jRes.data ?? []) as Record<string, unknown>[])[0];
      if (!rawJ) continue;
      const job = mapJobRow(rawJ);
      if (job.owner_id === conn.user_id) continue;
      let ownerName = ownerNameCache.get(job.owner_id);
      if (!ownerName) {
        ownerName = await getOwnerDisplayName(admin, job.owner_id, appDb);
        ownerNameCache.set(job.owner_id, ownerName);
      }
      const res = await pushEventForConnection(
        admin,
        conn,
        "assignment",
        assignment.id,
        buildAssignmentEventResource(job, assignment, ownerName)
      );
      if (res.ok) {
        result.assignments += 1;
        await clearConnectionError(admin, conn.user_id);
      } else if (res.error) {
        result.ok = false;
        result.errors.push(`Đồng bộ việc được book sang Google Lịch thất bại: ${res.error}`);
      }
    }
    return result;
  } catch (e) {
    const text = `pushAssignedJobsForConnection lỗi · ${errorMessage(e)}`;
    console.error(`[CrewSync GoogleCalendar] ${text}`);
    result.ok = false;
    result.errors.push(text);
    return result;
  }
}

export async function pushAllLocalForUser(userId: string, opts: SyncOptions = {}): Promise<PushResult> {
  const result: PushResult = { ok: true, job_pushed: false, assignments: 0, errors: [] };
  if (!isSupabaseAdminConfigured()) return result;
  try {
    const admin = getSupabaseAdmin();
    const appDb = resolveAppDb(opts.token);
    const conn = await loadConnection(userId, admin);
    if (!conn?.calendar_id) return result;
    const jobsRes = await runAppQuery(admin, appDb, `DB_JOBS_SELECT (push all) user=${userId}`, "app", (client) =>
      client.from(JOB_TABLE).select("*").eq("owner_id", userId)
    );
    if (jobsRes.error) {
      const text = await recordDbError(admin, userId, "DB_JOBS_SELECT (push all)", jobsRes.error);
      result.ok = false;
      result.errors.push(text);
      return result;
    }
    for (const row of (jobsRes.data ?? []) as Record<string, unknown>[]) {
      const job = mapJobRow(row);
      if (job.source === "google_calendar") continue;
      const pushed = await pushJobAndAssignments(job.id, { ...opts, userId });
      if (pushed.job_pushed) result.job_pushed = true;
      result.assignments += pushed.assignments;
      if (!pushed.ok) {
        result.ok = false;
        result.errors.push(...pushed.errors);
      }
    }
    if (conn.sync_assigned_jobs) {
      const assigned = await pushAssignedJobsForConnection(conn, opts);
      if (!assigned.ok) {
        result.ok = false;
        result.errors.push(...assigned.errors);
      }
    }
    return result;
  } catch (e) {
    const text = `pushAllLocalForUser lỗi · user=${userId} · ${errorMessage(e)}`;
    console.error(`[CrewSync GoogleCalendar] ${text}`);
    result.ok = false;
    result.errors.push(text);
    return result;
  }
}

/* ------------------------------------------------------------------ */
/* Pull Google Calendar -> CrewSync                                    */
/* ------------------------------------------------------------------ */

interface GoogleEventDateTime {
  date?: string;
  dateTime?: string;
  timeZone?: string;
}

interface GoogleCalendarEvent {
  id?: string;
  status?: string;
  etag?: string;
  summary?: string;
  description?: string;
  location?: string;
  start?: GoogleEventDateTime;
  end?: GoogleEventDateTime;
  extendedProperties?: { private?: Record<string, string> };
}

function vnPartsFromDateTime(dt: string): { date: string; time: string } | null {
  const d = new Date(dt);
  if (Number.isNaN(d.getTime())) return null;
  try {
    const fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: GOOGLE_TIMEZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    const parts: Record<string, string> = {};
    for (const p of fmt.formatToParts(d)) {
      if (p.type !== "literal") parts[p.type] = p.value;
    }
    return {
      date: `${parts.year}-${parts.month}-${parts.day}`,
      time: `${parts.hour}:${parts.minute}`,
    };
  } catch {
    return null;
  }
}

interface ParsedGoogleJobFields {
  title: string;
  job_date: string;
  end_date: string | null;
  time_range: string | null;
  location: string | null;
  area_code: string | null;
}

function parseGoogleEventToJobFields(ev: GoogleCalendarEvent, existing?: Job | null): ParsedGoogleJobFields | null {
  if (!ev.start) return null;
  const title = (ev.summary ?? "").trim() || "(Chưa đặt tên job từ Google Lịch)";
  const location = ev.location?.trim() || null;
  let jobDate = "";
  let endDateInclusive: string | null = null;
  let timeRange: string | null = null;

  if (ev.start.date) {
    jobDate = ev.start.date.slice(0, 10);
    if (ev.end?.date) {
      const endExclusive = ev.end.date.slice(0, 10);
      const endInclusive = addDaysYmd(endExclusive, -1);
      if (endInclusive && endInclusive >= jobDate && endInclusive !== jobDate) endDateInclusive = endInclusive;
    }
    timeRange = null;
  } else if (ev.start.dateTime) {
    const start = vnPartsFromDateTime(ev.start.dateTime);
    if (!start) return null;
    jobDate = start.date;
    let endTime: string | null = null;
    if (ev.end?.dateTime) {
      const end = vnPartsFromDateTime(ev.end.dateTime);
      if (end) {
        endTime = end.time;
        if (end.date > start.date && end.time === "00:00") {
          const prev = addDaysYmd(end.date, -1);
          if (prev > start.date) endDateInclusive = prev;
        } else if (end.date > start.date) {
          endDateInclusive = end.date;
        }
      }
    }
    timeRange = endTime ? `${start.time} - ${endTime}` : start.time;
  } else {
    return null;
  }
  if (!jobDate) return null;

  const areaCode =
    resolveAreaCode(location) ||
    resolveAreaCode(title) ||
    resolveAreaCode(existing?.location ?? "") ||
    resolveAreaCode(existing?.title ?? "") ||
    existing?.area_code ||
    null;

  return {
    title,
    job_date: jobDate,
    end_date: endDateInclusive,
    time_range: timeRange ?? existing?.time_range ?? null,
    location,
    area_code: areaCode,
  };
}

function parseGoogleEventPrice(ev: GoogleCalendarEvent): number | null {
  const titlePrice = parseMoneyFromText(ev.summary);
  if (titlePrice != null) return titlePrice;
  const descriptionPrice = ev.description?.match(/^[ \t]*giá[ \t]*[:：][ \t]*(.*?)[ \t]*$/imu)?.[1];
  return descriptionPrice ? parseMoneyFromText(descriptionPrice) : null;
}

function parseStoredJobPrice(title: string | null, notes: string | null): number | null {
  const titlePrice = parseMoneyFromText(title);
  if (titlePrice != null) return titlePrice;
  const noteText = notes ?? "";
  const priceLine = noteText.match(/^[ \t]*giá[ \t]*[:：][ \t]*(.*?)[ \t]*$/imu)?.[1];
  if (priceLine) {
    const price = parseMoneyFromText(priceLine);
    if (price != null) return price;
  }
  const legacyHint = noteText.match(
    /^[ \t]*gợi ý tiền từ tiêu đề google lịch:[ \t]*(.*?)[ \t]*\(chưa chốt giá\)\.?[ \t]*$/imu
  )?.[1];
  if (legacyHint) {
    const price = parseMoneyFromText(legacyHint);
    if (price != null) return price;
  }
  return parseMoneyFromText(noteText);
}

function stripLegacyGooglePriceHint(notes: string | null): string | null {
  if (!notes) return notes;
  const lines = notes.split(/\r?\n/);
  const filtered = lines.filter(
    (line) => !/^[ \t]*gợi ý tiền từ tiêu đề google lịch:.*\(chưa chốt giá\)\.?[ \t]*$/iu.test(line)
  );
  if (filtered.length === lines.length) return notes;
  const cleaned = filtered.join("\n").trim();
  return cleaned || null;
}

export interface StoredPriceBackfillResult {
  updated: number;
  errors: string[];
}

/** Repairs zero-priced jobs already stored, including imports that no longer have a Calendar event link. */
export async function backfillZeroPriceJobsFromText(
  userId: string,
  opts: SyncOptions = {}
): Promise<StoredPriceBackfillResult> {
  const result: StoredPriceBackfillResult = { updated: 0, errors: [] };
  if (!isSupabaseAdminConfigured()) {
    return { ...result, errors: ["Chưa cấu hình SUPABASE_SERVICE_ROLE_KEY."] };
  }
  const admin = getSupabaseAdmin();
  const appDb = resolveAppDb(opts.token);
  const pageSize = 500;
  const candidates: Record<string, unknown>[] = [];

  for (let offset = 0; ; offset += pageSize) {
    const selectRes = await runAppQuery(admin, appDb, "DB_ZERO_PRICE_JOBS_SELECT", "app", (client) =>
      client
        .from(JOB_TABLE)
        .select("id,title,notes,total_price")
        .eq("owner_id", userId)
        .or("total_price.is.null,total_price.eq.0")
        .order("id", { ascending: true })
        .range(offset, offset + pageSize - 1)
    );
    if (selectRes.error) {
      result.errors.push(await recordDbError(admin, userId, "DB_ZERO_PRICE_JOBS_SELECT", selectRes.error));
      return result;
    }
    const page = (selectRes.data ?? []) as Record<string, unknown>[];
    candidates.push(...page);
    if (page.length < pageSize) break;
  }

  for (const job of candidates) {
    const id = asText(job.id);
    if (!id || Number(job.total_price) > 0) continue;
    const notes = typeof job.notes === "string" ? job.notes : null;
    const price = parseStoredJobPrice(asText(job.title), notes);
    if (price == null) continue;
    const cleanedNotes = stripLegacyGooglePriceHint(notes);
    const patch: Record<string, unknown> = { total_price: price };
    if (cleanedNotes !== notes) patch.notes = cleanedNotes;

    const updateRes = await runAppQuery(admin, appDb, `DB_ZERO_PRICE_JOB_UPDATE job=${id}`, "app", (client) =>
      client
        .from(JOB_TABLE)
        .update(patch)
        .eq("id", id)
        .eq("owner_id", userId)
        .or("total_price.is.null,total_price.eq.0")
        .select("id")
    );
    if (updateRes.error) {
      result.errors.push(await recordDbError(admin, userId, "DB_ZERO_PRICE_JOB_UPDATE", updateRes.error));
      continue;
    }
    if (Array.isArray(updateRes.data) && updateRes.data.length > 0) result.updated += 1;
  }

  return result;
}

/** Insert job kéo từ Google Lịch — thử client người dùng trước, fallback service_role. Lỗi luôn được trả về. */
async function insertGoogleSourcedJob(
  admin: SupabaseClient,
  appDb: SupabaseClient | null,
  payload: Record<string, unknown>
): Promise<{ id: string | null; error: PgErrorLike | null }> {
  const attempt = (row: Record<string, unknown>): Promise<DbResult> =>
    runAppQuery(admin, appDb, "DB_JOB_INSERT (google)", "app", (client) =>
      client.from(JOB_TABLE).insert(row).select("id").single()
    );
  let res = await attempt(payload);
  if (res.error) {
    const errText = `${res.error.code ?? ""} ${res.error.message ?? ""}`.toLowerCase();
    const missingOptional =
      errText.includes("source") ||
      errText.includes("needs_details") ||
      res.error.code === "42703" ||
      res.error.code === "PGRST204";
    if (missingOptional) {
      // Bảng jobs chưa có 2 cột source/needs_details → thử lại không kèm 2 cột đó.
      const fallback = { ...payload };
      delete fallback.source;
      delete fallback.needs_details;
      res = await attempt(fallback);
    }
  }
  if (res.error) return { id: null, error: res.error };
  const row = res.data as { id?: string } | null;
  if (!row?.id) return { id: null, error: { message: "Supabase không trả về id của job vừa tạo." } };
  return { id: String(row.id), error: null };
}

export interface PullSummary {
  connected: boolean;
  calendar_selected: boolean;
  pulled: number;
  created: number;
  updated: number;
  cancelled: number;
  skipped: number;
  /** Số sự kiện xử lý thất bại vì lỗi DB/Google (không bị bỏ qua âm thầm). */
  failed?: number;
  error?: string;
  errors?: string[];
  debug?: SyncDebug;
}

async function processPulledEvent(
  admin: SupabaseClient,
  appDb: SupabaseClient | null,
  userId: string,
  conn: GoogleCalendarConnection,
  ev: GoogleCalendarEvent,
  linksByEvent: Map<string, EventLinkRow>,
  summary: PullSummary,
  filterPrefix: (title: string) => boolean
): Promise<void> {
  const eventId = ev.id;
  if (!eventId) return;
  const etag = ev.etag ?? null;
  const eventCancelled = ev.status === "cancelled";
  const link = linksByEvent.get(eventId);
  const fail = async (label: string, error: PgErrorLike): Promise<void> => {
    summary.failed = (summary.failed ?? 0) + 1;
    const text = await recordDbError(admin, userId, label, error);
    summary.errors = [...(summary.errors ?? []), text];
  };

  if (link) {
    if (link.entity_type === "assignment") {
      if (etag && link.last_etag && etag === link.last_etag) {
        summary.skipped += 1;
        return;
      }
      // Sự kiện được book trên lịch của AE: KHÔNG ghi đè job gốc của chủ job.
      if (eventCancelled) {
        await deleteLink(admin, link);
        linksByEvent.delete(eventId);
      } else {
        await updateLinkEtag(admin, link, etag);
        linksByEvent.set(eventId, { ...link, last_etag: etag });
      }
      summary.skipped += 1;
      return;
    }
    const jobRes = await runAppQuery(admin, appDb, `DB_JOB_SELECT (pull) job=${link.entity_id}`, "app", (client) =>
      client.from(JOB_TABLE).select("*").eq("id", link.entity_id).eq("owner_id", userId).limit(1)
    );
    if (jobRes.error) {
      await fail("DB_JOB_SELECT (pull)", jobRes.error);
      return;
    }
    const jobRow = ((jobRes.data ?? []) as Record<string, unknown>[])[0];
    if (!jobRow) {
      await deleteLink(admin, link);
      linksByEvent.delete(eventId);
      summary.skipped += 1;
      return;
    }
    const job = mapJobRow(jobRow);
    if (!eventCancelled && etag && link.last_etag && etag === link.last_etag) {
      const importedPrice = job.total_price > 0 ? null : parseGoogleEventPrice(ev);
      if (importedPrice == null) {
        summary.skipped += 1;
        return;
      }
      const backfillRes = await runAppQuery(
        admin,
        appDb,
        `DB_JOB_PRICE_BACKFILL (pull) job=${job.id}`,
        "app",
        (client) =>
          client
            .from(JOB_TABLE)
            .update({ total_price: importedPrice, notes: stripLegacyGooglePriceHint(job.notes) })
            .eq("id", job.id)
            .eq("owner_id", userId)
            .or("total_price.is.null,total_price.eq.0")
            .select("id")
      );
      if (backfillRes.error) {
        await fail("DB_JOB_PRICE_BACKFILL (pull)", backfillRes.error);
        return;
      }
      if (!Array.isArray(backfillRes.data) || backfillRes.data.length === 0) {
        summary.skipped += 1;
        return;
      }
      summary.pulled += 1;
      summary.updated += 1;
      await updateLinkEtag(admin, link, etag);
      linksByEvent.set(eventId, { ...link, last_etag: etag });
      return;
    }
    summary.pulled += 1;
    if (eventCancelled) {
      const cancelNote = "Google Lịch: sự kiện đã bị xóa — job được chuyển sang Đã hủy.";
      const notes = job.notes?.includes("sự kiện đã bị xóa")
        ? job.notes
        : [job.notes, cancelNote].filter(Boolean).join("\n");
      const cancelRes = await runAppQuery(admin, appDb, `DB_JOB_CANCEL (pull) job=${job.id}`, "app", (client) =>
        client.from(JOB_TABLE).update({ status: "Đã hủy", notes }).eq("id", job.id).eq("owner_id", userId)
      );
      if (cancelRes.error) {
        await fail("DB_JOB_CANCEL (pull)", cancelRes.error);
        return;
      }
      summary.cancelled += 1;
      // Link cũ trỏ tới sự kiện đã bị xóa — gỡ link để lần sửa sau (nếu có) tạo sự kiện mới.
      await deleteLink(admin, link);
      linksByEvent.delete(eventId);
      return;
    }
    const parsed = parseGoogleEventToJobFields(ev, job);
    if (!parsed) {
      summary.skipped += 1;
      return;
    }
    const patch: Record<string, unknown> = {
      title: parsed.title,
      job_date: parsed.job_date,
      end_date: parsed.end_date,
      time_range: parsed.time_range,
      location: parsed.location,
      area_code: parsed.area_code,
    };
    const importedPrice = job.total_price > 0 ? null : parseGoogleEventPrice(ev);
    if ((parsed.location ?? "") !== (job.location ?? "")) patch.maps_url = null;
    const updRes = await runAppQuery(admin, appDb, `DB_JOB_UPDATE (pull) job=${job.id}`, "app", (client) =>
      client.from(JOB_TABLE).update(patch).eq("id", job.id).eq("owner_id", userId)
    );
    if (updRes.error) {
      await fail("DB_JOB_UPDATE (pull)", updRes.error);
      return;
    }
    if (importedPrice != null) {
      const priceRes = await runAppQuery(
        admin,
        appDb,
        `DB_JOB_PRICE_BACKFILL (pull) job=${job.id}`,
        "app",
        (client) =>
          client
            .from(JOB_TABLE)
            .update({ total_price: importedPrice, notes: stripLegacyGooglePriceHint(job.notes) })
            .eq("id", job.id)
            .eq("owner_id", userId)
            .or("total_price.is.null,total_price.eq.0")
      );
      if (priceRes.error) {
        await fail("DB_JOB_PRICE_BACKFILL (pull)", priceRes.error);
        return;
      }
    }
    summary.updated += 1;
    await updateLinkEtag(admin, link, etag);
    linksByEvent.set(eventId, { ...link, last_etag: etag });
    return;
  }

  if (eventCancelled) {
    summary.skipped += 1;
    return;
  }

  const priv = ev.extendedProperties?.private ?? {};
  if (priv.crewsync_source === "1") {
    const entityType = priv.crewsync_entity_type;
    const entityId = priv.crewsync_entity_id;
    if (entityType === "assignment") {
      // Lịch của AE chứa job đi phụ — bỏ qua để không tạo/ghi đè job gốc.
      summary.skipped += 1;
      return;
    }
    if (entityType === "job" && entityId) {
      const existRes = await runAppQuery(admin, appDb, `DB_JOB_SELECT (adopt) job=${entityId}`, "app", (client) =>
        client.from(JOB_TABLE).select("id").eq("id", entityId).eq("owner_id", userId).limit(1)
      );
      if (existRes.error) {
        await fail("DB_JOB_SELECT (adopt)", existRes.error);
        return;
      }
      const existingJob = ((existRes.data ?? []) as Record<string, unknown>[])[0];
      if (existingJob) {
        await saveLink(admin, {
          user_id: userId,
          entity_type: "job",
          entity_id: entityId,
          calendar_id: conn.calendar_id as string,
          google_event_id: eventId,
          last_etag: etag,
          last_synced_at: new Date().toISOString(),
        });
        linksByEvent.set(eventId, {
          user_id: userId,
          entity_type: "job",
          entity_id: entityId,
          calendar_id: conn.calendar_id as string,
          google_event_id: eventId,
          last_etag: etag,
          last_synced_at: new Date().toISOString(),
        });
      }
      summary.skipped += 1;
      return;
    }
  }

  const title = (ev.summary ?? "").trim();
  if (!title || !ev.start) {
    summary.skipped += 1;
    return;
  }
  if (!filterPrefix(title)) {
    summary.skipped += 1;
    return;
  }

  const parsed = parseGoogleEventToJobFields(ev, null);
  if (!parsed) {
    summary.skipped += 1;
    return;
  }
  const importedPrice = parseGoogleEventPrice(ev);
  const noteLines: string[] = [];
  if (ev.description?.trim()) noteLines.push(ev.description.trim());
  noteLines.push("Tạo tự động từ Google Lịch.");

  // Điền đủ mọi cột NOT NULL của bảng jobs (status KHÔNG được null).
  const insertPayload: Record<string, unknown> = {
    owner_id: userId,
    title: parsed.title,
    job_date: parsed.job_date,
    end_date: parsed.end_date,
    time_range: parsed.time_range,
    area_code: parsed.area_code ?? "KHÁC",
    package_code: PACKAGE_NEGOTIATED,
    location: parsed.location,
    maps_url: null,
    total_price: importedPrice ?? 0,
    deposit: 0,
    other_expenses: 0,
    status: "Mới",
    notes: noteLines.join("\n"),
    source: "google_calendar",
    needs_details: true,
  };
  const inserted = await insertGoogleSourcedJob(admin, appDb, insertPayload);
  if (inserted.error || !inserted.id) {
    await fail("DB_JOB_INSERT (google)", inserted.error ?? { message: "Không tạo được job từ sự kiện Google." });
    return;
  }
  const newJobId = inserted.id;
  const now = new Date().toISOString();
  await saveLink(admin, {
    user_id: userId,
    entity_type: "job",
    entity_id: newJobId,
    calendar_id: conn.calendar_id as string,
    google_event_id: eventId,
    last_etag: etag,
    last_synced_at: now,
  });
  linksByEvent.set(eventId, {
    user_id: userId,
    entity_type: "job",
    entity_id: newJobId,
    calendar_id: conn.calendar_id as string,
    google_event_id: eventId,
    last_etag: etag,
    last_synced_at: now,
  });
  summary.created += 1;
  summary.pulled += 1;
}

export async function pullFromGoogle(userId: string, opts: SyncOptions = {}): Promise<PullSummary> {
  const base: PullSummary = {
    connected: false,
    calendar_selected: false,
    pulled: 0,
    created: 0,
    updated: 0,
    cancelled: 0,
    skipped: 0,
    failed: 0,
    errors: [],
  };
  if (!isSupabaseAdminConfigured()) {
    return { ...base, error: "Chưa cấu hình SUPABASE_SERVICE_ROLE_KEY." };
  }
  const admin = getSupabaseAdmin();
  const appDb = resolveAppDb(opts.token);
  const conn = await loadConnection(userId, admin);
  if (!conn) return base;
  if (!conn.calendar_id) return { ...base, connected: true, calendar_selected: false };

  let token: string;
  try {
    token = await getValidAccessToken(admin, conn);
  } catch (e) {
    const msg = errorMessage(e);
    await markConnectionError(admin, userId, msg);
    return { ...base, connected: true, calendar_selected: true, error: msg, errors: [msg] };
  }

  const calendarId = conn.calendar_id;
  const summary: PullSummary = { ...base, connected: true, calendar_selected: true };
  const mode = conn.sync_mode;
  const prefixes = conn.sync_prefixes;
  const filterPrefix = (title: string): boolean => {
    if (mode === "dedicated" || mode === "all") return true;
    const upper = title.trim().toUpperCase();
    return prefixes.some((p) => {
      const needle = p.trim().toUpperCase();
      return needle.length > 0 && upper.startsWith(needle);
    });
  };

  const debug: SyncDebug = {
    google_events: 0,
    google_pages: 0,
    used_sync_token: false,
    full_sync: opts.fullSync === true,
    sync_mode: mode,
    sync_prefixes: prefixes,
    local_jobs: 0,
    local_assignments: 0,
    used_user_scoped_db: appDb !== null,
  };
  summary.debug = debug;

  const { data: linkRows, error: linkErr } = await admin
    .from("google_calendar_event_links")
    .select("*")
    .eq("user_id", userId)
    .eq("calendar_id", calendarId);
  if (linkErr) {
    const text = await recordDbError(admin, userId, "DB_LINKS_SELECT (pull)", linkErr);
    summary.errors = [...(summary.errors ?? []), text];
  }
  const linksByEvent = new Map<string, EventLinkRow>();
  for (const row of (linkRows ?? []) as Record<string, unknown>[]) {
    const link = mapLinkRow(row);
    if (link.google_event_id) linksByEvent.set(link.google_event_id, link);
  }

  let syncToken = conn.sync_token;
  if (opts.fullSync && syncToken) {
    // Quét lại toàn bộ: bỏ sync_token cũ (kể cả trong DB) để Google trả về toàn bộ cửa sổ thời gian.
    syncToken = null;
    const { error: clearErr } = await admin
      .from("google_calendar_connections")
      .update({ sync_token: null })
      .eq("user_id", userId);
    if (clearErr) {
      const text = await recordDbError(admin, userId, "DB_SYNC_TOKEN_CLEAR", clearErr);
      summary.errors = [...(summary.errors ?? []), text];
    }
  }
  let restarted = false;
  const timeMin = new Date(Date.now() - 30 * 86400000).toISOString();
  const timeMax = new Date(Date.now() + 365 * 86400000).toISOString();

  try {
    let pageToken: string | undefined;
    let nextSyncToken: string | null = null;
    for (let guard = 0; guard < 50; guard += 1) {
      const params = new URLSearchParams({ maxResults: "250", showDeleted: "true" });
      // Google cấm gửi kèm timeMin/timeMax/singleEvents/orderBy khi dùng syncToken.
      if (syncToken) params.set("syncToken", syncToken);
      else {
        params.set("timeMin", timeMin);
        params.set("timeMax", timeMax);
        params.set("singleEvents", "false");
      }
      if (pageToken) params.set("pageToken", pageToken);
      debug.used_sync_token = Boolean(syncToken);

      let data: { items?: GoogleCalendarEvent[]; nextPageToken?: string; nextSyncToken?: string };
      try {
        data = await googleJson<{ items?: GoogleCalendarEvent[]; nextPageToken?: string; nextSyncToken?: string }>(
          token,
          `${GOOGLE_CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events?${params.toString()}`
        );
      } catch (e) {
        if (e instanceof GoogleApiError && e.status === 410 && !restarted) {
          restarted = true;
          syncToken = null;
          pageToken = undefined;
          const { error: clearErr } = await admin
            .from("google_calendar_connections")
            .update({ sync_token: null })
            .eq("user_id", userId);
          if (clearErr) {
            const text = await recordDbError(admin, userId, "DB_SYNC_TOKEN_CLEAR (410)", clearErr);
            summary.errors = [...(summary.errors ?? []), text];
          }
          continue;
        }
        throw e;
      }

      debug.google_pages += 1;
      const items = data.items ?? [];
      debug.google_events += items.length;
      for (const ev of items) {
        await processPulledEvent(admin, appDb, userId, conn, ev, linksByEvent, summary, filterPrefix);
      }
      if (data.nextPageToken) {
        pageToken = data.nextPageToken;
        continue;
      }
      nextSyncToken = data.nextSyncToken ?? null;
      break;
    }

    const now = new Date().toISOString();
    const { error: updErr } = await admin
      .from("google_calendar_connections")
      .update({ sync_token: nextSyncToken ?? syncToken, last_synced_at: now, last_error: null })
      .eq("user_id", userId);
    if (updErr) {
      const text = await recordDbError(admin, userId, "DB_SYNC_TOKEN_UPDATE", updErr);
      summary.errors = [...(summary.errors ?? []), text];
    }
    return summary;
  } catch (e) {
    const msg = errorMessage(e);
    await markConnectionError(admin, userId, msg);
    return { ...summary, error: msg, errors: [...(summary.errors ?? []), msg] };
  }
}

/* ------------------------------------------------------------------ */
/* Two-way sync orchestrator                                           */
/* ------------------------------------------------------------------ */

export interface TwoWaySyncResult extends PullSummary {
  pushed_jobs?: number;
}

export async function runTwoWaySync(userId: string, opts: SyncOptions = {}): Promise<TwoWaySyncResult> {
  if (!isSupabaseAdminConfigured()) {
    return {
      connected: false,
      calendar_selected: false,
      pulled: 0,
      created: 0,
      updated: 0,
      cancelled: 0,
      skipped: 0,
      error: "Chưa cấu hình SUPABASE_SERVICE_ROLE_KEY.",
    };
  }
  const admin = getSupabaseAdmin();
  const appDb = resolveAppDb(opts.token);
  const conn = await loadConnection(userId, admin);
  if (!conn) {
    return {
      connected: false,
      calendar_selected: false,
      pulled: 0,
      created: 0,
      updated: 0,
      cancelled: 0,
      skipped: 0,
      error: "Không đọc được kết nối Google Lịch của bạn (google_calendar_connections).",
    };
  }
  if (!conn.calendar_id) {
    return { connected: true, calendar_selected: false, pulled: 0, created: 0, updated: 0, cancelled: 0, skipped: 0 };
  }

  const pull = await pullFromGoogle(userId, opts);
  const errors = [...(pull.errors ?? [])];
  const debug: SyncDebug = pull.debug ?? {
    google_events: 0,
    google_pages: 0,
    used_sync_token: false,
    full_sync: opts.fullSync === true,
    sync_mode: conn.sync_mode,
    sync_prefixes: conn.sync_prefixes,
    local_jobs: 0,
    local_assignments: 0,
    used_user_scoped_db: appDb !== null,
  };

  const freshConn = await loadConnection(userId, admin);
  let pushedJobs = 0;
  if (freshConn?.calendar_id) {
    const jobsRes = await runAppQuery(admin, appDb, `DB_JOBS_SELECT (sync) user=${userId}`, "app", (client) =>
      client.from(JOB_TABLE).select("*").eq("owner_id", userId)
    );
    if (jobsRes.error) {
      const text = await recordDbError(admin, userId, "DB_JOBS_SELECT (sync)", jobsRes.error);
      errors.push(text);
      return { ...pull, pushed_jobs: 0, errors, debug, error: pull.error ?? text };
    }
    const rows = (jobsRes.data ?? []) as Record<string, unknown>[];
    debug.local_jobs = rows.length;
    for (const row of rows) {
      const job = mapJobRow(row);
      if (job.source === "google_calendar") continue;
      const pushed = await pushJobAndAssignments(job.id, { token: opts.token, userId });
      if (pushed.job_pushed) pushedJobs += 1;
      debug.local_assignments += pushed.assignments;
      if (!pushed.ok) errors.push(...pushed.errors);
    }
    if (freshConn.sync_assigned_jobs) {
      const assigned = await pushAssignedJobsForConnection(freshConn, { token: opts.token });
      if (!assigned.ok) errors.push(...assigned.errors);
    }
    const { error: tsErr } = await admin
      .from("google_calendar_connections")
      .update({ last_synced_at: new Date().toISOString() })
      .eq("user_id", userId);
    if (tsErr) {
      const text = await recordDbError(admin, userId, "DB_LAST_SYNCED_UPDATE", tsErr);
      errors.push(text);
    }
  }
  const uniqueErrors = Array.from(new Set(errors));
  return {
    ...pull,
    pushed_jobs: pushedJobs,
    errors: uniqueErrors,
    debug,
    ...(uniqueErrors.length > 0 && !pull.error ? { error: uniqueErrors[0] } : {}),
  };
}

/** Dùng khi webhook báo có thay đổi: chỉ kéo biến động mới. */
export async function pullByChannel(channelId: string): Promise<void> {
  if (!isSupabaseAdminConfigured()) return;
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("google_calendar_connections")
    .select("user_id")
    .eq("channel_id", channelId)
    .limit(1);
  if (error) {
    logDbError("DB_CONNECTION_SELECT (webhook)", error);
    return;
  }
  if (!data || data.length === 0) return;
  const userId = String((data[0] as Record<string, unknown>).user_id ?? "");
  if (!userId) return;
  // Webhook không có JWT người dùng → chỉ đọc/ghi được bảng jobs nếu service_role có quyền (GRANT).
  await pullFromGoogle(userId);
}

/** Ghi chú helper dùng chung cho API routes khi cần format job card (không gửi total_wage đi đâu cả). */
export function isJobGoogleSourced(job: Pick<Job, "source" | "needs_details">): boolean {
  return job.source === "google_calendar" || job.needs_details === true;
}

export type { JobWithAssignments };
