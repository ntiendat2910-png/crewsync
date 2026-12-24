import type { SupabaseClient } from "@supabase/supabase-js";
import type { JobWithAssignments } from "./types";

export interface StoredChatMessage {
  id: string;
  role: "user" | "model";
  text: string;
  jobs?: JobWithAssignments[];
  failed?: boolean;
}

const MAX_REMOTE = 400;

function localKey(userId: string): string {
  return `crewsync_chat_${userId}`;
}

function isValidMessage(value: unknown): value is StoredChatMessage {
  if (!value || typeof value !== "object") return false;
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.id === "string" &&
    (obj.role === "user" || obj.role === "model") &&
    typeof obj.text === "string"
  );
}

export function loadLocalChat(userId: string): StoredChatMessage[] {
  if (typeof window === "undefined" || !userId) return [];
  try {
    const raw = window.localStorage.getItem(localKey(userId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidMessage).map((m) => ({
      id: m.id,
      role: m.role,
      text: m.text,
      jobs: Array.isArray(m.jobs) && m.jobs.length > 0 ? m.jobs : undefined,
      failed: m.failed === true ? true : undefined,
    }));
  } catch {
    return [];
  }
}

export function saveLocalChat(userId: string, messages: StoredChatMessage[]): void {
  if (typeof window === "undefined" || !userId) return;
  try {
    window.localStorage.setItem(localKey(userId), JSON.stringify(messages));
  } catch {
    // quota exceeded / private mode — bỏ qua, Supabase vẫn là bản đồng bộ chính
  }
}

export function clearLocalChat(userId: string): void {
  if (typeof window === "undefined" || !userId) return;
  try {
    window.localStorage.removeItem(localKey(userId));
  } catch {
    // ignore
  }
}

/** Đọc lịch sử chat từ bảng `ai_chat_messages`. Trả null nếu bảng chưa được tạo / lỗi mạng. */
export async function fetchRemoteChat(supabase: SupabaseClient, userId: string): Promise<StoredChatMessage[] | null> {
  try {
    const { data, error } = await supabase
      .from("ai_chat_messages")
      .select("client_id,role,text,meta,created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: true })
      .limit(MAX_REMOTE);
    if (error) {
      console.warn(`[CrewSync Chat] ai_chat_messages chưa sẵn sàng: ${error.message}`);
      return null;
    }
    const rows = (data ?? []) as Array<Record<string, unknown>>;
    const out: StoredChatMessage[] = [];
    rows.forEach((row, index) => {
      const role = row.role === "model" || row.role === "assistant" ? "model" : "user";
      const text = typeof row.text === "string" ? row.text : "";
      if (!text) return;
      const meta = row.meta && typeof row.meta === "object" ? (row.meta as Record<string, unknown>) : {};
      const jobs = Array.isArray(meta.jobs) ? (meta.jobs as JobWithAssignments[]) : undefined;
      const clientId = typeof row.client_id === "string" && row.client_id ? row.client_id : "";
      out.push({
        id: clientId || `remote-${String(row.created_at ?? index)}-${index}`,
        role,
        text,
        jobs: jobs && jobs.length > 0 ? jobs : undefined,
        failed: meta.failed === true ? true : undefined,
      });
    });
    return out;
  } catch (e) {
    console.warn(`[CrewSync Chat] không đọc được ai_chat_messages: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

function toRemoteRow(userId: string, msg: StoredChatMessage): Record<string, unknown> {
  const meta: Record<string, unknown> = {};
  if (msg.jobs && msg.jobs.length > 0) meta.jobs = msg.jobs;
  if (msg.failed) meta.failed = true;
  return {
    user_id: userId,
    client_id: msg.id,
    role: msg.role,
    text: msg.text,
    meta,
  };
}

/** Lưu 1 tin nhắn lên Supabase (best-effort, không chặn UI nếu bảng chưa có). */
export async function insertRemoteChat(supabase: SupabaseClient, userId: string, msg: StoredChatMessage): Promise<void> {
  try {
    const { error } = await supabase.from("ai_chat_messages").insert(toRemoteRow(userId, msg));
    if (error) console.warn(`[CrewSync Chat] không lưu được tin nhắn lên Supabase: ${error.message}`);
  } catch (e) {
    console.warn(`[CrewSync Chat] không lưu được tin nhắn lên Supabase: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Đẩy toàn bộ lịch sử local lên Supabase khi bảng còn trống. */
export async function pushChatHistoryRemote(
  supabase: SupabaseClient,
  userId: string,
  messages: StoredChatMessage[]
): Promise<void> {
  if (messages.length === 0) return;
  try {
    const { error } = await supabase.from("ai_chat_messages").insert(messages.map((m) => toRemoteRow(userId, m)));
    if (error) console.warn(`[CrewSync Chat] không đồng bộ được lịch sử lên Supabase: ${error.message}`);
  } catch (e) {
    console.warn(`[CrewSync Chat] không đồng bộ được lịch sử lên Supabase: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Xóa lịch sử chat của tài khoản hiện tại trên Supabase (chỉ khi người dùng xác nhận Hội thoại mới). */
export async function deleteRemoteChat(supabase: SupabaseClient, userId: string): Promise<boolean> {
  try {
    const { error } = await supabase.from("ai_chat_messages").delete().eq("user_id", userId);
    if (error) {
      console.warn(`[CrewSync Chat] không xóa được ai_chat_messages: ${error.message}`);
      return false;
    }
    return true;
  } catch (e) {
    console.warn(`[CrewSync Chat] không xóa được ai_chat_messages: ${e instanceof Error ? e.message : String(e)}`);
    return false;
  }
}
