"use client";

import { useEffect, useState } from "react";
import {
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  Link2,
  Plus,
  RefreshCw,
  RotateCcw,
  Unlink,
} from "lucide-react";
import { useCrewData } from "./CrewDataProvider";
import { Badge, Modal, Spinner, btnGhost, btnPrimary, btnSecondary, inputCls, labelCls } from "./ui";
import {
  connectGoogleCalendar,
  disconnectGoogleCalendar,
  getGoogleCalendarStatus,
  listGoogleCalendars,
  markGoogleAutoSyncDone,
  rescanGoogleCalendar,
  runGoogleCalendarSync,
  saveGoogleCalendarSettings,
  type GoogleCalendarEntry,
  type GoogleCalendarStatus,
  type GoogleSyncMode,
  type GoogleSyncResult,
} from "@/lib/googleCalendarClient";
import { cn, errorMessage } from "@/lib/utils";

interface GoogleCalendarModalProps {
  onClose: () => void;
  toast: (message: string, tone?: "ok" | "err") => void;
}

const DEFAULT_PREFIXES_TEXT = "[SN], [SG], [ĐN], [NT], [JOB]";

function parsePrefixesInput(text: string): string[] {
  const list = text
    .split(/[,\n]/)
    .map((p) => p.trim())
    .filter(Boolean);
  return list.length > 0 ? list : ["[SN]", "[SG]", "[ĐN]", "[NT]", "[JOB]"];
}

function formatSyncTime(value: string | null): string {
  if (!value) return "Chưa đồng bộ lần nào";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("vi-VN", { hour12: false });
}

