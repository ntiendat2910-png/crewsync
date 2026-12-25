"use client";

import { useCallback, useEffect, useState } from "react";
import { ExternalLink, FileSpreadsheet, Link2, Plus, RefreshCw, Save, ShieldAlert } from "lucide-react";
import { btnPrimary, btnSecondary, inputCls, Spinner } from "./ui";
import {
  connectGoogleCalendar,
  getGoogleCalendarStatus,
  type GoogleCalendarStatus,
} from "@/lib/googleCalendarClient";
import {
  createGoogleCrewSheet,
  saveGoogleSheet,
  syncGoogleSheetNow,
} from "@/lib/googleSheetsClient";
import { cn, errorMessage } from "@/lib/utils";

export default function CrewGoogleSheetPanel({
  onSynced,
  toast,
}: {
  onSynced: () => Promise<void>;
  toast: (message: string, tone?: "ok" | "err") => void;
}) {
  const [status, setStatus] = useState<GoogleCalendarStatus | null>(null);
  const [spreadsheetId, setSpreadsheetId] = useState("");
  const [tabName, setTabName] = useState("Sheet1");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<"connect" | "save" | "create" | "sync" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const applyStatus = useCallback((next: GoogleCalendarStatus) => {
    setStatus(next);
    setSpreadsheetId(next.sheet_id ?? "");
    setTabName(next.sheet_tab_name ?? "Sheet1");
    setError(null);
  }, []);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const next = await getGoogleCalendarStatus();
      applyStatus(next);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [applyStatus]);

  useEffect(() => {
    let active = true;
    void getGoogleCalendarStatus()
      .then((next) => {
        if (active) applyStatus(next);
      })
      .catch((e) => {
        if (active) setError(errorMessage(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [applyStatus]);

  const connectGoogle = async () => {
    if (busy) return;
    setBusy("connect");
    setError(null);
    try {
      const url = await connectGoogleCalendar();
      window.location.assign(url);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(null);
    }
  };

  const saveConfig = async () => {
    if (busy) return;
    setBusy("save");
    setError(null);
    try {
      await saveGoogleSheet(spreadsheetId, tabName);
      await loadStatus();
      toast("Đã lưu kết nối Google Sheet.", "ok");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const createSheet = async () => {
    if (busy) return;
    setBusy("create");
    setError(null);
    try {
      const sheet = await createGoogleCrewSheet();
      setSpreadsheetId(sheet.spreadsheetId);
      setTabName(sheet.tabName);
      await loadStatus();
      toast("Đã tạo Google Sheet danh bạ AE và đồng bộ danh sách hiện có.", "ok");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const syncNow = async () => {
    if (busy) return;
    setBusy("sync");
    setError(null);
    try {
      const result = await syncGoogleSheetNow();
      await onSynced();
      toast(
        `Đồng bộ Sheet xong: thêm ${result.created}, cập nhật ${result.updated}, xóa ${result.deleted} AE${result.skipped ? `; bỏ qua ${result.skipped} dòng thiếu tên/SĐT hoặc trùng SĐT` : ""}.`,
        result.skipped ? "err" : "ok"
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const sheetsScopeGranted = Boolean(status?.connected && status.has_sheets_scope);
  const configured = Boolean(status?.sheet_id && status.sheet_tab_name);
  const sheetUrl = status?.sheet_id ? `https://docs.google.com/spreadsheets/d/${status.sheet_id}/edit` : null;

  return (
    <section className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-stone-200 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-stone-900">
            <FileSpreadsheet size={17} className="text-emerald-700" /> Kết nối Google Sheet
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-stone-500">
            Đồng bộ danh bạ Ekip hai chiều; có thể nhập thông tin bằng số điện thoại.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadStatus()}
          disabled={loading || Boolean(busy)}
          aria-label="Tải lại trạng thái Google Sheet"
          className="grid h-9 w-9 place-items-center rounded-xl text-stone-500 transition hover:bg-stone-100"
        >
          <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
        </button>
      </div>

      {loading && !status ? (
        <p className="mt-3 flex items-center gap-2 text-sm text-stone-500"><Spinner size={15} /> Đang kiểm tra kết nối Google…</p>
      ) : !status?.connected ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-amber-50 p-3 ring-1 ring-inset ring-amber-200">
          <p className="text-sm leading-relaxed text-amber-900">Cần kết nối Google trước khi dùng Google Sheet.</p>
          <button type="button" onClick={() => void connectGoogle()} disabled={Boolean(busy)} className={cn(btnPrimary, "h-10")}>
            {busy === "connect" ? <Spinner size={15} /> : <Link2 size={15} />} Kết nối Google
          </button>
        </div>
      ) : !sheetsScopeGranted ? (
        <div className="mt-3 flex flex-col gap-3 rounded-2xl bg-amber-50 p-3 ring-1 ring-inset ring-amber-200 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-start gap-2 text-sm leading-relaxed text-amber-900">
            <ShieldAlert size={17} className="mt-0.5 shrink-0" />
            Google Calendar đã kết nối, nhưng chưa có quyền Google Sheets. Kết nối lại để cấp thêm quyền; lịch hiện có được giữ nguyên.
          </p>
          <button type="button" onClick={() => void connectGoogle()} disabled={Boolean(busy)} className={cn(btnPrimary, "h-10 shrink-0")}>
            {busy === "connect" ? <Spinner size={15} /> : <Link2 size={15} />} Kết nối lại Google để cấp quyền Sheets
          </button>
        </div>
      ) : (
        <>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_12rem]">
            <input
              aria-label="Link hoặc ID Google Sheet"
              className={inputCls}
              value={spreadsheetId}
              onChange={(event) => setSpreadsheetId(event.target.value)}
              placeholder="Dán link hoặc ID Google Sheet"
              disabled={Boolean(busy)}
            />
            <input
              aria-label="Tên tab trong Google Sheet"
              className={inputCls}
              value={tabName}
              onChange={(event) => setTabName(event.target.value)}
              placeholder="Tên tab (mặc định Sheet1)"
              disabled={Boolean(busy)}
            />
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={() => void saveConfig()} disabled={Boolean(busy) || !spreadsheetId.trim()} className={cn(btnSecondary, "h-10")}>
              {busy === "save" ? <Spinner size={15} /> : <Save size={15} />} Lưu kết nối Sheet
            </button>
            <button type="button" onClick={() => void createSheet()} disabled={Boolean(busy)} className={cn(btnSecondary, "h-10")}>
              {busy === "create" ? <Spinner size={15} /> : <Plus size={15} />} Tạo Sheet nhân sự mẫu tự động
            </button>
            <button type="button" onClick={() => void syncNow()} disabled={Boolean(busy) || !configured} className={cn(btnPrimary, "h-10")}>
              {busy === "sync" ? <Spinner size={15} /> : <RefreshCw size={15} />} Đồng bộ Sheet ngay
            </button>
            {sheetUrl ? (
              <a href={sheetUrl} target="_blank" rel="noopener noreferrer" className={cn(btnSecondary, "h-10")}>
                <ExternalLink size={15} /> Mở Sheet
              </a>
            ) : null}
          </div>
          {configured ? <p className="mt-2 text-xs text-emerald-700">Đã kết nối tab “{status?.sheet_tab_name}”.</p> : null}
        </>
      )}

      {error ? <p role="alert" className="mt-3 rounded-xl bg-rose-50 px-3 py-2.5 text-sm leading-relaxed text-rose-800">{error}</p> : null}
    </section>
  );
}
