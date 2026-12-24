"use client";

import { getSupabase } from "./supabase";

export type GoogleSyncMode = "dedicated" | "prefix_filter" | "all";

export interface GoogleCalendarStatus {
  connected: boolean;
  configured?: boolean;
  google_email: string | null;
  calendar_id: string | null;
  calendar_name: string | null;
  sync_mode: GoogleSyncMode;
  sync_prefixes: string[];
  sync_assigned_jobs: boolean;
  last_synced_at: string | null;
  last_error: string | null;
  channel_expiration?: string | null;
  has_sheets_scope: boolean;
  sheet_id: string | null;
  sheet_tab_name: string | null;
}

export interface GoogleCalendarEntry {
  id: string;
  summary: string;
  primary?: boolean;
  timeZone?: string | null;
  accessRole?: string | null;
  backgroundColor?: string | null;
}

export interface GoogleSyncDebug {
  google_events: number;
  google_pages: number;
  used_sync_token: boolean;
  full_sync: boolean;
  sync_mode: string;
  sync_prefixes: string[];
  local_jobs: number;
  local_assignments: number;
  used_user_scoped_db: boolean;
}

export interface GoogleSyncResult {
  connected: boolean;
  calendar_selected?: boolean;
  pulled: number;
  created: number;
  updated: number;
  cancelled: number;
  skipped: number;
  failed?: number;
  pushed_jobs?: number;
  error?: string;
  errors?: string[];
  debug?: GoogleSyncDebug;
}

export interface GoogleSettingsInput {
  action?: "create_dedicated" | "save";
  calendar_id?: string;
  calendar_name?: string;
  sync_mode?: GoogleSyncMode;
  sync_prefixes?: string[];
  sync_assigned_jobs?: boolean;
}

export type GooglePushPayload =
  | { action: "push_job"; job_id: string; removed_assignment_ids?: string[] }
  | { action: "push_assignment"; assignment_id: string }
  | { action: "delete_job"; job_id: string; assignment_ids?: string[] };

const AUTO_SYNC_THROTTLE_MS = 2 * 60 * 1000;
const AUTO_SYNC_KEY_PREFIX = "crewsync_gcal_autosync_";

let autoSyncInFlight = false;

async function accessToken(): Promise<string | null> {
  try {
    const { data } = await getSupabase().auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

async function gcalFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await accessToken();
  if (!token) throw new Error("Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.");
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    ...(init.body ? { "Content-Type": "application/json" } : {}),
    ...((init.headers as Record<string, string> | undefined) ?? {}),
  };
  const res = await fetch(path, { ...init, headers, cache: "no-store" });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const errObj = data as { error?: string; message?: string } | null;
    throw new Error(errObj?.error || errObj?.message || text || `HTTP ${res.status}`);
  }
  return data as T;
}

export async function connectGoogleCalendar(): Promise<string> {
  const data = await gcalFetch<{ url?: string }>("/api/google-calendar/connect", { method: "POST" });
  if (!data?.url) throw new Error("Không nhận được liên kết đăng nhập Google.");
  return data.url;
}

export async function getGoogleCalendarStatus(): Promise<GoogleCalendarStatus> {
  return gcalFetch<GoogleCalendarStatus>("/api/google-calendar/status");
}

export async function listGoogleCalendars(): Promise<GoogleCalendarEntry[]> {
  const data = await gcalFetch<{ calendars?: GoogleCalendarEntry[] }>("/api/google-calendar/calendars");
  return data?.calendars ?? [];
}

