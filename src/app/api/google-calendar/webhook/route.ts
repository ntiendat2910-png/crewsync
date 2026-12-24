import { after } from "next/server";
import { getWebhookSecret, pullByChannel, safeEqualText } from "@/lib/googleCalendar";
import { isSupabaseAdminConfigured } from "@/lib/supabaseAdmin";
import { errorMessage } from "@/lib/utils";

export const maxDuration = 60;

export async function POST(request: Request) {
  const channelId = request.headers.get("x-goog-channel-id") ?? "";
  const resourceState = (request.headers.get("x-goog-resource-state") ?? "").toLowerCase();
  const channelToken = request.headers.get("x-goog-channel-token") ?? "";

  if (!isSupabaseAdminConfigured()) {
    return Response.json({ ok: false, error: "not_configured" }, { status: 503 });
  }
  let secret: string;
  try {
    secret = getWebhookSecret();
  } catch (e) {
    console.error(`[CrewSync GoogleCalendar] WEBHOOK_CONFIG · ${errorMessage(e)}`);
    return Response.json({ ok: false, error: "not_configured" }, { status: 503 });
  }
  if (!channelToken || !safeEqualText(channelToken, secret)) {
    console.warn("[CrewSync GoogleCalendar] WEBHOOK_UNAUTHORIZED · token không khớp");
    return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  if (!channelId) {
    return Response.json({ ok: true, ignored: "missing_channel" });
  }
  // Google gửi trạng thái "sync" ngay sau khi đăng ký kênh — bỏ qua để tránh đồng bộ vòng lặp.
  if (resourceState === "sync") {
    return Response.json({ ok: true, ignored: "sync" });
  }
  after(async () => {
    try {
      await pullByChannel(channelId);
    } catch (e) {
      console.error(`[CrewSync GoogleCalendar] WEBHOOK_PULL · channel=${channelId} · ${errorMessage(e)}`);
    }
  });
  return Response.json({ ok: true });
}
