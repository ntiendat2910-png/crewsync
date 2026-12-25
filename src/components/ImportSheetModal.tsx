"use client";

import { useState, type ChangeEvent } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  FileText,
  MapPin,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useCrewData } from "./CrewDataProvider";
import { Badge, btnPrimary, btnSecondary, inputCls, Modal, Spinner } from "./ui";
import { getSupabase } from "@/lib/supabase";
import { DbError } from "@/lib/errors";
import { notifyGoogleCalendarPush } from "@/lib/googleCalendarClient";
import { PAYMENT_UNPAID } from "@/lib/types";
import type { ImportJobDraft, ImportParseMethod, ImportParseResponse } from "@/lib/import-types";
import { cn, errorMessage, formatDateVN, formatMoney, parseMoneyFromText } from "@/lib/utils";

interface ImportSheetModalProps {
  onClose: () => void;
  toast: (message: string, tone?: "ok" | "err") => void;
}

interface ModalError {
  message: string;
  code?: string;
}

const MAX_FILE_BYTES = 2_000_000;
const MAX_TEXT_CHARS = 40_000;

const SAMPLE_PLACEHOLDER = `Ngày\tTên job\tĐịa điểm\tKhung giờ\tGói\tGiá\tCọc\tEkip\tGhi chú
27/12/2026\tCưới Minh Anh - Tuấn Kiệt\tTư gia Q7, TP.HCM\t07:00 - 17:00\tGC-02\t12.500.000\t3.000.000\tThợ chính: Minh; Makeup: Lan\tQuay tại nhà riêng

Hoặc dán các dòng copy trực tiếp từ Google Sheet (Ctrl+C / Cmd+C).`;

async function saveDraft(supabase: SupabaseClient, ownerId: string, d: ImportJobDraft): Promise<string> {
  const totalPrice = Number(d.total_price) > 0 ? Number(d.total_price) : parseMoneyFromText(d.title) ?? 0;
  const jobRow: Record<string, unknown> = {
    owner_id: ownerId,
    title: d.title || "Job import",
    job_date: d.job_date,
    end_date: d.end_date,
    time_range: d.time_range,
    area_code: d.area_code,
    package_code: d.package_code,
    location: d.location || null,
    maps_url: d.maps_url,
    total_price: totalPrice,
    deposit: d.deposit ?? 0,
    other_expenses: d.other_expenses ?? 0,
    notes: d.notes,
  };
  if (d.status) jobRow.status = d.status;

  const { data: jobData, error: jobErr } = await supabase.from("jobs").insert(jobRow).select("id").single();
  if (jobErr) {
    console.error(`[CrewSync Import] DB_JOBS_INSERT · ${jobErr.message}${jobErr.code ? ` · pg_code=${jobErr.code}` : ""}`);
    throw new DbError("DB_JOBS_INSERT", jobErr.message);
  }
  const jobId = String((jobData as { id?: unknown } | null)?.id ?? "");
  if (!jobId) throw new DbError("DB_JOBS_INSERT", "Không nhận được id job sau khi lưu.");

  if (d.assignments.length > 0) {
    const rows = d.assignments.map((a) => {
      const qty = a.quantity > 0 ? Math.round(a.quantity) : 1;
      const unit = Math.round(a.unit_price ?? 0);
      return {
        job_id: jobId,
        owner_id: ownerId,
        worker_id: null,
        worker_email: a.worker_email,
        worker_name: a.worker_name,
        role: a.role,
        quantity: qty,
        unit_price: unit,
        payment_status: PAYMENT_UNPAID,
        notes: a.notes,
      };
    });
    const { error: aErr } = await supabase.from("assignments").insert(rows);
    if (aErr) {
      console.error(
        `[CrewSync Import] DB_ASSIGNMENTS_INSERT · ${aErr.message}${aErr.code ? ` · pg_code=${aErr.code}` : ""}`
      );
      const { error: rbErr } = await supabase.from("jobs").delete().eq("id", jobId).eq("owner_id", ownerId);
      if (rbErr) console.error(`[CrewSync Import] DB_JOBS_DELETE (rollback) · ${rbErr.message}`);
      throw new DbError("DB_ASSIGNMENTS_INSERT", `${aErr.message} (job đã được hoàn tác)`);
    }
  }
  return jobId;
}

