"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  FileSpreadsheet,
  Mail,
  MapPin,
  Navigation,
  Pencil,
  Plus,
  Receipt,
  RefreshCw,
  Send,
  StickyNote,
  Trash2,
  TrendingUp,
  Users,
  Wallet,
} from "lucide-react";
import { useCrewData } from "./CrewDataProvider";
import EditJobModal from "./EditJobModal";
import ImportSheetModal from "./ImportSheetModal";
import JobCalendar from "./JobCalendar";
import JobDeleteDialog from "./JobDeleteDialog";
import JobEmailApproval, { type JobEmailTarget } from "./JobEmailApproval";
import GoogleCalendarModal from "./GoogleCalendarModal";
import QuickGmailModal from "./QuickGmailModal";
import SeedCard from "./SeedCard";
import VietQRModal from "./VietQRModal";
import { Avatar, Badge, btnPrimary, btnSecondary, btnSoft, EmptyState, JobStatusBadge, Modal, ResponseBadge, Spinner } from "./ui";
import {
  deleteDeclinedAssignment,
  fetchCrewPaymentInfo,
  fetchLinkedProfilesByPhones,
  fetchMyAssignedJobs,
  fetchMyAssignmentResponses,
  mapAssignmentRow,
  replaceDeclinedAssignment,
  updateAssignmentPayment,
  updateJobCommission,
  updateJobPaymentStatus,
} from "@/lib/db";
import { notifyGoogleCalendarPush } from "@/lib/googleCalendarClient";
import { getSupabase } from "@/lib/supabase";
import { buildJobEmailDraft } from "@/lib/email";
import { JOB_PAYMENT_LABELS, JOB_PAYMENT_ORDER } from "@/lib/types";
import type {
  Assignment,
  AssignmentResponse,
  CalendarAssignedJob,
  CrewMember,
  CrewPaymentInfo,
  LinkedProfileInfo,
  JobPaymentStatus,
  JobWithAssignments,
} from "@/lib/types";
import {
  buildCleanScheduleText,
  buildMapsUrl,
  cn,
  copyToClipboard,
  errorMessage,
  formatDateVN,
  formatMoney,
  googleJobDetailsLabel,
  isCancelledStatus,
  isNegotiatedPackage,
  jobEndDate,
  jobNetReceived,
  normalizePhone,
  parseTimeStart,
  todayVN,
} from "@/lib/utils";

type Filter = "upcoming" | "all" | "past";
type ViewMode = "calendar" | "list";

interface JobsTabProps {
  onEditJob: (jobId: string) => void;
  onEditCrew: (member: CrewMember) => void;
  onAddCrew: (initialValues?: { fullName?: string; phone?: string; email?: string }) => void;
  createRequest: { id: number; date: string } | null;
  onCreateRequestHandled: () => void;
  showCalendarRequest: boolean;
  onCalendarRequestHandled: () => void;
  toast: (message: string, tone?: "ok" | "err") => void;
  assignmentResponseUpdates: AssignmentResponse[];
  highlightJobId: string | null;
  onHighlightHandled: () => void;
}

function dateRangeLabel(job: JobWithAssignments): string {
  if (job.end_date && job.end_date !== job.job_date) {
    return `${formatDateVN(job.job_date)} → ${formatDateVN(job.end_date)}`;
  }
  return formatDateVN(job.job_date);
}

