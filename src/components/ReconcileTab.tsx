"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CalendarDays,
  Coins,
  Contact,
  Filter,
  HandCoins,
  HardHat,
  Mail,
  Pencil,
  Phone,
  Plus,
  Receipt,
  RefreshCw,
  Scale,
  Sparkles,
  Trash2,
  UserPlus,
  Wallet,
} from "lucide-react";
import { useCrewData } from "./CrewDataProvider";
import {
  Avatar,
  Badge,
  btnSoft,
  EmptyState,
  JobStatusBadge,
  labelCls,
  PaymentBadge,
  Spinner,
  inputCls,
} from "./ui";
import { deleteCrewMember, fetchMutualBalance } from "@/lib/db";
import { getSupabase } from "@/lib/supabase";
import { removeCrewMemberFromGoogleSheet } from "@/lib/googleSheetsClient";
import CrewGoogleSheetPanel from "./CrewGoogleSheetPanel";
import type { Assignment, CrewMember, JobWithAssignments, MutualBalance } from "@/lib/types";
import {
  cn,
  errorMessage,
  formatDateShort,
  formatMoney,
  isCancelledStatus,
  normalizePhone,
  normalizeVi,
} from "@/lib/utils";

export interface ReconcileTarget {
  crewId?: string;
  email?: string;
  jobId?: string;
}

interface ReconcileTabProps {
  target: ReconcileTarget | null;
  toast: (message: string, tone?: "ok" | "err") => void;
  onEditCrew: (member: CrewMember) => void;
  onAddCrew: () => void;
}

function resolveInitialEmail(target: ReconcileTarget | null, crew: CrewMember[], jobs: JobWithAssignments[]): string {
  if (target?.email) {
    const e = target.email.trim().toLowerCase();
    const match = crew.find((c) => (c.email ?? "").trim().toLowerCase() === e);
    return match?.email ?? e;
  }
  if (target?.crewId) {
    const match = crew.find((c) => c.id === target.crewId);
    if (match) return match.email ?? `crew:${match.id}`;
  }
  if (target?.jobId) {
    const job = jobs.find((j) => j.id === target.jobId);
    const first = job?.assignments[0];
    if (first) {
      const match = crew.find((c) =>
        (first.worker_email && c.email?.trim().toLowerCase() === first.worker_email.trim().toLowerCase()) ||
        (first.worker_phone && normalizePhone(c.phone) === normalizePhone(first.worker_phone))
      );
      if (match) return match.email ?? `crew:${match.id}`;
      if (first.worker_email) return first.worker_email;
    }
  }
  return "";
}

