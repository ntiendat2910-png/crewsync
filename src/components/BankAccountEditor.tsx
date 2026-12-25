"use client";

import { useState } from "react";
import { CheckCircle2, Copy, Download, Search, UserRoundCheck } from "lucide-react";
import { cleanBankAccountNumber, createVietQRImageUrl, formatVietQRAccountName, getVietnamBank, validateBankAccountNumber } from "@/lib/vietqr";
import { cn, copyToClipboard, errorMessage } from "@/lib/utils";
import { getSupabase } from "@/lib/supabase";
import { btnSecondary, inputCls, labelCls, Spinner } from "./ui";
import BankCombobox from "./BankCombobox";

interface LookupStatus {
  tone: "ok" | "info" | "error";
  message: string;
}

export default function BankAccountEditor({
  idPrefix,
  bankName,
  accountNumber,
  accountName,
  onBankNameChange,
  onAccountNumberChange,
  onAccountNameChange,
  readOnly = false,
  syncNotice,
}: {
  idPrefix: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
  onBankNameChange: (value: string) => void;
  onAccountNumberChange: (value: string) => void;
  onAccountNameChange: (value: string) => void;
  readOnly?: boolean;
  syncNotice?: string;
}) {
  const [lookupStatus, setLookupStatus] = useState<LookupStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [copyNotice, setCopyNotice] = useState("");
  const bank = getVietnamBank(bankName);
  const cleanedAccountNumber = cleanBankAccountNumber(accountNumber);
  const accountError = validateBankAccountNumber(cleanedAccountNumber);
  const qrUrl = createVietQRImageUrl({ bankName, accountNumber: cleanedAccountNumber, accountName });
  const suggestedName = formatVietQRAccountName(accountName);

  const lookupAccount = async () => {
    if (checking) return;
    if (!bank) {
      setLookupStatus({ tone: "error", message: "Hãy chọn ngân hàng trước khi kiểm tra." });
      return;
    }
    if (accountError || !cleanedAccountNumber) {
      setLookupStatus({ tone: "error", message: accountError ?? "Vui lòng nhập số tài khoản." });
      return;
    }
    setChecking(true);
    setLookupStatus(null);
    try {
      const { data: sessionData, error: sessionError } = await getSupabase().auth.getSession();
      if (sessionError) throw new Error(sessionError.message);
      const accessToken = sessionData.session?.access_token;
      if (!accessToken) throw new Error("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.");

      const response = await fetch("/api/vietqr-lookup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ bankCode: bank.code, accountNumber: cleanedAccountNumber }),
      });
      const payload: unknown = await response.json();
      const result = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
      if (!response.ok) {
        const message = typeof result.error === "string" ? result.error : "Không kiểm tra được STK.";
        throw new Error(message);
      }

      const message = typeof result.message === "string" ? result.message : "Không nhận được kết quả kiểm tra STK.";
      if (result.configured === false || result.supported === false) {
        setLookupStatus({ tone: "info", message });
      } else if (result.valid === true && typeof result.accountName === "string" && result.accountName.trim()) {
        onAccountNameChange(result.accountName.trim());
        setLookupStatus({ tone: "ok", message: "STK hợp lệ — đã xác thực tên chủ tài khoản." });
      } else {
        setLookupStatus({ tone: "error", message });
      }
    } catch (error) {
      setLookupStatus({ tone: "error", message: errorMessage(error) });
    } finally {
      setChecking(false);
    }
  };

  const handleCopy = async () => {
    const copied = await copyToClipboard(cleanedAccountNumber);
    setCopyNotice(copied ? "Đã copy số tài khoản." : "Không copy được số tài khoản.");
    window.setTimeout(() => setCopyNotice(""), 2200);
  };

  const preview = qrUrl ? (
    <div className="flex flex-col items-center gap-3 rounded-xl bg-white p-3 ring-1 ring-inset ring-stone-200 sm:flex-row sm:items-start">
      <div
        role="img"
        aria-label="Mã QR VietQR nhận tiền công"
        className="vietqr-frame h-40 w-40 shrink-0 rounded-xl bg-contain bg-center bg-no-repeat p-2 ring-1 ring-stone-200"
        style={{ backgroundImage: `url("${qrUrl}")` }}
      />
      <div className="min-w-0 flex-1 text-center sm:text-left">
        <p className="text-sm font-bold text-stone-800">QR nhận tiền công</p>
        <p className="mt-1 text-xs leading-relaxed text-stone-500">
          {bank?.code} · {bank?.shortName}
          {accountName ? ` · ${accountName}` : ""}
        </p>
        <div className="mt-2 flex flex-wrap justify-center gap-2 sm:justify-start">
          <button type="button" onClick={() => void handleCopy()} className={btnSecondary}>
            <Copy size={14} /> Copy STK
          </button>
          <a
            href={qrUrl}
            download={`vietqr-${cleanedAccountNumber}.png`}
            className={btnSecondary}
          >
            <Download size={14} /> Tải ảnh QR
          </a>
        </div>
        {copyNotice ? <p aria-live="polite" className="mt-1 text-xs text-stone-500">{copyNotice}</p> : null}
      </div>
    </div>
  ) : null;

  return (
    <div className="space-y-3">
      {syncNotice ? (
        <p className="flex items-start gap-2 rounded-xl bg-emerald-50 px-3 py-2.5 text-xs font-semibold leading-relaxed text-emerald-800 ring-1 ring-inset ring-emerald-200">
          <UserRoundCheck size={15} className="mt-0.5 shrink-0" />
          <span>{syncNotice}</span>
        </p>
      ) : null}

      {readOnly ? (
        <div className="grid gap-2 rounded-xl bg-emerald-50/50 p-3 text-sm ring-1 ring-inset ring-emerald-100 sm:grid-cols-2">
          <p><span className="text-stone-500">Ngân hàng: </span><strong>{bank ? `${bank.code} · ${bank.shortName}` : bankName || "—"}</strong></p>
          <p className="break-all"><span className="text-stone-500">STK: </span><strong>{accountNumber || "—"}</strong></p>
          <p className="sm:col-span-2"><span className="text-stone-500">Chủ tài khoản: </span><strong>{accountName || "Chưa có tên"}</strong></p>
        </div>
      ) : (
        <>
          <div>
            <label className={labelCls} htmlFor={`${idPrefix}-bank-name`}>Ngân hàng</label>
            <BankCombobox id={`${idPrefix}-bank-name`} value={bankName} onChange={(value) => {
              setLookupStatus(null);
              onBankNameChange(value);
            }} />
          </div>

          <div>
            <label className={labelCls} htmlFor={`${idPrefix}-account-number`}>Số tài khoản</label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id={`${idPrefix}-account-number`}
                autoComplete="off"
                className={cn(inputCls, "min-w-0 flex-1")}
                value={accountNumber}
                onChange={(event) => {
                  setLookupStatus(null);
                  onAccountNumberChange(cleanBankAccountNumber(event.target.value));
                }}
                placeholder="Nhập STK hoặc nickname ngân hàng"
              />
              <button
                type="button"
                onClick={() => void lookupAccount()}
                disabled={checking || !bank || !cleanedAccountNumber || Boolean(accountError)}
                className={cn(btnSecondary, "h-11 shrink-0 px-3")}
              >
                {checking ? <Spinner size={14} /> : <Search size={14} />}
                Kiểm tra STK
              </button>
            </div>
            {accountError ? <p role="alert" className="mt-1 text-xs font-semibold text-rose-700">{accountError}</p> : null}
          </div>

          <div>
            <label className={labelCls} htmlFor={`${idPrefix}-account-name`}>Tên chủ tài khoản</label>
            <input
              id={`${idPrefix}-account-name`}
              autoComplete="off"
              className={inputCls}
              value={accountName}
              onChange={(event) => onAccountNameChange(event.target.value)}
              placeholder="Tên in trên tài khoản ngân hàng"
            />
            {suggestedName && suggestedName !== accountName ? (
              <p className="mt-1 flex flex-wrap items-center gap-1 text-xs text-stone-500">
                Gợi ý không dấu: <strong className="text-stone-700">{suggestedName}</strong>
                <button type="button" onClick={() => onAccountNameChange(suggestedName)} className="font-bold text-orange-700 hover:underline">
                  Dùng gợi ý
                </button>
              </p>
            ) : null}
          </div>
        </>
      )}

      {lookupStatus ? (
        <p
          role={lookupStatus.tone === "error" ? "alert" : "status"}
          className={cn(
            "flex items-start gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold leading-relaxed",
            lookupStatus.tone === "ok" ? "bg-emerald-50 text-emerald-800" :
              lookupStatus.tone === "info" ? "bg-sky-50 text-sky-800" : "bg-rose-50 text-rose-700"
          )}
        >
          {lookupStatus.tone === "ok" ? <CheckCircle2 size={14} className="mt-0.5 shrink-0" /> : null}
          {lookupStatus.message}
        </p>
      ) : null}

      {preview}
    </div>
  );
}