export default function GoogleCalendarModal({ onClose, toast }: GoogleCalendarModalProps) {
  const { userId, reload } = useCrewData();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [status, setStatus] = useState<GoogleCalendarStatus | null>(null);
  const [calendars, setCalendars] = useState<GoogleCalendarEntry[]>([]);
  const [calendarsError, setCalendarsError] = useState<string | null>(null);
  const [selectedCalendarId, setSelectedCalendarId] = useState("");
  const [mode, setMode] = useState<GoogleSyncMode>("prefix_filter");
  const [prefixesText, setPrefixesText] = useState(DEFAULT_PREFIXES_TEXT);
  const [syncAssigned, setSyncAssigned] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [lastResult, setLastResult] = useState<GoogleSyncResult | null>(null);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      await Promise.resolve();
      if (cancelled) return;
      setLoading(true);
      setPageError(null);
      try {
        const st = await getGoogleCalendarStatus();
        if (cancelled) return;
        setStatus(st);
        setSelectedCalendarId(st.calendar_id ?? "");
        setMode(st.sync_mode ?? "prefix_filter");
        setPrefixesText((st.sync_prefixes ?? []).length ? st.sync_prefixes.join(", ") : DEFAULT_PREFIXES_TEXT);
        setSyncAssigned(st.sync_assigned_jobs !== false);
        if (st.connected) {
          try {
            const list = await listGoogleCalendars();
            if (cancelled) return;
            setCalendars(list);
            setCalendarsError(null);
            setSelectedCalendarId((prev) => prev || st.calendar_id || list[0]?.id || "");
          } catch (e) {
            if (cancelled) return;
            setCalendarsError(errorMessage(e));
          }
        }
      } catch (e) {
        if (!cancelled) setPageError(errorMessage(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, []);

  const applyStatus = (st: GoogleCalendarStatus) => {
    setStatus(st);
    setSelectedCalendarId(st.calendar_id ?? "");
    setMode(st.sync_mode ?? "prefix_filter");
    setPrefixesText((st.sync_prefixes ?? []).length ? st.sync_prefixes.join(", ") : DEFAULT_PREFIXES_TEXT);
    setSyncAssigned(st.sync_assigned_jobs !== false);
  };

  const refreshCalendars = async () => {
    try {
      const list = await listGoogleCalendars();
      setCalendars(list);
      setCalendarsError(null);
      return list;
    } catch (e) {
      setCalendarsError(errorMessage(e));
      return [];
    }
  };

  const refreshStatus = async () => {
    try {
      const st = await getGoogleCalendarStatus();
      setStatus(st);
      return st;
    } catch {
      return null;
    }
  };

  const handleConnect = async () => {
    if (busy) return;
    setPageError(null);
    setBusy("connect");
    try {
      const url = await connectGoogleCalendar();
      window.location.href = url;
    } catch (e) {
      setBusy(null);
      const msg = errorMessage(e);
      setPageError(msg);
      toast(msg, "err");
    }
  };

  const handleCreateDedicated = async () => {
    if (busy) return;
    setPageError(null);
    setBusy("dedicated");
    try {
      const res = await saveGoogleCalendarSettings({ action: "create_dedicated" });
      applyStatus(res.status);
      await refreshCalendars();
      if (res.warning) toast(`Đã tạo lịch riêng CrewSync Jobs. Lưu ý webhook: ${res.warning}`, "ok");
      else toast("Đã tạo lịch riêng “CrewSync Jobs” trên Google Lịch.", "ok");
    } catch (e) {
      const msg = errorMessage(e);
      setPageError(msg);
      toast(msg, "err");
    } finally {
      setBusy(null);
    }
  };

  const handleSaveSettings = async () => {
    if (busy) return;
    if (!selectedCalendarId) {
      toast("Hãy tạo lịch riêng CrewSync Jobs hoặc chọn một lịch Google trước.", "err");
      return;
    }
    setPageError(null);
    setBusy("save");
    try {
      const res = await saveGoogleCalendarSettings({
        action: "save",
        calendar_id: selectedCalendarId,
        sync_mode: mode,
        sync_prefixes: parsePrefixesInput(prefixesText),
        sync_assigned_jobs: syncAssigned,
      });
      applyStatus(res.status);
      await refreshCalendars();
      if (res.warning) toast(`Đã lưu cài đặt. Lưu ý webhook: ${res.warning}`, "ok");
      else toast("Đã lưu cài đặt đồng bộ Google Lịch.", "ok");
    } catch (e) {
      const msg = errorMessage(e);
      setPageError(msg);
      toast(msg, "err");
    } finally {
      setBusy(null);
    }
  };

  const handleSyncNow = async (fullSync = false) => {
    if (busy) return;
    setPageError(null);
    setBusy(fullSync ? "rescan" : "sync");
    try {
      const result = fullSync ? await rescanGoogleCalendar() : await runGoogleCalendarSync();
      setLastResult(result);
      if (userId) markGoogleAutoSyncDone(userId);
      const dbg = result.debug;
      const debugTail = dbg
        ? ` (Google đọc ${dbg.google_events} sự kiện · CrewSync đọc ${dbg.local_jobs} job${dbg.used_sync_token ? "" : " · quét toàn bộ"})`
        : "";
      const errorList = (result.errors ?? []).filter((e) => e && e !== result.error);
      if (result.error) {
        setPageError(result.error);
        toast(`${result.error}${debugTail}`, "err");
      } else if (!result.connected) {
        toast("Chưa kết nối Google Lịch.", "err");
      } else if (!result.calendar_selected) {
        toast("Chưa chọn lịch Google đích — hãy tạo lịch riêng hoặc chọn lịch.", "err");
      } else {
        const summary = `Đồng bộ xong: ${result.created} job mới, ${result.updated} cập nhật, ${result.cancelled} hủy, đẩy ${result.pushed_jobs ?? 0} job lên Google${debugTail}.`;
        toast(summary, errorList.length > 0 || (result.failed ?? 0) > 0 ? "err" : "ok");
        if (result.pulled > 0 || result.created > 0 || result.updated > 0 || result.cancelled > 0) {
          await reload();
        }
      }
      const st = await refreshStatus();
      if (st) {
        setSelectedCalendarId(st.calendar_id ?? "");
        setSyncAssigned(st.sync_assigned_jobs !== false);
      }
    } catch (e) {
      const msg = errorMessage(e);
      setPageError(msg);
      toast(msg, "err");
    } finally {
      setBusy(null);
    }
  };

  const handleDisconnect = async () => {
    if (busy) return;
    setPageError(null);
    setBusy("disconnect");
    try {
      await disconnectGoogleCalendar();
      setConfirmDisconnect(false);
      setCalendars([]);
      setSelectedCalendarId("");
      const st = await refreshStatus();
      if (st) applyStatus(st);
      toast("Đã ngắt kết nối Google Lịch. Sự kiện trên Google vẫn được giữ nguyên.", "ok");
    } catch (e) {
      const msg = errorMessage(e);
      setPageError(msg);
      toast(msg, "err");
    } finally {
      setBusy(null);
    }
  };

  const connected = status?.connected === true;
  const configured = status?.configured !== false;
  const hasCalendar = Boolean(status?.calendar_id);

  return (
    <Modal
      title="Google Lịch"
      subtitle="Đồng bộ 2 chiều lịch job giữa CrewSync và Google Lịch (đa tài khoản, OAuth 2.0)"
      onClose={onClose}
      maxWidth="sm:max-w-2xl"
    >
      <div className="space-y-4">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm font-semibold text-stone-600">
            <Spinner size={18} /> Đang tải trạng thái Google Lịch…
          </div>
        ) : pageError && !status ? (
          <div className="flex items-start gap-2 rounded-2xl bg-rose-50 px-4 py-3 text-sm text-rose-700 ring-1 ring-inset ring-rose-200">
            <AlertCircle size={18} className="mt-0.5 shrink-0" />
            <div className="min-w-0 break-words">{pageError}</div>
          </div>
        ) : (
          <>
            {status && status.configured === false ? (
              <div className="flex items-start gap-2 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-800 ring-1 ring-inset ring-amber-200">
                <AlertCircle size={18} className="mt-0.5 shrink-0" />
                <div>
                  <p className="font-semibold">Chưa cấu hình đủ biến môi trường trên server</p>
                  <p className="mt-1 leading-relaxed">
                    Cần thêm <code className="rounded bg-white/70 px-1">GOOGLE_CLIENT_ID</code>,{" "}
                    <code className="rounded bg-white/70 px-1">GOOGLE_CLIENT_SECRET</code>,{" "}
                    <code className="rounded bg-white/70 px-1">GOOGLE_REDIRECT_URI</code>,{" "}
                    <code className="rounded bg-white/70 px-1">GOOGLE_CALENDAR_WEBHOOK_SECRET</code>,{" "}
                    <code className="rounded bg-white/70 px-1">SUPABASE_SERVICE_ROLE_KEY</code> rồi khởi động lại.
                  </p>
                </div>
              </div>
            ) : null}

            {!connected ? (
              <div className="space-y-4">
                <div className="rounded-3xl border border-stone-200 bg-gradient-to-br from-white to-orange-50/60 p-5">
                  <div className="flex items-center gap-3">
                    <span className="grid h-11 w-11 place-items-center rounded-2xl bg-white text-orange-600 shadow-sm ring-1 ring-inset ring-orange-200">
                      <CalendarDays size={22} />
                    </span>
                    <div>
                      <h3 className="text-base font-bold text-stone-900">Kết nối Google Lịch của bạn</h3>
                      <p className="text-sm text-stone-600">Mỗi tài khoản CrewSync kết nối Google Lịch riêng của mình.</p>
                    </div>
                  </div>
                  <ul className="mt-4 space-y-1.5 text-sm leading-relaxed text-stone-700">
                    <li>• Job tạo/sửa/xóa trong CrewSync tự cập nhật sang Google Lịch.</li>
                    <li>• Sự kiện mới trên Google Lịch (đúng bộ lọc) tự thành job chờ bổ sung giá/AE.</li>
                    <li>• AE nhận Job đi phụ kèm tiền công của mình — không bao giờ có giá thu khách.</li>
                    <li>• Có thể ngắt kết nối bất cứ lúc nào; sự kiện trên Google được giữ nguyên.</li>
                  </ul>
                  <button
                    type="button"
                    className={cn(btnPrimary, "mt-5 w-full sm:w-auto")}
                    onClick={() => void handleConnect()}
                    disabled={busy !== null || !configured}
                  >
                    {busy === "connect" ? <Spinner size={16} /> : <Link2 size={16} />}
                    Kết nối Google Lịch
                  </button>
                  {pageError ? (
                    <div className="mt-3 flex items-start gap-2 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700 ring-1 ring-inset ring-rose-200">
                      <AlertCircle size={14} className="mt-0.5 shrink-0" />
                      <span className="min-w-0 break-words">{pageError}</span>
                    </div>
                  ) : null}
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <Badge tone="emerald" icon={CheckCircle2}>
                          Đã kết nối
                        </Badge>
                        {status?.google_email ? (
                          <span className="truncate text-sm font-semibold text-stone-800">{status.google_email}</span>
                        ) : null}
                      </div>
                      <p className="mt-2 text-xs leading-relaxed text-stone-600">
                        Lịch đích:{" "}
                        <span className="font-semibold text-stone-800">
                          {status?.calendar_name || status?.calendar_id || "Chưa chọn lịch"}
                        </span>
                        {" · "}Đồng bộ lần cuối: {formatSyncTime(status?.last_synced_at ?? null)}
                      </p>
                    </div>
                    {status?.channel_expiration ? (
                      <Badge tone="sky">Webhook đến {formatSyncTime(status.channel_expiration)}</Badge>
                    ) : null}
                  </div>
                  {status?.last_error ? (
                    <div className="mt-3 flex items-start gap-2 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700 ring-1 ring-inset ring-rose-200">
                      <AlertCircle size={14} className="mt-0.5 shrink-0" />
                      <span className="min-w-0 break-words">Lỗi gần nhất: {status.last_error}</span>
                    </div>
                  ) : null}
                </div>

                <div className="rounded-2xl border border-orange-200 bg-orange-50/60 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-stone-900">Tạo lịch riêng “CrewSync Jobs” (Khuyên dùng)</h3>
                      <p className="mt-1 text-xs leading-relaxed text-stone-600">
                        Tạo một lịch phụ riêng trong Google Lịch của bạn, chỉ chứa job CrewSync — an toàn nhất, không lẫn
                        lịch cá nhân và không kéo nhầm sự kiện khác.
                      </p>
                    </div>
                    <button
                      type="button"
                      className={cn(btnPrimary, "shrink-0")}
                      onClick={() => void handleCreateDedicated()}
                      disabled={busy !== null}
                    >
                      {busy === "dedicated" ? <Spinner size={16} /> : <Plus size={16} />}
                      Tạo lịch riêng CrewSync Jobs
                    </button>
                  </div>
                </div>

                <div className="rounded-2xl border border-stone-200 bg-white p-4">
                  <h3 className="text-sm font-bold text-stone-900">Hoặc chọn lịch Google có sẵn</h3>
                  <div className="mt-3">
                    <label className={labelCls} htmlFor="gcal-select">
                      Lịch đích
                    </label>
                    <select
                      id="gcal-select"
                      className={inputCls}
                      value={selectedCalendarId}
                      onChange={(e) => setSelectedCalendarId(e.target.value)}
                      disabled={busy !== null}
                    >
                      <option value="">— Chọn lịch Google —</option>
                      {calendars.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.summary}
                          {c.primary ? " (lịch chính)" : ""}
                        </option>
                      ))}
                      {selectedCalendarId && !calendars.some((c) => c.id === selectedCalendarId) ? (
                        <option value={selectedCalendarId}>
                          {status?.calendar_name || selectedCalendarId}
                        </option>
                      ) : null}
                    </select>
                    {calendarsError ? (
                      <p className="mt-1.5 text-xs text-rose-600">Không tải được danh sách lịch: {calendarsError}</p>
                    ) : null}
                  </div>

                  <div className="mt-4 space-y-2">
                    <span className={labelCls}>Chế độ đồng bộ</span>
                    <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-stone-200 px-3 py-2 text-sm hover:bg-stone-50">
                      <input
                        type="radio"
                        name="gcal-sync-mode"
                        className="mt-1 accent-orange-600"
                        checked={mode === "dedicated"}
                        onChange={() => setMode("dedicated")}
                        disabled={busy !== null}
                      />
                      <span>
                        <span className="font-semibold text-stone-800">Lịch riêng</span>
                        <span className="block text-xs text-stone-600">
                          Mọi sự kiện trong lịch đã chọn là job CrewSync. Chỉ dùng cho lịch riêng CrewSync Jobs.
                        </span>
                      </span>
                    </label>
                    <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-stone-200 px-3 py-2 text-sm hover:bg-stone-50">
                      <input
                        type="radio"
                        name="gcal-sync-mode"
                        className="mt-1 accent-orange-600"
                        checked={mode === "prefix_filter"}
                        onChange={() => setMode("prefix_filter")}
                        disabled={busy !== null}
                      />
                      <span>
                        <span className="font-semibold text-stone-800">Lọc theo tiền tố</span>
                        <span className="block text-xs text-stone-600">
                          Chỉ kéo sự kiện có tiêu đề bắt đầu bằng một trong các tiền tố bên dưới.
                        </span>
                      </span>
                    </label>
                    <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-stone-200 px-3 py-2 text-sm hover:bg-stone-50">
                      <input
                        type="radio"
                        name="gcal-sync-mode"
                        className="mt-1 accent-orange-600"
                        checked={mode === "all"}
                        onChange={() => setMode("all")}
                        disabled={busy !== null}
                      />
                      <span>
                        <span className="font-semibold text-stone-800">Toàn bộ</span>
                        <span className="block text-xs text-stone-600">
                          Kéo mọi sự kiện trong lịch thành job CrewSync (trừ sự kiện do CrewSync tạo).
                        </span>
                      </span>
                    </label>
                    {mode === "all" ? (
                      <div className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800 ring-1 ring-inset ring-amber-200">
                        <AlertCircle size={14} className="mt-0.5 shrink-0" />
                        <span>
                          Cảnh báo: chế độ “Toàn bộ” sẽ biến sự kiện cá nhân thành job chờ bổ sung giá/AE. Nên dùng
                          “Tạo lịch riêng CrewSync Jobs” thay thế.
                        </span>
                      </div>
                    ) : null}
                  </div>

                  {mode === "prefix_filter" ? (
                    <div className="mt-3">
                      <label className={labelCls} htmlFor="gcal-prefixes">
                        Tiền tố tiêu đề (cách nhau bằng dấu phẩy)
                      </label>
                      <input
                        id="gcal-prefixes"
                        className={inputCls}
                        value={prefixesText}
                        onChange={(e) => setPrefixesText(e.target.value)}
                        placeholder="[SN], [SG], [ĐN], [NT], [JOB]"
                        disabled={busy !== null}
                      />
                    </div>
                  ) : null}

                  <label className="mt-4 flex cursor-pointer items-start gap-2.5 rounded-xl bg-stone-50 px-3 py-2.5 ring-1 ring-inset ring-stone-200">
                    <input
                      type="checkbox"
                      className="mt-1 h-4 w-4 accent-orange-600"
                      checked={syncAssigned}
                      onChange={(e) => setSyncAssigned(e.target.checked)}
                      disabled={busy !== null}
                    />
                    <span>
                      <span className="block text-sm font-semibold text-stone-800">
                        Đồng bộ cả Job đi phụ sang Google Lịch của tôi
                      </span>
                      <span className="block text-xs leading-relaxed text-stone-600">
                        Nhận lịch các job bạn được phân công làm AE (chỉ vai trò, địa điểm, tiền công của bạn — không có
                        giá thu khách).
                      </span>
                    </span>
                  </label>

                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className={btnSecondary}
                      onClick={() => void handleSaveSettings()}
                      disabled={busy !== null || !selectedCalendarId}
                    >
                      {busy === "save" ? <Spinner size={16} /> : null}
                      Lưu cài đặt
                    </button>
                    <button
                      type="button"
                      className={btnSecondary}
                      onClick={() => void handleSyncNow(false)}
                      disabled={busy !== null || !hasCalendar}
                    >
                      {busy === "sync" ? <Spinner size={16} /> : <RefreshCw size={16} />}
                      Đồng bộ ngay
                    </button>
                    <button
                      type="button"
                      className={btnGhost}
                      onClick={() => void handleSyncNow(true)}
                      disabled={busy !== null || !hasCalendar}
                      title="Bỏ qua sync_token cũ và quét lại toàn bộ sự kiện từ 30 ngày trước tới 365 ngày sau"
                    >
                      {busy === "rescan" ? <Spinner size={16} /> : <RotateCcw size={16} />}
                      Quét lại toàn bộ
                    </button>
                    {!hasCalendar ? (
                      <span className="text-xs text-amber-700">
                        Chưa chọn lịch đích — hãy tạo lịch riêng hoặc chọn lịch ở trên rồi bấm Lưu cài đặt.
                      </span>
                    ) : null}
                  </div>

                  {lastResult ? (
                    <div className="mt-4 rounded-xl bg-stone-50 px-3 py-2.5 text-xs leading-relaxed text-stone-700 ring-1 ring-inset ring-stone-200">
                      <p className="font-semibold text-stone-800">Kết quả đồng bộ gần nhất</p>
                      <p className="mt-1">
                        Google đọc được <span className="font-semibold">{lastResult.debug?.google_events ?? 0}</span>{" "}
                        sự kiện ({lastResult.debug?.google_pages ?? 0} trang) · CrewSync đọc được{" "}
                        <span className="font-semibold">{lastResult.debug?.local_jobs ?? 0}</span> job và{" "}
                        <span className="font-semibold">{lastResult.debug?.local_assignments ?? 0}</span> phân công.
                      </p>
                      <p className="mt-1">
                        Kéo về {lastResult.pulled} · tạo mới {lastResult.created} · cập nhật {lastResult.updated} · hủy{" "}
                        {lastResult.cancelled} · bỏ qua {lastResult.skipped} · lỗi {lastResult.failed ?? 0} · đẩy lên
                        Google {lastResult.pushed_jobs ?? 0} job.
                      </p>
                      <p className="mt-1 text-stone-500">
                        Chế độ: {lastResult.debug?.sync_mode ?? "—"} ·{" "}
                        {lastResult.debug?.full_sync
                          ? "quét lại toàn bộ (bỏ qua sync_token)"
                          : lastResult.debug?.used_sync_token
                            ? "chỉ kéo biến động (sync_token)"
                            : "quét theo cửa sổ -30 → +365 ngày"}
                        {lastResult.debug?.sync_prefixes?.length
                          ? ` · tiền tố: ${lastResult.debug.sync_prefixes.join(", ")}`
                          : ""}
                      </p>
                      {(lastResult.errors ?? []).length > 0 ? (
                        <ul className="mt-2 space-y-1 text-rose-700">
                          {(lastResult.errors ?? []).slice(0, 6).map((err, i) => (
                            <li key={i} className="break-words">
                              • {err}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                {pageError ? (
                  <div className="flex items-start gap-2 rounded-2xl bg-rose-50 px-4 py-3 text-sm text-rose-700 ring-1 ring-inset ring-rose-200">
                    <AlertCircle size={18} className="mt-0.5 shrink-0" />
                    <div className="min-w-0 break-words">{pageError}</div>
                  </div>
                ) : null}

                <div className="border-t border-stone-200 pt-3">
                  {!confirmDisconnect ? (
                    <button
                      type="button"
                      className="inline-flex items-center gap-1.5 rounded-xl bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700 ring-1 ring-inset ring-rose-200 transition hover:bg-rose-100 disabled:opacity-60"
                      onClick={() => setConfirmDisconnect(true)}
                      disabled={busy !== null}
                    >
                      <Unlink size={15} /> Ngắt kết nối
                    </button>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-rose-50 px-3 py-2.5 ring-1 ring-inset ring-rose-200">
                      <p className="text-xs leading-relaxed text-rose-800">
                        Ngắt kết nối Google Lịch? Sự kiện đã đẩy lên Google sẽ <strong>không bị xóa</strong>, chỉ dừng
                        đồng bộ 2 chiều.
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          className={btnGhost}
                          onClick={() => setConfirmDisconnect(false)}
                          disabled={busy !== null}
                        >
                          Giữ kết nối
                        </button>
                        <button
                          type="button"
                          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-3 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-rose-700 disabled:opacity-60"
                          onClick={() => void handleDisconnect()}
                          disabled={busy !== null}
                        >
                          {busy === "disconnect" ? <Spinner size={15} /> : <Unlink size={15} />}
                          Ngắt kết nối
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                <p className="text-[11px] leading-relaxed text-stone-500">
                  Google Lịch là đồng bộ phụ: nếu Google tạm lỗi, job và phân công trong CrewSync vẫn được lưu bình
                  thường.
                </p>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