function OwnerJobCard({
  job,
  crew,
  linkedProfiles,
  today,
  onEdit,
  onDelete,
  onTogglePayment,
  onApproveEmail,
  onQuickGmail,
  onCycleJobPayment,
  onSaveCommission,
  onReplaceDeclined,
  onDeleteDeclined,
  onOpenPaymentQr,
  qrLoadingId,
  payingId,
  jobBusy,
  toast,
}: {
  job: JobWithAssignments;
  crew: CrewMember[];
  linkedProfiles: Map<string, LinkedProfileInfo>;
  today: string;
  onEdit: (jobId: string) => void;
  onDelete: (job: JobWithAssignments) => void;
  onTogglePayment: (assignmentId: string, current: string) => void;
  onApproveEmail: (job: JobWithAssignments, assignment: Assignment) => void;
  onQuickGmail: (job: JobWithAssignments, assignment: Assignment) => void;
  onCycleJobPayment: (job: JobWithAssignments, next: JobPaymentStatus) => void;
  onSaveCommission: (job: JobWithAssignments, amount: number) => void;
  onReplaceDeclined: (job: JobWithAssignments, assignment: Assignment, crewId: string, unitPrice: number) => void;
  onDeleteDeclined: (job: JobWithAssignments, assignment: Assignment) => void;
  onOpenPaymentQr: (job: JobWithAssignments, assignment: Assignment) => void;
  qrLoadingId: string | null;
  payingId: string | null;
  jobBusy: boolean;
  toast: (message: string, tone?: "ok" | "err") => void;
}) {
  const [copied, setCopied] = useState(false);
  const [commissionDraft, setCommissionDraft] = useState(String(job.commission_amount ?? 0));
  const [replacementId, setReplacementId] = useState<string | null>(null);
  const [replacementCrewId, setReplacementCrewId] = useState("");
  const [replacementUnitPrice, setReplacementUnitPrice] = useState("");
  const maps = buildMapsUrl(job.location, job.maps_url);
  const endDate = jobEndDate(job);
  const ongoing = job.job_date <= today && endDate >= today;
  const past = endDate < today;
  const totalWage = job.assignments.reduce(
    (sum, assignment) => sum + (assignment.response_status === "declined" ? 0 : assignment.total_wage),
    0
  );
  const receivable = Math.max(job.total_price - job.deposit, 0);
  const commissionValue = Math.max(0, Math.round(Number(commissionDraft.replace(/[^\d.-]/g, "")) || 0));
  const netReceived = jobNetReceived(job, commissionValue);
  const jobPayment: JobPaymentStatus = job.payment_status ?? "unpaid";
  const nextJobPayment = JOB_PAYMENT_ORDER[(JOB_PAYMENT_ORDER.indexOf(jobPayment) + 1) % JOB_PAYMENT_ORDER.length];

  const commitCommission = () => {
    if (commissionValue === Math.round(job.commission_amount ?? 0)) return;
    onSaveCommission(job, commissionValue);
  };

  const handleCopy = async () => {
    const ok = await copyToClipboard(buildCleanScheduleText(job, crew));
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } else {
      toast("Không copy được. Hãy thử lại trên trình duyệt khác.", "err");
    }
  };

  const stats = [
    { label: "Giá trị job", value: job.total_price, strong: true },
    { label: "Đã cọc", value: job.deposit },
    { label: "Còn thu", value: receivable },
    { label: "Chi phí khác", value: job.other_expenses },
  ];

  const paymentCls =
    jobPayment === "paid"
      ? "bg-emerald-50 text-emerald-700 ring-emerald-200 hover:bg-emerald-100"
      : jobPayment === "deposited"
        ? "bg-sky-50 text-sky-700 ring-sky-200 hover:bg-sky-100"
        : "bg-amber-50 text-amber-800 ring-amber-200 hover:bg-amber-100";

  return (
    <article
      id={`owner-job-${job.id}`}
      className={cn(
        "overflow-hidden rounded-3xl bg-white shadow-sm ring-1 transition",
        ongoing ? "ring-2 ring-orange-400" : "ring-stone-200",
        past ? "opacity-90" : ""
      )}
    >
      <div className="px-4 pb-4 pt-4 sm:px-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="text-base font-bold leading-snug text-stone-900 sm:text-lg">{job.title}</h3>
              {job.status ? <JobStatusBadge status={job.status} /> : null}
              {googleJobDetailsLabel(job) ? (
                <Badge tone="amber" icon={AlertTriangle}>{googleJobDetailsLabel(job)}</Badge>
              ) : null}
              {ongoing ? <Badge tone="orange">Hôm nay</Badge> : null}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-stone-600">
              <span className="inline-flex items-center gap-1.5">
                <CalendarDays size={15} className="shrink-0 text-orange-500" />
                {dateRangeLabel(job)}
              </span>
              {job.time_range ? (
                <span className="inline-flex items-center gap-1.5">
                  <Clock size={15} className="shrink-0 text-orange-500" />
                  {job.time_range}
                </span>
              ) : null}
            </div>
          </div>
          <div className="hidden shrink-0 text-right sm:block">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-stone-400">Giá trị job</p>
            <p className="text-lg font-extrabold tabular-nums text-stone-900">{formatMoney(job.total_price)}</p>
          </div>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {job.location ? (
            <span className="inline-flex min-w-0 items-center gap-1.5 text-sm text-stone-700">
              <MapPin size={15} className="shrink-0 text-stone-400" />
              <span className="break-words">{job.location}</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-sm italic text-stone-400">
              <MapPin size={15} className="shrink-0" />
              Chưa có địa chỉ
            </span>
          )}
          {job.area_code ? <Badge tone="stone">Khu vực {job.area_code}</Badge> : null}
          {job.package_code ? (
            isNegotiatedPackage(job.package_code) ? (
              <Badge tone="stone">Gói THỎA THUẬN</Badge>
            ) : (
              <Badge tone="orange">Gói {job.package_code}</Badge>
            )
          ) : null}
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {stats.map((s) => (
            <div key={s.label} className="rounded-xl bg-stone-50 px-3 py-2 ring-1 ring-inset ring-stone-100">
              <p className="text-[11px] font-medium text-stone-500">{s.label}</p>
              <p className={cn("text-sm font-bold tabular-nums", s.strong ? "text-stone-900" : "text-stone-700")}>
                {formatMoney(s.value)}
              </p>
            </div>
          ))}
        </div>

        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div className="rounded-xl bg-stone-50 px-3 py-2 ring-1 ring-inset ring-stone-100">
            <label className="block text-[11px] font-medium text-stone-500" htmlFor={`commission-${job.id}`}>
              Hoa hồng
            </label>
            <div className="relative mt-1">
              <input
                id={`commission-${job.id}`}
                type="number"
                min={0}
                step={1000}
                inputMode="numeric"
                disabled={jobBusy}
                className="w-full rounded-lg border border-stone-300 bg-white px-2 py-1 pr-6 text-sm font-bold tabular-nums text-stone-900 outline-none transition focus:border-orange-500 focus:ring-[3px] focus:ring-orange-500/15 disabled:bg-stone-100"
                value={commissionDraft}
                onChange={(e) => setCommissionDraft(e.target.value)}
                onBlur={commitCommission}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
              />
              <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs font-semibold text-stone-400">
                đ
              </span>
            </div>
          </div>

          <div className="rounded-xl bg-emerald-50/70 px-3 py-2 ring-1 ring-inset ring-emerald-200">
            <p className="text-[11px] font-medium text-stone-500">Thực nhận</p>
            <p className={cn("text-sm font-extrabold tabular-nums", netReceived < 0 ? "text-rose-600" : "text-emerald-800")}>
              {formatMoney(netReceived)}
            </p>
            <p className="text-[10px] leading-snug text-stone-500">Giá trị − hoa hồng − công AE − chi phí khác</p>
          </div>

          <div className="flex flex-col justify-between gap-1 rounded-xl bg-stone-50 px-3 py-2 ring-1 ring-inset ring-stone-100">
            <p className="text-[11px] font-medium text-stone-500">Thanh toán của khách</p>
            <button
              type="button"
              onClick={() => onCycleJobPayment(job, nextJobPayment)}
              disabled={jobBusy}
              title="Bấm để đổi nhanh: Chưa trả tiền → Đã cọc → Đã trả đủ"
              className={cn(
                "inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg px-2.5 text-xs font-bold ring-1 ring-inset transition active:scale-[0.98] disabled:opacity-60",
                paymentCls
              )}
            >
              {jobBusy ? <Spinner size={13} /> : <Wallet size={14} />}
              {JOB_PAYMENT_LABELS[jobPayment]}
            </button>
          </div>
        </div>

        <div className="mt-3 rounded-2xl bg-stone-50/80 p-3 ring-1 ring-inset ring-stone-100">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-stone-500">
              <Users size={14} /> Nhân sự AE ({job.assignments.length})
            </p>
            <p className="text-xs font-semibold text-stone-600">
              Tổng công: <span className="tabular-nums text-orange-700">{formatMoney(totalWage)}</span>
            </p>
          </div>

          {job.assignments.length === 0 ? (
            <p className="mt-2 text-sm text-stone-500">Chưa phân công AE. Bấm “Chỉnh sửa” để thêm ekip.</p>
          ) : (
            <ul className="mt-2 space-y-1.5">
              {job.assignments.map((a) => {
                const declined = a.response_status === "declined";
                const paid = a.payment_status === "Đã trả";
                const busy = payingId === a.id;
                const meta = [a.role, a.quantity > 1 ? `SL ${a.quantity}` : null, a.notes].filter(Boolean).join(" · ");
                const workerPhone = normalizePhone(a.worker_phone_normalized) ?? normalizePhone(a.worker_phone);
                const workerEmail = a.worker_email?.trim().toLowerCase() || "";
                const linkedProfile = workerPhone ? linkedProfiles.get(workerPhone) ?? null : null;
                const replacementOptions = crew.filter((member) => {
                  const memberPhone = member.phone_normalized || normalizePhone(member.phone);
                  const memberEmail = member.email?.trim().toLowerCase() || "";
                  return (!workerPhone || memberPhone !== workerPhone) && (!workerEmail || memberEmail !== workerEmail);
                });
                return (
                  <li key={a.id} className={cn("flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-xl px-2.5 py-2 ring-1 ring-stone-100", declined ? "bg-stone-50/70" : "bg-white")}>
                    <Avatar name={a.worker_name ?? a.worker_email} size="sm" />
                    <div className="min-w-0 flex-1 basis-32">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className={cn("truncate text-sm font-semibold", declined ? "text-stone-500 line-through" : "text-stone-900")}>{a.worker_name || a.worker_email || "AE"}</p>
                        <ResponseBadge status={a.response_status} />
                      </div>
                      {linkedProfile ? (
                        <Badge tone="emerald">Đang đồng bộ tự động từ tài khoản JobSync</Badge>
                      ) : null}
                      <p className="truncate text-xs text-stone-500">{meta || "—"}</p>
                      {a.response_status === "declined" && a.decline_reason ? (
                        <p className="mt-0.5 break-words text-xs font-medium text-rose-700">
                          Lý do từ chối: {a.decline_reason}
                        </p>
                      ) : null}
                      {!declined ? <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        {a.worker_email ? (
                          <>
                            {a.email_sent_at ? (
                              <Badge tone="emerald" icon={CheckCircle2}>
                                Đã gửi mail
                              </Badge>
                            ) : null}
                            <button
                              type="button"
                              onClick={() => onApproveEmail(job, a)}
                              className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-1 text-[11px] font-bold text-sky-700 ring-1 ring-inset ring-sky-200 transition hover:bg-sky-100 active:scale-95"
                              title="Xem lại và duyệt gửi mail thông báo lịch cho AE"
                            >
                              <Send size={11} /> {a.email_sent_at ? "Gửi lại mail" : "Duyệt gửi mail"}
                            </button>
                          </>
                        ) : (
                          <>
                            <Badge tone="amber" icon={AlertTriangle}>
                              Chưa có email — SĐT vẫn liên kết job và lịch
                            </Badge>
                            <button
                              type="button"
                              onClick={() => onQuickGmail(job, a)}
                              className="inline-flex items-center gap-1 rounded-full bg-orange-50 px-2 py-1 text-[11px] font-bold text-orange-700 ring-1 ring-inset ring-orange-200 transition hover:bg-orange-100 active:scale-95"
                              title="Bổ sung email tùy chọn nếu AE muốn nhận email"
                            >
                              <Mail size={11} /> + Bổ sung email
                            </button>
                          </>
                        )}
                      </div> : null}
                    </div>
                    <p className={cn("shrink-0 text-sm font-bold tabular-nums", declined ? "text-stone-400 line-through" : "text-stone-900")}>
                      {formatMoney(a.total_wage)}
                      {a.quantity > 1 ? (
                        <span className="ml-1 text-[11px] font-medium text-stone-400">
                          ({a.quantity} × {formatMoney(a.unit_price)})
                        </span>
                      ) : null}
                    </p>
                    {declined ? (
                      <div className="flex shrink-0 flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setReplacementId(a.id);
                            setReplacementCrewId(replacementOptions[0]?.id ?? "");
                            setReplacementUnitPrice(String(a.unit_price));
                          }}
                          disabled={jobBusy || replacementOptions.length === 0}
                          className="inline-flex h-8 items-center gap-1 rounded-full bg-sky-50 px-2.5 text-xs font-bold text-sky-700 ring-1 ring-inset ring-sky-200 transition hover:bg-sky-100 disabled:opacity-50"
                        >
                          <Users size={13} /> Thay thế AE
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm(`Xóa ${a.worker_name || "AE"} khỏi job này?`)) onDeleteDeclined(job, a);
                          }}
                          disabled={jobBusy}
                          className="inline-flex h-8 items-center gap-1 rounded-full bg-rose-50 px-2.5 text-xs font-bold text-rose-700 ring-1 ring-inset ring-rose-200 transition hover:bg-rose-100 disabled:opacity-50"
                        >
                          <Trash2 size={13} /> Xóa khỏi job
                        </button>
                      </div>
                    ) : (
                      <div className="flex shrink-0 flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => onTogglePayment(a.id, a.payment_status)}
                          disabled={busy}
                          title="Bấm để đổi nhanh trạng thái thanh toán"
                          className={cn(
                            "inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-bold ring-1 ring-inset transition active:scale-95 disabled:opacity-60",
                            paid
                              ? "bg-emerald-50 text-emerald-700 ring-emerald-200 hover:bg-emerald-100"
                              : "bg-amber-50 text-amber-800 ring-amber-200 hover:bg-amber-100"
                          )}
                        >
                          {busy ? <Spinner size={13} /> : paid ? <CheckCircle2 size={14} /> : <Clock size={14} />}
                          {paid ? "Đã chuyển công" : "Chưa chuyển công"}
                        </button>
                        {a.total_wage > 0 ? (
                          <button
                            type="button"
                            onClick={() => onOpenPaymentQr(job, a)}
                            disabled={qrLoadingId === a.id}
                            className="inline-flex h-8 items-center gap-1 rounded-full bg-sky-50 px-2.5 text-xs font-bold text-sky-700 ring-1 ring-inset ring-sky-200 transition hover:bg-sky-100 disabled:opacity-60"
                            title="Tạo mã QR trả công cho AE"
                          >
                            {qrLoadingId === a.id ? <Spinner size={13} /> : <CreditCard size={14} />}
                            QR trả công
                          </button>
                        ) : null}
                      </div>
                    )}
                    {declined && replacementId === a.id ? (
                      <div className="basis-full space-y-2 rounded-xl bg-sky-50/70 p-2.5 ring-1 ring-inset ring-sky-100">
                        {replacementOptions.length > 0 ? (
                          <>
                            <div className="grid gap-2 sm:grid-cols-[1fr_10rem]">
                              <select
                                value={replacementCrewId}
                                onChange={(event) => setReplacementCrewId(event.target.value)}
                                className="h-10 min-w-0 rounded-xl border border-stone-300 bg-white px-3 text-sm text-stone-900"
                              >
                                {replacementOptions.map((member) => (
                                  <option key={member.id} value={member.id}>
                                    {member.full_name}{member.phone ? ` · ${member.phone}` : ""}
                                  </option>
                                ))}
                              </select>
                              <label className="flex h-10 items-center gap-2 rounded-xl border border-stone-300 bg-white px-3 text-xs font-semibold text-stone-600">
                                Công
                                <input
                                  type="number"
                                  min={0}
                                  step={1000}
                                  value={replacementUnitPrice}
                                  onChange={(event) => setReplacementUnitPrice(event.target.value)}
                                  className="w-full min-w-0 bg-transparent text-right text-sm font-bold text-stone-900 outline-none"
                                />
                              </label>
                            </div>
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setReplacementId(null)}
                                className={cn(btnSecondary, "h-9 px-3")}
                              >
                                Hủy
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const amount = Math.max(0, Math.round(Number(replacementUnitPrice) || 0));
                                  if (window.confirm(`Thay ${a.worker_name || "AE"} bằng AE đã chọn với công ${formatMoney(amount)}?`)) {
                                    onReplaceDeclined(job, a, replacementCrewId, amount);
                                    setReplacementId(null);
                                  }
                                }}
                                disabled={!replacementCrewId || jobBusy}
                                className={cn(btnPrimary, "h-9 px-3")}
                              >
                                Xác nhận thay AE
                              </button>
                            </div>
                          </>
                        ) : (
                          <p className="text-sm text-stone-600">Chưa có AE khác trong danh bạ. Hãy thêm nhân sự trước khi thay thế.</p>
                        )}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {job.notes ? (
          <p className="mt-3 flex items-start gap-1.5 text-sm leading-relaxed text-stone-600">
            <StickyNote size={15} className="mt-0.5 shrink-0 text-stone-400" />
            <span className="break-words">{job.notes}</span>
          </p>
        ) : null}

        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={() => onEdit(job.id)} className={cn(btnSoft, "h-10 flex-1 sm:flex-none")}>
            <Pencil size={15} /> Chỉnh sửa
          </button>
          {maps ? (
            <a
              href={maps}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(btnPrimary, "h-10 flex-1 sm:flex-none")}
            >
              <Navigation size={15} /> Chỉ đường Google Maps
            </a>
          ) : (
            <button type="button" disabled className={cn(btnSecondary, "h-10 flex-1 sm:flex-none")}>
              <Navigation size={15} /> Chưa có địa chỉ
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className={cn(
              "inline-flex h-10 items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-semibold shadow-sm ring-1 ring-inset transition active:scale-[0.98] sm:flex-none",
              copied
                ? "bg-emerald-600 text-white ring-emerald-600"
                : "bg-white text-stone-800 ring-stone-300 hover:bg-stone-50"
            )}
          >
            {copied ? <Check size={15} /> : <Copy size={15} />}
            {copied ? "Đã copy lịch sạch" : "Copy lịch sạch"}
          </button>
          <button
            type="button"
            onClick={() => onDelete(job)}
            title="Xóa job"
            aria-label={`Xóa job ${job.title}`}
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-rose-50 text-rose-600 ring-1 ring-inset ring-rose-200 transition hover:bg-rose-100 active:scale-95"
          >
            <Trash2 size={16} />
          </button>
        </div>
      </div>
    </article>
  );
}

