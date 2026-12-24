import { jsonError } from "@/lib/server-auth";
import { isSupabaseAdminConfigured } from "@/lib/supabaseAdmin";
import {
  getPublicBaseUrlFromRequest,
  isGoogleCalendarConfigured,
  renewExpiringWatches,
  safeEqualText,
} from "@/lib/googleCalendar";
import { errorMessage } from "@/lib/utils";

export const maxDuration = 60;

function isAuthorized(request: Request): boolean {
  const expected = (process.env.CRON_SECRET || process.env.GOOGLE_CALENDAR_WEBHOOK_SECRET || "").trim();
  if (!expected) return false;
  const authHeader = request.headers.get("authorization") ?? "";
  const bearer = /^bearer\s+(.+)$/i.exec(authHeader.trim())?.[1]?.trim() ?? "";
  const cronHeader = (request.headers.get("x-cron-secret") ?? "").trim();
  if (bearer && safeEqualText(bearer, expected)) return true;
  if (cronHeader && safeEqualText(cronHeader, expected)) return true;
  return false;
}

async function handle(request: Request) {
  if (!isAuthorized(request)) {
    return jsonError(401, "UNAUTHORIZED", "Thiếu hoặc sai mã bí mật Cron (Authorization: Bearer <CRON_SECRET>).");
  }
  if (!isGoogleCalendarConfigured() || !isSupabaseAdminConfigured()) {
    return jsonError(503, "GOOGLE_CALENDAR_NOT_CONFIGURED", "Chưa cấu hình Google Lịch trên server.");
  }
  const baseUrl = getPublicBaseUrlFromRequest(request);
  if (!baseUrl) {
    return jsonError(
      400,
      "PUBLIC_URL_REQUIRED",
      "Cần domain public https (NEXT_PUBLIC_APP_URL/APP_URL hoặc request công khai) để gia hạn webhook Google."
    );
  }
  try {
    const result = await renewExpiringWatches(baseUrl);
    return Response.json({ ok: true, ...result });
  } catch (e) {
    console.error(`[CrewSync GoogleCalendar] RENEW_WATCH · ${errorMessage(e)}`);
    return jsonError(500, "RENEW_WATCH_FAILED", `Gia hạn webhook thất bại: ${errorMessage(e)}`);
  }
}

export async function GET(request: Request) {
  return handle(request);
}

export async function POST(request: Request) {
  return handle(request);
}
