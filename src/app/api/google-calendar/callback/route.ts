import { NextResponse } from "next/server";
import {
  ensureWatchForUser,
  exchangeCodeForTokens,
  fetchGoogleUserEmail,
  getPublicBaseUrlFromRequest,
  isGoogleCalendarConfigured,
  upsertConnectionFromOAuth,
  verifyOAuthState,
} from "@/lib/googleCalendar";
import { isSupabaseAdminConfigured } from "@/lib/supabaseAdmin";
import { errorMessage } from "@/lib/utils";

export const maxDuration = 60;

function requestOrigin(request: Request): string {
  const url = new URL(request.url);
  const proto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || url.protocol.replace(":", "");
  const host =
    request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || request.headers.get("host") || url.host;
  try {
    return new URL(`${proto}://${host}`).origin;
  } catch {
    return url.origin;
  }
}

function redirectTo(request: Request, params: Record<string, string>): NextResponse {
  const target = new URL(`/?${new URLSearchParams(params).toString()}`, requestOrigin(request));
  return NextResponse.redirect(target, 302);
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const oauthError = url.searchParams.get("error");
  if (oauthError) {
    return redirectTo(request, { gcal: "error", reason: oauthError });
  }
  const state = url.searchParams.get("state");
  const code = url.searchParams.get("code");
  if (!state) return redirectTo(request, { gcal: "error", reason: "missing_state" });
  if (!code) return redirectTo(request, { gcal: "error", reason: "missing_code" });

  if (!isGoogleCalendarConfigured() || !isSupabaseAdminConfigured()) {
    return redirectTo(request, { gcal: "error", reason: "not_configured" });
  }

  let verified: { userId: string } | null = null;
  try {
    verified = verifyOAuthState(state);
  } catch {
    verified = null;
  }
  if (!verified) return redirectTo(request, { gcal: "error", reason: "invalid_state" });

  try {
    const origin = requestOrigin(request);
    const tokens = await exchangeCodeForTokens(code, origin);
    const googleEmail = await fetchGoogleUserEmail(tokens.access_token, tokens.id_token);
    const result = await upsertConnectionFromOAuth({ userId: verified.userId, tokens, googleEmail });

    if (result.status.calendar_id) {
      const baseUrl = getPublicBaseUrlFromRequest(request);
      if (baseUrl) {
        try {
          await ensureWatchForUser(verified.userId, baseUrl);
        } catch (e) {
          console.warn(`[CrewSync GoogleCalendar] callback watch lỗi (bỏ qua): ${errorMessage(e)}`);
        }
      }
    }
    return redirectTo(request, { gcal: "connected" });
  } catch (e) {
    console.error(`[CrewSync GoogleCalendar] CALLBACK · ${errorMessage(e)}`);
    const raw = errorMessage(e).toLowerCase();
    let reason = "callback_failed";
    if (raw.includes("redirect_uri") || raw.includes("redirect_uri_mismatch")) reason = "redirect_uri_mismatch";
    else if (raw.includes("invalid_grant") || raw.includes("code")) reason = "invalid_grant";
    else if (raw.includes("supabase_service_role_key") || raw.includes("cấu hình")) reason = "not_configured";
    return redirectTo(request, { gcal: "error", reason });
  }
}
