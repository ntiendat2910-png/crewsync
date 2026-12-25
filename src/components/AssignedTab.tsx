"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Briefcase,
  CalendarDays,
  CheckCircle2,
  Clock,
  MapPin,
  Navigation,
  RefreshCw,
  StickyNote,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  UserRound,
  Wallet,
  XCircle,
} from "lucide-react";
import { useCrewData } from "./CrewDataProvider";
import { Avatar, Badge, btnPrimary, btnSecondary, EmptyState, ResponseBadge, Spinner } from "./ui";
import { fetchMyAssignedJobs, fetchMyAssignmentResponses } from "@/lib/db";
import { hideAssignmentFromCrew, respondToAssignment } from "@/lib/assignmentResponse";
import { getSupabase } from "@/lib/supabase";
import type { AssignedJob, AssignmentResponse, AssignmentResponseStatus } from "@/lib/types";
import {
  buildMapsUrl,
  cn,
  errorMessage,
  formatDateVN,
  formatMoney,
  isCancelledStatus,
  jobEndDate,
  todayVN,
} from "@/lib/utils";

interface AssignedTabProps {
  active: boolean;
  toast: (message: string, tone?: "ok" | "err") => void;
  onAssignmentResponse: (response: AssignmentResponse) => void;
  onPendingCount: (count: number) => void;
  highlightAssignmentId: string | null;
  highlightJobId: string | null;
  onHighlightHandled: () => void;
}

function rangeLabel(row: AssignedJob): string {
  if (!row.jobDate) return "Chưa có ngày";
  if (row.endDate && row.endDate !== row.jobDate) {
    return `${formatDateVN(row.jobDate)} → ${formatDateVN(row.endDate)}`;
  }
  return formatDateVN(row.jobDate);
}

