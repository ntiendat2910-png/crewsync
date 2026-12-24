import { authenticateRequest, jsonError } from "@/lib/server-auth";
import { isSupabaseAdminConfigured } from "@/lib/supabaseAdmin";
import { disconnectGoogleCalendar } from "@/lib/googleCalendar";
import { errorMessage } from "@/lib/utils";

export const maxDuration = 60;

export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (!auth.ok) return jsonError(auth.status, auth.code, auth.message);
  if (!isSupabaseAdminConfigured()) {
    return jsonError(503, "GOOGLE_CALENDAR_NOT_CONFIGURED", "Chưa cấu hình SUPABASE_SERVICE_ROLE_KEY trên server.");
  }
  try {
    await disconnectGoogleCalendar(auth.auth.userId);
    return Response.json({ ok: true });
  } catch (e) {
    console.error(`[CrewSync GoogleCalendar] DISCONNECT · ${errorMessage(e)}`);
    return jsonError(500, "GOOGLE_DISCONNECT_FAILED", `Không ngắt được kết nối Google Lịch: ${errorMessage(e)}`);
  }
}
