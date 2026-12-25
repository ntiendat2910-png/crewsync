"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CalendarDays,
  Coins,
  Contact,
  CreditCard,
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
  btnSecondary,
  btnSoft,
  EmptyState,
  JobStatusBadge,
  labelCls,
  PaymentBadge,
  Spinner,
  inputCls,
  Modal,
} from "./ui";
import {
  deleteCrewMember,
  fetchCrewAccountLinks,
  fetchCrewPaymentInfo,
  fetchLinkedProfilesByPhones,
  fetchMutualBalance,
} from "@/lib/db";
import { getSupabase } from "@/lib/supabase";
import { removeCrewMemberFromGoogleSheet } from "@/lib/googleSheetsClient";
import CrewGoogleSheetPanel from "./CrewGoogleSheetPanel";
import type { Assignment, CrewMember, CrewPaymentInfo, JobWithAssignments, LinkedProfileInfo, MutualBalance } from "@/lib/types";
import {
  cn,
  errorMessage,
  formatDateShort,
  formatMoney,
  isCancelledStatus,
  normalizePhone,
} from "@/lib/utils";
import VietQRModal from "./VietQRModal";
import { normalizeVietnamBankCode } from "@/lib/vietqr";
import BankAccountEditor from "./BankAccountEditor";

export interface ReconcileTarget {
  crewId?: string;
  email?: string;
  jobId?: string;
  section?: "balance" | "crew" | "tools";
}

function scrollToReconcileSection(section: NonNullable<ReconcileTarget["section"]>) {
  const sectionId = {
    balance: "reconcile-balance",
    crew: "reconcile-crew",
    tools: "reconcile-tools",
  }[section];
  document.getElementById(sectionId)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

interface ReconcileTabProps {
  target: ReconcileTarget | null;
  toast: (message: string, tone?: "ok" | "err") => void;
  onEditCrew: (member: CrewMember) => void;
  onAddCrew: (initialValues?: { fullName?: string; phone?: string; email?: string }) => void;
}

function resolveInitialEmail(target: ReconcileTarget | null, crew: CrewMember[], jobs: JobWithAssignments[]): string {
  if (target?.crewId) {
    const match = crew.find((c) => c.id === target.crewId);
    if (match) return `crew:${match.id}`;
  }
  if (target?.jobId) {
    const job = jobs.find((j) => j.id === target.jobId);
    const first = job?.assignments[0];
    if (first) {
      const assignmentPhone = normalizePhone(first.worker_phone);
      const match =
        crew.find((c) => assignmentPhone && normalizePhone(c.phone) === assignmentPhone) ??
        crew.find((c) => first.worker_email && c.email?.trim().toLowerCase() === first.worker_email.trim().toLowerCase());
      if (match) return `crew:${match.id}`;
      if (first.worker_email) return first.worker_email;
    }
  }
  if (target?.email) {
    const e = target.email.trim().toLowerCase();
    const match = crew.find((c) => (c.email ?? "").trim().toLowerCase() === e);
    return match ? `crew:${match.id}` : e;
  }
  return "";
}

function BalanceCard({
  email,
  phone,
  name,
  crewMember,
  toast,
  onEditCrew,
  onAddCrew,
}: {
  email: string | null;
  phone: string | null;
  name: string;
  crewMember: CrewMember | null;
  toast: (message: string, tone?: "ok" | "err") => void;
  onEditCrew: (member: CrewMember) => void;
  onAddCrew: (initialValues?: { fullName?: string; phone?: string; email?: string }) => void;
}) {
  const [tick, setTick] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<MutualBalance | null>(null);
  const [qrLoading, setQrLoading] = useState(false);
  const [paymentQr, setPaymentQr] = useState<CrewPaymentInfo | null>(null);
  const [missingPaymentInfo, setMissingPaymentInfo] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      await Promise.resolve();
      if (!alive) return;
      setLoading(true);
      setError(null);
      try {
        const result = await fetchMutualBalance(getSupabase(), email, phone);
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
  }, [email, phone, tick]);

  const net = data?.netBalance ?? 0;
  const paymentAmount = Math.max(0, -net);

  const openPaymentQr = async () => {
    if (qrLoading) return;
    if (!phone) {
      setMissingPaymentInfo(true);
      return;
    }
    setQrLoading(true);
    try {
      const paymentInfo = await fetchCrewPaymentInfo(getSupabase(), phone);
      if (!paymentInfo.bank_name || !paymentInfo.bank_account_number || !normalizeVietnamBankCode(paymentInfo.bank_name)) {
        setMissingPaymentInfo(true);
        return;
      }
      setPaymentQr(paymentInfo);
    } catch (e) {
      toast(`Không tải được thông tin nhận tiền của AE: ${errorMessage(e)}`, "err");
    } finally {
      setQrLoading(false);
    }
  };

  return (
    <>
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
            Số liệu khớp theo SĐT chuẩn hóa trước, email chỉ là phương án dự phòng.
          </p>
          {paymentAmount > 0 ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-sky-50 px-3 py-2.5 ring-1 ring-inset ring-sky-200">
              <p className="text-sm font-semibold text-sky-900">
                Bạn cần trả AE {formatMoney(paymentAmount)} sau khi bù trừ.
              </p>
              <button
                type="button"
                onClick={() => void openPaymentQr()}
                disabled={qrLoading}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-sky-700 px-3 text-sm font-bold text-white transition hover:bg-sky-800 disabled:opacity-60"
              >
                {qrLoading ? <Spinner size={14} /> : <CreditCard size={15} />}
                QR thanh toán
              </button>
            </div>
          ) : null}
        </>
      )}
    </section>
    {paymentQr ? (
      <VietQRModal
        paymentInfo={paymentQr}
        amount={paymentAmount}
        addInfo={`Doi soat ${name}`}
        onClose={() => setPaymentQr(null)}
      />
    ) : null}
    {missingPaymentInfo ? (
      <Modal
        title="AE chưa có thông tin nhận tiền"
        subtitle={`${name} chưa có ngân hàng và số tài khoản dùng để tạo QR.`}
        onClose={() => setMissingPaymentInfo(false)}
        maxWidth="sm:max-w-md"
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => setMissingPaymentInfo(false)} className={btnSecondary}>Đóng</button>
            <button
              type="button"
              onClick={() => {
                setMissingPaymentInfo(false);
                if (crewMember) onEditCrew(crewMember);
                else onAddCrew({ fullName: name, phone: phone ?? undefined, email: email ?? undefined });
              }}
              className={btnSoft}
            >
              <Pencil size={14} /> {crewMember ? "Sửa danh bạ AE" : "Thêm AE vào danh bạ"}
            </button>
          </div>
        }
      >
        <p className="text-sm leading-relaxed text-stone-600">
          Bạn có thể bổ sung thông tin ngân hàng trong Danh bạ Ekip. Nếu AE đã có tài khoản JobSync, thông tin ngân hàng họ tự lưu sẽ được ưu tiên.
        </p>
      </Modal>
    ) : null}
    </>
  );
}

