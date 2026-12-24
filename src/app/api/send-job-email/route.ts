import { authenticateRequest, jsonError } from "@/lib/server-auth";
import { buildGmailComposeUrl, isValidEmail } from "@/lib/email";
import { errorMessage } from "@/lib/utils";

export const maxDuration = 60;

function isConfigured(value: string): boolean {
  return Boolean(value) && !value.startsWith("PASTE_") && !value.includes("YOUR_");
}

export async function POST(request: Request): Promise<Response> {
  const authResult = await authenticateRequest(request);
  if (!authResult.ok) {
    return jsonError(authResult.status, authResult.code, authResult.message);
  }
  const { supabase, userId } = authResult.auth;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, "BAD_REQUEST", "Dữ liệu gửi lên không hợp lệ.");
  }

  const assignmentId = typeof body.assignmentId === "string" ? body.assignmentId.trim() : "";
  const toEmail = typeof body.toEmail === "string" ? body.toEmail.trim().toLowerCase() : "";
  const subject = typeof body.subject === "string" ? body.subject.trim() : "";
  const emailBody = typeof body.body === "string" ? body.body : "";

  if (!assignmentId) return jsonError(400, "BAD_REQUEST", "Thiếu assignmentId.");
  if (!isValidEmail(toEmail)) return jsonError(400, "INVALID_EMAIL", "Email người nhận không hợp lệ.");
  if (!subject) return jsonError(400, "BAD_REQUEST", "Tiêu đề email không được để trống.");
  if (!emailBody.trim()) return jsonError(400, "BAD_REQUEST", "Nội dung email không được để trống.");

  // Chỉ chủ job sở hữu phân công này mới được gửi thông báo (RLS cũng chặn thêm một lớp).
  const { data: assignment, error: lookupErr } = await supabase
    .from("assignments")
    .select("id,worker_name,owner_id")
    .eq("id", assignmentId)
    .eq("owner_id", userId)
    .maybeSingle();
  if (lookupErr) {
    console.error(`[CrewSync Email] DB_ASSIGNMENTS · ${lookupErr.message}`);
    return jsonError(500, "DB_ASSIGNMENTS", `Không kiểm tra được phân công: ${lookupErr.message}`);
  }
  if (!assignment) {
    return jsonError(404, "ASSIGNMENT_NOT_FOUND", "Không tìm thấy phân công hoặc bạn không phải chủ job.");
  }

  const gmailUser = (process.env.GMAIL_USER ?? "").trim();
  const gmailPass = (process.env.GMAIL_APP_PASSWORD ?? "").trim();

  if (!isConfigured(gmailUser) || !isConfigured(gmailPass)) {
    return Response.json({
      mode: "manual_gmail",
      gmailComposeUrl: buildGmailComposeUrl(toEmail, subject, emailBody),
    });
  }

  try {
    const nodemailer = (await import("nodemailer")).default;
    const transporter = nodemailer.createTransport({
      service: "gmail",
      auth: { user: gmailUser, pass: gmailPass },
    });
    await transporter.sendMail({
      from: gmailUser,
      to: toEmail,
      subject,
      text: emailBody,
    });

    const sentAt = new Date().toISOString();
    const { error: markErr } = await supabase
      .from("assignments")
      .update({ email_sent_at: sentAt })
      .eq("id", assignmentId)
      .eq("owner_id", userId);
    if (markErr) {
      // Cột email_sent_at có thể chưa được thêm — mail đã gửi thành công nên không báo lỗi.
      console.error(`[CrewSync Email] DB_ASSIGNMENTS_EMAIL_SENT · ${markErr.message}`);
    }

    return Response.json({ mode: "sent", sentAt, toEmail });
  } catch (e) {
    const msg = errorMessage(e);
    console.error(`[CrewSync Email] SEND_FAILED · assignment=${assignmentId} · ${msg}`);
    return jsonError(502, "EMAIL_SEND_FAILED", `Không gửi được email qua Gmail SMTP: ${msg}`);
  }
}
