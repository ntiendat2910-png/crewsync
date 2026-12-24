"use client";

import { useState } from "react";
import { AlertTriangle, Ban, Trash2 } from "lucide-react";
import { useCrewData } from "./CrewDataProvider";
import { Modal, btnDanger, btnSecondary, Spinner } from "./ui";
import { cancelJob, deleteJobPermanently } from "@/lib/db";
import { notifyGoogleCalendarDeleteJob, notifyGoogleCalendarPush } from "@/lib/googleCalendarClient";
import { getSupabase } from "@/lib/supabase";
import { cn, errorMessage, formatDateVN, isCancelledStatus } from "@/lib/utils";

export interface DeletableJob {
  id: string;
  owner_id: string;
  title: string;
  job_date: string;
  end_date?: string | null;
  time_range?: string | null;
  status?: string | null;
  assignments?: Array<{ id: string }> | null;
}

export type JobDeleteMode = "deleted" | "cancelled";

interface JobDeleteDialogProps {
  job: DeletableJob;
  onClose: () => void;
  onDone: (mode: JobDeleteMode) => Promise<void> | void;
  toast: (message: string, tone?: "ok" | "err") => void;
}

/** Hộp thoại xác nhận xóa job an toàn: Xóa vĩnh viễn / Chuyển sang Đã hủy / Giữ lại. */
export default function JobDeleteDialog({ job, onClose, onDone, toast }: JobDeleteDialogProps) {
  const { userId } = useCrewData();
  const [busy, setBusy] = useState<"delete" | "cancel" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alreadyCancelled = isCancelledStatus(job.status);

  const dateLabel =
    job.end_date && job.end_date !== job.job_date
      ? `${formatDateVN(job.job_date)} → ${formatDateVN(job.end_date)}`
      : formatDateVN(job.job_date);

  const ownerId = job.owner_id || userId;

  const runDelete = async () => {
    if (busy) return;
    setError(null);
    setBusy("delete");
    try {
      const assignmentIds = (job.assignments ?? []).map((a) => a.id).filter(Boolean);
      await notifyGoogleCalendarDeleteJob(job.id, assignmentIds);
      await deleteJobPermanently(getSupabase(), job.id, ownerId);
      toast(`Đã xóa vĩnh viễn job "${job.title}".`, "ok");
      await onDone("deleted");
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const runCancel = async () => {
    if (busy) return;
    setError(null);
    setBusy("cancel");
    try {
      await cancelJob(getSupabase(), job.id, ownerId);
      notifyGoogleCalendarPush({ action: "push_job", job_id: job.id });
      toast(`Đã chuyển job "${job.title}" sang trạng thái Đã hủy.`, "ok");
      await onDone("cancelled");
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal
      title="Xóa job?"
      subtitle="Chọn cách xử lý job này"
      onClose={onClose}
      maxWidth="sm:max-w-lg"
      footer={
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <button type="button" onClick={onClose} disabled={busy !== null} className={cn(btnSecondary, "h-11")}>
            Giữ lại
          </button>
          <button
            type="button"
            onClick={() => void runCancel()}
            disabled={busy !== null || alreadyCancelled}
            title={alreadyCancelled ? "Job đã ở trạng thái Đã hủy" : "Hủy kèo nhưng vẫn giữ lịch sử và công nợ"}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-amber-50 px-4 text-sm font-semibold text-amber-800 shadow-sm ring-1 ring-inset ring-amber-300 transition hover:bg-amber-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy === "cancel" ? <Spinner size={16} /> : <Ban size={16} />}
            Chuyển sang Đã hủy
          </button>
          <button type="button" onClick={() => void runDelete()} disabled={busy !== null} className={cn(btnDanger, "h-11")}>
            {busy === "delete" ? <Spinner size={16} /> : <Trash2 size={16} />}
            Xóa vĩnh viễn
          </button>
        </div>
      }
    >
      <div className="space-y-3.5">
        <div className="rounded-2xl bg-stone-50 px-3.5 py-3 ring-1 ring-inset ring-stone-200">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-stone-400">Job sẽ xử lý</p>
          <p className="mt-0.5 text-base font-bold leading-snug text-stone-900">{job.title}</p>
          <p className="mt-1 text-sm font-medium text-stone-600">
            {dateLabel}
            {job.time_range ? ` · ${job.time_range}` : ""}
          </p>
        </div>

        <div className="flex items-start gap-2.5 rounded-2xl bg-rose-50 px-3.5 py-3 text-sm leading-relaxed text-rose-800 ring-1 ring-inset ring-rose-200">
          <AlertTriangle size={17} className="mt-0.5 shrink-0 text-rose-600" />
          <div>
            <p className="font-semibold">Xóa vĩnh viễn sẽ xóa luôn phân công AE và gỡ lịch bên tài khoản AE.</p>
            <p className="mt-1 text-xs text-rose-700">
              Nếu chỉ muốn hủy kèo nhưng vẫn giữ lịch sử/công nợ, hãy chọn “Chuyển sang Đã hủy”.
            </p>
          </div>
        </div>

        {alreadyCancelled ? (
          <p className="rounded-xl bg-stone-100 px-3.5 py-2.5 text-xs font-medium text-stone-600">
            Job này đang ở trạng thái “Đã hủy”. Bạn vẫn có thể xóa vĩnh viễn nếu muốn.
          </p>
        ) : null}

        {error ? (
          <div className="rounded-2xl bg-rose-50 px-3.5 py-3 text-sm font-medium text-rose-800 ring-1 ring-inset ring-rose-200">
            {error}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
