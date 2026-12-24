import { after } from "next/server";
import { authenticateRequest, jsonError } from "@/lib/server-auth";
import { isSupabaseAdminConfigured, getSupabaseAdmin } from "@/lib/supabaseAdmin";
import {
  isGoogleCalendarConfigured,
  pushAssignmentById,
  pushJobAndAssignments,
  removeAssignmentsFromGoogle,
  removeJobFromGoogle,
} from "@/lib/googleCalendar";
import { errorMessage } from "@/lib/utils";

export const maxDuration = 60;

function readStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((x) => String(x ?? "").trim()).filter(Boolean);
}

export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (!auth.ok) return jsonError(auth.status, auth.code, auth.message);
  if (!isGoogleCalendarConfigured() || !isSupabaseAdminConfigured()) {
    return Response.json({ ok: true, skipped: "not_configured" });
  }
  let body: Record<string, unknown>;
  try {
    const parsed = (await request.json()) as unknown;
    if (!parsed || typeof parsed !== "object") return jsonError(400, "INVALID_BODY", "Dữ liệu gửi lên không hợp lệ.");
    body = parsed as Record<string, unknown>;
  } catch {
    return jsonError(400, "INVALID_JSON", "Dữ liệu gửi lên không hợp lệ.");
  }

  const userId = auth.auth.userId;
  const admin = getSupabaseAdmin();
  // Kiểm tra quyền sở hữu job/phân công bằng client của chính người gọi (RLS) — không phụ thuộc quyền service_role.
  const db = auth.auth.supabase;
  const action = String(body.action ?? "").trim();

  try {
    if (action === "push_job") {
      const jobId = String(body.job_id ?? "").trim();
      if (!jobId) return jsonError(400, "MISSING_JOB_ID", "Thiếu mã job.");
      const { data, error } = await db.from("jobs").select("id").eq("id", jobId).eq("owner_id", userId).limit(1);
      if (error) {
        console.error(`[CrewSync GoogleCalendar] PUSH · kiểm tra job thất bại · ${error.message}`);
        return jsonError(500, "DB_ERROR", `Không kiểm tra được job: ${error.message}`);
      }
      if (!data || data.length === 0) return jsonError(404, "JOB_NOT_FOUND", "Không tìm thấy job của bạn.");
      const removed = readStringArray(body.removed_assignment_ids);
      const opts = { token: auth.auth.token, userId };
      after(async () => {
        await pushJobAndAssignments(jobId, opts);
        if (removed.length > 0) await removeAssignmentsFromGoogle(removed);
      });
      return Response.json({ ok: true, queued: true });
    }

    if (action === "push_assignment") {
      const assignmentId = String(body.assignment_id ?? "").trim();
      if (!assignmentId) return jsonError(400, "MISSING_ASSIGNMENT_ID", "Thiếu mã phân công.");
      const { data: aData, error: aErr } = await db
        .from("assignments")
        .select("id,job_id")
        .eq("id", assignmentId)
        .limit(1);
      if (aErr) {
        console.error(`[CrewSync GoogleCalendar] PUSH · kiểm tra phân công thất bại · ${aErr.message}`);
        return jsonError(500, "DB_ERROR", `Không kiểm tra được phân công: ${aErr.message}`);
      }
      const aRow = (aData ?? [])[0] as Record<string, unknown> | undefined;
      if (!aRow) return jsonError(404, "ASSIGNMENT_NOT_FOUND", "Không tìm thấy phân công.");
      const jobId = String(aRow.job_id ?? "");
      const { data: jData, error: jErr } = await db
        .from("jobs")
        .select("id")
        .eq("id", jobId)
        .eq("owner_id", userId)
        .limit(1);
      if (jErr) {
        console.error(`[CrewSync GoogleCalendar] PUSH · kiểm tra job của phân công thất bại · ${jErr.message}`);
        return jsonError(500, "DB_ERROR", `Không kiểm tra được job: ${jErr.message}`);
      }
      if (!jData || jData.length === 0) return jsonError(403, "FORBIDDEN", "Bạn không có quyền với phân công này.");
      after(async () => {
        await pushAssignmentById(assignmentId, { token: auth.auth.token, userId });
      });
      return Response.json({ ok: true, queued: true });
    }

    if (action === "delete_job") {
      const jobId = String(body.job_id ?? "").trim();
      if (!jobId) return jsonError(400, "MISSING_JOB_ID", "Thiếu mã job.");
      const { data, error } = await db.from("jobs").select("id").eq("id", jobId).eq("owner_id", userId).limit(1);
      if (error) {
        console.error(`[CrewSync GoogleCalendar] PUSH · kiểm tra job (xóa) thất bại · ${error.message}`);
        return jsonError(500, "DB_ERROR", `Không kiểm tra được job: ${error.message}`);
      }
      let allowed = Boolean(data && data.length > 0);
      if (!allowed) {
        const { data: linkData, error: linkErr } = await admin
          .from("google_calendar_event_links")
          .select("entity_id")
          .eq("user_id", userId)
          .eq("entity_type", "job")
          .eq("entity_id", jobId)
          .limit(1);
        if (linkErr) {
          console.error(`[CrewSync GoogleCalendar] PUSH · đọc link sự kiện thất bại · ${linkErr.message}`);
          return jsonError(500, "DB_ERROR", `Không kiểm tra được link Google Lịch: ${linkErr.message}`);
        }
        allowed = Boolean(linkData && linkData.length > 0);
      }
      if (!allowed) return jsonError(404, "JOB_NOT_FOUND", "Không tìm thấy job của bạn.");
      const assignmentIds = [
        ...readStringArray(body.assignment_ids),
        ...readStringArray(body.removed_assignment_ids),
      ];
      after(async () => {
        await removeJobFromGoogle(jobId, assignmentIds);
      });
      return Response.json({ ok: true, queued: true });
    }

    return jsonError(400, "UNKNOWN_ACTION", "Hành động đồng bộ không hợp lệ.");
  } catch (e) {
    console.error(`[CrewSync GoogleCalendar] PUSH · action=${action} · ${errorMessage(e)}`);
    return jsonError(500, "GOOGLE_PUSH_FAILED", `Không đẩy được thay đổi sang Google Lịch: ${errorMessage(e)}`);
  }
}