export default function ImportSheetModal({ onClose, toast }: ImportSheetModalProps) {
  const { userId, reload } = useCrewData();
  const [phase, setPhase] = useState<"input" | "preview">("input");
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<ModalError | null>(null);
  const [drafts, setDrafts] = useState<ImportJobDraft[]>([]);
  const [method, setMethod] = useState<ImportParseMethod | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);

  const handleFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setError({ message: "File quá lớn (tối đa 2MB). Hãy xuất gọn hơn hoặc chia nhỏ bảng.", code: "FILE_TOO_LARGE" });
      return;
    }
    try {
      const content = await file.text();
      setText(content.replace(/^\uFEFF/, ""));
      setFileName(file.name);
      setError(null);
      setPhase("input");
    } catch (err) {
      setError({ message: `Không đọc được file: ${errorMessage(err)}`, code: "FILE_READ_ERROR" });
    }
  };

  const handleParse = async () => {
    if (parsing || !text.trim()) return;
    setParsing(true);
    setError(null);
    setWarnings([]);
    try {
      const { data: sessionData } = await getSupabase().auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) {
        setError({ message: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.", code: "INVALID_TOKEN" });
        return;
      }
      const res = await fetch("/api/import/parse", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ text }),
      });
      const data = (await res.json().catch(() => null)) as
        | (Partial<ImportParseResponse> & { error?: string; code?: string })
        | null;
      if (!res.ok) {
        setError({ message: data?.error ?? `Máy chủ trả lỗi ${res.status}.`, code: data?.code });
        return;
      }
      setDrafts(Array.isArray(data?.jobs) ? data.jobs : []);
      setWarnings(Array.isArray(data?.warnings) ? data.warnings : []);
      setMethod(data?.method ?? "heuristic");
      setPhase("preview");
    } catch (err) {
      setError({ message: `Không gọi được máy chủ phân tích: ${errorMessage(err)}`, code: "NETWORK_ERROR" });
    } finally {
      setParsing(false);
    }
  };

  const removeDraft = (index: number) => {
    setDrafts((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSave = async () => {
    if (saving || drafts.length === 0) return;
    setSaving(true);
    setError(null);
    const supabase = getSupabase();
    let saved = 0;
    let failed: ImportJobDraft[] = [];
    const savedJobIds: string[] = [];

    for (let i = 0; i < drafts.length; i += 1) {
      const draft = drafts[i];
      try {
        const jobId = await saveDraft(supabase, userId, draft);
        savedJobIds.push(jobId);
        saved += 1;
      } catch (err) {
        failed = drafts.slice(i);
        setError({
          message: `Đã lưu ${saved}/${drafts.length} job. Lỗi ở "${draft.title || "(không tên)"}": ${errorMessage(err)}`,
          code: err instanceof DbError ? err.code : "SAVE_FAILED",
        });
        break;
      }
    }

    for (const jobId of savedJobIds) {
      notifyGoogleCalendarPush({ action: "push_job", job_id: jobId });
    }
    if (saved > 0) await reload();
    setSaving(false);

    if (failed.length === 0) {
      toast(`Đã lưu ${saved} job vào Supabase.`, "ok");
      onClose();
      return;
    }
    setDrafts(failed);
  };

  const totalAssignments = drafts.reduce((sum, d) => sum + d.assignments.length, 0);
  const totalWage = drafts.reduce(
    (sum, d) => sum + d.assignments.reduce((s, a) => s + Math.round((a.unit_price ?? 0) * Math.max(1, a.quantity)), 0),
    0
  );

  const footer =
    phase === "input" ? (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" onClick={onClose} disabled={parsing} className={cn(btnSecondary, "h-10")}>
          Hủy
        </button>
        <button
          type="button"
          onClick={() => void handleParse()}
          disabled={parsing || !text.trim()}
          className={cn(btnPrimary, "h-10 min-w-40")}
        >
          {parsing ? <Spinner size={15} /> : <Sparkles size={15} />}
          {parsing ? "Đang bóc tách…" : "Phân tích dữ liệu"}
        </button>
      </div>
    ) : (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => {
            setError(null);
            setPhase("input");
          }}
          disabled={saving}
          className={cn(btnSecondary, "h-10")}
        >
          Quay lại sửa dữ liệu
        </button>
        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={saving || drafts.length === 0}
          className={cn(btnPrimary, "h-10 min-w-44")}
        >
          {saving ? <Spinner size={15} /> : <CheckCircle2 size={15} />}
          {saving ? "Đang lưu…" : `Xác nhận lưu (${drafts.length} job)`}
        </button>
      </div>
    );

  return (
    <Modal
      title="Import Sheet / CSV"
      subtitle="Tải file CSV xuất từ Google Sheet hoặc dán trực tiếp các dòng đã copy — xem trước rồi lưu hàng loạt."
      onClose={onClose}
      footer={footer}
      maxWidth="sm:max-w-3xl"
    >
      {error ? (
        <div className="mb-3 flex items-start gap-2 rounded-2xl bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800 ring-1 ring-inset ring-rose-200">
          <AlertTriangle size={16} className="mt-0.5 shrink-0 text-rose-600" />
          <div className="min-w-0">
            <p className="break-words">{error.message}</p>
            {error.code ? <p className="mt-0.5 text-xs font-semibold text-rose-600">Mã lỗi: {error.code}</p> : null}
          </div>
        </div>
      ) : null}

      {phase === "input" ? (
        <div className="space-y-3.5">
          <div className="rounded-2xl bg-orange-50/70 px-3.5 py-3 text-sm leading-relaxed text-stone-700 ring-1 ring-inset ring-orange-100">
            <p className="font-semibold text-stone-900">Cách dùng nhanh</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[13px]">
              <li>Trong Google Sheet: <b>File → Tải xuống → CSV</b> rồi chọn file bên dưới, hoặc bôi đen vùng dữ liệu, nhấn <b>Ctrl+C</b> và dán vào ô bên dưới.</li>
              <li>Dòng đầu nên là tiêu đề cột: <i>Ngày, Tên job, Địa điểm, Khung giờ, Gói, Giá, Cọc, Chi phí khác, Ekip, Ghi chú, Trạng thái</i>. Có thể tách mỗi AE một dòng (cột <i>AE, Vai trò, Đơn giá</i>) — hệ thống sẽ tự gộp các dòng cùng job.</li>
              <li>Địa chỉ, gói cưới (GC-01…GC-04), giá và đơn giá công sẽ được tự điền theo bảng giá &amp; danh bạ AE của bạn khi nhận diện được; bạn vẫn xem lại được trước khi lưu.</li>
            </ul>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <label className={cn(btnSecondary, "h-10 cursor-pointer px-3.5")}>
              <FileSpreadsheet size={16} /> Chọn file CSV
              <input
                type="file"
                accept=".csv,.tsv,.txt,text/csv,text/plain"
                className="sr-only"
                onChange={(e) => void handleFile(e)}
                disabled={parsing}
              />
            </label>
            {fileName ? (
              <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-semibold text-emerald-700">
                <FileText size={14} className="shrink-0" />
                <span className="truncate">{fileName}</span>
              </span>
            ) : (
              <span className="text-xs text-stone-500">Hỗ trợ .csv, .tsv, .txt (UTF-8), tối đa 2MB</span>
            )}
          </div>

          <div>
            <label htmlFor="import-sheet-text" className="mb-1.5 block text-sm font-semibold text-stone-700">
              Hoặc dán dữ liệu từ Google Sheet
            </label>
            <textarea
              id="import-sheet-text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={SAMPLE_PLACEHOLDER}
              rows={11}
              spellCheck={false}
              disabled={parsing}
              className={cn(inputCls, "min-h-[220px] resize-y font-mono text-[13px] leading-relaxed")}
            />
            <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-stone-500">
              <span>
                {text.length.toLocaleString("vi-VN")} / {MAX_TEXT_CHARS.toLocaleString("vi-VN")} ký tự
              </span>
              {text ? (
                <button
                  type="button"
                  onClick={() => {
                    setText("");
                    setFileName(null);
                    setError(null);
                  }}
                  disabled={parsing}
                  className="font-semibold text-stone-500 underline-offset-2 hover:text-rose-600 hover:underline disabled:opacity-50"
                >
                  Xóa nội dung
                </button>
              ) : null}
            </div>
            {text.length > MAX_TEXT_CHARS ? (
              <p className="mt-1 text-xs font-semibold text-rose-600">
                Dữ liệu vượt {MAX_TEXT_CHARS.toLocaleString("vi-VN")} ký tự — hãy chia nhỏ bảng rồi import từng phần.
              </p>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="sky" icon={Sparkles}>
              {method === "gemini" ? "Bóc tách bằng Gemini" : "Bóc tách bằng bộ phân tích CSV"}
            </Badge>
            <span className="text-sm font-semibold text-stone-700">
              {drafts.length} job · {totalAssignments} phân công · công AE {formatMoney(totalWage)}
            </span>
          </div>

          {warnings.length > 0 ? (
            <ul className="space-y-1 rounded-2xl bg-amber-50 px-3.5 py-2.5 text-xs leading-snug text-amber-800 ring-1 ring-inset ring-amber-200">
              {warnings.map((w, i) => (
                <li key={i} className="flex items-start gap-1.5">
                  <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                  <span className="break-words">{w}</span>
                </li>
              ))}
            </ul>
          ) : null}

          {drafts.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-stone-300 bg-stone-50/60 px-4 py-8 text-center text-sm text-stone-600">
              Không có job nào để lưu. Bấm “Quay lại sửa dữ liệu” để kiểm tra lại các dòng đã dán.
            </div>
          ) : (
            <div className="space-y-2.5">
              {drafts.map((d, i) => {
                const endLabel = d.end_date && d.end_date !== d.job_date ? ` → ${formatDateVN(d.end_date)}` : "";
                const wage = d.assignments.reduce(
                  (s, a) => s + Math.round((a.unit_price ?? 0) * Math.max(1, a.quantity)),
                  0
                );
                return (
                  <article
                    key={`${d.job_date}-${d.title}-${i}`}
                    className="rounded-2xl bg-white p-3.5 ring-1 ring-stone-200"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="break-words text-sm font-bold text-stone-900">{d.title || "(Chưa đặt tên)"}</p>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-stone-600">
                          <span className="inline-flex items-center gap-1">
                            <CalendarDays size={13} className="shrink-0 text-orange-500" />
                            {formatDateVN(d.job_date)}
                            {endLabel}
                          </span>
                          {d.time_range ? (
                            <span className="inline-flex items-center gap-1">
                              <Clock size={13} className="shrink-0 text-orange-500" />
                              {d.time_range}
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-1 flex items-start gap-1 text-xs text-stone-600">
                          <MapPin size={13} className="mt-0.5 shrink-0 text-stone-400" />
                          <span className="break-words">{d.location || "Chưa có địa điểm"}</span>
                        </p>
                        {d.package_code || d.area_code || d.status ? (
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {d.package_code ? <Badge tone="orange">Gói {d.package_code}</Badge> : null}
                            {d.area_code ? <Badge tone="stone">Khu vực {d.area_code}</Badge> : null}
                            {d.status ? <Badge tone="sky">{d.status}</Badge> : null}
                          </div>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        onClick={() => removeDraft(i)}
                        disabled={saving}
                        title="Bỏ job này khỏi lần import"
                        aria-label={`Bỏ ${d.title || "job"}`}
                        className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-stone-400 transition hover:bg-rose-50 hover:text-rose-600 active:scale-95 disabled:opacity-50"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>

                    <div className="mt-2.5 grid grid-cols-3 gap-1.5 text-xs">
                      <div className="rounded-lg bg-stone-50 px-2 py-1.5 ring-1 ring-inset ring-stone-100">
                        <p className="text-[10px] text-stone-500">Giá job</p>
                        <p className="font-bold tabular-nums text-stone-900">
                          {d.total_price != null ? formatMoney(d.total_price) : "—"}
                        </p>
                      </div>
                      <div className="rounded-lg bg-stone-50 px-2 py-1.5 ring-1 ring-inset ring-stone-100">
                        <p className="text-[10px] text-stone-500">Đã cọc</p>
                        <p className="font-bold tabular-nums text-stone-800">
                          {d.deposit != null ? formatMoney(d.deposit) : "—"}
                        </p>
                      </div>
                      <div className="rounded-lg bg-stone-50 px-2 py-1.5 ring-1 ring-inset ring-stone-100">
                        <p className="text-[10px] text-stone-500">Công AE</p>
                        <p className="font-bold tabular-nums text-orange-700">{formatMoney(wage)}</p>
                      </div>
                    </div>

                    {d.assignments.length > 0 ? (
                      <ul className="mt-2 space-y-1">
                        {d.assignments.map((a, j) => {
                          const qty = Math.max(1, a.quantity);
                          return (
                            <li
                              key={j}
                              className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 rounded-lg bg-stone-50/80 px-2.5 py-1.5 text-xs ring-1 ring-inset ring-stone-100"
                            >
                              <span className="min-w-0">
                                <span className="font-semibold text-stone-900">{a.worker_name || "AE"}</span>
                                {a.role ? <span className="text-stone-500"> · {a.role}</span> : null}
                                {a.worker_email ? (
                                  <span className="block truncate text-[11px] text-stone-500">{a.worker_email}</span>
                                ) : null}
                                {a.warning ? (
                                  <span className="mt-0.5 block text-[11px] text-amber-700">{a.warning}</span>
                                ) : null}
                              </span>
                              <span className="shrink-0 font-semibold tabular-nums text-stone-900">
                                {qty > 1 ? `${qty} × ` : ""}
                                {formatMoney(a.unit_price ?? 0)}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    ) : (
                      <p className="mt-2 text-xs italic text-stone-400">Không có phân công AE.</p>
                    )}

                    {d.warnings.length > 0 ? (
                      <ul className="mt-2 space-y-1 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11px] leading-snug text-amber-800 ring-1 ring-inset ring-amber-100">
                        {d.warnings.map((w, k) => (
                          <li key={k} className="flex items-start gap-1">
                            <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                            <span className="break-words">{w}</span>
                          </li>
                        ))}
                      </ul>
                    ) : null}

                    {d.auto_filled.length > 0 ? (
                      <ul className="mt-1.5 space-y-0.5 text-[11px] leading-snug text-sky-700">
                        {d.auto_filled.map((w, k) => (
                          <li key={k}>• {w}</li>
                        ))}
                      </ul>
                    ) : null}

                    {d.notes ? <p className="mt-2 break-words text-xs text-stone-600">Ghi chú: {d.notes}</p> : null}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