export async function saveGoogleCalendarSettings(
  input: GoogleSettingsInput
): Promise<{ status: GoogleCalendarStatus; warning?: string }> {
  return gcalFetch<{ status: GoogleCalendarStatus; warning?: string }>("/api/google-calendar/settings", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function runGoogleCalendarSync(fullSync = false): Promise<GoogleSyncResult> {
  return gcalFetch<GoogleSyncResult>("/api/google-calendar/sync", {
    method: "POST",
    body: JSON.stringify({ mode: "full", fullSync }),
  });
}

/** Quét lại toàn bộ: bỏ qua sync_token cũ, quét sự kiện từ -30 ngày đến +365 ngày rồi đẩy lại job CrewSync. */
export async function rescanGoogleCalendar(): Promise<GoogleSyncResult> {
  return runGoogleCalendarSync(true);
}

/** Đồng bộ nhẹ: chỉ kéo biến động từ Google về (incremental bằng syncToken), không đẩy lại toàn bộ job. */
export async function pullGoogleCalendarChanges(): Promise<GoogleSyncResult> {
  return gcalFetch<GoogleSyncResult>("/api/google-calendar/sync", {
    method: "POST",
    body: JSON.stringify({ mode: "pull" }),
  });
}

export async function disconnectGoogleCalendar(): Promise<void> {
  await gcalFetch<{ ok?: boolean }>("/api/google-calendar/disconnect", { method: "POST" });
}

/** Đẩy thay đổi lên Google Lịch ở nền — không bao giờ chặn thao tác lưu/xóa của người dùng. */
export function notifyGoogleCalendarPush(payload: GooglePushPayload): void {
  if (typeof window === "undefined") return;
  void (async () => {
    try {
      const token = await accessToken();
      if (!token) return;
      await fetch("/api/google-calendar/push", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        keepalive: true,
      });
    } catch {
      // bỏ qua lỗi mạng — Google Lịch chỉ là đồng bộ phụ
    }
  })();
}

/**
 * Với thao tác xóa vĩnh viễn: chờ API xác thực quyền sở hữu và xếp hàng xóa sự kiện Google
 * (API trả về ngay, việc xóa trên Google chạy nền phía server) rồi mới xóa job khỏi Supabase.
 */
export async function notifyGoogleCalendarDeleteJob(
  jobId: string,
  assignmentIds: string[]
): Promise<void> {
  try {
    const token = await accessToken();
    if (!token) return;
    await fetch("/api/google-calendar/push", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "delete_job", job_id: jobId, assignment_ids: assignmentIds }),
    });
  } catch {
    // không chặn việc xóa job
  }
}

export function markGoogleAutoSyncDone(userId: string): void {
  if (typeof window === "undefined" || !userId) return;
  try {
    window.localStorage.setItem(`${AUTO_SYNC_KEY_PREFIX}${userId}`, String(Date.now()));
  } catch {
    // ignore
  }
}

/**
 * Đồng bộ nhẹ ở nền khi mở app / quay lại tab: tối đa 1 lần mỗi 2 phút cho mỗi tài khoản.
 * Chỉ gọi `onUpdated` khi có thay đổi thực sự từ Google.
 */
export async function maybeAutoSyncGoogleCalendar(
  userId: string | null | undefined,
  onUpdated: () => void | Promise<void>
): Promise<void> {
  if (typeof window === "undefined" || !userId || autoSyncInFlight) return;
  const key = `${AUTO_SYNC_KEY_PREFIX}${userId}`;
  let last = 0;
  try {
    last = Number(window.localStorage.getItem(key) ?? 0) || 0;
  } catch {
    last = 0;
  }
  if (Date.now() - last < AUTO_SYNC_THROTTLE_MS) return;
  autoSyncInFlight = true;
  try {
    markGoogleAutoSyncDone(userId);
    const status = await getGoogleCalendarStatus();
    if (!status.connected || !status.calendar_id) return;
    const result = await pullGoogleCalendarChanges();
    if (result.error) return;
    if (result.pulled > 0 || result.created > 0 || result.updated > 0 || result.cancelled > 0) {
      await onUpdated();
    }
  } catch {
    // đồng bộ nền im lặng — không làm phiền người dùng
  } finally {
    autoSyncInFlight = false;
  }
}