export default function ReconcileTab({ target, toast, onEditCrew, onAddCrew }: ReconcileTabProps) {
  const { userId, jobs, crew, prices, reload } = useCrewData();
  const [email, setEmail] = useState<string>(() => resolveInitialEmail(target, crew, jobs));
  const [jobFilter, setJobFilter] = useState<string | null>(target?.jobId ?? null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [accountLinks, setAccountLinks] = useState<Map<string, boolean> | null>(null);
  const [accountLinksError, setAccountLinksError] = useState<string | null>(null);
  const [linkedProfiles, setLinkedProfiles] = useState<Map<string, LinkedProfileInfo>>(new Map());
  const [linkedProfilesError, setLinkedProfilesError] = useState<string | null>(null);

  useEffect(() => {
    const section = target?.section;
    if (!section) return;
    const timer = window.setTimeout(() => scrollToReconcileSection(section), 120);
    return () => window.clearTimeout(timer);
  }, [target?.section]);

  useEffect(() => {
    let alive = true;
    void fetchCrewAccountLinks(getSupabase())
      .then((links) => {
        if (alive) {
          setAccountLinks(links);
          setAccountLinksError(null);
        }
      })
      .catch((e) => {
        if (alive) setAccountLinksError(errorMessage(e));
      });
    return () => {
      alive = false;
    };
  }, [userId, crew]);

  useEffect(() => {
    let alive = true;
    const refreshLinkedProfiles = async () => {
      const phones = crew.map((member) => member.phone_normalized ?? member.phone ?? "").filter(Boolean);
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
  }, [crew, userId]);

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
  const matchedPhone = normalizePhone(matchedCrew?.phone_normalized) ?? normalizePhone(matchedCrew?.phone);
  const selectedLinkedProfile = matchedPhone ? linkedProfiles.get(matchedPhone) ?? null : null;
  const selectedCrewForEdit = matchedCrew
    ? {
        ...matchedCrew,
        main_role: selectedLinkedProfile?.main_role ?? matchedCrew.main_role,
        main_roles: selectedLinkedProfile?.main_role ? [selectedLinkedProfile.main_role] : matchedCrew.main_roles,
        working_area: selectedLinkedProfile?.working_area ?? matchedCrew.working_area,
        linked_profile: selectedLinkedProfile,
      }
    : null;

  const partnerJobs = (() => {
    if (!cleanEmail && !matchedPhone) return [] as Array<{ job: JobWithAssignments; items: Assignment[] }>;
    const out: Array<{ job: JobWithAssignments; items: Assignment[] }> = [];
    for (const job of jobs) {
      const items = job.assignments.filter((a) => {
        if (a.response_status === "declined") return false;
        const ae = (a.worker_email ?? "").trim().toLowerCase();
        const assignmentPhone =
          normalizePhone(a.worker_phone_normalized) ?? normalizePhone(a.worker_phone);
        if (matchedPhone && assignmentPhone === matchedPhone) return true;
        if (assignmentPhone && matchedPhone && assignmentPhone !== matchedPhone) return false;
        if (ae && cleanEmail && ae === cleanEmail) return true;
        return false;
      });
      if (items.length > 0) out.push({ job, items });
    }
    return out;
  })();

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
        warnings.push(`Chưa tải lại được danh bạ: ${errorMessage(e)}`);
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
        <h2 className="text-xl font-extrabold tracking-tight text-stone-900">Nhân sự</h2>
        <p className="mt-0.5 text-sm text-stone-500">Danh bạ ekip, công nợ và các tiện ích quản lý.</p>
      </div>
      <nav aria-label="Mục nhân sự" className="sticky top-0 z-10 flex gap-1 overflow-x-auto rounded-xl bg-stone-100 p-1">
        {([
          ["balance", "Đối soát công nợ"],
          ["crew", "Danh bạ Ekip"],
          ["tools", "Google Sheets & Bảng giá"],
        ] as const).map(([section, label]) => (
          <button
            key={section}
            type="button"
            onClick={() => scrollToReconcileSection(section)}
            className="shrink-0 rounded-lg px-3 py-2 text-xs font-bold text-stone-600 transition hover:bg-white hover:text-stone-900"
          >
            {label}
          </button>
        ))}
      </nav>

      <section id="reconcile-balance" className="scroll-mt-16 rounded-3xl bg-white p-4 shadow-sm ring-1 ring-stone-200 sm:p-5">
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
            <option key={c.id} value={`crew:${c.id}`}>
              {c.full_name}
              {(linkedProfiles.get(normalizePhone(c.phone_normalized) ?? normalizePhone(c.phone) ?? "")?.main_role ?? c.main_role)
                ? ` · ${linkedProfiles.get(normalizePhone(c.phone_normalized) ?? normalizePhone(c.phone) ?? "")?.main_role ?? c.main_role}`
                : ""}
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
            {(selectedLinkedProfile?.main_role ?? matchedCrew.main_role) ? (
              <Badge tone="orange">{selectedLinkedProfile?.main_role ?? matchedCrew.main_role}</Badge>
            ) : null}
            {selectedLinkedProfile?.working_area ?? matchedCrew.working_area ? (
              <Badge tone="stone">{selectedLinkedProfile?.working_area ?? matchedCrew.working_area}</Badge>
            ) : null}
            {selectedLinkedProfile ? <Badge tone="emerald">Đã liên kết số điện thoại • JobSync</Badge> : null}
            <button
              type="button"
              onClick={() => onEditCrew(selectedCrewForEdit ?? matchedCrew)}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-orange-50 px-3 font-semibold text-orange-700 ring-1 ring-inset ring-orange-200 transition hover:bg-orange-100"
            >
              <Pencil size={13} /> Sửa thông tin
            </button>
          </div>
        ) : null}
        {selectedLinkedProfile ? (
          <div className="mt-3 space-y-2 rounded-2xl bg-emerald-50/50 p-3 ring-1 ring-inset ring-emerald-100">
            <p className="text-xs font-bold text-emerald-800">
              Hồ sơ mới nhất từ tài khoản JobSync
              {selectedLinkedProfile.updated_at ? ` · cập nhật ${new Date(selectedLinkedProfile.updated_at).toLocaleString("vi-VN")}` : ""}
            </p>
            {selectedLinkedProfile.bank_name && selectedLinkedProfile.bank_account_number ? (
              <BankAccountEditor
                idPrefix="reconcile-linked-bank"
                bankName={selectedLinkedProfile.bank_name}
                accountNumber={selectedLinkedProfile.bank_account_number}
                accountName={selectedLinkedProfile.bank_account_name ?? ""}
                onBankNameChange={() => {}}
                onAccountNumberChange={() => {}}
                onAccountNameChange={() => {}}
                readOnly
                syncNotice="Đang đồng bộ tự động từ tài khoản JobSync — bạn không cần nhập tay."
              />
            ) : (
              <p className="text-xs text-stone-600">AE chưa điền thông tin ngân hàng trong Cài đặt tài khoản.</p>
            )}
          </div>
        ) : null}
        {linkedProfilesError ? (
          <p role="alert" className="mt-2 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-800">
            Không tải được hồ sơ liên kết mới nhất: {linkedProfilesError}
          </p>
        ) : null}

        {crewWithEmail.length === 0 && !cleanEmail ? (
          <p className="mt-3 text-xs leading-relaxed text-stone-500">
            Danh bạ chưa có AE nào kèm email. Có thể chọn AE theo số điện thoại để xem lịch sử job, tiền công và công nợ hai chiều.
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

          <BalanceCard
            key={matchedPhone ?? cleanEmail}
            email={cleanEmail || null}
            phone={matchedPhone}
            name={partnerName}
            crewMember={selectedCrewForEdit}
            toast={toast}
            onEditCrew={onEditCrew}
            onAddCrew={onAddCrew}
          />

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
          description="Xem tổng công, số đã chuyển và số còn lại giữa bạn với từng AE."
        />
      )}

      <section id="reconcile-crew" className="scroll-mt-16 rounded-3xl bg-white p-4 shadow-sm ring-1 ring-stone-200 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-stone-900">
            <Contact size={17} className="text-orange-600" /> Danh bạ AE ({crew.length})
          </h3>
          <button type="button" onClick={() => onAddCrew()} className={cn(btnSoft, "h-9")}>
            <UserPlus size={15} /> Thêm AE
          </button>
        </div>

        {crew.length === 0 ? (
          <div className="mt-3 rounded-2xl border border-dashed border-stone-300 px-3 py-5 text-center">
            <p className="text-sm font-semibold text-stone-700">Chưa có AE nào trong danh bạ</p>
            <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-stone-500">
              Thêm AE kèm số điện thoại để liên kết tài khoản, kiểm tra lịch và đối soát; email không bắt buộc.
            </p>
            <button type="button" onClick={() => onAddCrew()} className={cn(btnSoft, "mt-3 h-10")}>
              <Plus size={15} /> Thêm AE đầu tiên
            </button>
          </div>
        ) : (
          <>
            {accountLinksError ? (
              <p role="alert" className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-800">
                Không kiểm tra được trạng thái liên kết tài khoản: {accountLinksError}
              </p>
            ) : null}
            <ul className="mt-3 space-y-2">
              {crew.map((c) => {
              const crewPhone = normalizePhone(c.phone_normalized) ?? normalizePhone(c.phone);
              const linkedProfile = crewPhone ? linkedProfiles.get(crewPhone) ?? null : null;
              const role = linkedProfile?.main_role ?? c.main_role;
              const area = linkedProfile?.working_area ?? c.working_area;
              const isLinked = Boolean(linkedProfile) || accountLinks?.get(c.id) === true;
              const crewForEdit: CrewMember = {
                ...c,
                main_role: role,
                main_roles: linkedProfile?.main_role ? [linkedProfile.main_role] : c.main_roles,
                working_area: area,
                linked_profile: linkedProfile,
              };
              const confirming = confirmId === c.id;
              const removing = deletingId === c.id;
              return (
                <li key={c.id} className="flex flex-wrap items-start gap-x-3 gap-y-2 rounded-2xl bg-stone-50/80 p-3 ring-1 ring-inset ring-stone-100">
                  <Avatar name={c.full_name} />
                  <div className="min-w-0 flex-1 basis-40">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="text-sm font-bold text-stone-900">{c.full_name}</p>
                      {isLinked ? (
                        <span
                          className={cn("inline-flex items-center gap-1 text-[11px] font-semibold", isLinked ? "text-emerald-700" : "text-stone-600")}
                          title="Số điện thoại đã khớp tài khoản JobSync"
                        >
                          <span
                            aria-hidden="true"
                            className="h-2 w-2 rounded-full bg-emerald-500"
                          />
                          Đã liên kết số điện thoại • JobSync
                        </span>
                      ) : null}
                      {role ? <Badge tone="orange">{role}</Badge> : null}
                      {area ? <Badge tone="stone">{area}</Badge> : null}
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
                          onClick={() => onEditCrew(crewForEdit)}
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
          </>
        )}
      </section>

      <div id="reconcile-tools" className="scroll-mt-16 space-y-4">
      <CrewGoogleSheetPanel onSynced={reload} toast={toast} />

      <section className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-stone-200 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-stone-900">
            <Coins size={17} className="text-orange-600" /> Bảng giá &amp; định mức
          </h3>
          <span className="text-xs text-stone-500">Bảng giá của bạn</span>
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
                      className="rounded-2xl bg-stone-50 p-3.5 ring-1 ring-inset ring-stone-200"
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
    </div>
  );
}
