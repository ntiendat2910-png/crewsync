"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Briefcase,
  CalendarDays,
  CalendarPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  MapPin,
  Navigation,
  Pencil,
  Plus,
  StickyNote,
  Trash2,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { Avatar, Badge, btnPrimary, btnSecondary, btnSoft, JobStatusBadge, Modal, PaymentBadge, ResponseBadge } from "./ui";
import type { CalendarAssignedJob, CrewMember, JobWithAssignments } from "@/lib/types";
import {
  buildCleanScheduleText,
  buildMapsUrl,
  cn,
  copyToClipboard,
  formatDateVN,
  formatMoney,
  googleJobDetailsLabel,
  isCancelledStatus,
  isNegotiatedPackage,
  jobEndDate,
  parseISODate,
  parseTimeStart,
  todayVN,
} from "@/lib/utils";
import { resolveAreaCode } from "@/lib/areaCodes";

type CalTone = "rose" | "sky" | "amber" | "orange" | "violet" | "stone";

const TONE_BAR: Record<CalTone, string> = {
  rose: "bg-rose-100 text-rose-900 ring-rose-300/70 hover:bg-rose-200/80",
  sky: "bg-sky-100 text-sky-900 ring-sky-300/70 hover:bg-sky-200/80",
  amber: "bg-amber-100 text-amber-900 ring-amber-300/70 hover:bg-amber-200/80",
  orange: "bg-orange-200/80 text-orange-950 ring-orange-300/80 hover:bg-orange-200",
  violet: "bg-violet-100 text-violet-900 ring-violet-300/70 hover:bg-violet-200/80",
  stone: "bg-stone-100 text-stone-700 ring-stone-300/70 hover:bg-stone-200/80",
};

const TONE_DOT: Record<CalTone, string> = {
  rose: "bg-rose-500",
  sky: "bg-sky-500",
  amber: "bg-amber-500",
  orange: "bg-orange-600",
  violet: "bg-violet-500",
  stone: "bg-stone-400",
};

const TONE_CARD: Record<CalTone, string> = {
  rose: "bg-rose-50/80 ring-rose-200 hover:bg-rose-50",
  sky: "bg-sky-50/80 ring-sky-200 hover:bg-sky-50",
  amber: "bg-amber-50/80 ring-amber-200 hover:bg-amber-50",
  orange: "bg-orange-50/80 ring-orange-200 hover:bg-orange-50",
  violet: "bg-violet-50/80 ring-violet-200 hover:bg-violet-50",
  stone: "bg-stone-50/80 ring-stone-200 hover:bg-stone-100/80",
};

const TONE_ACCENT: Record<CalTone, string> = {
  rose: "text-rose-700",
  sky: "text-sky-700",
  amber: "text-amber-700",
  orange: "text-orange-800",
  violet: "text-violet-700",
  stone: "text-stone-600",
};

const LEGEND: Array<{ tone: CalTone; label: string }> = [
  { tone: "sky", label: "[SG] xanh" },
  { tone: "rose", label: "[SN] đỏ" },
  { tone: "orange", label: "[ĐN] cam đậm" },
  { tone: "amber", label: "[NT] vàng" },
  { tone: "violet", label: "Job đi phụ" },
  { tone: "stone", label: "Tỉnh khác" },
];

const WEEKDAYS_SHORT = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const MAX_CELL_EVENTS = 3;

interface CalEvent {
  key: string;
  kind: "owner" | "assigned";
  jobId: string;
  title: string;
  startDate: string;
  endDate: string;
  timeRange: string | null;
  areaCode: string | null;
  location: string | null;
  mapsUrl: string | null;
  packageCode: string | null;
  status: string | null;
  tone: CalTone;
  cancelled: boolean;
  job?: JobWithAssignments;
  assigned?: CalendarAssignedJob;
}

function areaTone(kind: CalEvent["kind"], areaCode: string | null | undefined, location: string | null | undefined): CalTone {
  if (kind === "assigned") return "violet";
  const code = resolveAreaCode(areaCode) || resolveAreaCode(location);
  if (code === "SG") return "sky";
  if (code === "SN") return "rose";
  if (code === "ĐN") return "orange";
  if (code === "NT") return "amber";
  return "stone";
}

