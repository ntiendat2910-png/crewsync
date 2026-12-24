import { authenticateRequest, jsonError } from "@/lib/server-auth";
import { isSupabaseAdminConfigured } from "@/lib/supabaseAdmin";
import { isGoogleCalendarConfigured, listCalendarsForUser } from "@/lib/googleCalendar";
import { errorMessage } from "@/lib/utils";

export async function GET(request: Request) {
  const auth = await authenticateRequest(request);
  if (!auth.ok) return jsonError(auth.status, auth.code, auth.message);
  if (!isGoogleCalendarConfigured() || !isSupabaseAdminConfigured()) {
    return jsonError(
      503,
      "GOOGLE_CALENDAR_NOT_CONFIGURED",
      "Chưa cấu hình Google Lịch trên server."
    );
  }
  try {
    const calendars = await listCalendarsForUser(auth.auth.userId);
    return Response.json({ calendars });
  } catch (e) {
    console.error(`[CrewSync GoogleCalendar] CALENDARS · ${errorMessage(e)}`);
    return jsonError(502, "GOOGLE_CALENDARS_FAILED", `Không lấy được danh sách lịch Google: ${errorMessage(e)}`);
  }
}