function BalanceCard({ email, name }: { email: string; name: string }) {
  const [tick, setTick] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<MutualBalance | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      await Promise.resolve();
      if (!alive) return;
      setLoading(true);
      setError(null);
      try {
        const result = await fetchMutualBalance(getSupabase(), email);
        if (!alive) return;
        setData(result);
      } catch (e) {
        if (alive) {
          setError(errorMessage(e));
          setData(null);
        }
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [email, tick]);

  const net = data?.netBalance ?? 0;

  return (
    <section className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-stone-200 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex min-w-0 items-center gap-1.5 text-sm font-bold text-stone-900">
          <HandCoins size={17} className="shrink-0 text-orange-600" />
          <span className="truncate">Công nợ 2 chiều với {name}</span>
        </h3>
        <button
          type="button"
          onClick={() => setTick((t) => t + 1)}
          disabled={loading}
          title="Tính lại công nợ"
          aria-label="Tính lại công nợ"
          className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-stone-500 transition hover:bg-stone-100 hover:text-stone-900"
        >
          <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
        </button>
      </div>

      {error ? (
        <p className="mt-3 flex items-start gap-2 rounded-xl bg-rose-50 px-3 py-2.5 text-sm leading-relaxed text-rose-800 ring-1 ring-inset ring-rose-200">
          <AlertTriangle size={16} className="mt-0.5 shrink-0 text-rose-600" />
          <span className="min-w-0 flex-1">Không tính được công nợ: {error}</span>
        </p>
      ) : !data ? (
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-16 animate-pulse rounded-2xl bg-stone-100" />
          ))}
        </div>
      ) : (
        <>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div className="rounded-2xl bg-rose-50 px-3 py-3 ring-1 ring-inset ring-rose-200">
              <p className="text-[11px] font-bold uppercase tracking-wide text-rose-600">Bạn nợ AE này</p>
              <p className="mt-1 text-lg font-extrabold tabular-nums text-rose-700">{formatMoney(data.iOweThem)}</p>
            </div>
            <div className="rounded-2xl bg-emerald-50 px-3 py-3 ring-1 ring-inset ring-emerald-200">
              <p className="text-[11px] font-bold uppercase tracking-wide text-emerald-600">AE này nợ bạn</p>
              <p className="mt-1 text-lg font-extrabold tabular-nums text-emerald-700">{formatMoney(data.theyOweMe)}</p>
            </div>
            <div
              className={cn(
                "rounded-2xl px-3 py-3 ring-1 ring-inset",
                net > 0 ? "bg-emerald-50 ring-emerald-200" : net < 0 ? "bg-rose-50 ring-rose-200" : "bg-stone-50 ring-stone-200"
              )}
            >
              <p className="text-[11px] font-bold uppercase tracking-wide text-stone-500">Chênh lệch ròng</p>
              <p
                className={cn(
                  "mt-1 text-lg font-extrabold tabular-nums",
                  net > 0 ? "text-emerald-700" : net < 0 ? "text-rose-700" : "text-stone-700"
                )}
              >
                {formatMoney(net)}
              </p>
            </div>
          </div>
          <p className="mt-2.5 text-xs leading-relaxed text-stone-500">
            {net > 0
              ? `Sau khi bù trừ, ${name} đang nợ bạn ${formatMoney(net)}.`
              : net < 0
                ? `Sau khi bù trừ, bạn đang nợ ${name} ${formatMoney(-net)}.`
                : "Sau khi bù trừ, hai bên không nợ nhau."}{" "}
            Số liệu tính trực tiếp bằng hàm get_mutual_balance() trên Supabase.
          </p>
        </>
      )}
    </section>
  );
}

