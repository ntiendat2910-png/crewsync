"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  Briefcase,
  Check,
  CheckCircle2,
  ExternalLink,
  MapPin,
  Plus,
  Trash2,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { useCrewData } from "./CrewDataProvider";
import { inputCls, labelCls, Modal, btnPrimary, btnSecondary, btnSoft, Spinner } from "./ui";
import { checkAvailability, mapAssignmentRow } from "@/lib/db";
import { notifyGoogleCalendarPush } from "@/lib/googleCalendarClient";
import { AREA_OPTIONS, areaCodeLabel, normalizeAreaCodeInput, resolveAreaCode } from "@/lib/areaCodes";
import { getSupabase } from "@/lib/supabase";
import { JOB_PAYMENT_LABELS, JOB_PAYMENT_ORDER } from "@/lib/types";
import type { Assignment, CrewMember, JobPaymentStatus, JobWithAssignments, PriceItem } from "@/lib/types";
import {
  buildMapsUrl,
  cn,
  defaultRoles,
  errorMessage,
  formatDateVN,
  formatMoney,
  isNegotiatedPackage,
  mapsEmbedUrl,
  matchServicePrice,
  normalizePhone,
  normalizeVi,
  parseMoneyFromText,
  PACKAGE_NEGOTIATED,
  todayVN,
} from "@/lib/utils";

interface EditJobModalProps {
  /** Bỏ trống để tạo job mới; truyền vào để chỉnh sửa job đã có. */
  job?: JobWithAssignments | null;
  initialDate?: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
  /** Gọi sau khi tạo job mới thành công, kèm thẻ job vừa tạo (dùng để mở modal duyệt gửi mail). */
  onCreated?: (job: JobWithAssignments) => void | Promise<void>;
  /** Mở hộp thoại xác nhận xóa job (chỉ dùng khi đang chỉnh sửa job đã có). */
  onRequestDelete?: (job: JobWithAssignments) => void;
  toast: (message: string, tone?: "ok" | "err") => void;
}

interface FormState {
  title: string;
  job_date: string;
  end_date: string;
  time_range: string;
  area_code: string;
  package_code: string;
  location: string;
  maps_url: string;
  total_price: string;
  deposit: string;
  other_expenses: string;
  commission_amount: string;
  payment_status: JobPaymentStatus;
  status: string;
  notes: string;
}

interface DraftRow {
  key: string;
  id?: string;
  worker_name: string;
  worker_email: string;
  worker_phone: string;
  worker_id: string | null;
  role: string;
  quantity: string;
  unit_price: string;
  payment_status: "Chưa trả" | "Đã trả";
  notes: string;
  /** null: chưa kiểm tra · 0: rảnh · >0: số job trùng lịch */
  conflict: number | null;
  availabilityError: string | null;
  checking: boolean;
}

const STATUS_OPTIONS = ["Mới", "Đang thực hiện", "Hoàn thành", "Đã hủy"];

function parseMoney(raw: string): number {
  const n = Number(raw.replace(/[^\d.-]/g, ""));
  return Number.isFinite(n) ? Math.round(n) : 0;
}

function rowWage(r: { quantity: string; unit_price: string }): number {
  const qty = Math.max(1, Math.round(Number(r.quantity) || 1));
  return qty * parseMoney(r.unit_price);
}

function toDraftRow(a: Assignment): DraftRow {
  return {
    key: a.id,
    id: a.id,
    worker_name: a.worker_name ?? "",
    worker_email: a.worker_email ?? "",
    worker_phone: a.worker_phone ?? "",
    worker_id: a.worker_id,
    role: a.role ?? "",
    quantity: String(a.quantity > 0 ? a.quantity : 1),
    unit_price: String(a.unit_price ?? 0),
    payment_status: a.payment_status === "Đã trả" ? "Đã trả" : "Chưa trả",
    notes: a.notes ?? "",
    conflict: null,
    availabilityError: null,
    checking: false,
  };
}

function Section({ title, icon: Icon, children }: { title: string; icon: LucideIcon; children: ReactNode }) {
  return (
    <section className="rounded-2xl bg-stone-50/70 p-3.5 ring-1 ring-inset ring-stone-200 sm:p-4">
      <h3 className="mb-3 flex items-center gap-1.5 text-sm font-bold text-stone-800">
        <Icon size={16} className="text-orange-600" /> {title}
      </h3>
      {children}
    </section>
  );
}

function MoneyField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div>
      <label className={labelCls} htmlFor={id}>
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type="number"
          min={0}
          step={1000}
          inputMode="numeric"
          className={cn(inputCls, "pr-8 tabular-nums")}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm font-semibold text-stone-400">đ</span>
      </div>
      <p className="mt-1 text-[11px] font-medium tabular-nums text-stone-500">{formatMoney(parseMoney(value))}</p>
    </div>
  );
}

function packageNormOther(pkg: PriceItem): number {
  return Math.round((pkg.gift_cost ?? 0) + (pkg.gas_cost ?? 0) + (pkg.food_cost ?? 0));
}

