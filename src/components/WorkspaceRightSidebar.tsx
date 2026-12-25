"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertCircle, ArrowUpRight, CalendarDays, Check, Clock3, RotateCw, X } from "lucide-react";
import { fetchMyAssignedJobs, fetchMyAssignmentResponses } from "@/lib/db";
import { respondToAssignment } from "@/lib/assignmentResponse";
import { getSupabase } from "@/lib/supabase";
import type { AssignedJob, AssignmentResponse, JobWithAssignments } from "@/lib/types";
import { errorMessage, formatDateShort, formatMoney, isCancelledStatus, jobEndDate, todayVN } from "@/lib/utils";
import { Spinner } from "./ui";

interface SidebarAssignment {
  row: AssignedJob;
  response: AssignmentResponse | null;
  assignmentId: string | null;
}

export default function WorkspaceRightSidebar({
  jobs,
  onOpenJob,
  onOpenAssigned,
  onAssignmentResponse,
  onRefreshAssigned,
  toast,
}: {
  jobs: JobWithAssignments[];
  onOpenJob: (jobId: string) => void;
  onOpenAssigned: (jobId: string, assignmentId: string | null) => void;
  onAssignmentResponse: (response: AssignmentResponse) => void;
  onRefreshAssigned: () => void;
  toast: (message: string, tone?: "ok" | "err") => void;
}) {
  const [assignments, setAssignments] = useState<SidebarAssignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const today = todayVN();
  const currentMonth = today.slice(0, 7);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const supabase = getSupabase();
        const [rows, responses] = await Promise.all([
          fetchMyAssignedJobs(supabase),
          fetchMyAssignmentResponses(supabase),
        ]);
        if (!alive) return;
        const byAssignment = new Map(responses.map((response) => [response.assignment_id, response]));
        const byJob = new Map<string, AssignmentResponse[]>();
        for (const response of responses) {
          const list = byJob.get(response.job_id) ?? [];
          list.push(response);
          byJob.set(response.job_id, list);
        }
        setAssignments(rows.map((row) => {
          const response =
            (row.assignmentId ? byAssignment.get(row.assignmentId) : undefined) ??
            (byJob.get(row.jobId)?.length === 1 ? byJob.get(row.jobId)?.[0] : undefined) ??
            null;
          return { row, response, assignmentId: row.assignmentId ?? response?.assignment_id ?? null };
        }));
        setError(null);
      } catch (loadError) {
        if (alive) setError(errorMessage(loadError));
      } finally {
        if (alive) setLoading(false);
      }
    };
    void load();
    const interval = window.setInterval(() => void load(), 60000);
    return () => {
      alive = false;
      window.clearInterval(interval);
    };
  }, [jobs]);

  const pending = useMemo(
    () => assignments.filter(({ response }) =>
      response?.hidden_by_crew !== true && (response?.response_status ?? "pending") === "pending"
    ),
    [assignments]
  );
  const accepted = useMemo(
    () => assignments.filter(({ response }) =>
      response?.hidden_by_crew !== true && response?.response_status === "accepted"
    ),
    [assignments]
  );
  const upcoming = useMemo(() => {
    const ownerItems = jobs
      .filter((job) => !isCancelledStatus(job.status) && jobEndDate(job) >= today)
      .map((job) => ({
        key: `owner-${job.id}`,
        jobId: job.id,
        assignmentId: null as string | null,
        title: job.title,
        date: job.job_date,
        kind: "Job của bạn",
      }));
    const assignedItems = accepted
      .filter(({ row }) => row.jobDate && jobEndDate({ job_date: row.jobDate, end_date: row.endDate }) >= today)
      .map(({ row, assignmentId }) => ({
        key: `assigned-${assignmentId ?? row.key}`,
        jobId: row.jobId,
        assignmentId,
        title: row.title,
        date: row.jobDate ?? "",
        kind: "Được book",
      }));
    return [...ownerItems, ...assignedItems]
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(0, 5);
  }, [accepted, jobs, today]);

  const declinedOwners = useMemo(
    () => jobs.flatMap((job) =>
      job.assignments
        .filter((assignment) => assignment.response_status === "declined")
        .map((assignment) => ({ job, assignment }))
    ).slice(0, 3),
    [jobs]
  );

  const monthSummary = useMemo(() => {
    const ownerJobs = jobs.filter((job) =>
      job.job_date.startsWith(currentMonth) && !isCancelledStatus(job.status)
    );
    const assignedJobs = accepted.filter(({ row }) => row.jobDate?.startsWith(currentMonth));
    return {
      count: ownerJobs.length + assignedJobs.length,
      revenue: ownerJobs.reduce((sum, job) => sum + job.total_price, 0),
      wages: assignedJobs.reduce((sum, { row }) => sum + row.totalWage, 0),
    };
  }, [accepted, currentMonth, jobs]);

  const handleResponse = async (item: SidebarAssignment, status: "accepted" | "declined") => {
    if (busyId) return;
    if (!item.assignmentId) {
      toast("Chưa xác định được phân công này. Hãy mở mục Được book để làm mới.", "err");
      return;
    }
    setBusyId(item.assignmentId);
    try {
      const response = await respondToAssignment(item.assignmentId, status);
      setAssignments((previous) => previous.map((current) =>
        current.assignmentId === item.assignmentId
          ? { ...current, response, assignmentId: item.assignmentId }
          : current
      ));
      onAssignmentResponse(response);
      onRefreshAssigned();
      toast(status === "accepted" ? "Đã nhận job." : "Đã từ chối job.", "ok");
    } catch (responseError) {
      toast(`Không cập nhật được phản hồi: ${errorMessage(responseError)}`, "err");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <aside className="thin-scrollbar sticky top-[4.5rem] hidden max-h-[calc(100dvh-4.5rem)] space-y-4 overflow-y-auto pb-4 xl:block">
      <section className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
        <h2 className="flex items-center gap-2 text-sm font-bold text-stone-900">
          <CalendarDays size={16} className="text-orange-600" /> Lịch sắp tới
        </h2>
        {upcoming.length ? (
          <ul className="mt-3 space-y-1">
            {upcoming.map((item) => (
              <li key={item.key}>
                <button
                  type="button"
                  onClick={() => item.assignmentId
                    ? onOpenAssigned(item.jobId, item.assignmentId)
                    : onOpenJob(item.jobId)}
                  className="flex w-full items-start gap-2 rounded-xl p-2 text-left hover:bg-stone-50"
                >
                  <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-orange-500" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-semibold text-stone-800">{item.title}</span>
                    <span className="mt-0.5 block text-[11px] text-stone-500">
                      {formatDateShort(item.date)} · {item.kind}
                    </span>
                  </span>
                  <ArrowUpRight size={14} className="mt-0.5 shrink-0 text-stone-400" />
                </button>
              </li>
            ))}
          </ul>
        ) : loading ? (
          <p className="mt-3 flex items-center gap-2 text-xs text-stone-500"><Spinner size={13} /> Đang tải lịch…</p>
        ) : (
          <p className="mt-3 text-xs text-stone-500">Chưa có việc sắp tới.</p>
        )}
      </section>

      <section className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-bold text-stone-900">
            <Clock3 size={16} className="text-orange-600" /> Cần xử lý
          </h2>
          {pending.length ? (
            <span className="grid h-5 min-w-5 place-items-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">
              {pending.length}
            </span>
          ) : null}
        </div>
        {error ? (
          <p role="status" className="mt-3 flex items-start gap-1.5 text-xs text-rose-300">
            <AlertCircle size={14} className="mt-0.5 shrink-0" /> Không tải được danh sách: {error}
          </p>
        ) : null}
        {pending.slice(0, 3).map((item) => (
          <div key={item.assignmentId ?? item.row.key} className="mt-3 rounded-xl bg-stone-50 p-2.5">
            <button
              type="button"
              onClick={() => onOpenAssigned(item.row.jobId, item.assignmentId)}
              className="block w-full truncate text-left text-xs font-bold text-stone-800"
            >
              {item.row.title}
            </button>
            <p className="mt-1 text-[11px] text-stone-500">
              {item.row.jobDate ? formatDateShort(item.row.jobDate) : "Chưa có ngày"}
              {item.row.role ? ` · ${item.row.role}` : ""}
            </p>
            <div className="mt-2 flex gap-1.5">
              <button
                type="button"
                onClick={() => void handleResponse(item, "accepted")}
                disabled={busyId === item.assignmentId}
                className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-lg bg-emerald-700 px-2 text-[11px] font-bold text-white hover:bg-emerald-600 disabled:opacity-60"
              >
                {busyId === item.assignmentId ? <Spinner size={12} /> : <Check size={12} />} Nhận
              </button>
              <button
                type="button"
                onClick={() => void handleResponse(item, "declined")}
                disabled={busyId === item.assignmentId}
                className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-lg bg-rose-900/70 px-2 text-[11px] font-bold text-rose-100 hover:bg-rose-900 disabled:opacity-60"
              >
                <X size={12} /> Từ chối
              </button>
            </div>
          </div>
        ))}
        {declinedOwners.map(({ job, assignment }) => (
          <button
            key={`declined-${assignment.id}`}
            type="button"
            onClick={() => onOpenJob(job.id)}
            className="mt-3 flex w-full items-start gap-2 rounded-xl bg-amber-50 p-2.5 text-left hover:bg-amber-100"
          >
            <RotateCw size={14} className="mt-0.5 shrink-0 text-amber-700" />
            <span className="min-w-0">
              <span className="block text-[11px] font-bold text-amber-900">Tìm AE thay thế</span>
              <span className="mt-0.5 block truncate text-xs text-amber-800">{assignment.worker_name || "AE"} · {job.title}</span>
            </span>
          </button>
        ))}
        {!pending.length && !declinedOwners.length && !error ? (
          <p className="mt-3 text-xs text-stone-500">Bạn đã xử lý xong.</p>
        ) : null}
      </section>

      <section className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
        <h2 className="text-sm font-bold text-stone-900">Tóm tắt tháng này</h2>
        <p className="mt-1 text-xs text-stone-500">
          {new Date(`${currentMonth}-01T00:00:00`).toLocaleDateString("vi-VN", { month: "long", year: "numeric" })}
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <div className="rounded-xl bg-stone-50 p-2.5">
            <p className="text-[11px] text-stone-500">Số việc</p>
            <p className="mt-1 text-lg font-extrabold tabular-nums text-stone-900">{monthSummary.count}</p>
          </div>
          <div className="rounded-xl bg-stone-50 p-2.5">
            <p className="text-[11px] text-stone-500">Công được book</p>
            <p className="mt-1 truncate text-sm font-extrabold tabular-nums text-orange-600">{formatMoney(monthSummary.wages)}</p>
          </div>
          <div className="col-span-2 rounded-xl bg-stone-50 p-2.5">
            <p className="text-[11px] text-stone-500">Doanh thu job của bạn</p>
            <p className="mt-1 text-base font-extrabold tabular-nums text-stone-900">{formatMoney(monthSummary.revenue)}</p>
          </div>
        </div>
      </section>
    </aside>
  );
}
