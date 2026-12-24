"use client";

import { useEffect, useMemo, useState } from "react";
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
  UserRound,
  Wallet,
} from "lucide-react";
import { useCrewData } from "./CrewDataProvider";
import { Avatar, Badge, btnPrimary, btnSecondary, EmptyState, JobStatusBadge, Spinner } from "./ui";
import { fetchMyAssignedJobs } from "@/lib/db";
import { getSupabase } from "@/lib/supabase";
import type { AssignedJob } from "@/lib/types";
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
}

function rangeLabel(row: AssignedJob): string {
  if (!row.jobDate) return "Chưa có ngày";
  if (row.endDate && row.endDate !== row.jobDate) {
    return `${formatDateVN(row.jobDate)} → ${formatDateVN(row.endDate)}`;
  }
  return formatDateVN(row.jobDate);
}

export default function AssignedTab({ active }: AssignedTabProps) {
  const { jobs, userEmail } = useCrewData();
  const [rows, setRows] = useState<AssignedJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  // `jobs` đổi tham chiếu mỗi lần reload dữ liệu chung → đồng bộ lại danh sách job đi phụ.
  useEffect(() => {
    if (!active) return;
    let alive = true;
    (async () => {
      await Promise.resolve();
      if (!alive) return;
      setLoading(true);
      try {
        const data = await fetchMyAssignedJobs(getSupabase());
        if (!alive) return;
        setRows(data);
        setError(null);
      } catch (e) {
        if (alive) setError(errorMessage(e));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [active, jobs, tick]);

  const today = todayVN();

  const stats = useMemo(() => {
    let total = 0;
    let paid = 0;
    let upcoming = 0;
    for (const r of rows) {
      if (isCancelledStatus(r.jobStatus)) continue;
      total += r.totalWage;
      if (r.paymentStatus === "Đã trả") paid += r.totalWage;
      if (jobEndDate({ job_date: r.jobDate ?? "", end_date: r.endDate }) >= today) upcoming += 1;
    }
    return { total, paid, unpaid: total - paid, upcoming };
  }, [rows, today]);

  const sorted = useMemo(() => {
    const upcomingFirst = (r: AssignedJob) => {
      const end = jobEndDate({ job_date: r.jobDate ?? "", end_date: r.endDate });
      return end >= today;
    };
    return [...rows].sort((a, b) => {
      const ua = upcomingFirst(a);
      const ub = upcomingFirst(b);
      const da = a.jobDate ?? "";
      const db = b.jobDate ?? "";
      if (ua !== ub) return ua ? -1 : 1;
      if (da === db) return a.title.localeCompare(b.title);
      return ua ? da.localeCompare(db) : db.localeCompare(da);
    });
  }, [rows, today]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold tracking-tight text-stone-900">Job đi phụ</h2>
          <p className="mt-0.5 text-sm text-stone-500">
            Những job chủ job đã phân công cho bạn{userEmail ? ` (${userEmail})` : ""}.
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
          tư cho chủ job.
        </p>
      </div>

      {rows.length > 0 ? (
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

      {loading && rows.length === 0 ? (
        <div className="flex items-center justify-center gap-2 rounded-3xl border border-dashed border-stone-300 bg-white/70 px-6 py-12 text-sm font-medium text-stone-500">
          <Spinner size={18} /> Đang tải lịch đi phụ…
        </div>
      ) : rows.length === 0 ? (
        error ? null : (
          <EmptyState
            icon={Briefcase}
            tone="sky"
            title="Chưa có job đi phụ nào"
            description={
              userEmail
                ? `Khi chủ job phân công cho email ${userEmail} của bạn, job sẽ xuất hiện tại đây kèm lịch, địa chỉ, vai trò và tiền công.`
                : "Khi chủ job phân công job cho email của bạn, job sẽ xuất hiện tại đây."
            }
          />
        )
      ) : (
        <div className="space-y-3">
          {sorted.map((row) => {
            const maps = buildMapsUrl(row.location, row.mapsUrl);
            const end = jobEndDate({ job_date: row.jobDate ?? "", end_date: row.endDate });
            const ongoing = Boolean(row.jobDate) && (row.jobDate as string) <= today && end >= today;
            const cancelled = isCancelledStatus(row.jobStatus);
            const paid = row.paymentStatus === "Đã trả";
            return (
              <article
                key={row.key}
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
                        {row.jobStatus ? <JobStatusBadge status={row.jobStatus} /> : null}
                        {ongoing ? <Badge tone="orange">Hôm nay</Badge> : null}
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
                      <Avatar name={row.ownerName ?? row.ownerEmail} size="sm" />
                      <div className="min-w-0">
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-stone-400">Chủ job</p>
                        <p className="truncate text-sm font-bold text-stone-900">{row.ownerName || "Chủ job"}</p>
                        {row.ownerEmail ? <p className="truncate text-xs text-stone-500">{row.ownerEmail}</p> : null}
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
