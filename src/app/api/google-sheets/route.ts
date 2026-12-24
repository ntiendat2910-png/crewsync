import { authenticateRequest, jsonError } from "@/lib/server-auth";
import { isSupabaseAdminConfigured } from "@/lib/supabaseAdmin";
import {
  createGoogleCrewSheet,
  deleteCrewMemberFromGoogleSheet,
  GoogleSheetsError,
  saveGoogleSheetSettings,
  syncCrewMemberToGoogleSheet,
  syncGoogleSheetToCrew,
} from "@/lib/googleSheets";
import { errorMessage } from "@/lib/utils";

export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const auth = await authenticateRequest(request);
  if (!auth.ok) return jsonError(auth.status, auth.code, auth.message);
  if (!isSupabaseAdminConfigured()) {
    return jsonError(503, "GOOGLE_SHEETS_NOT_CONFIGURED", "Chưa cấu hình SUPABASE_SERVICE_ROLE_KEY trên server.");
  }

  let body: Record<string, unknown>;
  try {
    const parsed = (await request.json()) as unknown;
    if (!parsed || typeof parsed !== "object") {
      return jsonError(400, "INVALID_BODY", "Dữ liệu gửi lên không hợp lệ.");
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return jsonError(400, "INVALID_JSON", "Dữ liệu gửi lên không hợp lệ.");
  }

  const userId = auth.auth.userId;
  const action = typeof body.action === "string" ? body.action : "";
  try {
    if (action === "save") {
      const spreadsheetId = typeof body.spreadsheetId === "string" ? body.spreadsheetId : "";
      const tabName = typeof body.tabName === "string" ? body.tabName : "";
      await saveGoogleSheetSettings(userId, spreadsheetId, tabName);
      return Response.json({ ok: true });
    }
    if (action === "create") {
      const sheet = await createGoogleCrewSheet(userId);
      return Response.json({ ok: true, sheet });
    }
    if (action === "sync") {
      const result = await syncGoogleSheetToCrew(userId);
      return Response.json({ ok: true, result });
    }
    if (action === "upsert_crew") {
      await syncCrewMemberToGoogleSheet(userId, body.member);
      return Response.json({ ok: true });
    }
    if (action === "delete_crew") {
      const crewId = typeof body.crewId === "string" ? body.crewId.trim() : "";
      const phone = typeof body.phone === "string" ? body.phone : null;
      if (!crewId) return jsonError(400, "CREW_ID_REQUIRED", "Thiếu mã AE.");
      await deleteCrewMemberFromGoogleSheet(userId, crewId, phone);
      return Response.json({ ok: true });
    }
    return jsonError(400, "UNKNOWN_ACTION", "Hành động Google Sheet không hợp lệ.");
  } catch (error) {
    if (error instanceof GoogleSheetsError) {
      const status =
        error.code === "SHEETS_SCOPE_REQUIRED" ? 403 :
        error.code === "GOOGLE_NOT_CONNECTED" ? 409 :
        error.code === "GOOGLE_SHEETS_API" ? 502 :
        400;
      console.error(`[CrewSync GoogleSheets] ${error.code} · user=${userId} · ${error.message}`);
      return jsonError(status, error.code, error.message);
    }
    console.error(`[CrewSync GoogleSheets] action=${action} · user=${userId} · ${errorMessage(error)}`);
    return jsonError(502, "GOOGLE_SHEETS_FAILED", `Không đồng bộ được Google Sheet: ${errorMessage(error)}`);
  }
}