export default function AssignedTab({
  active,
  toast,
  onAssignmentResponse,
  onPendingCount,
  highlightAssignmentId,
  highlightJobId,
  onHighlightHandled,
}: AssignedTabProps) {
  const { jobs } = useCrewData();
  const [rows, setRows] = useState<AssignedJob[]>([]);
  const [responses, setResponses] = useState<AssignmentResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [decliningKey, setDecliningKey] = useState<string | null>(null);
  const [declineReason, setDeclineReason] = useState("");
  const highlightedNotificationRef = useRef<string | null>(null);

  // `jobs` đổi tham chiếu mỗi lần reload dữ liệu chung → đồng bộ lại danh sách job đi phụ.
  useEffect(() => {
    let alive = true;
    (async () => {
      await Promise.resolve();
      if (!alive) return;
      setLoading(true);
      try {
        const supabase = getSupabase();
        const [data, resp] = await Promise.all([
          fetchMyAssignedJobs(supabase),
          fetchMyAssignmentResponses(supabase),
        ]);
        if (!alive) return;
        setRows(data);
        setResponses(resp);
        setError(null);
      } catch (e) {
        if (alive) {
          setRows([]);
          setResponses([]);
          setError(errorMessage(e));
        }
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [jobs, tick]);

  const today = todayVN();

  const viewRows = useMemo(() => {
    const byAssignment = new Map<string, AssignmentResponse>();
    const byJob = new Map<string, AssignmentResponse[]>();
    for (const r of responses) {
      byAssignment.set(r.assignment_id, r);
      const jobResponses = byJob.get(r.job_id) ?? [];
      jobResponses.push(r);
      byJob.set(r.job_id, jobResponses);
    }
    return rows
      .map((row) => {
        const response =
          (row.assignmentId ? byAssignment.get(row.assignmentId) : undefined) ??
          (byJob.get(row.jobId)?.length === 1 ? byJob.get(row.jobId)?.[0] : undefined) ??
          null;
        return {
          row,
          response,
          assignmentId: row.assignmentId ?? response?.assignment_id ?? null,
        };
      })
      .filter(
        (item) =>
          item.response?.hidden_by_crew !== true &&
          item.response?.response_status !== "declined"
      );
  }, [rows, responses]);

  const stats = useMemo(() => {
    let total = 0;
    let paid = 0;
    let upcoming = 0;
    for (const { row } of viewRows) {
      if (isCancelledStatus(row.jobStatus)) continue;
      total += row.totalWage;
      if (row.paymentStatus === "Đã trả") paid += row.totalWage;
      if (jobEndDate({ job_date: row.jobDate ?? "", end_date: row.endDate }) >= today) upcoming += 1;
    }
    return { total, paid, unpaid: total - paid, upcoming };
  }, [viewRows, today]);

  const sorted = useMemo(() => {
    const upcomingFirst = (r: AssignedJob) => {
      const end = jobEndDate({ job_date: r.jobDate ?? "", end_date: r.endDate });
      return end >= today;
    };
    return [...viewRows].sort((a, b) => {
      const ua = upcomingFirst(a.row);
      const ub = upcomingFirst(b.row);
      const da = a.row.jobDate ?? "";
      const db = b.row.jobDate ?? "";
      if (ua !== ub) return ua ? -1 : 1;
      if (da === db) return a.row.title.localeCompare(b.row.title);
      return ua ? da.localeCompare(db) : db.localeCompare(da);
    });
  }, [viewRows, today]);

  useEffect(() => {
    onPendingCount(viewRows.filter(({ response }) => response?.response_status !== "accepted").length);
  }, [onPendingCount, viewRows]);

  useEffect(() => {
    const highlightId = highlightAssignmentId ?? highlightJobId;
    if (!active || !highlightId) {
      highlightedNotificationRef.current = null;
      return;
    }
    if (highlightedNotificationRef.current === highlightId) return;
    const target = sorted.find(({ row, assignmentId }) =>
      highlightAssignmentId ? assignmentId === highlightAssignmentId : row.jobId === highlightJobId
    );
    if (!target) return;
    const elementId = `assigned-job-${target.assignmentId ?? target.row.key}`;
    const element = document.getElementById(elementId);
    if (!element) return;
    highlightedNotificationRef.current = highlightId;
    element.scrollIntoView({ behavior: "smooth", block: "center" });
    element.classList.add("ring-4", "ring-rose-400", "animate-pulse");
    window.setTimeout(() => {
      element.classList.remove("ring-4", "ring-rose-400", "animate-pulse");
      onHighlightHandled();
    }, 3500);
  }, [active, highlightAssignmentId, highlightJobId, onHighlightHandled, sorted]);

  const upsertResponse = (next: AssignmentResponse) => {
    setResponses((prev) => [...prev.filter((r) => r.assignment_id !== next.assignment_id), next]);
  };

  const handleRespond = async (row: AssignedJob, assignmentId: string | null, status: "accepted" | "declined", reason?: string) => {
    if (busyKey) return;
    if (!assignmentId) {
      toast("Không xác định được phân công của bạn. Hãy bấm “Làm mới”.", "err");
      return;
    }
    setBusyKey(row.key);
    try {
      const result = await respondToAssignment(assignmentId, status, reason ?? null);
      upsertResponse(result);
      onAssignmentResponse(result);
      setDecliningKey(null);
      setDeclineReason("");
      toast(
        status === "accepted"
          ? "Đã gửi xác nhận nhận job cho chủ job."
          : "Đã gửi phản hồi từ chối cho chủ job.",
        "ok"
      );
    } catch (e) {
      toast(`Không gửi được phản hồi: ${errorMessage(e)}`, "err");
    } finally {
      setBusyKey(null);
    }
  };

  const handleHide = async (row: AssignedJob, assignmentId: string | null) => {
    if (busyKey) return;
    if (!assignmentId) {
      toast("Không xác định được phân công của bạn. Hãy bấm “Làm mới”.", "err");
      return;
    }
    setBusyKey(row.key);
    try {
      await hideAssignmentFromCrew(assignmentId);
      const response: AssignmentResponse = {
        assignment_id: assignmentId,
        job_id: row.jobId,
        response_status: "declined",
        decline_reason: null,
        hidden_by_crew: true,
      };
      upsertResponse(response);
      onAssignmentResponse(response);
      toast("Đã xóa khỏi danh sách của bạn. Chủ job vẫn giữ lịch sử.", "ok");
    } catch (e) {
      toast(`Không xóa được: ${errorMessage(e)}`, "err");
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold tracking-tight text-stone-900">Job đi phụ</h2>
          <p className="mt-0.5 text-sm text-stone-500">
            Những job được phân công cho tài khoản của bạn bằng số điện thoại hoặc email.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setTick((t) => t + 1)}
          disabled={loading}
          className={cn(btnSecondary, "h-10 px-3.5")}
          title="Tải lại danh sách job đi phụ"
        >
          <RefreshCw size={15} className={loading ? "animate-spin" : ""} /> Làm mới
        </button>
      </div>

      <div className="flex items-start gap-2.5 rounded-2xl bg-sky-50 px-3.5 py-3 text-sm leading-relaxed text-sky-900 ring-1 ring-inset ring-sky-200">
        <Briefcase size={17} className="mt-0.5 shrink-0 text-sky-600" />
        <p>
          Chỉ hiển thị việc của bạn: lịch, địa chỉ, vai trò và tiền công. <strong>Giá trị hợp đồng với khách được ẩn</strong> để đảm bảo riêng
          tư cho chủ job. Bấm <strong>Đồng ý nhận</strong> hoặc <strong>Từ chối</strong> để báo lại cho chủ job.
        </p>
      </div>

      {viewRows.length > 0 ? (
        <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
          <div className="rounded-2xl bg-white p-3.5 shadow-sm ring-1 ring-stone-200 sm:p-4">
            <p className="text-xs font-semibold text-stone-500">Job sắp tới / đang làm</p>
            <p className="mt-1.5 text-xl font-extrabold tabular-nums text-stone-900">{stats.upcoming}</p>
          </div>
          <div className="rounded-2xl bg-white p-3.5 shadow-sm ring-1 ring-stone-200 sm:p-4">
            <p className="text-xs font-semibold text-stone-500">Tổng tiền công</p>
            <p className="mt-1.5 text-xl font-extrabold tabular-nums text-stone-900">{formatMoney(stats.total)}</p>
          </div>
          <div className="rounded-2xl bg-white p-3.5 shadow-sm ring-1 ring-stone-200 sm:p-4">
            <p className="text-xs font-semibold text-stone-500">Đã được trả</p>
            <p className="mt-1.5 text-xl font-extrabold tabular-nums text-emerald-700">{formatMoney(stats.paid)}</p>
          </div>
          <div className="rounded-2xl bg-white p-3.5 shadow-sm ring-1 ring-stone-200 sm:p-4">
            <p className="text-xs font-semibold text-stone-500">Chưa thanh toán</p>
            <p className={cn("mt-1.5 text-xl font-extrabold tabular-nums", stats.unpaid > 0 ? "text-amber-700" : "text-stone-900")}>
              {formatMoney(stats.unpaid)}
            </p>
          </div>
        </div>
      ) : null}

      {error ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-rose-50 px-4 py-3 text-sm text-rose-800 ring-1 ring-inset ring-rose-200">
          <span className="inline-flex items-start gap-2">
            <AlertTriangle size={17} className="mt-0.5 shrink-0 text-rose-600" />
            Không tải được job đi phụ: {error}
          </span>
          <button type="button" onClick={() => setTick((t) => t + 1)} className={cn(btnSecondary, "h-9")}>
            Thử lại
          </button>
        </div>
      ) : null}

      {loading && viewRows.length === 0 ? (
        <div className="flex items-center justify-center gap-2 rounded-3xl border border-dashed border-stone-300 bg-white/70 px-6 py-12 text-sm font-medium text-stone-500">
          <Spinner size={18} /> Đang tải lịch đi phụ…
        </div>
      ) : viewRows.length === 0 ? (
        error ? null : (
          <EmptyState
            icon={Briefcase}
            tone="sky"
            title="Chưa có job đi phụ nào"
            description="Job được phân công cho số điện thoại hoặc email gắn với tài khoản của bạn sẽ xuất hiện tại đây."
          />
        )
      ) : (
        <div className="space-y-3">
          {sorted.map(({ row, response, assignmentId }) => {
            const maps = buildMapsUrl(row.location, row.mapsUrl);
            const end = jobEndDate({ job_date: row.jobDate ?? "", end_date: row.endDate });
            const ongoing = Boolean(row.jobDate) && (row.jobDate as string) <= today && end >= today;
            const cancelled = isCancelledStatus(row.jobStatus);
            const paid = row.paymentStatus === "Đã trả";
            const status: AssignmentResponseStatus = response?.response_status ?? "pending";
            const busy = busyKey === row.key;
            const declining = decliningKey === row.key;
            return (
              <article
                key={row.key}
                id={`assigned-job-${assignmentId ?? row.key}`}
                className={cn(
                  "overflow-hidden rounded-3xl bg-white shadow-sm ring-1 transition",
                  ongoing ? "ring-2 ring-orange-400" : "ring-stone-200",
                  cancelled ? "opacity-75" : ""
                )}
              >
                <div className="px-4 py-4 sm:px-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h3 className="text-base font-bold leading-snug text-stone-900 sm:text-lg">{row.title}</h3>
                        {ongoing ? <Badge tone="orange">Hôm nay</Badge> : null}
                        <ResponseBadge status={status} pendingLabel="Chờ xác nhận" />
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-stone-600">
                        <span className="inline-flex items-center gap-1.5">
                          <CalendarDays size={15} className="shrink-0 text-orange-500" />
                          {rangeLabel(row)}
                        </span>
                        {row.timeRange ? (
                          <span className="inline-flex items-center gap-1.5">
                            <Clock size={15} className="shrink-0 text-orange-500" />
                            {row.timeRange}
                          </span>
                        ) : null}
                      </div>
                    </div>
                    {row.role ? <Badge tone="sky" className="shrink-0">{row.role}</Badge> : null}
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    {row.location ? (
                      <span className="inline-flex min-w-0 items-center gap-1.5 text-sm text-stone-700">
                        <MapPin size={15} className="shrink-0 text-stone-400" />
                        <span className="break-words">{row.location}</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-sm italic text-stone-400">
                        <MapPin size={15} className="shrink-0" /> Chưa có địa chỉ
                      </span>
                    )}
                    {row.areaCode ? <Badge tone="stone">Khu vực {row.areaCode}</Badge> : null}
                  </div>

                  <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div className="flex items-center gap-2.5 rounded-2xl bg-stone-50 px-3 py-2.5 ring-1 ring-inset ring-stone-100">
                      <Avatar name={row.ownerName} size="sm" />
                      <div className="min-w-0">
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-stone-400">Chủ job</p>
                        <p className="truncate text-sm font-bold text-stone-900">{row.ownerName || "Chủ job"}</p>
                      </div>
                    </div>

                    <div className={cn("rounded-2xl px-3 py-2.5 ring-1 ring-inset", paid ? "bg-emerald-50 ring-emerald-200" : "bg-orange-50 ring-orange-200")}>
                      <div className="flex items-center justify-between gap-2">
                        <p className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-stone-500">
                          <Wallet size={13} /> Tiền công của bạn
                        </p>
                        <span
                          className={cn(
                            "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold",
                            paid ? "bg-emerald-600 text-white" : "bg-amber-500 text-white"
                          )}
                        >
                          {paid ? <CheckCircle2 size={12} /> : <Clock size={12} />}
                          {paid ? "Đã trả" : "Chưa trả"}
                        </span>
                      </div>
                      <p className="mt-1 text-lg font-extrabold tabular-nums text-stone-900">
                        {formatMoney(row.totalWage)}
                        {row.quantity > 1 ? (
                          <span className="ml-1.5 text-xs font-medium text-stone-500">
                            ({row.quantity} × {formatMoney(row.unitPrice)})
                          </span>
                        ) : null}
                      </p>
                    </div>
                  </div>

                  {/* Phản hồi của AE */}
                  <div className="mt-3 rounded-2xl bg-stone-50 px-3 py-3 ring-1 ring-inset ring-stone-100">
                    {status === "pending" ? (
                      declining ? (
                        <div className="space-y-2">
                          <label
                            className="block text-xs font-semibold text-stone-600"
                            htmlFor={`decline-reason-${row.key}`}
                          >
                            Lý do từ chối (không bắt buộc)
                          </label>
                          <input
                            id={`decline-reason-${row.key}`}
                            className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 placeholder:text-stone-400 shadow-sm outline-none transition focus:border-orange-500 focus:ring-[3px] focus:ring-orange-500/15"
                            placeholder="VD: Bận lịch trùng giờ, đang ở xa…"
                            maxLength={300}
                            value={declineReason}
                            onChange={(e) => setDeclineReason(e.target.value)}
                            disabled={busy}
                          />
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => void handleRespond(row, assignmentId, "declined", declineReason)}
                              disabled={busy}
                              className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-3 text-sm font-semibold text-white shadow-sm transition hover:bg-rose-700 active:scale-[0.98] disabled:opacity-60"
                            >
                              {busy ? <Spinner size={15} /> : <XCircle size={15} />} Xác nhận từ chối
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDecliningKey(null);
                                setDeclineReason("");
                              }}
                              disabled={busy}
                              className={cn(btnSecondary, "h-10 flex-1")}
                            >
                              Hủy
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => void handleRespond(row, assignmentId, "accepted")}
                            disabled={busy}
                            className="inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 active:scale-[0.98] disabled:opacity-60"
                          >
                            {busy ? <Spinner size={16} /> : <ThumbsUp size={16} />} Đồng ý nhận
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDecliningKey(row.key);
                              setDeclineReason("");
                            }}
                            disabled={busy}
                            className="inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-white px-3 text-sm font-semibold text-rose-700 shadow-sm ring-1 ring-inset ring-rose-200 transition hover:bg-rose-50 active:scale-[0.98] disabled:opacity-60"
                          >
                            <ThumbsDown size={16} /> Từ chối
                          </button>
                        </div>
                      )
                    ) : status === "declined" ? (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-rose-700">Đã từ chối</p>
                          {response?.decline_reason ? (
                            <p className="mt-0.5 break-words text-xs text-stone-600">Lý do: {response.decline_reason}</p>
                          ) : (
                            <p className="mt-0.5 text-xs text-stone-500">Chủ job đã nhận được phản hồi của bạn.</p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleHide(row, assignmentId)}
                          disabled={busy}
                          title="Xóa khỏi danh sách của bạn (chủ job vẫn giữ lịch sử)"
                          className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-white px-3 text-sm font-semibold text-stone-700 shadow-sm ring-1 ring-inset ring-stone-300 transition hover:bg-stone-50 active:scale-[0.98] disabled:opacity-60"
                        >
                          {busy ? <Spinner size={15} /> : <Trash2 size={15} />} Xóa
                        </button>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="flex items-center gap-1.5 text-sm font-semibold text-emerald-700">
                          <CheckCircle2 size={16} /> Đã nhận — chủ job đã nhận được xác nhận của bạn.
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm("Bạn có chắc muốn hủy nhận và từ chối job này không?")) {
                              void handleRespond(row, assignmentId, "declined");
                            }
                          }}
                          disabled={busy}
                          title="Hủy nhận và báo từ chối cho chủ job"
                          className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-white px-3 text-sm font-semibold text-rose-700 shadow-sm ring-1 ring-inset ring-rose-200 transition hover:bg-rose-50 active:scale-[0.98] disabled:opacity-60"
                        >
                          {busy ? <Spinner size={15} /> : <XCircle size={15} />} Hủy / Từ chối
                        </button>
                      </div>
                    )}
                  </div>

                  {row.notes || row.jobNotes ? (
                    <div className="mt-3 space-y-1.5">
                      {row.notes ? (
                        <p className="flex items-start gap-1.5 text-sm leading-relaxed text-stone-600">
                          <StickyNote size={15} className="mt-0.5 shrink-0 text-stone-400" />
                          <span className="break-words">
                            <span className="font-semibold text-stone-700">Ghi chú phân công:</span> {row.notes}
                          </span>
                        </p>
                      ) : null}
                      {row.jobNotes ? (
                        <p className="flex items-start gap-1.5 text-sm leading-relaxed text-stone-600">
                          <UserRound size={15} className="mt-0.5 shrink-0 text-stone-400" />
                          <span className="break-words">
                            <span className="font-semibold text-stone-700">Ghi chú job:</span> {row.jobNotes}
                          </span>
                        </p>
                      ) : null}
                    </div>
                  ) : null}

                  <div className="mt-4">
                    {maps ? (
                      <a href={maps} target="_blank" rel="noopener noreferrer" className={cn(btnPrimary, "h-11 w-full")}>
                        <Navigation size={16} /> Chỉ đường Google Maps
                      </a>
                    ) : (
                      <button type="button" disabled className={cn(btnSecondary, "h-11 w-full")}>
                        <Navigation size={16} /> Chưa có địa chỉ để dẫn đường
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
