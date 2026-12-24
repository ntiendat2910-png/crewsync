import { authenticateRequest, jsonError } from "@/lib/server-auth";
import { isSupabaseAdminConfigured } from "@/lib/supabaseAdmin";
import { isGoogleCalendarConfigured, pullFromGoogle, runTwoWaySync } from "@/lib/googleCalendar";
import { errorMessage } from "@/lib/utils";

export const maxDuration = 60;

export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (!auth.ok) return jsonError(auth.status, auth.code, auth.message);
  if (!isGoogleCalendarConfigured() || !isSupabaseAdminConfigured()) {
    return jsonError(503, "GOOGLE_CALENDAR_NOT_CONFIGURED", "Chưa cấu hình Google Lịch trên server.");
  }
  let mode = "full";
  let fullSync = false;
  try {
    const body = (await request.json()) as { mode?: unknown; fullSync?: unknown; full_sync?: unknown } | null;
    if (body && body.mode === "pull") mode = "pull";
    if (body && (body.fullSync === true || body.full_sync === true)) fullSync = true;
  } catch {
    // body trống → đồng bộ đầy đủ 2 chiều
  }
  try {
    // Truyền JWT của người dùng để đọc/ghi bảng jobs/assignments theo đúng RLS.
    const opts = { token: auth.auth.token, userId: auth.auth.userId, fullSync };
    if (mode === "pull") {
      const pull = await pullFromGoogle(auth.auth.userId, opts);
      return Response.json({ ...pull, pushed_jobs: 0 });
    }
    const result = await runTwoWaySync(auth.auth.userId, opts);
    return Response.json(result);
  } catch (e) {
    console.error(`[CrewSync GoogleCalendar] SYNC · ${errorMessage(e)}`);
    return jsonError(500, "GOOGLE_SYNC_FAILED", `Đồng bộ Google Lịch thất bại: ${errorMessage(e)}`);
  }
}
