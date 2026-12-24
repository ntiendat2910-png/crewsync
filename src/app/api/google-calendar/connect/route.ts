import { authenticateRequest, jsonError } from "@/lib/server-auth";
import { isSupabaseAdminConfigured } from "@/lib/supabaseAdmin";
import {
  GoogleCalendarConfigError,
  buildGoogleAuthUrl,
  createOAuthState,
  isGoogleCalendarConfigured,
} from "@/lib/googleCalendar";
import { errorMessage } from "@/lib/utils";

export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (!auth.ok) return jsonError(auth.status, auth.code, auth.message);

  if (!isGoogleCalendarConfigured() || !isSupabaseAdminConfigured()) {
    return jsonError(
      503,
      "GOOGLE_CALENDAR_NOT_CONFIGURED",
      "Chưa cấu hình Google Lịch trên server. Cần GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_CALENDAR_WEBHOOK_SECRET, GOOGLE_REDIRECT_URI và SUPABASE_SERVICE_ROLE_KEY."
    );
  }

  try {
    const origin = new URL(request.url).origin;
    const state = createOAuthState(auth.auth.userId);
    const url = buildGoogleAuthUrl(state, origin);
    return Response.json({ url });
  } catch (e) {
    if (e instanceof GoogleCalendarConfigError) {
      return jsonError(503, "GOOGLE_CALENDAR_NOT_CONFIGURED", e.message);
    }
    console.error(`[CrewSync GoogleCalendar] CONNECT · ${errorMessage(e)}`);
    return jsonError(500, "GOOGLE_CONNECT_FAILED", `Không tạo được liên kết kết nối Google: ${errorMessage(e)}`);
  }
}