function ymd(y: number, m: number, d: number): string {
  return `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function addDays(date: string, n: number): string {
  const d = parseISODate(date);
  if (!d) return date;
  const x = new Date(d.getTime() + n * 86400000);
  return `${x.getUTCFullYear()}-${String(x.getUTCMonth() + 1).padStart(2, "0")}-${String(x.getUTCDate()).padStart(2, "0")}`;
}

function buildMonthGrid(year: number, month: number) {
  const firstDow = new Date(Date.UTC(year, month, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const totalCells = Math.ceil((firstDow + daysInMonth) / 7) * 7;
  const start = addDays(ymd(year, month, 1), -firstDow);
  const dates: string[] = [];
  for (let i = 0; i < totalCells; i += 1) dates.push(addDays(start, i));
  return {
    dates,
    monthStart: ymd(year, month, 1),
    monthEnd: ymd(year, month, daysInMonth),
  };
}

function buildEvents(jobs: JobWithAssignments[], assigned: CalendarAssignedJob[], includeAssigned: boolean): CalEvent[] {
  const events: CalEvent[] = [];
  const ownerJobIds = new Set<string>();

  for (const job of jobs) {
    ownerJobIds.add(job.id);
    events.push({
      key: `owner-${job.id}`,
      kind: "owner",
      jobId: job.id,
      title: job.title,
      startDate: job.job_date,
      endDate: jobEndDate(job),
      timeRange: job.time_range,
      areaCode: job.area_code,
      location: job.location,
      mapsUrl: job.maps_url,
      packageCode: job.package_code,
      status: job.status,
      tone: areaTone("owner", job.area_code, job.location),
      cancelled: isCancelledStatus(job.status),
      job,
    });
  }

  if (includeAssigned) {
    for (const row of assigned) {
      if (row.responseStatus !== "accepted" || row.hiddenByCrew) continue;
      if (!row.jobDate) continue;
      if (ownerJobIds.has(row.jobId)) continue;
      events.push({
        key: `assigned-${row.key}`,
        kind: "assigned",
        jobId: row.jobId,
        title: row.title,
        startDate: row.jobDate,
        endDate: jobEndDate({ job_date: row.jobDate, end_date: row.endDate }),
        timeRange: row.timeRange,
        areaCode: row.areaCode,
        location: row.location,
        mapsUrl: row.mapsUrl,
        packageCode: null,
        status: row.jobStatus,
        tone: "violet",
        cancelled: isCancelledStatus(row.jobStatus),
        assigned: row,
      });
    }
  }

  return events;
}

function eventLabel(ev: CalEvent): string {
  if (ev.kind === "assigned") return "Đi phụ";
  const code = resolveAreaCode(ev.areaCode) || resolveAreaCode(ev.location);
  if (code) return code;
  return ev.areaCode ? ev.areaCode.toUpperCase() : "Job";
}

function DesktopEventBar({ ev, date, onOpen }: { ev: CalEvent; date: string; onOpen: (key: string) => void }) {
  const start = parseTimeStart(ev.timeRange);
  const continues = date > ev.startDate;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onOpen(ev.key);
      }}
      title={`${ev.timeRange ? `${ev.timeRange} · ` : ""}${ev.title}${ev.location ? ` · ${ev.location}` : ""}`}
      className={cn(
        "flex w-full min-w-0 items-center gap-1 rounded-md px-1 py-0.5 text-left text-[11px] font-semibold leading-tight ring-1 ring-inset transition active:scale-[0.98]",
        TONE_BAR[ev.tone],
        ev.cancelled && "line-through opacity-60"
      )}
    >
      {start && !continues ? <span className="shrink-0 tabular-nums opacity-75">{start}</span> : null}
      <span className={cn("shrink-0 text-[9.5px] font-extrabold uppercase tracking-tight", TONE_ACCENT[ev.tone])}>
        [{eventLabel(ev)}]
      </span>
      <span className="min-w-0 truncate">{continues ? `↳ ${ev.title}` : ev.title}</span>
    </button>
  );
}

function MobileDayCard({ ev, date, onOpen }: { ev: CalEvent; date: string; onOpen: (key: string) => void }) {
  const start = parseTimeStart(ev.timeRange);
  const continues = date > ev.startDate;
  return (
    <button
      type="button"
      onClick={() => onOpen(ev.key)}
      className={cn(
        "flex w-full items-start gap-2.5 rounded-2xl px-3 py-2.5 text-left ring-1 ring-inset transition active:scale-[0.99]",
        TONE_CARD[ev.tone],
        ev.cancelled && "opacity-60"
      )}
    >
      <span className={cn("mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full", TONE_DOT[ev.tone])} />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className={cn("text-base font-bold leading-snug text-stone-900", ev.cancelled && "line-through")}>{ev.title}</span>
          <span className={cn("rounded-md bg-white/70 px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-tight ring-1 ring-inset ring-black/5", TONE_ACCENT[ev.tone])}>
            {ev.kind === "assigned" ? "Job đi phụ" : `[${eventLabel(ev)}]`}
          </span>
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs font-medium text-stone-600">
          {start && !continues ? (
            <span className="inline-flex items-center gap-1">
              <Clock size={12} className="text-stone-400" /> {ev.timeRange}
            </span>
          ) : continues ? (
            <span className="inline-flex items-center gap-1">
              <Clock size={12} className="text-stone-400" /> Tiếp diễn
            </span>
          ) : null}
          {ev.location ? (
            <span className="inline-flex min-w-0 items-center gap-1">
              <MapPin size={12} className="shrink-0 text-stone-400" />
              <span className="truncate">{ev.location}</span>
            </span>
          ) : null}
        </span>
      </span>
      <ChevronRight size={16} className="mt-1 shrink-0 text-stone-400" />
    </button>
  );
}

function InfoRow({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value: string }) {
  return (
    <div className="flex items-start gap-2 text-sm">
      <Icon size={15} className="mt-0.5 shrink-0 text-stone-400" />
      <div className="min-w-0">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-stone-400">{label}</p>
        <p className="break-words font-semibold text-stone-800">{value}</p>
      </div>
    </div>
  );
}

function CalendarEventModal({
  ev,
  crew,
  onClose,
  onEdit,
  onDelete,
  toast,
}: {
  ev: CalEvent;
  crew: CrewMember[];
  onClose: () => void;
  onEdit: (jobId: string) => void;
  onDelete: (job: JobWithAssignments) => void;
  toast: (message: string, tone?: "ok" | "err") => void;
}) {
  const [copied, setCopied] = useState(false);

  if (ev.kind === "owner" && ev.job) {
    const job = ev.job;
    const maps = buildMapsUrl(job.location, job.maps_url);
    const totalWage = job.assignments.reduce(
      (sum, assignment) => sum + (assignment.response_status === "declined" ? 0 : assignment.total_wage),
      0
    );
    const receivable = Math.max(job.total_price - job.deposit, 0);
    const dateLabel =
      job.end_date && job.end_date !== job.job_date
        ? `${formatDateVN(job.job_date)} → ${formatDateVN(job.end_date)}`
        : formatDateVN(job.job_date);
    const stats = [
      { label: "Giá trị job", value: job.total_price, strong: true },
      { label: "Đã cọc", value: job.deposit },
      { label: "Còn thu", value: receivable },
      { label: "Chi phí khác", value: job.other_expenses },
    ];

    const handleCopy = async () => {
      const ok = await copyToClipboard(buildCleanScheduleText(job, crew));
      if (ok) {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1800);
      } else {
        toast("Không copy được. Hãy thử lại trên trình duyệt khác.", "err");
      }
    };

    return (
      <Modal
        title={job.title}
        subtitle={dateLabel}
        onClose={onClose}
        footer={
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                onEdit(job.id);
              }}
              className={cn(btnSoft, "h-11 flex-1 basis-32")}
            >
              <Pencil size={16} /> Chỉnh sửa
            </button>
            <button type="button" onClick={() => void handleCopy()} className={cn(btnSecondary, "h-11 flex-1 basis-32")}>
              {copied ? <Check size={16} /> : <Copy size={16} />} {copied ? "Đã copy lịch sạch" : "Copy lịch sạch"}
            </button>
            {maps ? (
              <a href={maps} target="_blank" rel="noopener noreferrer" className={cn(btnPrimary, "h-11 flex-1 basis-36")}>
                <Navigation size={16} /> Chỉ đường Google Maps
              </a>
            ) : (
              <button type="button" disabled className={cn(btnSecondary, "h-11 flex-1 basis-36")}>
                <Navigation size={16} /> Chưa có địa chỉ
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onClose();
                onDelete(job);
              }}
              title="Xóa job này"
              className="inline-flex h-11 flex-1 basis-24 items-center justify-center gap-2 rounded-xl bg-rose-50 px-4 text-sm font-semibold text-rose-700 shadow-sm ring-1 ring-inset ring-rose-200 transition hover:bg-rose-100 active:scale-[0.98]"
            >
              <Trash2 size={16} /> Xóa
            </button>
          </div>
        }
      >
        <div className="space-y-3.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {job.status ? <JobStatusBadge status={job.status} /> : null}
            {googleJobDetailsLabel(job) ? (
              <Badge tone="amber" icon={AlertTriangle}>{googleJobDetailsLabel(job)}</Badge>
            ) : null}
            {job.package_code ? (
              isNegotiatedPackage(job.package_code) ? (
                <Badge tone="stone">Gói THỎA THUẬN</Badge>
              ) : (
                <Badge tone="orange">Gói {job.package_code}</Badge>
              )
            ) : null}
            {job.area_code ? <Badge tone="stone">Khu vực {job.area_code}</Badge> : null}
          </div>

          <div className="grid grid-cols-1 gap-2.5 rounded-2xl bg-stone-50 p-3 ring-1 ring-inset ring-stone-200 sm:grid-cols-2">
            <InfoRow icon={CalendarDays} label="Thời gian" value={`${dateLabel}${job.time_range ? ` · ${job.time_range}` : ""}`} />
            <InfoRow icon={MapPin} label="Địa điểm" value={job.location || "Chưa có địa chỉ"} />
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {stats.map((s) => (
              <div key={s.label} className="rounded-xl bg-stone-50 px-3 py-2 ring-1 ring-inset ring-stone-100">
                <p className="text-[11px] font-medium text-stone-500">{s.label}</p>
                <p className={cn("text-sm font-bold tabular-nums", s.strong ? "text-stone-900" : "text-stone-700")}>
                  {formatMoney(s.value)}
                </p>
              </div>
            ))}
          </div>

          <div className="rounded-2xl bg-stone-50/80 p-3 ring-1 ring-inset ring-stone-100">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-stone-500">
                <Users size={14} /> Nhân sự AE ({job.assignments.length})
              </p>
              <p className="text-xs font-semibold text-stone-600">
                Tổng công: <span className="tabular-nums text-orange-700">{formatMoney(totalWage)}</span>
              </p>
            </div>
            {job.assignments.length === 0 ? (
              <p className="mt-2 text-sm text-stone-500">Chưa phân công AE.</p>
            ) : (
              <ul className="mt-2 space-y-1.5">
                {job.assignments.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl bg-white px-2.5 py-2 ring-1 ring-stone-100">
                    <Avatar name={a.worker_name ?? a.worker_email} size="sm" />
                    <div className="min-w-0 flex-1 basis-28">
                      <p className="truncate text-sm font-semibold text-stone-900">{a.worker_name || a.worker_email || "AE"}</p>
                      <p className="truncate text-xs text-stone-500">
                        {[a.role, a.quantity > 1 ? `SL ${a.quantity}` : null].filter(Boolean).join(" · ") || "—"}
                      </p>
                    </div>
                    <p className={cn("shrink-0 text-sm font-bold tabular-nums", a.response_status === "declined" ? "text-stone-400 line-through" : "text-stone-900")}>
                      {formatMoney(a.total_wage)}
                    </p>
                    <PaymentBadge status={a.payment_status} />
                  </li>
                ))}
              </ul>
            )}
          </div>

          {job.notes ? (
            <p className="flex items-start gap-1.5 text-sm leading-relaxed text-stone-600">
              <StickyNote size={15} className="mt-0.5 shrink-0 text-stone-400" />
              <span className="break-words">{job.notes}</span>
            </p>
          ) : null}
        </div>
      </Modal>
    );
  }

  const row = ev.assigned;
  if (!row) return null;
  const maps = buildMapsUrl(row.location, row.mapsUrl);
  const dateLabel = row.jobDate
    ? row.endDate && row.endDate !== row.jobDate
      ? `${formatDateVN(row.jobDate)} → ${formatDateVN(row.endDate)}`
      : formatDateVN(row.jobDate)
    : "Chưa có ngày";

  return (
    <Modal
      title={row.title}
      subtitle={`Job đi phụ · ${dateLabel}`}
      onClose={onClose}
      footer={
        maps ? (
          <a href={maps} target="_blank" rel="noopener noreferrer" className={cn(btnPrimary, "h-11 w-full")}>
            <Navigation size={16} /> Chỉ đường Google Maps
          </a>
        ) : (
          <button type="button" disabled className={cn(btnSecondary, "h-11 w-full")}>
            <Navigation size={16} /> Chưa có địa chỉ
          </button>
        )
      }
    >
      <div className="space-y-3.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone="violet" icon={Briefcase}>
            Job đi phụ của chủ job
          </Badge>
          <ResponseBadge status={row.responseStatus} />
          {row.role ? <Badge tone="sky">{row.role}</Badge> : null}
          {row.areaCode ? <Badge tone="stone">Khu vực {row.areaCode}</Badge> : null}
        </div>

        <div className="grid grid-cols-1 gap-2.5 rounded-2xl bg-violet-50/70 p-3 ring-1 ring-inset ring-violet-200 sm:grid-cols-2">
          <InfoRow icon={CalendarDays} label="Thời gian" value={`${dateLabel}${row.timeRange ? ` · ${row.timeRange}` : ""}`} />
          <InfoRow icon={MapPin} label="Địa điểm" value={row.location || "Chưa có địa chỉ"} />
        </div>

        <div className="flex items-center gap-2.5 rounded-2xl bg-stone-50 px-3 py-2.5 ring-1 ring-inset ring-stone-200">
          <Avatar name={row.ownerName ?? row.ownerEmail} size="sm" />
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-stone-400">Chủ job</p>
            <p className="truncate text-sm font-bold text-stone-900">{row.ownerName || "Chủ job"}</p>
            {row.ownerEmail ? <p className="truncate text-xs text-stone-500">{row.ownerEmail}</p> : null}
          </div>
        </div>

        <div className="rounded-2xl bg-stone-50 px-3 py-2.5 ring-1 ring-inset ring-stone-200">
          <div className="flex items-center justify-between gap-2">
            <p className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-stone-500">
              <Wallet size={13} /> Tiền công của bạn
            </p>
            <PaymentBadge status={row.paymentStatus} />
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

        {row.notes || row.jobNotes ? (
          <div className="space-y-1.5">
            {row.notes ? (
              <p className="flex items-start gap-1.5 text-sm leading-relaxed text-stone-600">
                <StickyNote size={15} className="mt-0.5 shrink-0 text-stone-400" />
                <span className="break-words">{row.notes}</span>
              </p>
            ) : null}
            {row.jobNotes ? (
              <p className="flex items-start gap-1.5 text-sm leading-relaxed text-stone-600">
                <StickyNote size={15} className="mt-0.5 shrink-0 text-stone-400" />
                <span className="break-words">{row.jobNotes}</span>
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

interface JobCalendarProps {
  jobs: JobWithAssignments[];
  assigned: CalendarAssignedJob[];
  loadingAssigned: boolean;
  assignedError: string | null;
  includeAssigned: boolean;
  onToggleAssigned: (value: boolean) => void;
  onCreateJob: (date: string) => void;
  onEditJob: (jobId: string) => void;
  onDeleteJob: (job: JobWithAssignments) => void;
  crew: CrewMember[];
  toast: (message: string, tone?: "ok" | "err") => void;
}

export default function JobCalendar({
  jobs,
  assigned,
  loadingAssigned,
  assignedError,
  includeAssigned,
  onToggleAssigned,
  onCreateJob,
  onEditJob,
  onDeleteJob,
  crew,
  toast,
}: JobCalendarProps) {
  const today = todayVN();
  const [cursor, setCursor] = useState(() => {
    const d = parseISODate(today);
    return { year: d ? d.getUTCFullYear() : new Date().getFullYear(), month: d ? d.getUTCMonth() : new Date().getMonth() };
  });
  const [selectedDate, setSelectedDate] = useState(today);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const monthInfo = useMemo(() => buildMonthGrid(cursor.year, cursor.month), [cursor]);
  const events = useMemo(() => buildEvents(jobs, assigned, includeAssigned), [jobs, assigned, includeAssigned]);

  const eventsByDate = useMemo(() => {
    const map = new Map<string, CalEvent[]>();
    for (const ev of events) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(ev.startDate)) continue;
      let cur = ev.startDate;
      let guard = 0;
      while (cur <= ev.endDate && guard < 370) {
        const arr = map.get(cur);
        if (arr) arr.push(ev);
        else map.set(cur, [ev]);
        cur = addDays(cur, 1);
        guard += 1;
      }
    }
    for (const arr of map.values()) {
      arr.sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === "owner" ? -1 : 1;
        const ta = parseTimeStart(a.timeRange) ?? "99:99";
        const tb = parseTimeStart(b.timeRange) ?? "99:99";
        if (ta !== tb) return ta.localeCompare(tb);
        return a.title.localeCompare(b.title);
      });
    }
    return map;
  }, [events]);

  const monthStats = useMemo(() => {
    let ownerCount = 0;
    let assignedCount = 0;
    for (const ev of events) {
      if (ev.cancelled) continue;
      if (ev.startDate <= monthInfo.monthEnd && ev.endDate >= monthInfo.monthStart) {
        if (ev.kind === "owner") ownerCount += 1;
        else assignedCount += 1;
      }
    }
    return { ownerCount, assignedCount, total: ownerCount + assignedCount };
  }, [events, monthInfo]);

  const selectedEvent = useMemo(
    () => (selectedKey ? events.find((e) => e.key === selectedKey) ?? null : null),
    [selectedKey, events]
  );

  const selectedDayEvents = eventsByDate.get(selectedDate) ?? [];

  const shiftMonth = (delta: number) => {
    const x = new Date(Date.UTC(cursor.year, cursor.month + delta, 1));
    const y = x.getUTCFullYear();
    const m = x.getUTCMonth();
    setCursor({ year: y, month: m });
    setSelectedDate(ymd(y, m, 1));
  };

  const goToday = () => {
    const d = parseISODate(today);
    const y = d ? d.getUTCFullYear() : new Date().getFullYear();
    const m = d ? d.getUTCMonth() : new Date().getMonth();
    setCursor({ year: y, month: m });
    setSelectedDate(today);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-3 rounded-2xl bg-white p-3.5 shadow-sm ring-1 ring-stone-200 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" onClick={goToday} className={cn(btnSecondary, "h-9 px-3")}>
              Hôm nay
            </button>
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              aria-label="Tháng trước"
              className="grid h-9 w-9 place-items-center rounded-xl bg-white text-stone-700 shadow-sm ring-1 ring-inset ring-stone-300 transition hover:bg-stone-50 active:scale-95"
            >
              <ChevronLeft size={18} />
            </button>
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              aria-label="Tháng sau"
              className="grid h-9 w-9 place-items-center rounded-xl bg-white text-stone-700 shadow-sm ring-1 ring-inset ring-stone-300 transition hover:bg-stone-50 active:scale-95"
            >
              <ChevronRight size={18} />
            </button>
            <h3 className="ml-1 text-base font-extrabold tracking-tight text-stone-900 sm:text-lg">
              Tháng {cursor.month + 1}, {cursor.year}
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone="orange" icon={CalendarDays}>
              Job của tôi: {monthStats.ownerCount}
            </Badge>
            {includeAssigned ? (
              <>
                <Badge tone="violet" icon={Briefcase}>
                  Job đi phụ: {monthStats.assignedCount}
                </Badge>
                <Badge tone="stone">Tổng: {monthStats.total}</Badge>
              </>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <label className="inline-flex cursor-pointer select-none items-center gap-2">
            <input
              type="checkbox"
              className="peer sr-only"
              checked={includeAssigned}
              onChange={(e) => onToggleAssigned(e.target.checked)}
            />
            <span className="relative h-5 w-9 shrink-0 rounded-full bg-stone-300 transition after:absolute after:left-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:shadow after:transition peer-checked:bg-violet-600 peer-checked:after:translate-x-4 peer-focus-visible:ring-2 peer-focus-visible:ring-violet-400" />
            <span className="text-xs font-semibold text-stone-700">
              Gộp job đi phụ vào lịch
              {loadingAssigned ? <span className="ml-1 text-violet-600">…</span> : null}
            </span>
          </label>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-semibold text-stone-500">
            {LEGEND.map((l) => (
              <span key={l.tone} className="inline-flex items-center gap-1">
                <span className={cn("h-2.5 w-2.5 rounded-full", TONE_DOT[l.tone])} />
                {l.label}
              </span>
            ))}
          </div>
        </div>
      </div>

      {assignedError ? (
        <p className="rounded-2xl bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-800 ring-1 ring-inset ring-amber-200">
          Không tải được job đi phụ: {assignedError}
        </p>
      ) : null}

      {/* Desktop: lưới tháng đầy đủ */}
      <div className="hidden overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-stone-200 md:block">
        <div className="grid grid-cols-7 border-b border-stone-200 bg-stone-50/80">
          {WEEKDAYS_SHORT.map((w, i) => (
            <div
              key={w}
              className={cn(
                "py-2 text-center text-[11px] font-extrabold uppercase tracking-wider",
                i === 0 ? "text-rose-500" : "text-stone-500"
              )}
            >
              {w}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7">
          {monthInfo.dates.map((date) => {
            const inMonth = date >= monthInfo.monthStart && date <= monthInfo.monthEnd;
            const dayEvents = eventsByDate.get(date) ?? [];
            const isToday = date === today;
            return (
              <div
                key={date}
                onClick={() => onCreateJob(date)}
                title={`Bấm để tạo job ngày ${formatDateVN(date)}`}
                className={cn(
                  "group relative flex min-h-[118px] cursor-pointer flex-col gap-1 border-b border-r border-stone-100 p-1.5 transition hover:bg-orange-50/40",
                  !inMonth && "bg-stone-50/60",
                  isToday && "bg-orange-50/60"
                )}
              >
                <div className="flex items-center justify-between">
                  <span
                    className={cn(
                      "grid h-6 w-6 place-items-center rounded-full text-xs font-bold tabular-nums",
                      isToday ? "bg-orange-600 text-white shadow-sm" : inMonth ? "text-stone-700" : "text-stone-400"
                    )}
                  >
                    {Number(date.slice(8, 10))}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onCreateJob(date);
                    }}
                    title={`Tạo job ngày ${formatDateVN(date)}`}
                    aria-label={`Tạo job ngày ${formatDateVN(date)}`}
                    className="grid h-5 w-5 place-items-center rounded-md text-stone-400 opacity-0 transition hover:bg-orange-100 hover:text-orange-700 focus-visible:opacity-100 group-hover:opacity-100"
                  >
                    <Plus size={13} />
                  </button>
                </div>
                <div className="flex min-w-0 flex-col gap-0.5">
                  {dayEvents.slice(0, MAX_CELL_EVENTS).map((ev) => (
                    <DesktopEventBar key={`${ev.key}-${date}`} ev={ev} date={date} onOpen={setSelectedKey} />
                  ))}
                  {dayEvents.length > MAX_CELL_EVENTS ? (
                    <span className="px-1 text-[10px] font-bold text-stone-500">+{dayEvents.length - MAX_CELL_EVENTS} nữa</span>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Mobile: lưới gọn + danh sách job của ngày được chọn */}
      <div className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-stone-200 md:hidden">
        <div className="grid grid-cols-7 border-b border-stone-200 bg-stone-50/80">
          {WEEKDAYS_SHORT.map((w, i) => (
            <div
              key={w}
              className={cn("py-1.5 text-center text-[10px] font-extrabold uppercase", i === 0 ? "text-rose-500" : "text-stone-500")}
            >
              {w}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7">
          {monthInfo.dates.map((date) => {
            const inMonth = date >= monthInfo.monthStart && date <= monthInfo.monthEnd;
            const dayEvents = eventsByDate.get(date) ?? [];
            const isToday = date === today;
            const active = date === selectedDate;
            const tones = Array.from(new Set(dayEvents.map((e) => e.tone))).slice(0, 4);
            return (
              <button
                key={date}
                type="button"
                onClick={() => setSelectedDate(date)}
                aria-label={`${formatDateVN(date)}${dayEvents.length ? `, ${dayEvents.length} job` : ""}`}
                className={cn(
                  "relative flex min-h-[54px] flex-col items-center gap-1 border-b border-r border-stone-100 py-1.5 transition active:scale-[0.97]",
                  active ? "bg-stone-900 text-white" : !inMonth ? "bg-stone-50/60 text-stone-400" : "text-stone-700 hover:bg-stone-50"
                )}
              >
                <span
                  className={cn(
                    "grid h-5 w-5 place-items-center rounded-full text-[11px] font-bold tabular-nums",
                    isToday && !active ? "bg-orange-600 text-white" : ""
                  )}
                >
                  {Number(date.slice(8, 10))}
                </span>
                {dayEvents.length > 0 ? (
                  <span className="flex items-center gap-0.5">
                    {tones.map((t) => (
                      <span key={t} className={cn("h-1.5 w-1.5 rounded-full", TONE_DOT[t], active && "ring-1 ring-white/70")} />
                    ))}
                    {dayEvents.length > 1 ? (
                      <span className={cn("ml-0.5 text-[9px] font-extrabold tabular-nums", active ? "text-white" : "text-stone-500")}>
                        {dayEvents.length}
                      </span>
                    ) : null}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      <div className="rounded-2xl bg-white p-3.5 shadow-sm ring-1 ring-stone-200 md:hidden">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-sm font-extrabold text-stone-900">{formatDateVN(selectedDate)}</p>
            <p className="text-xs text-stone-500">
              {selectedDayEvents.length > 0 ? `${selectedDayEvents.length} job trong ngày` : "Chưa có job nào trong ngày này"}
            </p>
          </div>
          <button type="button" onClick={() => onCreateJob(selectedDate)} className={cn(btnSoft, "h-9 shrink-0")}>
            <CalendarPlus size={15} /> Thêm job
          </button>
        </div>
        {selectedDayEvents.length > 0 ? (
          <div className="mt-3 space-y-2">
            {selectedDayEvents.map((ev) => (
              <MobileDayCard key={`${ev.key}-${selectedDate}`} ev={ev} date={selectedDate} onOpen={setSelectedKey} />
            ))}
          </div>
        ) : null}
      </div>

      {selectedEvent ? (
        <CalendarEventModal
          key={selectedEvent.key}
          ev={selectedEvent}
          crew={crew}
          onClose={() => setSelectedKey(null)}
          onEdit={onEditJob}
          onDelete={onDeleteJob}
          toast={toast}
        />
      ) : null}
    </div>
  );
}
