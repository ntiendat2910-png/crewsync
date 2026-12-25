import { after } from "next/server";
import { authenticateRequest, jsonError } from "@/lib/server-auth";
import { getSupabaseAdmin, isSupabaseAdminConfigured } from "@/lib/supabaseAdmin";
import { removeDeclinedAssignmentFromGoogle } from "@/lib/googleCalendar";
import { errorMessage, formatDateVN } from "@/lib/utils";

export const maxDuration = 60;

interface ResponseRow {
  assignment_id: string;
  job_id: string;
  response_status: string;
  decline_reason: string | null;
  hidden_by_crew: boolean;
  owner_id: string | null;
  owner_name: string | null;
  job_title: string | null;
  job_date: string | null;
  worker_name: string | null;
}

function isConfigured(value: string): boolean {
  return Boolean(value) && !value.startsWith("PASTE_") && !value.includes("YOUR_");
}

function mapRpcError(message: string): { status: number; code: string; message: string } {
  if (message.includes("ASSIGNMENT_NOT_FOUND")) {
    return { status: 404, code: "ASSIGNMENT_NOT_FOUND", message: "Không tìm thấy phân công này trong tài khoản của bạn." };
  }
  if (message.includes("NOT_AUTHENTICATED")) {
    return { status: 401, code: "NOT_AUTHENTICATED", message: "Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại." };
  }
  if (message.includes("INVALID_RESPONSE")) {
    return { status: 400, code: "INVALID_RESPONSE", message: "Phản hồi không hợp lệ." };
  }
  return { status: 500, code: "DB_ASSIGNMENT_RESPONSE", message: `Không lưu được phản hồi: ${message}` };
}

function firstRow(data: unknown): ResponseRow | null {
  const row = Array.isArray(data) ? data[0] : data;
  return row && typeof row === "object" ? (row as ResponseRow) : null;
}

/** Gửi mail báo cho chủ job — chạy nền, mọi lỗi chỉ ghi log, không ảnh hưởng thao tác của AE. */
async function notifyOwnerByEmail(row: ResponseRow, admin: ReturnType<typeof getSupabaseAdmin>): Promise<void> {
  if (!row.owner_id) return;
  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("email")
    .eq("id", row.owner_id)
    .maybeSingle();
  if (profileError) {
    console.error(`[CrewSync Response Mail] OWNER_PROFILE_LOOKUP_FAILED · owner=${row.owner_id} · ${profileError.message}`);
  }
  let to = typeof profile?.email === "string" ? profile.email.trim() : "";
  if (!to) {
    const { data, error } = await admin.auth.admin.getUserById(row.owner_id);
    if (error) {
      console.error(`[CrewSync Response Mail] OWNER_EMAIL_LOOKUP_FAILED · owner=${row.owner_id} · ${error.message}`);
      return;
    }
    to = data.user.email?.trim() ?? "";
  }
  if (!to) {
    console.error("[CrewSync Response Mail] OWNER_EMAIL_MISSING · chủ job chưa có email — bỏ qua gửi mail.");
    return;
  }
  const gmailUser = (process.env.GMAIL_USER ?? "").trim();
  const gmailPass = (process.env.GMAIL_APP_PASSWORD ?? "").trim();
  if (!isConfigured(gmailUser) || !isConfigured(gmailPass)) {
    console.error("[CrewSync Response Mail] GMAIL_NOT_CONFIGURED · thiếu GMAIL_USER / GMAIL_APP_PASSWORD — bỏ qua gửi mail.");
    return;
  }

  const accepted = row.response_status === "accepted";
  const worker = row.worker_name?.trim() || "AE";
  const jobTitle = row.job_title?.trim() || "(job)";
  const dateLine = row.job_date ? formatDateVN(String(row.job_date).slice(0, 10)) : "";
  const subject = `[CrewSync] ${worker} ${accepted ? "đã nhận job" : "đã từ chối job"}: ${jobTitle}`;
  const lines = [
    `Chào ${row.owner_name?.trim() || "Chủ job"},`,
    "",
    `${worker} ${accepted ? "đã ĐỒNG Ý nhận" : "đã TỪ CHỐI"} job "${jobTitle}"${dateLine ? ` (${dateLine})` : ""}.`,
  ];
  if (!accepted && row.decline_reason?.trim()) {
    lines.push("", `Lý do: ${row.decline_reason.trim()}`);
  }
  lines.push("", "Bạn xem chi tiết trong mục “Job của tôi” của CrewSync.", "", "— CrewSync");

  try {
    const nodemailer = (await import("nodemailer")).default;
    const transporter = nodemailer.createTransport({
      service: "gmail",
      auth: { user: gmailUser, pass: gmailPass },
    });
    await transporter.sendMail({ from: gmailUser, to, subject, text: lines.join("\n") });
  } catch (e) {
    console.error(`[CrewSync Response Mail] SEND_FAILED · assignment=${row.assignment_id} · ${errorMessage(e)}`);
  }
}