export default function JobsTab({
  onEditJob,
  onEditCrew,
  onAddCrew,
  createRequest,
  onCreateRequestHandled,
  showCalendarRequest,
  onCalendarRequestHandled,
  toast,
  assignmentResponseUpdates,
  highlightJobId,
  onHighlightHandled,
}: JobsTabProps) {
  const { jobs, crew, profile, loading, error, reload } = useCrewData();
  const [view, setView] = useState<ViewMode>("calendar");
  const [filter, setFilter] = useState<Filter>("upcoming");
  const [monthFilter, setMonthFilter] = useState<string>("all");
  const [payingId, setPayingId] = useState<string | null>(null);
  const [jobBusy, setJobBusy] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [createFor, setCreateFor] = useState<{ date: string } | null>(null);
  const [includeAssigned, setIncludeAssigned] = useState(true);
  const [assignedRows, setAssignedRows] = useState<CalendarAssignedJob[]>([]);
  const [loadingAssigned, setLoadingAssigned] = useState(false);
  const [assignedError, setAssignedError] = useState<string | null>(null);
  const [linkedProfiles, setLinkedProfiles] = useState<Map<string, LinkedProfileInfo>>(new Map());
  const [linkedProfilesError, setLinkedProfilesError] = useState<string | null>(null);
  const [emailTargets, setEmailTargets] = useState<JobEmailTarget[]>([]);
  const [quickGmail, setQuickGmail] = useState<JobEmailTarget | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<JobWithAssignments | null>(null);
  const [gcalOpen, setGcalOpen] = useState(false);
  const [qrLoadingId, setQrLoadingId] = useState<string | null>(null);
  const [paymentQr, setPaymentQr] = useState<{
    paymentInfo: CrewPaymentInfo;
    amount: number;
    addInfo: string;
    assignmentId: string;
    paymentStatus: string;
  } | null>(null);
  const [missingPaymentInfo, setMissingPaymentInfo] = useState<{
    member: CrewMember | null;
    name: string;
    phone: string | null;
    email: string | null;
  } | null>(null);
  const highlightedNotificationRef = useRef<string | null>(null);

  const today = todayVN();
  const todayMonth = today.slice(0, 7);

  useEffect(() => {
    let alive = true;
    const refreshLinkedProfiles = async () => {
      const phones = [
        ...crew.map((member) => member.phone_normalized ?? member.phone ?? ""),
        ...jobs.flatMap((job) => job.assignments.map((assignment) =>
          assignment.worker_phone_normalized ?? assignment.worker_phone ?? ""
        )),
      ].filter(Boolean);
      if (phones.length === 0) {
        if (alive) {
          setLinkedProfiles(new Map());
          setLinkedProfilesError(null);
        }
        return;
      }
      try {
        const result = await fetchLinkedProfilesByPhones(getSupabase(), phones);
        if (alive) {
          setLinkedProfiles(result);
          setLinkedProfilesError(null);
        }
      } catch (error) {
        if (alive) setLinkedProfilesError(errorMessage(error));
      }
    };
    void refreshLinkedProfiles();
    const interval = window.setInterval(() => void refreshLinkedProfiles(), 30000);
    return () => {
      alive = false;
      window.clearInterval(interval);
    };
  }, [crew, jobs]);

  // Tải job đi phụ khi bật gộp vào lịch tháng; `jobs` đổi tham chiếu mỗi lần reload dữ liệu chung.
  useEffect(() => {
    if (!includeAssigned) return;
    let alive = true;
    (async () => {
      await Promise.resolve();
      if (!alive) return;
      setLoadingAssigned(true);
      try {
        const supabase = getSupabase();
        const [data, responses] = await Promise.all([
          fetchMyAssignedJobs(supabase),
          fetchMyAssignmentResponses(supabase),
        ]);
        if (!alive) return;
        const responseByAssignment = new Map(responses.map((response) => [response.assignment_id, response]));
        const responsesByJob = new Map<string, AssignmentResponse[]>();
        for (const response of responses) {
          const jobResponses = responsesByJob.get(response.job_id) ?? [];
          jobResponses.push(response);
          responsesByJob.set(response.job_id, jobResponses);
        }
        setAssignedRows(data.map((row) => {
          const response =
            (row.assignmentId ? responseByAssignment.get(row.assignmentId) : undefined) ??
            (responsesByJob.get(row.jobId)?.length === 1 ? responsesByJob.get(row.jobId)?.[0] : undefined);
          return {
            ...row,
            responseStatus: response?.response_status ?? "pending",
            hiddenByCrew: response?.hidden_by_crew ?? false,
            declineReason: response?.decline_reason ?? null,
          };
        }));
        setAssignedError(null);
      } catch (e) {
        if (alive) {
          setAssignedRows([]);
          setAssignedError(errorMessage(e));
        }
      } finally {
        if (alive) setLoadingAssigned(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [includeAssigned, jobs]);

  const calendarAssignedRows = useMemo(() => {
    const responseByAssignment = new Map(assignmentResponseUpdates.map((response) => [response.assignment_id, response]));
    return assignedRows
      .map((row) => {
        const response = row.assignmentId ? responseByAssignment.get(row.assignmentId) : undefined;
        return response
          ? {
              ...row,
              responseStatus: response.response_status,
              hiddenByCrew: response.hidden_by_crew,
              declineReason: response.decline_reason,
            }
          : row;
      })
      .filter((row) => row.responseStatus === "accepted" && !row.hiddenByCrew);
  }, [assignedRows, assignmentResponseUpdates]);

  const summary = useMemo(() => {
    let revenue = 0;
    let crewCost = 0;
    let other = 0;
    let commission = 0;
    let unpaid = 0;
    let active = 0;
    for (const j of jobs) {
      if (isCancelledStatus(j.status)) continue;
      active += 1;
      revenue += j.total_price;
      other += j.other_expenses;
      commission += j.commission_amount ?? 0;
      for (const a of j.assignments) {
        if (a.response_status === "declined") continue;
        crewCost += a.total_wage;
        if (a.payment_status !== "Đã trả") unpaid += a.total_wage;
      }
    }
    return { revenue, crewCost, other, commission, unpaid, active, net: revenue - commission - crewCost - other };
  }, [jobs]);

  const monthOptions = useMemo(() => {
    const set = new Set<string>([todayMonth]);
    for (const j of jobs) set.add(j.job_date.slice(0, 7));
    if (monthFilter !== "all") set.add(monthFilter);
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [jobs, todayMonth, monthFilter]);

  const byMonth = useMemo(() => {
    if (monthFilter === "all") return jobs;
    return jobs.filter((j) => j.job_date.slice(0, 7) === monthFilter);
  }, [jobs, monthFilter]);

  const counts = useMemo(() => {
    let upcoming = 0;
    for (const j of byMonth) if (jobEndDate(j) >= today) upcoming += 1;
    return { all: byMonth.length, upcoming, past: byMonth.length - upcoming };
  }, [byMonth, today]);

  const filtered = useMemo(() => {
    const list = byMonth.filter((j) => {
      const end = jobEndDate(j);
      if (filter === "upcoming") return end >= today;
      if (filter === "past") return end < today;
      return true;
    });
    return [...list].sort((a, b) => {
      if (a.job_date !== b.job_date) return a.job_date.localeCompare(b.job_date);
      const ta = parseTimeStart(a.time_range) ?? "99:99";
      const tb = parseTimeStart(b.time_range) ?? "99:99";
      if (ta !== tb) return ta.localeCompare(tb);
      return a.title.localeCompare(b.title);
    });
  }, [byMonth, filter, today]);

  useEffect(() => {
    if (!highlightJobId) {
      highlightedNotificationRef.current = null;
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      setView("list");
      setFilter("all");
      setMonthFilter("all");
    });
    return () => window.cancelAnimationFrame(frame);
  }, [highlightJobId]);

  useEffect(() => {
    if (!highlightJobId || view !== "list" || filter !== "all" || monthFilter !== "all") return;
    if (highlightedNotificationRef.current === highlightJobId) return;
    const frame = window.requestAnimationFrame(() => {
      const element = document.getElementById(`owner-job-${highlightJobId}`);
      if (!element) return;
      highlightedNotificationRef.current = highlightJobId;
      element.scrollIntoView({ behavior: "smooth", block: "center" });
      element.classList.add("ring-4", "ring-rose-400", "animate-pulse");
      window.setTimeout(() => {
        element.classList.remove("ring-4", "ring-rose-400", "animate-pulse");
        onHighlightHandled();
      }, 3500);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [filter, highlightJobId, jobs, monthFilter, onHighlightHandled, view]);

  const handleTogglePayment = async (assignmentId: string, current: string) => {
    if (payingId) return false;
    setPayingId(assignmentId);
    const next = current === "Đã trả" ? "Chưa trả" : "Đã trả";
    try {
      await updateAssignmentPayment(getSupabase(), assignmentId, next);
      notifyGoogleCalendarPush({ action: "push_assignment", assignment_id: assignmentId });
      await reload();
      toast(`Đã cập nhật công AE: ${next}.`, "ok");
      return true;
    } catch (e) {
      toast(`Không cập nhật được thanh toán: ${errorMessage(e)}`, "err");
      return false;
    } finally {
      setPayingId(null);
    }
  };

  const handleOpenPaymentQr = async (job: JobWithAssignments, assignment: Assignment) => {
    if (qrLoadingId) return;
    const phone = normalizePhone(assignment.worker_phone_normalized) ?? normalizePhone(assignment.worker_phone);
    const email = assignment.worker_email?.trim().toLowerCase() ?? "";
    const member = crew.find((candidate) => {
      const candidatePhone = normalizePhone(candidate.phone_normalized) ?? normalizePhone(candidate.phone);
      return (phone && candidatePhone === phone) || (email && candidate.email?.trim().toLowerCase() === email);
    }) ?? null;
    if (!phone) {
      setMissingPaymentInfo({
        member,
        name: assignment.worker_name || member?.full_name || "AE",
        phone: normalizePhone(assignment.worker_phone) ?? member?.phone ?? null,
        email: assignment.worker_email ?? member?.email ?? null,
      });
      return;
    }

    setQrLoadingId(assignment.id);
    try {
      const paymentInfo = await fetchCrewPaymentInfo(getSupabase(), phone);
      if (!paymentInfo.bank_name || !paymentInfo.bank_account_number) {
        setMissingPaymentInfo({
          member,
          name: assignment.worker_name || member?.full_name || "AE",
          phone,
          email: assignment.worker_email ?? member?.email ?? null,
        });
        return;
      }
      setPaymentQr({
        paymentInfo,
        amount: assignment.total_wage,
        addInfo: `Cong ${job.title}`,
        assignmentId: assignment.id,
        paymentStatus: assignment.payment_status,
      });
    } catch (e) {
      toast(`Không tải được thông tin nhận tiền của AE: ${errorMessage(e)}`, "err");
    } finally {
      setQrLoadingId(null);
    }
  };

  const handleCycleJobPayment = async (job: JobWithAssignments, next: JobPaymentStatus) => {
    if (jobBusy) return;
    setJobBusy(job.id);
    try {
      await updateJobPaymentStatus(getSupabase(), job.id, job.owner_id, next);
      await reload();
      toast(`Thanh toán job: ${JOB_PAYMENT_LABELS[next]}.`, "ok");
    } catch (e) {
      toast(`Không cập nhật được trạng thái thanh toán: ${errorMessage(e)}`, "err");
    } finally {
      setJobBusy(null);
    }
  };

  const handleSaveCommission = async (job: JobWithAssignments, amount: number) => {
    if (jobBusy) return;
    setJobBusy(job.id);
    try {
      await updateJobCommission(getSupabase(), job.id, job.owner_id, amount);
      await reload();
      toast(`Đã lưu hoa hồng: ${formatMoney(amount)}.`, "ok");
    } catch (e) {
      toast(`Không lưu được hoa hồng: ${errorMessage(e)}`, "err");
    } finally {
      setJobBusy(null);
    }
  };

  const handleDeleteDeclined = async (job: JobWithAssignments, assignment: Assignment) => {
    if (jobBusy) return;
    setJobBusy(job.id);
    try {
      await deleteDeclinedAssignment(getSupabase(), assignment.id);
      notifyGoogleCalendarPush({
        action: "push_job",
        job_id: job.id,
        removed_assignment_ids: [assignment.id],
      });
      await reload();
      toast("Đã xóa AE đã từ chối khỏi job.", "ok");
    } catch (e) {
      toast(`Không xóa được AE khỏi job: ${errorMessage(e)}`, "err");
    } finally {
      setJobBusy(null);
    }
  };

  const handleReplaceDeclined = async (
    job: JobWithAssignments,
    assignment: Assignment,
    crewId: string,
    unitPrice: number
  ) => {
    if (jobBusy) return;
    setJobBusy(job.id);
    try {
      const supabase = getSupabase();
      const newAssignmentId = await replaceDeclinedAssignment(supabase, assignment.id, crewId, unitPrice);
      notifyGoogleCalendarPush({
        action: "push_job",
        job_id: job.id,
        removed_assignment_ids: [assignment.id],
      });
      await reload();
      toast("Đã thay AE. Job mới đang chờ AE xác nhận.", "ok");

      const { data, error: lookupError } = await supabase
        .from("assignments")
        .select("*")
        .eq("id", newAssignmentId)
        .eq("owner_id", job.owner_id)
        .maybeSingle();
      if (lookupError) {
        console.error(`[CrewSync Jobs] Không tải được AE thay thế để gửi email: ${lookupError.message}`);
        return;
      }
      if (!data) return;
      const newAssignment = mapAssignmentRow(data as Record<string, unknown>);
      if (!newAssignment.worker_email) return;

      const emailJob = { ...job, assignments: [newAssignment] };
      const draft = buildJobEmailDraft(emailJob, newAssignment, profile?.full_name);
      try {
        const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
        const token = sessionData.session?.access_token;
        if (sessionError || !token) throw new Error("Phiên đăng nhập đã hết hạn.");
        const response = await fetch("/api/send-job-email", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            assignmentId: newAssignment.id,
            toEmail: draft.to,
            subject: draft.subject,
            body: draft.body,
          }),
        });
        const result = (await response.json().catch(() => ({}))) as {
          mode?: "sent" | "manual_gmail";
          error?: string;
        };
        if (!response.ok) throw new Error(result.error || `Máy chủ trả về lỗi ${response.status}.`);
        if (result.mode === "sent") {
          toast(`Đã gửi email lịch cho ${newAssignment.worker_name || "AE thay thế"}.`, "ok");
        } else {
          setEmailTargets([{ job: emailJob, assignment: newAssignment }]);
          toast("AE đã được thay. Hãy duyệt email đang mở để gửi thông báo.", "ok");
        }
      } catch (e) {
        console.error(`[CrewSync Jobs] Gửi email AE thay thế thất bại: ${errorMessage(e)}`);
        toast(`Đã thay AE nhưng chưa gửi được email: ${errorMessage(e)}`, "err");
      }
    } catch (e) {
      toast(`Không thay được AE: ${errorMessage(e)}`, "err");
    } finally {
      setJobBusy(null);
    }
  };

  const kpis = [
    {
      label: "Tổng Doanh Thu",
      value: summary.revenue,
      icon: TrendingUp,
      iconCls: "bg-sky-50 text-sky-700 ring-sky-200",
      sub: `${summary.active} job đang tính`,
    },
    {
      label: "Tiền Công AE",
      value: summary.crewCost,
      icon: Users,
      iconCls: "bg-orange-50 text-orange-700 ring-orange-200",
      sub: summary.unpaid > 0 ? `Còn nợ ${formatMoney(summary.unpaid)}` : "Đã trả đủ công",
    },
    {
      label: "Chi Phí Khác",
      value: summary.other,
      icon: Receipt,
      iconCls: "bg-amber-50 text-amber-700 ring-amber-200",
      sub: "Quà · xăng · ăn uống",
    },
    {
      label: "Thực Nhận",
      value: summary.net,
      icon: Wallet,
      iconCls: "bg-emerald-50 text-emerald-700 ring-emerald-200",
      sub: "Doanh thu − hoa hồng − công AE − chi phí",
    },
  ];

  const filters: Array<{ key: Filter; label: string; count: number }> = [
    { key: "upcoming", label: "Sắp tới", count: counts.upcoming },
    { key: "all", label: "Tất cả", count: counts.all },
    { key: "past", label: "Đã qua", count: counts.past },
  ];

  const hasActiveListFilter = filter !== "upcoming" || monthFilter !== "all";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold tracking-tight text-stone-900">Job của tôi</h2>
          <p className="mt-0.5 text-sm text-stone-500">Lịch quay chụp, doanh thu, công AE và trạng thái thanh toán từng job.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setCreateFor({ date: today })}
            className={cn(btnPrimary, "h-10 px-3.5")}
            title="Tạo job mới"
          >
            <Plus size={16} /> Tạo job
          </button>
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className={cn(btnSecondary, "h-10 px-3.5")}
            title="Nạp nhanh job từ file CSV / Google Sheet"
          >
            <FileSpreadsheet size={16} /> Import Sheet / CSV
          </button>
          <button
            type="button"
            onClick={() => void reload()}
            disabled={loading}
            className={cn(btnSecondary, "h-10 px-3.5")}
            title="Tải lại dữ liệu"
          >
            <RefreshCw size={15} className={loading ? "animate-spin" : ""} /> Tải lại
          </button>
        </div>
      </div>

      {/* Chuyển chế độ xem */}
      <div className="flex items-center justify-between gap-3">
        <div className="inline-flex rounded-2xl bg-stone-100 p-1 ring-1 ring-inset ring-stone-200">
          <button
            type="button"
            onClick={() => setView("calendar")}
            aria-pressed={view === "calendar"}
            className={cn(
              "inline-flex h-10 items-center justify-center gap-1.5 rounded-xl px-4 text-sm font-bold transition active:scale-[0.98]",
              view === "calendar" ? "bg-orange-600 text-white shadow-sm" : "text-stone-600 hover:bg-white/70 hover:text-stone-900"
            )}
          >
            📅 Lịch tháng
          </button>
          <button
            type="button"
            onClick={() => setView("list")}
            aria-pressed={view === "list"}
            className={cn(
              "inline-flex h-10 items-center justify-center gap-1.5 rounded-xl px-4 text-sm font-bold transition active:scale-[0.98]",
              view === "list" ? "bg-orange-600 text-white shadow-sm" : "text-stone-600 hover:bg-white/70 hover:text-stone-900"
            )}
          >
            📋 Danh sách
          </button>
        </div>
        <button
          type="button"
          onClick={() => setGcalOpen(true)}
          className={cn(btnSecondary, "h-10 px-3.5")}
          title="Kết nối và đồng bộ 2 chiều Google Lịch"
        >
          <CalendarDays size={16} /> Google Lịch
        </button>
      </div>

      {error ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-rose-50 px-4 py-3 text-sm text-rose-800 ring-1 ring-inset ring-rose-200">
          <span className="inline-flex items-start gap-2">
            <AlertTriangle size={17} className="mt-0.5 shrink-0 text-rose-600" />
            Không tải được dữ liệu: {error}
          </span>
          <button type="button" onClick={() => void reload()} className={cn(btnSecondary, "h-9")}>
            Thử lại
          </button>
        </div>
      ) : null}
      {linkedProfilesError ? (
        <p role="status" className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 ring-1 ring-inset ring-amber-200">
          Chưa cập nhật được thông tin liên kết JobSync của AE: {linkedProfilesError}
        </p>
      ) : null}

      {loading && jobs.length === 0 ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-44 animate-pulse rounded-3xl bg-stone-200/60" />
          ))}
        </div>
      ) : view === "calendar" ? (
        <>
          {jobs.length === 0 && !error ? <SeedCard compact toast={toast} /> : null}
          <JobCalendar
            jobs={jobs}
            assigned={calendarAssignedRows}
            loadingAssigned={loadingAssigned}
            assignedError={assignedError}
            includeAssigned={includeAssigned}
            onToggleAssigned={setIncludeAssigned}
            onCreateJob={(date) => setCreateFor({ date })}
            onEditJob={onEditJob}
            onDeleteJob={setDeleteTarget}
            crew={crew}
            toast={toast}
          />
        </>
      ) : jobs.length === 0 ? (
        error ? null : <SeedCard toast={toast} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
            {kpis.map((k) => (
              <div key={k.label} className="rounded-2xl bg-white p-3.5 shadow-sm ring-1 ring-stone-200 sm:p-4">
                <div className="flex items-center gap-2">
                  <span className={cn("grid h-8 w-8 shrink-0 place-items-center rounded-xl ring-1 ring-inset", k.iconCls)}>
                    <k.icon size={16} />
                  </span>
                  <p className="text-xs font-semibold text-stone-500 sm:text-[13px]">{k.label}</p>
                </div>
                <p
                  className={cn(
                    "mt-2.5 text-lg font-extrabold tabular-nums tracking-tight sm:text-xl",
                    k.label === "Thực Nhận" && k.value < 0 ? "text-rose-600" : "text-stone-900"
                  )}
                >
                  {loading ? "…" : formatMoney(k.value)}
                </p>
                <p className="mt-0.5 text-[11px] leading-snug text-stone-500">{k.sub}</p>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="no-scrollbar -mx-1 flex flex-1 gap-1.5 overflow-x-auto px-1 pb-0.5">
              {filters.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setFilter(f.key)}
                  className={cn(
                    "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold ring-1 ring-inset transition",
                    filter === f.key
                      ? "bg-stone-900 text-white ring-stone-900"
                      : "bg-white text-stone-600 ring-stone-200 hover:bg-stone-50"
                  )}
                >
                  {f.label}
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums",
                      filter === f.key ? "bg-white/15 text-white" : "bg-stone-100 text-stone-500"
                    )}
                  >
                    {f.count}
                  </span>
                </button>
              ))}
            </div>
            <select
              value={monthFilter}
              onChange={(e) => setMonthFilter(e.target.value)}
              aria-label="Lọc theo tháng"
              className="h-9 shrink-0 cursor-pointer rounded-full border border-stone-300 bg-white px-3.5 text-sm font-semibold text-stone-700 shadow-sm outline-none transition focus:border-orange-500 focus:ring-[3px] focus:ring-orange-500/15"
            >
              <option value="all">Tất cả tháng</option>
              {monthOptions.map((m) => (
                <option key={m} value={m}>
                  Tháng {m.slice(5, 7)}/{m.slice(0, 4)}
                </option>
              ))}
            </select>
          </div>

          {filtered.length === 0 ? (
            <EmptyState
              icon={CalendarDays}
              tone="stone"
              title={monthFilter !== "all" ? `Không có job trong tháng ${monthFilter.slice(5, 7)}/${monthFilter.slice(0, 4)}` : "Không có job trong mục này"}
              description={
                monthFilter !== "all"
                  ? "Thử chọn tháng khác hoặc xem tất cả các tháng."
                  : filter === "upcoming"
                    ? "Bạn không có lịch quay chụp nào sắp tới. Có thể bấm “Tạo job” hoặc nhờ Trợ lý AI tạo job mới."
                    : "Chưa có job nào đã qua."
              }
              action={
                hasActiveListFilter ? (
                  <button
                    type="button"
                    onClick={() => {
                      setFilter("upcoming");
                      setMonthFilter("all");
                    }}
                    className={btnSoft}
                  >
                    Xem lịch sắp tới
                  </button>
                ) : undefined
              }
            />
          ) : (
            <div className="space-y-3">
              {filtered.map((job) => (
                <OwnerJobCard
                  key={job.id}
                  job={job}
                  crew={crew}
                  linkedProfiles={linkedProfiles}
                  today={today}
                  onEdit={onEditJob}
                  onDelete={setDeleteTarget}
                  onTogglePayment={handleTogglePayment}
                  onApproveEmail={(j, a) => setEmailTargets([{ job: j, assignment: a }])}
                  onQuickGmail={(j, a) => setQuickGmail({ job: j, assignment: a })}
                  onCycleJobPayment={(j, next) => void handleCycleJobPayment(j, next)}
                  onSaveCommission={(j, amount) => void handleSaveCommission(j, amount)}
                  onReplaceDeclined={(j, a, crewId, unitPrice) =>
                    void handleReplaceDeclined(j, a, crewId, unitPrice)
                  }
                  onDeleteDeclined={(j, a) => void handleDeleteDeclined(j, a)}
                  onOpenPaymentQr={handleOpenPaymentQr}
                  qrLoadingId={qrLoadingId}
                  payingId={payingId}
                  jobBusy={jobBusy === job.id}
                  toast={toast}
                />
              ))}
            </div>
          )}
        </>
      )}

      {importOpen ? <ImportSheetModal onClose={() => setImportOpen(false)} toast={toast} /> : null}

      {paymentQr ? (
        <VietQRModal
          paymentInfo={paymentQr.paymentInfo}
          amount={paymentQr.amount}
          addInfo={paymentQr.addInfo}
          onClose={() => setPaymentQr(null)}
          onMarkPaid={paymentQr.paymentStatus === "Đã trả" ? undefined : async () => {
            const updated = await handleTogglePayment(paymentQr.assignmentId, paymentQr.paymentStatus);
            if (updated) setPaymentQr(null);
          }}
        />
      ) : null}

      {missingPaymentInfo ? (
        <Modal
          title="AE chưa có thông tin nhận tiền"
          subtitle={`${missingPaymentInfo.name} chưa có ngân hàng và số tài khoản dùng để tạo QR.`}
          onClose={() => setMissingPaymentInfo(null)}
          maxWidth="sm:max-w-md"
          footer={
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" onClick={() => setMissingPaymentInfo(null)} className={btnSecondary}>Đóng</button>
              <button
                type="button"
                onClick={() => {
                  const member = missingPaymentInfo.member;
                  const initialValues = {
                    fullName: missingPaymentInfo.name,
                    phone: missingPaymentInfo.phone ?? undefined,
                    email: missingPaymentInfo.email ?? undefined,
                  };
                  setMissingPaymentInfo(null);
                  if (member) onEditCrew(member);
                  else onAddCrew(initialValues);
                }}
                className={btnPrimary}
              >
                {missingPaymentInfo.member ? <Pencil size={15} /> : <Plus size={15} />}
                {missingPaymentInfo.member ? "Sửa danh bạ AE" : "Thêm AE vào danh bạ"}
              </button>
            </div>
          }
        >
          <p className="text-sm leading-relaxed text-stone-600">
            Bạn có thể nhập thông tin ngân hàng trong Danh bạ Ekip. Nếu AE đã có tài khoản JobSync, thông tin ngân hàng họ tự lưu sẽ được ưu tiên.
          </p>
        </Modal>
      ) : null}

      {createFor || createRequest ? (
        <EditJobModal
          key={`create-${createRequest?.id ?? createFor?.date}`}
          initialDate={createRequest?.date ?? createFor?.date}
          onClose={() => {
            setCreateFor(null);
            onCreateRequestHandled();
          }}
          onSaved={reload}
          onCreated={(created) => {
            const withEmail = created.assignments.filter((a) => a.worker_email);
            if (withEmail.length > 0) {
              setEmailTargets(withEmail.map((a) => ({ job: created, assignment: a })));
            }
          }}
          toast={toast}
        />
      ) : null}

      {quickGmail ? (
        <QuickGmailModal
          key={quickGmail.assignment.id}
          job={quickGmail.job}
          assignment={quickGmail.assignment}
          onClose={() => setQuickGmail(null)}
          onDone={async (updated) => {
            const targetJob = quickGmail.job;
            setQuickGmail(null);
            await reload();
            setEmailTargets([{ job: targetJob, assignment: updated }]);
          }}
          toast={toast}
        />
      ) : null}

      {emailTargets.length > 0 ? (
        <JobEmailApproval
          key={`${emailTargets[0]?.assignment.id ?? "mail"}-${emailTargets.length}`}
          targets={emailTargets}
          ownerName={profile?.full_name}
          onClose={() => setEmailTargets([])}
          onSent={reload}
          toast={toast}
        />
      ) : null}

      {deleteTarget ? (
        <JobDeleteDialog
          key={deleteTarget.id}
          job={deleteTarget}
          onClose={() => setDeleteTarget(null)}
          onDone={async () => {
            await reload();
          }}
          toast={toast}
        />
      ) : null}

      {gcalOpen || showCalendarRequest ? (
        <GoogleCalendarModal
          onClose={() => {
            setGcalOpen(false);
            onCalendarRequestHandled();
          }}
          toast={toast}
        />
      ) : null}
    </div>
  );
}