export default function ReconcileTab({ target, toast, onEditCrew, onAddCrew }: ReconcileTabProps) {
  const { jobs, crew, prices, reload } = useCrewData();
  const [email, setEmail] = useState<string>(() => resolveInitialEmail(target, crew, jobs));
  const [jobFilter, setJobFilter] = useState<string | null>(target?.jobId ?? null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const selectedCrewId = email.startsWith("crew:") ? email.slice("crew:".length) : "";
  const selectedCrew = selectedCrewId ? crew.find((c) => c.id === selectedCrewId) ?? null : null;
  const cleanEmail = (selectedCrew?.email ?? (selectedCrewId ? "" : email)).trim().toLowerCase();

  const crewWithEmail = useMemo(() => crew.filter((c) => Boolean((c.email ?? "").trim())), [crew]);
  const crewEmails = useMemo(() => new Set(crewWithEmail.map((c) => (c.email ?? "").trim().toLowerCase())), [crewWithEmail]);

  const matchedCrew = useMemo(
    () => selectedCrew ?? (cleanEmail ? crew.find((c) => (c.email ?? "").trim().toLowerCase() === cleanEmail) ?? null : null),
    [crew, cleanEmail, selectedCrew]
  );
  const partnerName = matchedCrew?.full_name ?? (cleanEmail || "");
  const matchedName = matchedCrew ? normalizeVi(matchedCrew.full_name) : "";
  const matchedPhone = normalizePhone(matchedCrew?.phone);

  const partnerJobs = useMemo(() => {
    if (!cleanEmail && !matchedPhone && !matchedName) return [] as Array<{ job: JobWithAssignments; items: Assignment[] }>;
    const out: Array<{ job: JobWithAssignments; items: Assignment[] }> = [];
    for (const job of jobs) {
      const items = job.assignments.filter((a) => {
        const ae = (a.worker_email ?? "").trim().toLowerCase();
        if (ae && ae === cleanEmail) return true;
        if (matchedPhone && normalizePhone(a.worker_phone) === matchedPhone) return true;
        return Boolean(matchedName) && normalizeVi(a.worker_name) === matchedName;
      });
      if (items.length > 0) out.push({ job, items });
    }
    return out;
  }, [jobs, cleanEmail, matchedName, matchedPhone]);

  const filterJob = jobFilter ? jobs.find((j) => j.id === jobFilter) ?? null : null;
  const activeFilterId = filterJob ? filterJob.id : null;

  const filteredPartnerJobs = useMemo(() => {
    const list = partnerJobs.filter((x) => !activeFilterId || x.job.id === activeFilterId);
    return [...list].sort((a, b) => b.job.job_date.localeCompare(a.job.job_date));
  }, [partnerJobs, activeFilterId]);

  const stats = useMemo(() => {
    let total = 0;
    let paid = 0;
    let count = 0;
    for (const { job, items } of filteredPartnerJobs) {
      for (const a of items) {
        if (isCancelledStatus(job.status)) continue;
        total += a.total_wage;
        count += 1;
        if (a.payment_status === "Đã trả") paid += a.total_wage;
      }
    }
    return { total, paid, unpaid: total - paid, jobCount: filteredPartnerJobs.length, count };
  }, [filteredPartnerJobs]);

  const packageItems = useMemo(() => prices.filter((p) => p.category === "package"), [prices]);
  const serviceItems = useMemo(() => prices.filter((p) => p.category === "service"), [prices]);
  const expenseItems = useMemo(() => prices.filter((p) => p.category === "expense_norm"), [prices]);

  const handleDelete = async (member: CrewMember) => {
    if (deletingId) return;
    setDeletingId(member.id);
    try {
      await deleteCrewMember(getSupabase(), member.id);
      const warnings: string[] = [];
      try {
        await removeCrewMemberFromGoogleSheet(member);
      } catch (e) {
        warnings.push(`Google Sheet chưa đồng bộ: ${errorMessage(e)}`);
      }
      try {
        await reload();
      } catch (e) {
        warnings.push(`Chưa tải lại được danh bạ CrewSync: ${errorMessage(e)}`);
      }
      toast(
        `Đã xóa ${member.full_name} khỏi danh bạ AE.${warnings.length ? ` ${warnings.join(" ")}` : ""}`,
        warnings.length ? "err" : "ok"
      );
      setConfirmId(null);
      if (email === `crew:${member.id}` || (member.email && member.email.trim().toLowerCase() === cleanEmail)) setEmail("");
    } catch (e) {
      toast(`Không xóa được AE: ${errorMessage(e)}`, "err");
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-extrabold tracking-tight text-stone-900">Tra cứu &amp; Đối soát</h2>
        <p className="mt-0.5 text-sm text-stone-500">Công nợ hai chiều với từng AE, danh bạ nhân sự và bảng giá gói.</p>
      </div>

      <section className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-stone-200 sm:p-5">
        <label className={labelCls} htmlFor="rc-ae">
          <span className="inline-flex items-center gap-1.5">
            <Scale size={16} className="text-orange-600" /> Chọn AE cần đối soát
          </span>
        </label>
        <select
          id="rc-ae"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            setJobFilter(null);
          }}
          className={cn(inputCls, "h-12 text-[15px] font-medium")}
        >
          <option value="">— Chọn AE trong danh bạ —</option>
          {cleanEmail && !crewEmails.has(cleanEmail) ? <option value={email}>{email} (chưa có trong danh bạ)</option> : null}
          {crew.map((c) => (
            <option key={c.id} value={c.email ?? `crew:${c.id}`}>
              {c.full_name}
              {c.main_role ? ` · ${c.main_role}` : ""}
            </option>
          ))}
        </select>

        {matchedCrew ? (
          <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
            {matchedCrew.phone ? (
              <a
                href={`tel:${matchedCrew.phone.replace(/\s+/g, "")}`}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-stone-100 px-3 font-semibold text-stone-700 transition hover:bg-stone-200"
              >
                <Phone size={13} /> {matchedCrew.phone}
              </a>
            ) : null}
            {matchedCrew.email ? (
              <a
                href={`mailto:${matchedCrew.email}`}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-stone-100 px-3 font-semibold text-stone-700 transition hover:bg-stone-200"
              >
                <Mail size={13} /> {matchedCrew.email}
              </a>
            ) : null}
            {matchedCrew.main_role ? <Badge tone="orange">{matchedCrew.main_role}</Badge> : null}
            <button
              type="button"
              onClick={() => onEditCrew(matchedCrew)}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-orange-50 px-3 font-semibold text-orange-700 ring-1 ring-inset ring-orange-200 transition hover:bg-orange-100"
            >
              <Pencil size={13} /> Sửa thông tin
            </button>
          </div>
        ) : null}

        {crewWithEmail.length === 0 && !cleanEmail ? (
          <p className="mt-3 text-xs leading-relaxed text-stone-500">
            Danh bạ chưa có AE nào kèm email. Có thể chọn AE theo số điện thoại để xem lịch sử job và tiền công; công nợ hai chiều cần email.
          </p>
        ) : null}
        {crew.length > crewWithEmail.length ? (
          <p className="mt-2.5 text-xs leading-relaxed text-stone-500">
            Có {crew.length - crewWithEmail.length} AE chưa có email; họ vẫn liên kết job bằng số điện thoại.
          </p>
        ) : null}
      </section>

      {cleanEmail || matchedCrew ? (
        <>
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
            <div className="rounded-2xl bg-white p-3.5 shadow-sm ring-1 ring-stone-200 sm:p-4">
              <p className="text-xs font-semibold text-stone-500">Tổng job</p>
              <p className="mt-1.5 text-xl font-extrabold tabular-nums text-stone-900">{stats.jobCount}</p>
              <p className="mt-0.5 text-[11px] text-stone-500">{stats.count} lượt phân công</p>
            </div>
            <div className="rounded-2xl bg-white p-3.5 shadow-sm ring-1 ring-stone-200 sm:p-4">
              <p className="text-xs font-semibold text-stone-500">Tổng công</p>
              <p className="mt-1.5 text-xl font-extrabold tabular-nums text-stone-900">{formatMoney(stats.total)}</p>
              <p className="mt-0.5 text-[11px] text-stone-500">Không tính job đã hủy</p>
            </div>
            <div className="rounded-2xl bg-white p-3.5 shadow-sm ring-1 ring-stone-200 sm:p-4">
              <p className="text-xs font-semibold text-stone-500">Đã trả</p>
              <p className="mt-1.5 text-xl font-extrabold tabular-nums text-emerald-700">{formatMoney(stats.paid)}</p>
              <p className="mt-0.5 text-[11px] text-stone-500">Tiền công đã thanh toán</p>
            </div>
            <div className="rounded-2xl bg-white p-3.5 shadow-sm ring-1 ring-stone-200 sm:p-4">
              <p className="text-xs font-semibold text-stone-500">Chưa trả</p>
              <p className={cn("mt-1.5 text-xl font-extrabold tabular-nums", stats.unpaid > 0 ? "text-amber-700" : "text-stone-900")}>
                {formatMoney(stats.unpaid)}
              </p>
              <p className="mt-0.5 text-[11px] text-stone-500">Công còn nợ AE</p>
            </div>
          </div>

          {filterJob ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-orange-50 px-3.5 py-2.5 text-sm text-orange-900 ring-1 ring-inset ring-orange-200">
              <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold">
                <Filter size={14} className="shrink-0" />
                <span className="truncate">Đang lọc theo job: {filterJob.title}</span>
              </span>
              <button
                type="button"
                onClick={() => setJobFilter(null)}
                className="shrink-0 rounded-lg px-2.5 py-1 text-xs font-bold text-orange-800 transition hover:bg-orange-100"
              >
                Bỏ lọc
              </button>
            </div>
          ) : null}

          {cleanEmail ? (
            <BalanceCard key={cleanEmail} email={cleanEmail} name={partnerName} />
          ) : (
            <p className="rounded-2xl bg-amber-50 px-3.5 py-3 text-xs leading-relaxed text-amber-900 ring-1 ring-inset ring-amber-200">
              AE này chưa có email; danh sách job và tiền công được tra theo số điện thoại, còn công nợ hai chiều chưa thể tính.
            </p>
          )}

          <section className="rounded-3xl bg-white shadow-sm ring-1 ring-stone-200">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 px-4 py-3.5 sm:px-5">
              <h3 className="flex items-center gap-1.5 text-sm font-bold text-stone-900">
                <Wallet size={16} className="text-orange-600" /> Công việc của {partnerName}
              </h3>
              <span className="text-xs font-semibold text-stone-500">{filteredPartnerJobs.length} job</span>
            </div>

            {filteredPartnerJobs.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-stone-500">
                {filterJob ? "AE này không có phân công trong job đang lọc." : "AE này chưa có job nào được phân công."}
              </p>
            ) : (
              <ul className="divide-y divide-stone-100">
                {filteredPartnerJobs.map(({ job, items }) => (
                  <li key={job.id} className="px-4 py-3.5 sm:px-5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="text-sm font-bold text-stone-900">{job.title}</p>
                          {job.status ? <JobStatusBadge status={job.status} /> : null}
                        </div>
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-stone-500">
                          <CalendarDays size={12} className="shrink-0" />
                          {formatDateShort(job.job_date)}
                          {job.time_range ? ` · ${job.time_range}` : ""}
                          {job.location ? ` · ${job.location}` : ""}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-sm font-extrabold tabular-nums text-stone-900">
                          {formatMoney(items.reduce((sum, a) => sum + a.total_wage, 0))}
                        </p>
                        <p className="text-[11px] text-stone-500">tổng công</p>
                      </div>
                    </div>
                    <ul className="mt-2 space-y-1">
                      {items.map((a) => (
                        <li key={a.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl bg-stone-50 px-2.5 py-1.5 text-xs ring-1 ring-inset ring-stone-100">
                          <span className="font-semibold text-stone-700">{a.role || "AE"}</span>
                          {a.quantity > 1 ? <span className="text-stone-500">×{a.quantity}</span> : null}
                          <span className="tabular-nums text-stone-600">{formatMoney(a.total_wage)}</span>
                          {a.notes ? <span className="min-w-0 max-w-full truncate text-stone-400">· {a.notes}</span> : null}
                          <PaymentBadge status={a.payment_status} className="ml-auto" />
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      ) : (
        <EmptyState
          icon={Scale}
          tone="orange"
          title="Chọn một AE để đối soát"
          description="Bạn sẽ thấy tổng job, tổng công, đã trả, chưa trả và công nợ 2 chiều (bạn nợ AE bao nhiêu — AE nợ bạn bao nhiêu) qua hàm get_mutual_balance()."
        />
      )}

      <section className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-stone-200 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-stone-900">
            <Contact size={17} className="text-orange-600" /> Danh bạ AE ({crew.length})
          </h3>
          <button type="button" onClick={onAddCrew} className={cn(btnSoft, "h-9")}>
            <UserPlus size={15} /> Thêm AE
          </button>
        </div>

        {crew.length === 0 ? (
          <div className="mt-3 rounded-2xl border border-dashed border-stone-300 px-3 py-5 text-center">
            <p className="text-sm font-semibold text-stone-700">Chưa có AE nào trong danh bạ</p>
            <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-stone-500">
              Thêm AE kèm email để Trợ lý AI kiểm tra trùng lịch, gợi ý người rảnh và đối soát công nợ nhanh.
            </p>
            <button type="button" onClick={onAddCrew} className={cn(btnSoft, "mt-3 h-10")}>
              <Plus size={15} /> Thêm AE đầu tiên
            </button>
          </div>
        ) : (
          <ul className="mt-3 space-y-2">
            {crew.map((c) => {
              const confirming = confirmId === c.id;
              const removing = deletingId === c.id;
              return (
                <li key={c.id} className="flex flex-wrap items-start gap-x-3 gap-y-2 rounded-2xl bg-stone-50/80 p-3 ring-1 ring-inset ring-stone-100">
                  <Avatar name={c.full_name} />
                  <div className="min-w-0 flex-1 basis-40">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="text-sm font-bold text-stone-900">{c.full_name}</p>
                      {c.main_role ? <Badge tone="orange">{c.main_role}</Badge> : null}
                    </div>
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-stone-600">
                      {c.phone ? (
                        <a
                          href={`tel:${c.phone.replace(/\s+/g, "")}`}
                          className="inline-flex items-center gap-1 hover:text-orange-700 hover:underline"
                        >
                          <Phone size={12} /> {c.phone}
                        </a>
                      ) : null}
                      {c.email ? (
                        <a
                          href={`mailto:${c.email}`}
                          className="inline-flex min-w-0 items-center gap-1 break-all hover:text-orange-700 hover:underline"
                        >
                          <Mail size={12} className="shrink-0" /> {c.email}
                        </a>
                      ) : null}
                      {!c.phone && !c.email ? <span className="italic text-stone-400">Chưa có liên hệ</span> : null}
                    </div>
                    {c.notes ? <p className="mt-1 text-xs leading-relaxed text-stone-500">{c.notes}</p> : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {confirming ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleDelete(c)}
                          disabled={removing}
                          className="inline-flex h-9 items-center gap-1 rounded-xl bg-rose-600 px-2.5 text-xs font-bold text-white transition hover:bg-rose-700 disabled:opacity-60"
                        >
                          {removing ? <Spinner size={13} /> : <Trash2 size={13} />} Xóa?
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmId(null)}
                          disabled={removing}
                          className="h-9 rounded-xl px-2.5 text-xs font-semibold text-stone-600 transition hover:bg-stone-100"
                        >
                          Hủy
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => onEditCrew(c)}
                          title="Sửa thông tin AE"
                          aria-label={`Sửa ${c.full_name}`}
                          className="grid h-9 w-9 place-items-center rounded-xl text-stone-500 transition hover:bg-white hover:text-stone-900 hover:ring-1 hover:ring-stone-200"
                        >
                          <Pencil size={15} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmId(c.id)}
                          title="Xóa AE khỏi danh bạ"
                          aria-label={`Xóa ${c.full_name}`}
                          className="grid h-9 w-9 place-items-center rounded-xl text-stone-500 transition hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 size={15} />
                        </button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <CrewGoogleSheetPanel onSynced={reload} toast={toast} />

      <section className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-stone-200 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-stone-900">
            <Coins size={17} className="text-orange-600" /> Bảng giá &amp; định mức
          </h3>
          <span className="text-xs text-stone-500">Nguồn: price_items · chỉ xem</span>
        </div>

        {prices.length === 0 ? (
          <p className="mt-3 rounded-2xl border border-dashed border-stone-300 px-3 py-5 text-center text-sm text-stone-500">
            Chưa có bảng giá. Nạp dữ liệu mẫu ở tab “Job của tôi” hoặc để Trợ lý AI tạo job theo gói để xem định mức.
          </p>
        ) : (
          <div className="mt-3 space-y-4">
            {packageItems.length > 0 ? (
              <div>
                <p className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-stone-500">
                  <Sparkles size={13} className="text-orange-500" /> Gói chụp ảnh cưới &amp; định mức
                </p>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {packageItems.map((p) => (
                    <div
                      key={p.id}
                      className="rounded-2xl bg-gradient-to-br from-orange-50/80 to-amber-50/60 p-3.5 ring-1 ring-inset ring-orange-200"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {p.code ? <Badge tone="orange">{p.code}</Badge> : null}
                            <p className="text-sm font-bold text-stone-900">{p.name}</p>
                          </div>
                          {p.description ? <p className="mt-1 text-xs leading-relaxed text-stone-600">{p.description}</p> : null}
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-stone-500">Giá khách</p>
                          <p className="text-base font-extrabold tabular-nums text-orange-700">{formatMoney(p.price)}</p>
                        </div>
                      </div>
                      <div className="mt-2.5 grid grid-cols-2 gap-1.5 text-[11px] sm:grid-cols-4">
                        {[
                          { label: "Công AE", value: p.crew_cost },
                          { label: "Quà", value: p.gift_cost },
                          { label: "Xăng", value: p.gas_cost },
                          { label: "Ăn uống", value: p.food_cost },
                        ].map((x) => (
                          <span key={x.label} className="rounded-lg bg-white/80 px-2 py-1.5 ring-1 ring-inset ring-orange-100">
                            <span className="block text-stone-500">{x.label}</span>
                            <span className="font-bold tabular-nums text-stone-800">{formatMoney(x.value)}</span>
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {serviceItems.length > 0 ? (
              <div>
                <p className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-stone-500">
                  <HardHat size={13} className="text-orange-500" /> Đơn giá công AE theo vai trò
                </p>
                <ul className="divide-y divide-stone-100 rounded-2xl bg-stone-50/70 ring-1 ring-inset ring-stone-100">
                  {serviceItems.map((p) => (
                    <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5">
                      <div className="min-w-0 flex-1 basis-36">
                        <p className="text-sm font-semibold text-stone-900">
                          {p.name}
                          {p.code ? <span className="ml-1.5 text-xs font-medium text-stone-400">({p.code})</span> : null}
                        </p>
                        {p.description ? <p className="text-xs text-stone-500">{p.description}</p> : null}
                      </div>
                      <p className="shrink-0 text-sm font-bold tabular-nums text-stone-900">
                        {formatMoney(p.price)}
                        {p.unit ? <span className="ml-1 text-xs font-medium text-stone-400">/ {p.unit}</span> : null}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {expenseItems.length > 0 ? (
              <div>
                <p className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-stone-500">
                  <Receipt size={13} className="text-orange-500" /> Định mức chi phí khác
                </p>
                <ul className="divide-y divide-stone-100 rounded-2xl bg-stone-50/70 ring-1 ring-inset ring-stone-100">
                  {expenseItems.map((p) => (
                    <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5">
                      <div className="min-w-0 flex-1 basis-36">
                        <p className="text-sm font-semibold text-stone-900">
                          {p.name}
                          {p.code ? <span className="ml-1.5 text-xs font-medium text-stone-400">({p.code})</span> : null}
                        </p>
                        {p.description ? <p className="text-xs text-stone-500">{p.description}</p> : null}
                      </div>
                      <p className="shrink-0 text-sm font-bold tabular-nums text-stone-900">
                        {formatMoney(p.price)}
                        {p.unit ? <span className="ml-1 text-xs font-medium text-stone-400">/ {p.unit}</span> : null}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        )}
      </section>
    </div>
  );
}
