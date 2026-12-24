import { authenticateRequest, jsonError } from "@/lib/server-auth";
import { getGoogleCalendarStatus } from "@/lib/googleCalendar";
import { errorMessage } from "@/lib/utils";

export async function GET(request: Request) {
  const auth = await authenticateRequest(request);
  if (!auth.ok) return jsonError(auth.status, auth.code, auth.message);
  try {
    const status = await getGoogleCalendarStatus(auth.auth.userId);
    return Response.json(status);
  } catch (e) {
    console.error(`[CrewSync GoogleCalendar] STATUS · ${errorMessage(e)}`);
    return jsonError(500, "GOOGLE_STATUS_FAILED", `Không đọc được trạng thái Google Lịch: ${errorMessage(e)}`);
  }
}
