"use client";

import { useState } from "react";
import { Mail, Send } from "lucide-react";
import { Modal, btnPrimary, btnSecondary, inputCls, labelCls, Spinner } from "./ui";
import { buildJobEmailDraft } from "@/lib/email";
import { getSupabase } from "@/lib/supabase";
import type { Assignment, JobWithAssignments } from "@/lib/types";
import { cn, errorMessage, formatDateVN } from "@/lib/utils";

export interface JobEmailTarget {
  job: JobWithAssignments;
  assignment: Assignment;
}

interface DialogProps {
  target: JobEmailTarget;
  ownerName?: string | null;
  onClose: () => void;
  onSent?: () => Promise<void> | void;
  toast: (message: string, tone?: "ok" | "err") => void;
}

function EmailApprovalDialog({ target, ownerName, onClose, onSent, toast }: DialogProps) {
  const { job, assignment } = target;
  const [draft] = useState(() => buildJobEmailDraft(job, assignment, ownerName));
  const [subject, setSubject] = useState(draft.subject);
  const [body, setBody] = useState(draft.body);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [manualUrl, setManualUrl] = useState<string | null>(null);
  const alreadySent = Boolean(assignment.email_sent_at);
  const workerName = assignment.worker_name?.trim() || draft.to || "AE";

  const handleSend = async () => {
    if (sending) return;
    setError(null);
    const cleanSubject = subject.trim();
    if (!cleanSubject) {
      setError("Tiêu đề email không được để trống.");
      return;
    }
    if (!body.trim()) {
      setError("Nội dung email không được để trống.");
      return;
    }
    setSending(true);
    try {
      const supabase = getSupabase();
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (sessionError || !token) {
        throw new Error("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.");
      }
      const res = await fetch("/api/send-job-email", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          assignmentId: assignment.id,
          toEmail: draft.to,
          subject: cleanSubject,
          body,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        mode?: "sent" | "manual_gmail";
        gmailComposeUrl?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || `Máy chủ trả về lỗi ${res.status}.`);

      if (data.mode === "manual_gmail" && data.gmailComposeUrl) {
        const opened = window.open(data.gmailComposeUrl, "_blank");
        if (opened) {
          try {
            opened.opener = null;
          } catch {
            // ignore
          }
          toast("Chưa cấu hình Gmail SMTP — đã mở sẵn Gmail soạn thư, bạn kiểm tra rồi bấm Gửi nhé.", "ok");
          await onSent?.();
          onClose();
        } else {
          setManualUrl(data.gmailComposeUrl);
          setError("Trình duyệt chặn cửa sổ bật lên. Bấm nút “Mở Gmail soạn thư” bên dưới để gửi.");
        }
        return;
      }

      toast(`Đã gửi mail thông báo lịch cho ${workerName}.`, "ok");
      await onSent?.();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal
      title="Duyệt thông báo lịch qua Gmail"
      subtitle={`${workerName} · ${draft.to}`}
      onClose={onClose}
      maxWidth="sm:max-w-2xl"
      footer={
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[11px] font-medium leading-snug text-stone-500">
            Mail chỉ được gửi sau khi bạn bấm duyệt. Nội dung đã lọc sạch, không chứa giá trị hợp đồng với khách.
          </p>
          <div className="flex shrink-0 gap-2">
            <button type="button" onClick={onClose} disabled={sending} className={cn(btnSecondary, "h-11 flex-1 sm:flex-none")}>
              Để sau
            </button>
            <button type="button" onClick={() => void handleSend()} disabled={sending} className={cn(btnPrimary, "h-11 flex-1 px-5 sm:flex-none")}>
              {sending ? <Spinner size={17} /> : <Send size={16} />}
              {sending ? "Đang gửi..." : "Duyệt & Gửi Mail ngay"}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-3.5">
        {alreadySent && assignment.email_sent_at ? (
          <div className="flex items-center gap-2 rounded-xl bg-emerald-50 px-3.5 py-2.5 text-sm font-semibold text-emerald-800 ring-1 ring-inset ring-emerald-200">
            <Mail size={15} className="shrink-0 text-emerald-600" />
            Đã gửi mail lúc {formatDateVN(assignment.email_sent_at.slice(0, 10))}
            <span className="font-normal text-emerald-700">— bạn vẫn có thể gửi lại nếu lịch thay đổi.</span>
          </div>
        ) : null}

        <div className="rounded-xl bg-stone-50 px-3.5 py-2.5 text-sm ring-1 ring-inset ring-stone-200">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-stone-400">Người nhận</p>
          <p className="mt-0.5 break-all font-semibold text-stone-900">{draft.to}</p>
        </div>

        <div>
          <label className={labelCls} htmlFor="email-approval-subject">
            Tiêu đề
          </label>
          <input
            id="email-approval-subject"
            type="text"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            className={inputCls}
            disabled={sending}
          />
        </div>

        <div>
          <label className={labelCls} htmlFor="email-approval-body">
            Nội dung
          </label>
          <textarea
            id="email-approval-body"
            rows={13}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            className={cn(inputCls, "thin-scrollbar resize-y font-mono text-sm leading-relaxed")}
            disabled={sending}
          />
        </div>

        {error ? (
          <div className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-sm font-medium text-rose-800 ring-1 ring-inset ring-rose-200">
            {error}
            {manualUrl ? (
              <a
                href={manualUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2 block font-bold text-rose-900 underline"
              >
                Mở Gmail soạn thư →
              </a>
            ) : null}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

interface QueueProps {
  targets: JobEmailTarget[];
  ownerName?: string | null;
  onClose: () => void;
  onSent?: () => Promise<void> | void;
  toast: (message: string, tone?: "ok" | "err") => void;
}

/** Hàng đợi duyệt mail: lần lượt mở modal cho từng AE có Gmail trong job. */
export default function JobEmailApproval({ targets, ownerName, onClose, onSent, toast }: QueueProps) {
  const [index, setIndex] = useState(0);
  const current = targets[index];
  if (!current) return null;

  const handleClose = () => {
    if (index + 1 < targets.length) setIndex(index + 1);
    else onClose();
  };

  return (
    <EmailApprovalDialog
      key={`${current.job.id}-${current.assignment.id}-${index}`}
      target={current}
      ownerName={ownerName}
      onClose={handleClose}
      onSent={onSent}
      toast={toast}
    />
  );
}
