import type { Assignment, JobWithAssignments } from "./types";
import { buildMapsUrl, formatDateVN, formatMoney } from "./utils";

export function normalizeEmailClient(raw: string | null | undefined): string | null {
  const value = (raw ?? "").trim().toLowerCase();
  return value.length ? value : null;
}

export function isValidEmail(raw: string | null | undefined): boolean {
  const value = (raw ?? "").trim();
  return /^\S+@\S+\.\S+$/.test(value);
}

/** URL mở sẵn trang soạn thư Gmail với đủ Người nhận, Tiêu đề, Nội dung. */
export function buildGmailComposeUrl(to: string, subject: string, body: string): string {
  const params = new URLSearchParams({
    view: "cm",
    fs: "1",
    to: to.trim(),
    su: subject,
    body,
  });
  return `https://mail.google.com/mail/?${params.toString()}`;
}

export interface JobEmailDraft {
  to: string;
  subject: string;
  body: string;
}

/**
 * Soạn email thông báo lịch cho riêng một AE.
 * TUYỆT ĐỐI không chứa giá trị hợp đồng với khách (total_price), tiền cọc hay chi phí khác.
 */
export function buildJobEmailDraft(
  job: JobWithAssignments,
  assignment: Assignment,
  ownerName?: string | null
): JobEmailDraft {
  const to = normalizeEmailClient(assignment.worker_email) ?? "";
  const workerName = assignment.worker_name?.trim() || to.split("@")[0] || "bạn";
  const dateLine =
    job.end_date && job.end_date !== job.job_date
      ? `${formatDateVN(job.job_date)} → ${formatDateVN(job.end_date)}`
      : formatDateVN(job.job_date);
  const timeLine = job.time_range?.trim() ? job.time_range.trim() : "";
  const maps = buildMapsUrl(job.location, job.maps_url);
  const wage = Number(assignment.total_wage ?? assignment.quantity * assignment.unit_price) || 0;

  const subject = `[CrewSync] Lịch làm việc: ${job.title} — ${dateLine}`;

  const lines: string[] = [
    `Chào ${workerName},`,
    "",
    `Bạn được phân công vào lịch sau:`,
    "",
    `• Tên job: ${job.title}`,
    `• Ngày giờ: ${dateLine}${timeLine ? ` · ${timeLine}` : ""}`,
    `• Địa điểm: ${job.location?.trim() || "Chưa cập nhật địa chỉ"}`,
  ];
  if (maps) lines.push(`• Google Maps: ${maps}`);
  if (assignment.role?.trim()) {
    const qty = Number(assignment.quantity) > 1 ? ` ×${assignment.quantity}` : "";
    lines.push(`• Vai trò: ${assignment.role.trim()}${qty}`);
  }
  lines.push(`• Tiền công của bạn: ${formatMoney(wage)}`);
  if (assignment.notes?.trim()) lines.push(`• Ghi chú phân công: ${assignment.notes.trim()}`);
  lines.push("", "Nếu có thắc mắc, bạn nhắn lại giúp mình nhé. Hẹn gặp bạn!", "", "Trân trọng,");
  lines.push(ownerName?.trim() ? ownerName.trim() : "Chủ job");

  return { to, subject, body: lines.join("\n") };
}
