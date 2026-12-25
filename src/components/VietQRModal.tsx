"use client";

import { useState } from "react";
import { CheckCircle2, Copy, Download, Landmark, Wallet } from "lucide-react";
import {
  cleanBankAccountNumber,
  createVietQRImageUrl,
  formatVietQRAddInfo,
  getVietnamBank,
} from "@/lib/vietqr";
import { copyToClipboard, errorMessage, formatMoney } from "@/lib/utils";
import type { CrewPaymentInfo } from "@/lib/types";
import { btnPrimary, btnSecondary, Modal, Spinner } from "./ui";

export default function VietQRModal({
  paymentInfo,
  amount,
  addInfo,
  onClose,
  onMarkPaid,
}: {
  paymentInfo: CrewPaymentInfo;
  amount?: number;
  addInfo?: string;
  onClose: () => void;
  onMarkPaid?: () => void | Promise<void>;
}) {
  const [copyMessage, setCopyMessage] = useState("");
  const [markingPaid, setMarkingPaid] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const bank = getVietnamBank(paymentInfo.bank_name);
  const safeAddInfo = formatVietQRAddInfo(addInfo);
  const imageUrl = createVietQRImageUrl({
    bankName: paymentInfo.bank_name ?? "",
    accountNumber: paymentInfo.bank_account_number ?? "",
    accountName: paymentInfo.bank_account_name,
    amount,
    addInfo: safeAddInfo,
  });
  const accountNumber = cleanBankAccountNumber(paymentInfo.bank_account_number);
  const fileName = `vietqr-${accountNumber || "payment"}.png`;

  const copyAccount = async () => {
    const copied = await copyToClipboard(accountNumber);
    setCopyMessage(copied ? "Đã copy số tài khoản." : "Không copy được số tài khoản.");
    window.setTimeout(() => setCopyMessage(""), 2200);
  };

  const handleMarkPaid = async () => {
    if (!onMarkPaid || markingPaid) return;
    setActionError(null);
    setMarkingPaid(true);
    try {
      await onMarkPaid();
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setMarkingPaid(false);
    }
  };

  return (
    <Modal
      title="QR chuyển khoản"
      subtitle="Kiểm tra thông tin người nhận trước khi thanh toán."
      onClose={onClose}
      maxWidth="sm:max-w-lg"
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} className={btnSecondary}>Đóng</button>
          {onMarkPaid ? (
            <button type="button" onClick={() => void handleMarkPaid()} disabled={markingPaid} className={btnPrimary}>
              {markingPaid ? <Spinner size={15} /> : <CheckCircle2 size={16} />}
              {markingPaid ? "Đang cập nhật..." : "Đã chuyển khoản (Đánh dấu đã trả)"}
            </button>
          ) : null}
        </div>
      }
    >
      <div className="space-y-4">
        <div className="vietqr-frame mx-auto w-fit rounded-xl bg-white p-3 shadow-sm ring-1 ring-stone-200">
          {imageUrl ? (
            <div
              role="img"
              aria-label="Mã QR chuyển khoản VietQR"
              className="h-64 w-64 max-w-[75vw] bg-contain bg-center bg-no-repeat"
              style={{ backgroundImage: `url("${imageUrl}")` }}
            />
          ) : (
            <div className="grid h-64 w-64 max-w-[75vw] place-items-center rounded-xl bg-stone-100 p-6 text-center text-sm text-rose-700">
              Chưa thể tạo QR. Hãy kiểm tra ngân hàng và số tài khoản.
            </div>
          )}
        </div>

        <div className="grid gap-2 rounded-2xl bg-stone-50 p-3 ring-1 ring-inset ring-stone-200">
          <p className="flex items-center gap-2 text-sm font-semibold text-stone-800">
            <Landmark size={16} className="shrink-0 text-orange-600" />
            <span>{bank ? `${bank.code} · ${bank.shortName}` : paymentInfo.bank_name || "Ngân hàng chưa xác định"}</span>
          </p>
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-stone-500">Số tài khoản</p>
              <p className="break-all font-bold tabular-nums text-stone-900">{paymentInfo.bank_account_number || "—"}</p>
            </div>
            <button type="button" onClick={() => void copyAccount()} className={btnSecondary}>
              <Copy size={14} /> Copy STK
            </button>
          </div>
          <p className="text-sm text-stone-700">
            <span className="text-stone-500">Chủ tài khoản: </span>
            <span className="font-semibold">{paymentInfo.bank_account_name || "Chưa có tên chủ tài khoản"}</span>
          </p>
          {typeof amount === "number" && amount > 0 ? (
            <p className="flex items-center gap-1.5 text-sm font-bold text-emerald-800">
              <Wallet size={15} /> Số tiền: {formatMoney(amount)}
            </p>
          ) : null}
          {safeAddInfo ? (
            <p className="break-words text-sm text-stone-700">
              <span className="text-stone-500">Nội dung chuyển khoản: </span>
              <span className="font-semibold">{safeAddInfo}</span>
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          {imageUrl ? (
            <a href={imageUrl} download={fileName} className={btnSecondary}>
              <Download size={15} /> Tải ảnh QR
            </a>
          ) : <span />}
          <p aria-live="polite" className="text-xs font-medium text-stone-500">{copyMessage}</p>
        </div>
        {actionError ? <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{actionError}</p> : null}
      </div>
    </Modal>
  );
}
