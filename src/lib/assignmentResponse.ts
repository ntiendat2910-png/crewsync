"use client";

import { getSupabase } from "./supabase";
import type { AssignmentResponse } from "./types";

async function accessToken(): Promise<string | null> {
  try {
    const { data } = await getSupabase().auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

async function post<T>(body: Record<string, unknown>): Promise<T> {
  const token = await accessToken();
  if (!token) throw new Error("Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.");
  const res = await fetch("/api/assignment-response", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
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

/** AE đồng ý nhận hoặc từ chối một phân công — server ghi DB, tạo thông báo và gửi mail cho chủ job. */
export async function respondToAssignment(
  assignmentId: string,
  response: "accepted" | "declined",
  reason?: string | null
): Promise<AssignmentResponse> {
  const data = await post<{ assignment?: AssignmentResponse }>({
    action: "respond",
    assignmentId,
    response,
    reason: reason ?? null,
  });
  if (!data.assignment) throw new Error("Máy chủ không trả về kết quả phản hồi.");
  return data.assignment;
}

/** AE ẩn phân công đã từ chối khỏi danh sách của mình (chủ job vẫn giữ lịch sử). */
export async function hideAssignmentFromCrew(assignmentId: string): Promise<void> {
  await post<{ ok?: boolean }>({ action: "hide", assignmentId });
}
