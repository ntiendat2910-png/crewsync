"use client";

import { useState } from "react";
import { Check, ChevronDown, Copy, Download, LockKeyhole, MapPin, Phone, User, Wallet } from "lucide-react";
import { isProfilePhoneAvailable } from "@/lib/db";
import type { ScheduleVisibility } from "@/lib/types";
import { getSupabase } from "@/lib/supabase";
import {
  errorMessage,
  isProfilePhoneUniqueViolation,
  normalizePhone,
  PROFILE_PHONE_CONFLICT_MESSAGE,
  translateAuthError,
  cn,
  copyToClipboard,
} from "@/lib/utils";
import { btnPrimary, btnSecondary, inputCls, labelCls, Modal, Spinner } from "./ui";
import { useCrewData } from "./CrewDataProvider";
import { VIETNAM_BANKS, createVietQRImageUrl, normalizeVietnamBankCode } from "@/lib/vietqr";

const ROLE_SUGGESTIONS = ["Quay chính", "Chụp chính", "Quay phụ", "Chụp phụ", "Flycam", "Makeup", "Edit", "Livestream"];

const VISIBILITY_OPTIONS: Array<{ value: ScheduleVisibility; label: string; description: string }> = [
  {
    value: "contacts_only",
    label: "Chỉ AE có trong danh bạ của tôi",
    description: "Khuyên dùng — cần có thông tin liên hệ của nhau trong danh bạ.",
  },
  {
    value: "everyone",
    label: "Mọi tài khoản CrewSync biết SĐT",
    description: "Cho phép tài khoản khớp số điện thoại kiểm tra trạng thái rảnh/bận.",
  },
  {
    value: "private",
    label: "Tắt kiểm tra lịch",
    description: "Không chia sẻ trạng thái lịch với tài khoản khác.",
  },
];

