"use client";

import { useState } from "react";
import { Check, MailPlus } from "lucide-react";
import { useCrewData } from "./CrewDataProvider";
import { Modal, btnPrimary, btnSecondary, inputCls, labelCls, Spinner } from "./ui";
import { isValidEmail, normalizeEmailClient } from "@/lib/email";
import { updateAssignmentEmail } from "@/lib/db";
import { notifyGoogleCalendarPush } from "@/lib/googleCalendarClient";
import { getSupabase } from "@/lib/supabase";
import type { Assignment, JobWithAssignments } from "@/lib/types";
import { cn, errorMessage } from "@/lib/utils";

interface QuickGmailModalProps {
  job: JobWithAssignments;
  assignment: Assignment;
  onClose: () => void;
  onDone: (updated: Assignment) => Promise<void> | void;
  toast: (message: string, tone?: "ok" | "err") => void;
}

export default function QuickGmailModal({ job, assignment, onClose, onDone, toast }: QuickGmailModalProps) {
  const { userId } = useCrewData();
  const [email, setEmail] = useState(assignment.worker_email ?? "");
  const [saveToCrew, setSaveToCrew] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const workerName = assignment.worker_name?.trim() || "AE";

  const handleSave = async () => {
    if (saving) return;
    setError(null);
    if (!isValidEmail(email)) {
      setError("Gmail không hợp lệ. Ví dụ: tendat@gmail.com");
      return;
    }
    setSaving(true);
    try {
      const normalized = normalizeEmailClient(email) as string;
      const ownerId = job.owner_id || userId;
      const saved = await updateAssignmentEmail(getSupabase(), {
        assignmentId: assignment.id,
        ownerId,
        email: normalized,
        saveToCrew,
        workerName: assignment.worker_name,
        role: assignment.role,
      });
      notifyGoogleCalendarPush({ action: "push_assignment", assignment_id: assignment.id });
      toast(
        saveToCrew
          ? `Đã bổ sung Gmail cho ${workerName}, lưu vào danh bạ AE và đồng bộ lịch sang tài khoản AE.`
          : `Đã bổ sung Gmail cho ${workerName} và đồng bộ lịch sang tài khoản AE.`,
        "ok"
      );
      await onDone({ ...assignment, worker_email: saved });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title="Bổ sung Gmail cho AE"
      subtitle={`${workerName} · ${job.title}`}
      onClose={onClose}
      maxWidth="sm:max-w-md"
      footer={
        <div className="flex gap-2">
          <button type="button" onClick={onClose} disabled={saving} className={cn(btnSecondary, "h-11 flex-1")}>
            Hủy
          </button>
          <button type="button" onClick={() => void handleSave()} disabled={saving} className={cn(btnPrimary, "h-11 flex-1")}>
            {saving ? <Spinner size={17} /> : <Check size={17} />}
            {saving ? "Đang lưu..." : "Lưu Gmail"}
          </button>
        </div>
      }
    >
      <div className="space-y-3.5">
        <div>
          <label className={labelCls} htmlFor="quick-gmail-input">
            Gmail của {workerName}
          </label>
          <div className="relative">
            <MailPlus size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
            <input
              id="quick-gmail-input"
              type="email"
              inputMode="email"
              autoComplete="off"
              autoFocus
              placeholder="tendat@gmail.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={cn(inputCls, "pl-9")}
              disabled={saving}
            />
          </div>
        </div>

        <label className="flex cursor-pointer items-start gap-2.5 rounded-xl bg-stone-50 px-3.5 py-3 text-sm ring-1 ring-inset ring-stone-200">
          <input
            type="checkbox"
            checked={saveToCrew}
            onChange={(e) => setSaveToCrew(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-orange-600"
          />
          <span>
            <span className="block font-semibold text-stone-800">Lưu luôn vào Danh bạ AE</span>
            <span className="mt-0.5 block text-xs leading-relaxed text-stone-500">
              Lần sau chỉ cần chọn tên là tự điền Gmail. Lịch sẽ tự đồng bộ sang tài khoản AE ngay khi lưu.
            </span>
          </span>
        </label>

        <p className="text-xs leading-relaxed text-stone-500">
          Sau khi lưu, bạn có thể duyệt gửi mail thông báo lịch ngay trong bước tiếp theo.
        </p>

        {error ? (
          <div className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-sm font-medium text-rose-800 ring-1 ring-inset ring-rose-200">
            {error}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