export default function EditJobModal({ job = null, initialDate, onClose, onSaved, onCreated, onRequestDelete, toast }: EditJobModalProps) {
  const { crew, prices, userId } = useCrewData();

  const [form, setForm] = useState<FormState>(() => {
    if (job) {
      return {
        title: job.title,
        job_date: job.job_date,
        end_date: job.end_date ?? "",
        time_range: job.time_range ?? "",
        area_code: job.area_code ?? "",
        package_code: isNegotiatedPackage(job.package_code) ? PACKAGE_NEGOTIATED : (job.package_code as string),
        location: job.location ?? "",
        maps_url: job.maps_url ?? "",
        total_price: String(job.total_price ?? 0),
        deposit: String(job.deposit ?? 0),
        other_expenses: String(job.other_expenses ?? 0),
        commission_amount: String(job.commission_amount ?? 0),
        payment_status: job.payment_status ?? "unpaid",
        status: job.status ?? "",
        notes: job.notes ?? "",
      };
    }
    return {
      title: "",
      job_date: initialDate || todayVN(),
      end_date: "",
      time_range: "",
      area_code: "",
      package_code: PACKAGE_NEGOTIATED,
      location: "",
      maps_url: "",
      total_price: "",
      deposit: "",
      other_expenses: "0",
      commission_amount: "0",
      payment_status: "unpaid",
      status: "",
      notes: "",
    };
  });
  const [rows, setRows] = useState<DraftRow[]>(() => (job ? job.assignments.map(toDraftRow) : []));
  const [previewAddr, setPreviewAddr] = useState(job?.location ?? "");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const originalIdsRef = useRef<string[]>(job ? job.assignments.map((a) => a.id) : []);
  const originalContactsRef = useRef<Map<string, { email: string; phone: string | null }>>(
    new Map((job?.assignments ?? []).map((a) => [
      a.id,
      { email: (a.worker_email ?? "").trim().toLowerCase(), phone: normalizePhone(a.worker_phone) },
    ]))
  );
  const newKeyRef = useRef(0);
  /** Mã khu vực do địa chỉ tự điền lần gần nhất — sửa tay khu vực thì không ghi đè nữa. */
  const autoAreaRef = useRef<string | null>(null);
  const autoTitlePriceRef = useRef<number | null>(null);
  /** Giá trị "Chi phí khác" do gói tự điền lần gần nhất — để biết có nên trả về 0 khi chuyển sang THỎA THUẬN. */
  const autoOtherRef = useRef<string | null>(
    (() => {
      if (!job || !job.package_code || isNegotiatedPackage(job.package_code)) return null;
      const pkg = prices.find((p) => p.category === "package" && p.code && normalizeVi(p.code) === normalizeVi(job.package_code));
      if (!pkg) return null;
      const norm = packageNormOther(pkg);
      return Math.round(job.other_expenses ?? 0) === norm ? String(norm) : null;
    })()
  );

  useEffect(() => {
    const t = window.setTimeout(() => setPreviewAddr(form.location.trim()), 650);
    return () => window.clearTimeout(t);
  }, [form.location]);

  const packages = useMemo(() => prices.filter((p) => p.category === "package"), [prices]);
  const areaSuggestion = useMemo(() => resolveAreaCode(form.location), [form.location]);
  const selectedPkg = useMemo(
    () =>
      isNegotiatedPackage(form.package_code)
        ? null
        : packages.find((p) => p.code && normalizeVi(p.code) === normalizeVi(form.package_code)) ?? null,
    [packages, form.package_code]
  );

  const roleOptions = useMemo(() => {
    const set = new Set<string>();
    for (const p of prices) if (p.category === "service" && p.name) set.add(p.name.trim());
    for (const c of crew) {
      for (const role of c.main_roles) set.add(role.trim());
      if (c.main_role) set.add(c.main_role.trim());
    }
    for (const r of defaultRoles()) set.add(r);
    return Array.from(set);
  }, [prices, crew]);

  const setField = (field: Exclude<keyof FormState, "payment_status">, value: string) => {
    if (field === "total_price") autoTitlePriceRef.current = null;
    if (field === "location") {
      const derived = resolveAreaCode(value);
      const shouldAuto = !form.area_code.trim() || form.area_code === autoAreaRef.current;
      if (shouldAuto) autoAreaRef.current = derived || null;
      setForm((prev) => ({ ...prev, location: value, area_code: shouldAuto ? derived : prev.area_code }));
      return;
    }
    if (field === "area_code") {
      autoAreaRef.current = null;
      setForm((prev) => ({ ...prev, area_code: value }));
      return;
    }
    setForm((prev) => ({ ...prev, [field]: value }));
    if (field === "job_date" || field === "end_date") {
      setRows((prev) => prev.map((r) =>
        r.conflict !== null || r.checking || r.availabilityError
          ? { ...r, conflict: null, availabilityError: null, checking: false }
          : r
      ));
    }
  };

  const handleTitleChange = (value: string) => {
    const currentPrice = parseMoney(form.total_price);
    const previousAutoPrice = autoTitlePriceRef.current;
    const canAutoFill = currentPrice === 0 || (previousAutoPrice !== null && currentPrice === previousAutoPrice);
    if (!canAutoFill) {
      autoTitlePriceRef.current = null;
      setForm((prev) => ({ ...prev, title: value }));
      return;
    }

    const extractedPrice = parseMoneyFromText(value);
    autoTitlePriceRef.current = extractedPrice;
    setForm((prev) => ({
      ...prev,
      title: value,
      total_price: extractedPrice == null ? "" : String(extractedPrice),
    }));
  };

  const updateRow = (key: string, patch: Partial<DraftRow>) => {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };

  const setPaymentStatus = (value: JobPaymentStatus) => {
    setForm((prev) => ({ ...prev, payment_status: value }));
  };

  const checkRow = async (rowKey: string, emailRaw: string, phoneRaw: string, jobDate: string, endDate: string) => {
    const email = emailRaw.trim().toLowerCase();
    const phone = normalizePhone(phoneRaw);
    const start = jobDate;
    const end = endDate && endDate >= jobDate ? endDate : jobDate;
    if (!start || (!phone && !/^\S+@\S+\.\S+$/.test(email))) {
      updateRow(rowKey, { conflict: null, availabilityError: null, checking: false });
      return;
    }
    updateRow(rowKey, { checking: true, availabilityError: null });
    try {
      const res = await checkAvailability(getSupabase(), email || null, phone, start, end, job?.id ?? null);
      updateRow(rowKey, {
        checking: false,
        conflict: res.isBusy ? 1 : 0,
        availabilityError: null,
      });
    } catch (e) {
      updateRow(rowKey, { checking: false, conflict: null, availabilityError: errorMessage(e) });
    }
  };

  const autoFillFromCrew = (row: DraftRow, match: CrewMember): Partial<DraftRow> => {
    const patch: Partial<DraftRow> = {};
    if (!row.worker_name.trim()) patch.worker_name = match.full_name;
    if (!row.worker_email.trim() && match.email) patch.worker_email = match.email;
    if (!row.worker_phone.trim() && match.phone) patch.worker_phone = match.phone;
    if (!row.role.trim() && match.main_role) {
      patch.role = match.main_role;
      if (!row.unit_price.trim() || parseMoney(row.unit_price) === 0) {
        const svc = matchServicePrice(prices, match.main_role);
        if (svc) patch.unit_price = String(svc.price);
      }
    }
    return patch;
  };

  const handleNameChange = (row: DraftRow, value: string) => {
    const match = crew.find((c) => normalizeVi(c.full_name) === normalizeVi(value));
    if (!match) {
      updateRow(row.key, { worker_name: value });
      return;
    }
    const patch = autoFillFromCrew(row, match);
    updateRow(row.key, { worker_name: value, ...patch });
    const email = (patch.worker_email ?? row.worker_email).trim();
    const phone = (patch.worker_phone ?? row.worker_phone).trim();
    if (email || phone) void checkRow(row.key, email, phone, form.job_date, form.end_date);
  };

  const handleEmailChange = (row: DraftRow, value: string) => {
    const match = crew.find((c) => c.email && c.email.toLowerCase() === value.trim().toLowerCase());
    if (!match) {
      updateRow(row.key, { worker_email: value });
      if (row.worker_phone.trim() && value.trim()) {
        void checkRow(row.key, value, row.worker_phone, form.job_date, form.end_date);
      }
      return;
    }
    const patch = autoFillFromCrew(row, match);
    updateRow(row.key, { worker_email: value, ...patch });
    void checkRow(row.key, value, (patch.worker_phone ?? row.worker_phone), form.job_date, form.end_date);
  };

  const handlePhoneChange = (row: DraftRow, value: string) => {
    const normalized = normalizePhone(value);
    const match = normalized
      ? crew.find((c) => c.phone_normalized === normalized || normalizePhone(c.phone) === normalized)
      : undefined;
    if (!match) {
      updateRow(row.key, { worker_phone: value });
      if (normalized) void checkRow(row.key, row.worker_email, value, form.job_date, form.end_date);
      return;
    }
    const patch = autoFillFromCrew(row, match);
    updateRow(row.key, { worker_phone: value, ...patch });
    void checkRow(row.key, (patch.worker_email ?? row.worker_email), value, form.job_date, form.end_date);
  };

  const addFromCrew = (crewId: string) => {
    const c = crew.find((x) => x.id === crewId);
    if (!c) return;
    newKeyRef.current += 1;
    const key = `new-${newKeyRef.current}`;
    const role = c.main_role ?? "";
    const svc = matchServicePrice(prices, role);
    const row: DraftRow = {
      key,
      worker_name: c.full_name,
      worker_email: c.email ?? "",
      worker_phone: c.phone ?? "",
      worker_id: null,
      role,
      quantity: "1",
      unit_price: svc ? String(svc.price) : "",
      payment_status: "Chưa trả",
      notes: "",
      conflict: null,
      availabilityError: null,
      checking: false,
    };
    setRows((prev) => [...prev, row]);
    if (row.worker_email || row.worker_phone) void checkRow(key, row.worker_email, row.worker_phone, form.job_date, form.end_date);
  };

  const addEmptyRow = () => {
    newKeyRef.current += 1;
    const key = `new-${newKeyRef.current}`;
    setRows((prev) => [
      ...prev,
      {
        key,
        worker_name: "",
        worker_email: "",
        worker_phone: "",
        worker_id: null,
        role: "",
        quantity: "1",
        unit_price: "",
        payment_status: "Chưa trả",
        notes: "",
        conflict: null,
        availabilityError: null,
        checking: false,
      },
    ]);
  };

  const removeRow = (key: string) => {
    setRows((prev) => prev.filter((r) => r.key !== key));
  };

  const fillFromPackage = (pkg: PriceItem, announce: boolean) => {
    const normOther = packageNormOther(pkg);
    autoTitlePriceRef.current = null;
    autoOtherRef.current = String(normOther);
    setForm((prev) => ({
      ...prev,
      package_code: pkg.code ?? prev.package_code,
      total_price: String(Math.round(pkg.price ?? 0)),
      other_expenses: String(normOther),
    }));
    if (announce) {
      toast(`Đã điền theo gói ${pkg.code ?? pkg.name}: khách ${formatMoney(pkg.price)} · chi phí khác ${formatMoney(normOther)}.`, "ok");
    }
  };

  const handlePackageChange = (value: string) => {
    if (isNegotiatedPackage(value)) {
      const autoOther = autoOtherRef.current;
      autoOtherRef.current = null;
      setForm((prev) => ({
        ...prev,
        package_code: PACKAGE_NEGOTIATED,
        other_expenses: autoOther !== null && prev.other_expenses === autoOther ? "0" : prev.other_expenses,
      }));
      return;
    }
    const pkg = packages.find((p) => p.code === value);
    if (pkg) {
      fillFromPackage(pkg, true);
      return;
    }
    setForm((prev) => ({ ...prev, package_code: value }));
  };

  const handleSave = async () => {
    if (saving) return;
    setSaveError(null);

    const title = form.title.trim();
    if (!title) {
      setSaveError("Vui lòng nhập tên job.");
      return;
    }
    if (!form.job_date) {
      setSaveError("Vui lòng chọn ngày bắt đầu.");
      return;
    }
    if (form.end_date && form.end_date < form.job_date) {
      setSaveError("Ngày kết thúc không được trước ngày bắt đầu.");
      return;
    }
    const enteredTotalPrice = parseMoney(form.total_price);
    const totalPrice = enteredTotalPrice > 0
      ? enteredTotalPrice
      : parseMoneyFromText(title) ?? enteredTotalPrice;

    const cleanRows = rows.filter((r) => r.worker_name.trim() || r.worker_email.trim() || r.worker_phone.trim());
    const missingPhone = cleanRows.find((r) => !normalizePhone(r.worker_phone));
    if (missingPhone) {
      setSaveError(`Vui lòng nhập số điện thoại cho AE "${missingPhone.worker_name || "mới"}".`);
      return;
    }
    const missingName = cleanRows.find((r) => !r.worker_name.trim());
    if (missingName) {
      setSaveError("Vui lòng nhập họ và tên cho mỗi AE được phân công.");
      return;
    }
    const badEmail = cleanRows.find((r) => r.worker_email.trim() && !/^\S+@\S+\.\S+$/.test(r.worker_email.trim()));
    if (badEmail) {
      setSaveError(`Email của AE "${badEmail.worker_name || badEmail.worker_email}" không hợp lệ.`);
      return;
    }

    setSaving(true);
    const supabase = getSupabase();
    const ownerId = job?.owner_id ?? userId;
    try {
      const selectedIsPackage = !isNegotiatedPackage(form.package_code);
      const areaInput = form.area_code.trim() || areaSuggestion;
      const area_code = areaInput ? normalizeAreaCodeInput(areaInput, form.location) : null;
      const jobFields = {
        title,
        job_date: form.job_date,
        end_date: form.end_date && form.end_date !== form.job_date ? form.end_date : null,
        time_range: form.time_range.trim() || null,
        area_code,
        package_code: selectedIsPackage ? form.package_code.trim() : PACKAGE_NEGOTIATED,
        location: form.location.trim() || null,
        maps_url: form.maps_url.trim() || null,
        total_price: Math.max(0, totalPrice),
        deposit: Math.max(0, parseMoney(form.deposit)),
        // Job THỎA THUẬN luôn giữ chi phí khác = 0, không tự áp định mức gói.
        other_expenses: selectedIsPackage ? Math.max(0, parseMoney(form.other_expenses)) : 0,
        commission_amount: Math.max(0, parseMoney(form.commission_amount)),
        payment_status: form.payment_status,
        status: form.status.trim() || null,
        notes: form.notes.trim() || null,
      };

      let jobId: string;
      if (job) {
        const { error: jobErr } = await supabase.from("jobs").update(jobFields).eq("id", job.id).eq("owner_id", ownerId);
        if (jobErr) throw new Error(`Không lưu được job: ${jobErr.message}`);
        jobId = job.id;
      } else {
        const { data: created, error: jobErr } = await supabase
          .from("jobs")
          .insert({ owner_id: ownerId, ...jobFields })
          .select("id")
          .single();
        if (jobErr) throw new Error(`Không tạo được job: ${jobErr.message}`);
        jobId = String((created as { id?: unknown } | null)?.id ?? "");
        if (!jobId) throw new Error("Không nhận được mã job sau khi tạo.");
      }

      const keepIds = new Set(cleanRows.filter((r) => r.id).map((r) => r.id as string));
      const removedIds = (job ? originalIdsRef.current : []).filter((id) => !keepIds.has(id));

      for (const id of removedIds) {
        const { error } = await supabase.from("assignments").delete().eq("id", id);
        if (error) throw new Error(`Không xóa được phân công AE: ${error.message}`);
      }

      for (const r of cleanRows) {
        const quantity = Math.max(1, Math.round(Number(r.quantity) || 1));
        const unitPrice = Math.max(0, parseMoney(r.unit_price));
        const email = r.worker_email.trim().toLowerCase();
        const originalContact = r.id ? originalContactsRef.current.get(r.id) : undefined;
        const sameContact = Boolean(
          originalContact &&
          ((email && originalContact.email === email) ||
            (!email && originalContact.phone === normalizePhone(r.worker_phone)))
        );
        const workerId = sameContact ? r.worker_id ?? null : null;
        // total_wage là cột GENERATED ALWAYS (quantity * unit_price) — tuyệt đối không gửi lên.
        const payload = {
          job_id: jobId,
          owner_id: ownerId,
          worker_id: workerId,
          worker_email: email || null,
          worker_phone: r.worker_phone.trim(),
          worker_name: r.worker_name.trim() || null,
          role: r.role.trim() || null,
          quantity,
          unit_price: unitPrice,
          payment_status: r.payment_status === "Đã trả" ? "Đã trả" : "Chưa trả",
          notes: r.notes.trim() || null,
        };
        const { error } = r.id
          ? await supabase.from("assignments").update(payload).eq("id", r.id)
          : await supabase.from("assignments").insert(payload);
        if (error) {
          if (!job) {
            await supabase.from("jobs").delete().eq("id", jobId).eq("owner_id", ownerId);
            throw new Error(`Không lưu được phân công AE (job mới đã được hoàn tác): ${error.message}`);
          }
          throw new Error(`Không lưu được phân công AE: ${error.message}`);
        }
      }

      await onSaved();
      notifyGoogleCalendarPush({
        action: "push_job",
        job_id: jobId,
        removed_assignment_ids: removedIds,
      });
      if (!job && onCreated) {
        try {
          const { data: savedRows } = await supabase
            .from("assignments")
            .select("*")
            .eq("job_id", jobId)
            .eq("owner_id", ownerId);
          const createdJob: JobWithAssignments = {
            id: jobId,
            owner_id: ownerId,
            calendar_event_id: null,
            ...jobFields,
            assignments: ((savedRows ?? []) as Record<string, unknown>[]).map(mapAssignmentRow),
          };
          await onCreated(createdJob);
        } catch {
          // Không chặn luồng tạo job nếu bước gợi ý gửi mail lỗi.
        }
      }
      toast(job ? "Đã lưu thay đổi job." : "Đã tạo job mới.", "ok");
      onClose();
    } catch (e) {
      setSaveError(errorMessage(e));
      await onSaved();
    } finally {
      setSaving(false);
    }
  };

  const previewLink = buildMapsUrl(form.location, form.maps_url);
  const declinedAssignmentIds = new Set(
    (job?.assignments ?? []).filter((assignment) => assignment.response_status === "declined").map((assignment) => assignment.id)
  );
  const totalWageDraft = rows.reduce(
    (sum, row) => sum + (row.id && declinedAssignmentIds.has(row.id) ? 0 : rowWage(row)),
    0
  );
  const receivableDraft = Math.max(parseMoney(form.total_price) - parseMoney(form.deposit), 0);
  const otherDraft = isNegotiatedPackage(form.package_code) ? 0 : Math.max(0, parseMoney(form.other_expenses));
  const netReceivedDraft =
    Math.max(0, parseMoney(form.total_price)) -
    Math.max(0, parseMoney(form.commission_amount)) -
    totalWageDraft -
    otherDraft;

  return (
    <Modal
      title={job ? "Chỉnh sửa job" : "Tạo job mới"}
      subtitle={job ? job.title : initialDate ? `Ngày ${formatDateVN(initialDate)}` : undefined}
      onClose={onClose}
      maxWidth="sm:max-w-2xl"
      footer={
        <div className="space-y-2">
          <p className={cn("min-w-0 text-xs font-medium leading-snug", saveError ? "text-rose-700" : "text-stone-500")}>
            {saveError ?? (job ? "Thay đổi được lưu trực tiếp vào Supabase." : "Job mới được lưu trực tiếp vào Supabase.")}
          </p>
          <div className="flex flex-wrap items-center justify-between gap-2">
            {job && onRequestDelete ? (
              <button
                type="button"
                onClick={() => onRequestDelete(job)}
                disabled={saving}
                title="Xóa job này"
                className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-rose-50 px-4 text-sm font-semibold text-rose-700 ring-1 ring-inset ring-rose-200 transition hover:bg-rose-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Trash2 size={16} /> Xóa job
              </button>
            ) : (
              <span />
            )}
            <div className="ml-auto flex shrink-0 gap-2">
              <button type="button" onClick={onClose} disabled={saving} className={cn(btnSecondary, "h-11 flex-1 sm:flex-none")}>
                Hủy
              </button>
              <button type="button" onClick={() => void handleSave()} disabled={saving} className={cn(btnPrimary, "h-11 flex-1 px-5 sm:flex-none")}>
                {saving ? <Spinner size={17} /> : <Check size={17} />}
                {saving ? "Đang lưu..." : job ? "Lưu thay đổi" : "Tạo job"}
              </button>
            </div>
          </div>
        </div>
      }
    >
      <div className="space-y-3.5">
        <Section title="Thông tin job" icon={Briefcase}>
          <div className="grid grid-cols-1 gap-3">
            <div>
              <label className={labelCls} htmlFor="ej-title">
                Tên job <span className="text-rose-600">*</span>
              </label>
              <input
                id="ej-title"
                className={inputCls}
                value={form.title}
                onChange={(e) => handleTitleChange(e.target.value)}
                placeholder="VD: Chụp cưới nhà thờ Tân Định"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={labelCls} htmlFor="ej-date">
                  Ngày bắt đầu <span className="text-rose-600">*</span>
                </label>
                <input
                  id="ej-date"
                  type="date"
                  className={inputCls}
                  value={form.job_date}
                  onChange={(e) => setField("job_date", e.target.value)}
                />
              </div>
              <div>
                <label className={labelCls} htmlFor="ej-end">
                  Ngày kết thúc
                </label>
                <input
                  id="ej-end"
                  type="date"
                  className={inputCls}
                  value={form.end_date}
                  min={form.job_date}
                  onChange={(e) => setField("end_date", e.target.value)}
                />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className={labelCls} htmlFor="ej-time">
                  Khung giờ
                </label>
                <input
                  id="ej-time"
                  className={inputCls}
                  value={form.time_range}
                  onChange={(e) => setField("time_range", e.target.value)}
                  placeholder="VD: 07:00 - 11:30"
                />
              </div>
              <div>
                <label className={labelCls} htmlFor="ej-pkg">
                  Mã gói
                </label>
                <select
                  id="ej-pkg"
                  className={cn(inputCls, "cursor-pointer appearance-none bg-[length:16px] bg-[right_0.75rem_center] bg-no-repeat pr-9")}
                  style={{
                    backgroundImage:
                      "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 24 24' stroke='%2378716c' stroke-width='2'%3E%3Cpath stroke-linecap='round' stroke-linejoin='round' d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")",
                  }}
                  value={form.package_code}
                  onChange={(e) => handlePackageChange(e.target.value)}
                >
                  <option value={PACKAGE_NEGOTIATED}>{PACKAGE_NEGOTIATED} (Job nhận lẻ - không theo gói)</option>
                  {packages
                    .filter((p) => Boolean(p.code))
                    .map((p) => (
                      <option key={p.id} value={p.code as string}>
                        {p.code} — {p.name} · {formatMoney(p.price)}
                      </option>
                    ))}
                  {!selectedPkg && !isNegotiatedPackage(form.package_code) ? (
                    <option value={form.package_code}>{form.package_code}</option>
                  ) : null}
                </select>
                {selectedPkg ? (
                  <div className="mt-1.5 flex items-start justify-between gap-2 rounded-xl bg-orange-50/80 px-2.5 py-1.5 ring-1 ring-inset ring-orange-200">
                    <p className="text-[11px] font-semibold leading-snug text-orange-800">
                      Gói {selectedPkg.code}: khách {formatMoney(selectedPkg.price)} · chi phí khác {formatMoney(packageNormOther(selectedPkg))} · định mức công AE {formatMoney(selectedPkg.crew_cost)}
                    </p>
                    <button
                      type="button"
                      onClick={() => fillFromPackage(selectedPkg, true)}
                      title="Điền lại giá gói và chi phí khác theo định mức"
                      className="shrink-0 text-[11px] font-bold text-orange-700 underline-offset-2 hover:underline"
                    >
                      Áp lại
                    </button>
                  </div>
                ) : (
                  <p className="mt-1.5 text-[11px] leading-snug text-stone-500">
                    Job nhận lẻ / thỏa thuận: không tự điền giá gói, chi phí khác giữ 0.
                  </p>
                )}
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className={labelCls} htmlFor="ej-area">
                  Khu vực
                </label>
                <input
                  id="ej-area"
                  list="ej-area-options"
                  className={inputCls}
                  value={form.area_code}
                  onChange={(e) => setField("area_code", e.target.value)}
                  placeholder="VD: SG, ĐN, SN…"
                />
                <datalist id="ej-area-options">
                  {AREA_OPTIONS.map((a) => (
                    <option key={a.code} value={a.code}>
                      {a.label}
                    </option>
                  ))}
                </datalist>
                {areaSuggestion && normalizeVi(areaSuggestion) !== normalizeVi(form.area_code) ? (
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="font-medium text-stone-500">Gợi ý theo địa chỉ:</span>
                    <button
                      type="button"
                      onClick={() => setField("area_code", areaSuggestion)}
                      className="rounded-full bg-orange-100 px-2 py-0.5 font-bold text-orange-800 ring-1 ring-inset ring-orange-200 transition hover:bg-orange-200"
                      title={`Điền khu vực ${areaCodeLabel(areaSuggestion)}`}
                    >
                      {areaSuggestion}
                    </button>
                  </div>
                ) : null}
              </div>
              <div>
                <label className={labelCls} htmlFor="ej-status">
                  Trạng thái
                </label>
                <input
                  id="ej-status"
                  list="ej-status-options"
                  className={inputCls}
                  value={form.status}
                  onChange={(e) => setField("status", e.target.value)}
                  placeholder="Mới / Đang thực hiện / Hoàn thành / Đã hủy"
                />
                <datalist id="ej-status-options">
                  {STATUS_OPTIONS.map((s) => (
                    <option key={s} value={s} />
                  ))}
                </datalist>
              </div>
            </div>
          </div>
        </Section>

        <Section title="Địa chỉ & Google Maps" icon={MapPin}>
          <div className="space-y-3">
            <div>
              <label className={labelCls} htmlFor="ej-loc">
                Địa chỉ quay chụp
              </label>
              <input
                id="ej-loc"
                className={inputCls}
                value={form.location}
                onChange={(e) => setField("location", e.target.value)}
                placeholder="Số nhà, đường, phường, quận…"
              />
            </div>
            <div>
              <label className={labelCls} htmlFor="ej-maps">
                Link Google Maps đã lưu (không bắt buộc)
              </label>
              <input
                id="ej-maps"
                className={inputCls}
                value={form.maps_url}
                onChange={(e) => setField("maps_url", e.target.value)}
                placeholder="https://maps.app.goo.gl/..."
                inputMode="url"
              />
            </div>
            {previewAddr.length >= 4 ? (
              <div className="overflow-hidden rounded-2xl bg-white ring-1 ring-stone-200">
                <iframe
                  title="Bản đồ xem trước địa chỉ job"
                  src={mapsEmbedUrl(previewAddr)}
                  className="h-44 w-full border-0"
                  loading="lazy"
                  referrerPolicy="no-referrer-when-downgrade"
                  allowFullScreen
                />
                <div className="flex items-center justify-between gap-2 px-3 py-2">
                  <p className="min-w-0 flex-1 truncate text-xs text-stone-500">{previewAddr}</p>
                  {previewLink ? (
                    <a
                      href={previewLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-orange-700 hover:underline"
                    >
                      <ExternalLink size={13} /> Mở Google Maps
                    </a>
                  ) : null}
                </div>
              </div>
            ) : (
              <p className="text-xs text-stone-500">Nhập địa chỉ để xem trước vị trí trên Google Maps.</p>
            )}
          </div>
        </Section>

        <Section title="Tài chính" icon={Wallet}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <MoneyField
              id="ej-total"
              label="Giá trị job (khách trả)"
              value={form.total_price}
              onChange={(v) => setField("total_price", v)}
            />
            <MoneyField id="ej-deposit" label="Đã cọc" value={form.deposit} onChange={(v) => setField("deposit", v)} />
            <MoneyField
              id="ej-other"
              label="Chi phí khác"
              value={form.other_expenses}
              onChange={(v) => setField("other_expenses", v)}
            />
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <MoneyField
              id="ej-commission"
              label="Hoa hồng / chiết khấu"
              value={form.commission_amount}
              onChange={(v) => setField("commission_amount", v)}
            />
            <div>
              <span className={labelCls}>Trạng thái thanh toán của khách</span>
              <div className="inline-flex w-full rounded-xl bg-stone-200/70 p-0.5">
                {JOB_PAYMENT_ORDER.map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setPaymentStatus(st)}
                    className={cn(
                      "h-10 flex-1 rounded-[10px] px-2 text-xs font-semibold transition sm:text-sm",
                      form.payment_status === st
                        ? st === "paid"
                          ? "bg-emerald-600 text-white shadow-sm"
                          : st === "deposited"
                            ? "bg-amber-500 text-white shadow-sm"
                            : "bg-white text-stone-800 shadow-sm"
                        : "text-stone-500 hover:text-stone-800"
                    )}
                  >
                    {JOB_PAYMENT_LABELS[st]}
                  </button>
                ))}
              </div>
              <p className="mt-1 text-[11px] leading-snug text-stone-500">
                Đổi nhanh trạng thái này cũng được hỗ trợ ngay trên thẻ job ở mục “Job của tôi”.
              </p>
            </div>
          </div>
          <p className="mt-2.5 text-xs leading-relaxed text-stone-500">
            Còn thu từ khách:{" "}
            <span className="font-bold tabular-nums text-stone-800">{formatMoney(receivableDraft)}</span> · Tổng công AE:{" "}
            <span className="font-bold tabular-nums text-orange-700">{formatMoney(totalWageDraft)}</span>
          </p>
          <div
            className={cn(
              "mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 ring-1 ring-inset",
              netReceivedDraft < 0 ? "bg-rose-50 ring-rose-200" : "bg-emerald-50 ring-emerald-200"
            )}
          >
            <div className="min-w-0">
              <p className={cn("text-xs font-bold", netReceivedDraft < 0 ? "text-rose-700" : "text-emerald-800")}>
                Thực nhận (chỉ bạn thấy)
              </p>
              <p className="text-[11px] leading-snug text-stone-500">
                Giá trị job − Hoa hồng − Tổng công AE − Chi phí khác
              </p>
            </div>
            <span
              className={cn(
                "shrink-0 text-base font-extrabold tabular-nums",
                netReceivedDraft < 0 ? "text-rose-700" : "text-emerald-700"
              )}
            >
              {formatMoney(netReceivedDraft)}
            </span>
          </div>
        </Section>

        <Section title={`Nhân sự AE (${rows.length})`} icon={Users}>
          <div className="space-y-2.5">
            <div className="flex flex-wrap gap-2">
              <select
                aria-label="Thêm nhanh AE từ danh bạ"
                value=""
                onChange={(e) => addFromCrew(e.target.value)}
                className={cn(inputCls, "h-10 min-w-0 flex-1 py-2 text-sm")}
              >
                <option value="">+ Thêm nhanh AE từ danh bạ…</option>
                {crew.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.full_name}
                    {c.main_role ? ` · ${c.main_role}` : ""}
                  </option>
                ))}
              </select>
              <button type="button" onClick={addEmptyRow} className={cn(btnSoft, "h-10 shrink-0")}>
                <Plus size={15} /> Thêm dòng
              </button>
            </div>
            <p className="text-xs leading-relaxed text-stone-500">
              Email AE không bắt buộc; số điện thoại dùng để liên kết job và kiểm tra trùng lịch.
            </p>

            {rows.length === 0 ? (
              <p className="rounded-xl border border-dashed border-stone-300 bg-white/70 px-3 py-4 text-center text-sm text-stone-500">
                Job chưa có AE nào. Chọn từ danh bạ hoặc bấm “Thêm dòng”.
              </p>
            ) : (
              <div className="space-y-2.5">
                {rows.map((r) => {
                  const qtyNum = Math.max(1, Math.round(Number(r.quantity) || 1));
                  const busy = r.conflict !== null && r.conflict > 0;
                  return (
                    <div
                      key={r.key}
                      className={cn(
                        "space-y-2.5 rounded-2xl p-3 ring-1 ring-inset",
                        busy ? "bg-amber-50/70 ring-amber-300" : "bg-white ring-stone-200"
                      )}
                    >
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <input
                          list="ej-crew-names"
                          aria-label="Tên AE"
                          placeholder="Tên AE"
                          className={cn(inputCls, "py-2 text-[15px]")}
                          value={r.worker_name}
                          onChange={(e) => handleNameChange(r, e.target.value)}
                        />
                        <input
                          type="tel"
                          inputMode="tel"
                          aria-label="Số điện thoại AE bắt buộc"
                          placeholder="Số điện thoại AE *"
                          className={cn(inputCls, "py-2 text-[15px]")}
                          value={r.worker_phone}
                          onChange={(e) => handlePhoneChange(r, e.target.value)}
                        />
                        <input
                          type="email"
                          inputMode="email"
                          aria-label="Email AE"
                          placeholder="Email AE (không bắt buộc)"
                          className={cn(inputCls, "py-2 text-[15px]")}
                          value={r.worker_email}
                          onChange={(e) => handleEmailChange(r, e.target.value)}
                          onBlur={() => {
                            if (r.worker_email.trim() || r.worker_phone.trim()) {
                              void checkRow(r.key, r.worker_email, r.worker_phone, form.job_date, form.end_date);
                            }
                          }}
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        <input
                          list="ej-role-options"
                          aria-label="Vai trò"
                          placeholder="Vai trò"
                          className={cn(inputCls, "py-2 text-[15px]")}
                          value={r.role}
                          onChange={(e) => updateRow(r.key, { role: e.target.value })}
                        />
                        <input
                          type="number"
                          min={1}
                          inputMode="numeric"
                          aria-label="Số lượng"
                          placeholder="SL"
                          className={cn(inputCls, "py-2 tabular-nums")}
                          value={r.quantity}
                          onChange={(e) => updateRow(r.key, { quantity: e.target.value })}
                        />
                        <input
                          type="number"
                          min={0}
                          step={1000}
                          inputMode="numeric"
                          aria-label="Đơn giá"
                          placeholder="Đơn giá"
                          className={cn(inputCls, "py-2 tabular-nums")}
                          value={r.unit_price}
                          onChange={(e) => updateRow(r.key, { unit_price: e.target.value })}
                        />
                        <div className="flex flex-col justify-center rounded-xl bg-stone-100 px-3 py-1.5 ring-1 ring-inset ring-stone-200">
                          <span className="text-[10px] font-semibold uppercase tracking-wide text-stone-400">
                            {qtyNum > 1 ? `${qtyNum} × ${formatMoney(parseMoney(r.unit_price))}` : "Thành tiền"}
                          </span>
                          <span className={cn("text-sm font-bold tabular-nums", r.id && declinedAssignmentIds.has(r.id) ? "text-stone-400 line-through" : "text-orange-700")}>
                            {formatMoney(rowWage(r))}
                          </span>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="inline-flex shrink-0 rounded-xl bg-stone-200/70 p-0.5">
                          {(["Chưa trả", "Đã trả"] as const).map((st) => (
                            <button
                              key={st}
                              type="button"
                              onClick={() => updateRow(r.key, { payment_status: st })}
                              className={cn(
                                "h-8 rounded-[10px] px-2.5 text-xs font-semibold transition",
                                r.payment_status === st
                                  ? st === "Đã trả"
                                    ? "bg-emerald-600 text-white shadow-sm"
                                    : "bg-white text-stone-800 shadow-sm"
                                  : "text-stone-500 hover:text-stone-800"
                              )}
                            >
                              {st}
                            </button>
                          ))}
                        </div>
                        <input
                          aria-label="Ghi chú phân công"
                          placeholder="Ghi chú phân công"
                          className={cn(inputCls, "h-9 min-w-[130px] flex-1 py-1.5 text-sm")}
                          value={r.notes}
                          onChange={(e) => updateRow(r.key, { notes: e.target.value })}
                        />
                        <button
                          type="button"
                          onClick={() => removeRow(r.key)}
                          aria-label="Xóa AE khỏi job"
                          title="Xóa AE khỏi job"
                          className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-stone-500 transition hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                      {r.checking ? (
                        <p className="flex items-center gap-1.5 text-xs font-medium text-stone-500">
                          <Spinner size={13} /> Đang kiểm tra lịch AE…
                        </p>
                      ) : r.availabilityError ? (
                        <p role="alert" className="rounded-xl bg-rose-50 px-2.5 py-2 text-xs leading-relaxed text-rose-800">
                          Không kiểm tra được lịch AE: {r.availabilityError}
                        </p>
                      ) : r.conflict === 0 ? (
                        <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                          <CheckCircle2 size={14} /> AE rảnh lịch trong ngày job.
                        </p>
                      ) : busy ? (
                        <p className="flex items-start gap-1.5 rounded-xl bg-amber-100/80 px-2.5 py-2 text-xs font-semibold leading-snug text-amber-900 ring-1 ring-inset ring-amber-200">
                          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                          <span>
                            AE bận trùng lịch trong khoảng thời gian này. Bạn vẫn có thể lưu nếu đã sắp xếp được với AE.
                          </span>
                        </p>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}

            <p className="text-[11px] leading-relaxed text-stone-500">
              Hệ thống ưu tiên kiểm tra theo số điện thoại chuẩn hóa, chỉ dùng email dự phòng — AE không thấy thông tin job khác.
              Chọn AE khớp danh bạ để tự điền vai trò và đơn giá theo bảng giá dịch vụ.
            </p>

            <datalist id="ej-role-options">
              {roleOptions.map((role) => (
                <option key={role} value={role} />
              ))}
            </datalist>
            <datalist id="ej-crew-names">
              {crew.map((c) => (
                <option key={c.id} value={c.full_name} />
              ))}
            </datalist>
          </div>
        </Section>
      </div>
    </Modal>
  );
}