export default function ProfileSettingsModal({
  onClose,
  toast,
}: {
  onClose: () => void;
  toast: (message: string, tone?: "ok" | "err") => void;
}) {
  const { profile, userId, userEmail, reload } = useCrewData();
  const [fullName, setFullName] = useState(profile?.full_name ?? "");
  const [phone, setPhone] = useState(profile?.phone ?? "");
  const [mainRole, setMainRole] = useState(profile?.main_role ?? "");
  const [workingArea, setWorkingArea] = useState(profile?.working_area ?? "");
  const [bankName, setBankName] = useState(
    normalizeVietnamBankCode(profile?.bank_name) ?? profile?.bank_name ?? ""
  );
  const [bankAccountNumber, setBankAccountNumber] = useState(profile?.bank_account_number ?? "");
  const [bankAccountName, setBankAccountName] = useState(profile?.bank_account_name ?? "");
  const [scheduleVisibility, setScheduleVisibility] = useState<ScheduleVisibility>(
    profile?.schedule_visibility ?? "contacts_only"
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const previewQrUrl = createVietQRImageUrl({
    bankName,
    accountNumber: bankAccountNumber,
    accountName: bankAccountName,
  });

  const handleSave = async () => {
    if (busy) return;
    const cleanName = fullName.trim();
    if (!cleanName) {
      setError("Vui lòng nhập họ và tên hiển thị.");
      return;
    }
    if (phone.trim() && !normalizePhone(phone)) {
      setError("Số điện thoại không hợp lệ. Hãy nhập số điện thoại gồm chữ số.");
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const normalized = normalizePhone(phone);
      if (normalized && !(await isProfilePhoneAvailable(getSupabase(), phone))) {
        throw new Error(PROFILE_PHONE_CONFLICT_MESSAGE);
      }

      const { data, error: updateError } = await getSupabase()
        .from("profiles")
        .update({
          full_name: cleanName,
          phone: phone.trim() || null,
          phone_normalized: normalized,
          main_role: mainRole.trim() || null,
          working_area: workingArea.trim() || null,
          bank_name: bankName.trim() || null,
          bank_account_number: bankAccountNumber.trim() || null,
          bank_account_name: bankAccountName.trim() || null,
          schedule_visibility: scheduleVisibility,
        })
        .eq("id", userId)
        .select("id")
        .maybeSingle();
      if (updateError) {
        if (isProfilePhoneUniqueViolation(updateError)) throw new Error(PROFILE_PHONE_CONFLICT_MESSAGE);
        throw new Error(`Không lưu được thông tin tài khoản: ${updateError.message}`);
      }
      if (!data) throw new Error("Không tìm thấy hồ sơ tài khoản để cập nhật.");
      await reload();
      toast("Đã cập nhật thông tin tài khoản.", "ok");
    } catch (e) {
      setError(isProfilePhoneUniqueViolation(e) ? PROFILE_PHONE_CONFLICT_MESSAGE : errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const handleChangePassword = async () => {
    if (passwordBusy) return;
    setPasswordError(null);
    if (newPassword.length < 6) {
      setPasswordError("Mật khẩu mới cần có ít nhất 6 ký tự.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("Mật khẩu xác nhận chưa khớp.");
      return;
    }

    setPasswordBusy(true);
    try {
      const { error: updateError } = await getSupabase().auth.updateUser({ password: newPassword });
      if (updateError) throw new Error(translateAuthError(updateError.message));
      setNewPassword("");
      setConfirmPassword("");
      toast("Đã đổi mật khẩu tài khoản.", "ok");
    } catch (e) {
      setPasswordError(errorMessage(e));
    } finally {
      setPasswordBusy(false);
    }
  };

  return (
    <Modal
      title="Cài đặt tài khoản"
      subtitle={profile?.full_name || userEmail || "Cập nhật hồ sơ và quyền riêng tư"}
      onClose={onClose}
      maxWidth="sm:max-w-xl"
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy || passwordBusy} className={cn(btnSecondary, "h-10")}>
            Đóng
          </button>
          <button type="button" onClick={() => void handleSave()} disabled={busy || passwordBusy} className={cn(btnPrimary, "h-10")}>
            {busy ? <Spinner size={15} /> : <Check size={15} />} Lưu thông tin
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <section className="rounded-2xl border border-stone-200 bg-white p-3.5 sm:p-4">
          <div className="mb-3 flex items-center gap-2">
            <User size={17} className="text-orange-600" />
            <h3 className="text-sm font-bold text-stone-900">1. Thông tin cơ bản</h3>
          </div>

          <div className="space-y-3">
            <div>
              <label className={labelCls} htmlFor="profile-full-name">Họ và tên hiển thị</label>
              <input
                id="profile-full-name"
                autoComplete="name"
                className={inputCls}
                value={fullName}
                onChange={(event) => setFullName(event.target.value)}
                placeholder="Nguyễn Văn A"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className={labelCls} htmlFor="profile-phone">Số điện thoại</label>
                <div className="relative">
                  <Phone size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400" />
                  <input
                    id="profile-phone"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    className={cn(inputCls, "pl-10")}
                    value={phone}
                    onChange={(event) => setPhone(event.target.value)}
                    placeholder="09xx xxx xxx"
                  />
                </div>
              </div>
              <div>
                <label className={labelCls} htmlFor="profile-email">Email tài khoản</label>
                <input
                  id="profile-email"
                  type="email"
                  className={cn(inputCls, "cursor-not-allowed bg-stone-100 text-stone-500")}
                  value={profile?.email ?? userEmail ?? ""}
                  disabled
                  readOnly
                />
              </div>
            </div>
            <p className="-mt-1 text-xs leading-relaxed text-stone-500">
              Email đăng nhập được giữ kín, không tự hiển thị sang tài khoản khác. SĐT có thể nhập đầu 0 hoặc +84.
            </p>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className={labelCls} htmlFor="profile-main-role">Vai trò chính</label>
                <input
                  id="profile-main-role"
                  list="profile-role-options"
                  className={inputCls}
                  value={mainRole}
                  onChange={(event) => setMainRole(event.target.value)}
                  placeholder="Ví dụ: Quay chính"
                />
                <datalist id="profile-role-options">
                  {ROLE_SUGGESTIONS.map((role) => <option key={role} value={role} />)}
                </datalist>
              </div>
              <div>
                <label className={labelCls} htmlFor="profile-working-area">
                  <span className="inline-flex items-center gap-1"><MapPin size={13} /> Khu vực hoạt động</span>
                </label>
                <input
                  id="profile-working-area"
                  className={inputCls}
                  value={workingArea}
                  onChange={(event) => setWorkingArea(event.target.value)}
                  placeholder="TP.HCM, Đồng Nai..."
                />
              </div>
            </div>

            <div className="border-t border-stone-100 pt-3">
              <p className="mb-2 flex items-center gap-1.5 text-xs font-bold text-stone-700">
                <Wallet size={14} className="text-orange-600" /> Thông tin nhận tiền công <span className="font-normal text-stone-400">(không bắt buộc)</span>
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className={labelCls} htmlFor="profile-bank-name">Ngân hàng</label>
                  <select
                    id="profile-bank-name"
                    className={inputCls}
                    value={bankName}
                    onChange={(event) => setBankName(event.target.value)}
                  >
                    <option value="">Chọn ngân hàng</option>
                    {bankName && !VIETNAM_BANKS.some((bank) => bank.code === bankName) ? (
                      <option value={bankName}>{bankName} (đang lưu)</option>
                    ) : null}
                    {VIETNAM_BANKS.map((bank) => (
                      <option key={bank.code} value={bank.code}>{bank.code} · {bank.shortName}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls} htmlFor="profile-bank-account-number">Số tài khoản</label>
                  <input
                    id="profile-bank-account-number"
                    autoComplete="off"
                    className={inputCls}
                    value={bankAccountNumber}
                    onChange={(event) => setBankAccountNumber(event.target.value)}
                    placeholder="Nhập số tài khoản"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className={labelCls} htmlFor="profile-bank-account-name">Tên chủ tài khoản</label>
                  <input
                    id="profile-bank-account-name"
                    autoComplete="off"
                    className={inputCls}
                    value={bankAccountName}
                    onChange={(event) => setBankAccountName(event.target.value)}
                    placeholder="Tên in trên tài khoản ngân hàng"
                  />
                </div>
              </div>
              {bankName && bankAccountNumber.trim() ? (
                <div className="mt-3 flex flex-col items-center gap-3 rounded-xl bg-stone-50 p-3 ring-1 ring-inset ring-stone-200 sm:flex-row sm:items-start">
                  <div
                    role="img"
                    aria-label="Xem trước mã QR VietQR cá nhân"
                    className="h-40 w-40 shrink-0 rounded-lg bg-white bg-contain bg-center bg-no-repeat ring-1 ring-stone-200"
                    style={previewQrUrl ? { backgroundImage: `url("${previewQrUrl}")` } : undefined}
                  />
                  <div className="min-w-0 flex-1 text-center sm:text-left">
                    <p className="text-sm font-bold text-stone-800">QR nhận tiền công cá nhân</p>
                    <p className="mt-1 text-xs leading-relaxed text-stone-500">
                      QR xem trước không điền sẵn số tiền. Kiểm tra đúng ngân hàng và STK trước khi lưu.
                    </p>
                    {previewQrUrl ? (
                      <div className="mt-2 flex flex-wrap justify-center gap-2 sm:justify-start">
                        <button
                          type="button"
                          onClick={async () => {
                            const copied = await copyToClipboard(bankAccountNumber.replace(/\D/g, ""));
                            toast(copied ? "Đã copy số tài khoản." : "Không copy được số tài khoản.", copied ? "ok" : "err");
                          }}
                          className={cn(btnSecondary, "h-9 px-3")}
                        >
                          <Copy size={14} /> Copy STK
                        </button>
                        <a
                          href={previewQrUrl}
                          download={`vietqr-${bankAccountNumber.replace(/\D/g, "")}.png`}
                          className={cn(btnSecondary, "h-9 px-3")}
                        >
                          <Download size={14} /> Tải ảnh QR
                        </a>
                      </div>
                    ) : (
                      <p className="mt-2 text-xs font-semibold text-amber-700">
                        Chọn ngân hàng trong danh sách để tạo mã QR.
                      </p>
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          </div>

          {error ? <p role="alert" className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p> : null}
        </section>

        <section className="rounded-2xl border border-stone-200 bg-white p-3.5 sm:p-4">
          <div className="mb-1 flex items-center gap-2">
            <MapPin size={17} className="text-orange-600" />
            <h3 className="text-sm font-bold text-stone-900">2. Quyền riêng tư lịch làm việc</h3>
          </div>
          <fieldset className="mt-2 space-y-2">
            <legend className="sr-only">Chọn quyền chia sẻ trạng thái lịch</legend>
            {VISIBILITY_OPTIONS.map((option) => (
              <label
                key={option.value}
                className={cn(
                  "flex cursor-pointer items-start gap-2.5 rounded-xl border p-2.5 transition",
                  scheduleVisibility === option.value
                    ? "border-orange-300 bg-orange-50/70"
                    : "border-stone-200 hover:border-stone-300"
                )}
              >
                <input
                  type="radio"
                  name="profile-schedule-visibility"
                  value={option.value}
                  checked={scheduleVisibility === option.value}
                  onChange={() => setScheduleVisibility(option.value)}
                  className="mt-0.5 accent-orange-600"
                />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-stone-800">{option.label}</span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-stone-500">{option.description}</span>
                </span>
              </label>
            ))}
          </fieldset>
        </section>

        <section className="rounded-2xl border border-stone-200 bg-white">
          <button
            type="button"
            aria-expanded={passwordOpen}
            onClick={() => setPasswordOpen((open) => !open)}
            className="flex w-full items-center justify-between gap-3 p-3.5 text-left sm:p-4"
          >
            <span className="flex items-center gap-2">
              <LockKeyhole size={17} className="text-orange-600" />
              <span className="text-sm font-bold text-stone-900">3. Đổi mật khẩu</span>
            </span>
            <ChevronDown size={17} className={cn("text-stone-500 transition-transform", passwordOpen && "rotate-180")} />
          </button>
          {passwordOpen ? (
            <div className="space-y-3 border-t border-stone-100 px-3.5 pb-3.5 pt-3 sm:px-4 sm:pb-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className={labelCls} htmlFor="profile-new-password">Mật khẩu mới</label>
                  <input
                    id="profile-new-password"
                    type="password"
                    autoComplete="new-password"
                    className={inputCls}
                    value={newPassword}
                    onChange={(event) => setNewPassword(event.target.value)}
                    placeholder="Tối thiểu 6 ký tự"
                  />
                </div>
                <div>
                  <label className={labelCls} htmlFor="profile-confirm-password">Xác nhận mật khẩu mới</label>
                  <input
                    id="profile-confirm-password"
                    type="password"
                    autoComplete="new-password"
                    className={inputCls}
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                    placeholder="Nhập lại mật khẩu mới"
                  />
                </div>
              </div>
              {passwordError ? <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{passwordError}</p> : null}
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => void handleChangePassword()}
                  disabled={passwordBusy || busy}
                  className={cn(btnSecondary, "h-10")}
                >
                  {passwordBusy ? <Spinner size={15} /> : <Check size={15} />}
                  {passwordBusy ? "Đang cập nhật..." : "Cập nhật mật khẩu"}
                </button>
              </div>
            </div>
          ) : null}
        </section>
      </div>
    </Modal>
  );
}
