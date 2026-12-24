import { authenticateRequest, jsonError } from "@/lib/server-auth";
import { isSupabaseAdminConfigured } from "@/lib/supabaseAdmin";
import {
  applyCalendarSettings,
  getPublicBaseUrlFromRequest,
  isGoogleCalendarConfigured,
  type CalendarSettingsInput,
} from "@/lib/googleCalendar";
import { errorMessage } from "@/lib/utils";

export const maxDuration = 60;

export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (!auth.ok) return jsonError(auth.status, auth.code, auth.message);
  if (!isGoogleCalendarConfigured() || !isSupabaseAdminConfigured()) {
    return jsonError(503, "GOOGLE_CALENDAR_NOT_CONFIGURED", "Chưa cấu hình Google Lịch trên server.");
  }
  let body: unknown = null;
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "INVALID_JSON", "Dữ liệu gửi lên không hợp lệ.");
  }
  if (!body || typeof body !== "object") {
    return jsonError(400, "INVALID_BODY", "Dữ liệu gửi lên không hợp lệ.");
  }
  try {
    const input = body as CalendarSettingsInput;
    const baseUrl = getPublicBaseUrlFromRequest(request);
    const result = await applyCalendarSettings(auth.auth.userId, input, baseUrl);
    return Response.json(result);
  } catch (e) {
    console.error(`[CrewSync GoogleCalendar] SETTINGS · ${errorMessage(e)}`);
    return jsonError(400, "GOOGLE_SETTINGS_FAILED", errorMessage(e));
  }
}
