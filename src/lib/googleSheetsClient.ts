"use client";

import { getSupabase } from "./supabase";
import type { CrewMember } from "./types";

async function accessToken(): Promise<string> {
  const { data } = await getSupabase().auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.");
  return token;
}

async function sheetsPost<T>(body: Record<string, unknown>): Promise<T> {
  const token = await accessToken();
  const response = await fetch("/api/google-sheets", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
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
    const error = data as { error?: string; message?: string } | null;
    throw new Error(error?.error || error?.message || raw || `HTTP ${response.status}`);
  }
  return data as T;
}

export async function saveGoogleSheet(spreadsheetId: string, tabName: string): Promise<void> {
  await sheetsPost({ action: "save", spreadsheetId, tabName });
}

export async function createGoogleCrewSheet(): Promise<{ spreadsheetId: string; url: string; tabName: string }> {
  const result = await sheetsPost<{
    sheet?: { spreadsheetId?: string; url?: string; tabName?: string };
  }>({ action: "create" });
  if (!result.sheet?.spreadsheetId || !result.sheet.url || !result.sheet.tabName) {
    throw new Error("Máy chủ không trả về liên kết Google Sheet vừa tạo.");
  }
  return {
    spreadsheetId: result.sheet.spreadsheetId,
    url: result.sheet.url,
    tabName: result.sheet.tabName,
  };
}

export async function syncGoogleSheetNow(): Promise<{ created: number; updated: number; deleted: number; skipped: number }> {
  const result = await sheetsPost<{
    result?: { created: number; updated: number; deleted: number; skipped: number };
  }>({ action: "sync" });
  if (!result.result) throw new Error("Máy chủ không trả về kết quả đồng bộ Google Sheet.");
  return result.result;
}

export async function pushCrewMemberToGoogleSheet(member: CrewMember): Promise<void> {
  await sheetsPost({ action: "upsert_crew", member });
}

export async function removeCrewMemberFromGoogleSheet(member: Pick<CrewMember, "id" | "phone">): Promise<void> {
  await sheetsPost({ action: "delete_crew", crewId: member.id, phone: member.phone });
}