export async function POST(request: Request): Promise<Response> {
  const authResult = await authenticateRequest(request);
  if (!authResult.ok) {
    return jsonError(authResult.status, authResult.code, authResult.message);
  }
  const { supabase } = authResult.auth;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, "BAD_REQUEST", "Dữ liệu gửi lên không hợp lệ.");
  }

  const assignmentId = typeof body.assignmentId === "string" ? body.assignmentId.trim() : "";
  if (!assignmentId) return jsonError(400, "BAD_REQUEST", "Thiếu assignmentId.");

  if (body.action === "hide") {
    const { data, error } = await supabase.rpc("crew_hide_assignment", { p_assignment_id: assignmentId });
    if (error) {
      console.error(`[CrewSync Response] HIDE_FAILED · assignment=${assignmentId} · ${error.message}`);
      const mapped = mapRpcError(error.message);
      return jsonError(mapped.status, mapped.code, mapped.message);
    }
    if (data !== true) {
      return jsonError(404, "ASSIGNMENT_NOT_FOUND", "Không tìm thấy phân công này trong tài khoản của bạn.");
    }
    return Response.json({ ok: true, hidden: true });
  }

  const response = body.response === "accepted" || body.response === "declined" ? body.response : null;
  if (!response) return jsonError(400, "INVALID_RESPONSE", "Phản hồi không hợp lệ.");
  if (!isSupabaseAdminConfigured()) {
    return jsonError(
      503,
      "SUPABASE_ADMIN_NOT_CONFIGURED",
      "Chưa cấu hình SUPABASE_SERVICE_ROLE_KEY trên server; chưa lưu phản hồi để tránh thiếu thông báo cho chủ job."
    );
  }
  const admin = getSupabaseAdmin();
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 300) : "";

  const { data, error } = await supabase.rpc("crew_respond_assignment_by_contact", {
    p_assignment_id: assignmentId,
    p_response: response,
    p_reason: reason || null,
  });
  if (error) {
    console.error(`[CrewSync Response] RESPOND_FAILED · assignment=${assignmentId} · ${error.message}`);
    const mapped = mapRpcError(error.message);
    return jsonError(mapped.status, mapped.code, mapped.message);
  }

  let row = firstRow(data);
  if (!row) {
    return jsonError(404, "ASSIGNMENT_NOT_FOUND", "Không tìm thấy phân công này trong tài khoản của bạn.");
  }

  let hideError: string | null = null;
  if (response === "declined") {
    const { data: hiddenRow, error: hideDbError } = await admin
      .from("assignments")
      .update({ hidden_by_crew: true })
      .eq("id", assignmentId)
      .eq("response_status", "declined")
      .select("id")
      .maybeSingle();
    if (hideDbError || !hiddenRow) {
      hideError = hideDbError?.message ?? "Không tìm thấy phân công đã từ chối để ẩn.";
      console.error(`[CrewSync Response] AUTO_HIDE_FAILED · assignment=${assignmentId} · ${hideError}`);
    } else {
      row = { ...row, hidden_by_crew: true };
    }
  }

  after(async () => {
    if (response === "declined") {
      try {
        await removeDeclinedAssignmentFromGoogle(assignmentId, authResult.auth.userId, row.job_title, row.job_date);
      } catch (e) {
        console.error(
          `[CrewSync Response] GOOGLE_EVENT_REMOVE_FAILED · assignment=${assignmentId} · ${errorMessage(e)}`
        );
      }
    }
    await notifyOwnerByEmail(row, admin);
  });

  if (row.owner_id && row.owner_id !== authResult.auth.userId) {
    const accepted = row.response_status === "accepted";
    const worker = row.worker_name?.trim() || "AE";
    const jobTitle = row.job_title?.trim() || "(job)";
    const dateLabel = row.job_date ? formatDateVN(String(row.job_date).slice(0, 10)) : "Chưa có ngày";
    const statusLabel = accepted ? "Đã đồng ý nhận" : "Đã từ chối";
    const bodyLines = [`${worker} ${statusLabel} job "${jobTitle}"`, `Ngày job: ${dateLabel}`];
    if (!accepted && row.decline_reason?.trim()) {
      bodyLines.push(`Lý do: ${row.decline_reason.trim()}`);
    }
    const { error: notificationError } = await admin.from("notifications").insert({
      recipient_id: row.owner_id,
      actor_id: authResult.auth.userId,
      actor_name: row.worker_name,
      actor_email: null,
      type: "assignment_response",
      title: `${worker} ${accepted ? "đã đồng ý nhận" : "đã từ chối"} job`,
      body: bodyLines.join(" · "),
      job_id: row.job_id,
      assignment_id: row.assignment_id,
    });
    if (notificationError) {
      console.error(
        `[CrewSync Response] NOTIFICATION_CREATE_FAILED · assignment=${row.assignment_id} · ${notificationError.message}`
      );
      return jsonError(
        500,
        "NOTIFICATION_CREATE_FAILED",
        `Đã lưu phản hồi ${statusLabel.toLowerCase()} nhưng không tạo được thông báo trong ứng dụng cho chủ job: ${notificationError.message}`
      );
    }
  }

  if (hideError) {
    return jsonError(
      500,
      "ASSIGNMENT_HIDE_FAILED",
      `Đã lưu phản hồi từ chối nhưng chưa ẩn được job khỏi tài khoản của bạn: ${hideError}`
    );
  }

  return Response.json({
    ok: true,
    assignment: {
      assignment_id: row.assignment_id,
      job_id: row.job_id,
      response_status: row.response_status,
      decline_reason: row.decline_reason,
      hidden_by_crew: row.hidden_by_crew,
    },
  });
}
