"use client";

import { useEffect, useState } from "react";
import { Check, Mail, Phone, Plus, StickyNote, Trash2, User, UserRound, X } from "lucide-react";
import { useCrewData } from "./CrewDataProvider";
import { btnDanger, btnPrimary, btnSecondary, btnSoft, inputCls, labelCls, Modal, Spinner } from "./ui";
import { addCrewRole, deleteCrewMember, deleteCrewRole, fetchCrewRoles, saveCrewMember } from "@/lib/db";
import { pushCrewMemberToGoogleSheet, removeCrewMemberFromGoogleSheet } from "@/lib/googleSheetsClient";
import { getSupabase } from "@/lib/supabase";
import type { CrewMember } from "@/lib/types";
import { cn, errorMessage, normalizePhone } from "@/lib/utils";
import { VIETNAM_BANKS, normalizeVietnamBankCode } from "@/lib/vietqr";

interface CrewModalProps {
  member: CrewMember | null;
  initialValues?: { fullName?: string; phone?: string; email?: string };
  onClose: () => void;
  toast: (message: string, tone?: "ok" | "err") => void;
}

export default function CrewModal({ member, initialValues, onClose, toast }: CrewModalProps) {
  const { userId, reload } = useCrewData();
  const [fullName, setFullName] = useState(member?.full_name ?? initialValues?.fullName ?? "");
  const [email, setEmail] = useState(member?.email ?? initialValues?.email ?? "");
  const [phone, setPhone] = useState(member?.phone ?? initialValues?.phone ?? "");
  const [bankName, setBankName] = useState(
    normalizeVietnamBankCode(member?.bank_name) ?? member?.bank_name ?? ""
  );
  const [bankAccountNumber, setBankAccountNumber] = useState(member?.bank_account_number ?? "");
  const [bankAccountName, setBankAccountName] = useState(member?.bank_account_name ?? "");
  const [mainRoles, setMainRoles] = useState<string[]>(member?.main_roles?.length ? member.main_roles : member?.main_role ? [member.main_role] : []);
  const [roleOptions, setRoleOptions] = useState<string[]>([]);
  const [addingRole, setAddingRole] = useState(false);
  const [newRole, setNewRole] = useState("");
  const [roleBusy, setRoleBusy] = useState(false);
  const [notes, setNotes] = useState(member?.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    let alive = true;
    void fetchCrewRoles(getSupabase(), userId)
      .then((roles) => {
        if (alive) setRoleOptions(roles);
      })
      .catch((e) => {
        if (alive) setError(errorMessage(e));
      });
    return () => {
      alive = false;
    };
  }, [userId]);

  const handleAddRole = async () => {
    const role = newRole.trim();
    if (!role || roleBusy) return;
    setRoleBusy(true);
    try {
      await addCrewRole(getSupabase(), userId, role);
      setRoleOptions((previous) => (previous.includes(role) ? previous : [...previous, role].sort((a, b) => a.localeCompare(b, "vi"))));
      setMainRoles((previous) => (previous.includes(role) ? previous : [...previous, role]));
      setNewRole("");
      setAddingRole(false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setRoleBusy(false);
    }
  };

  const handleDeleteRole = async (role: string) => {
    if (roleBusy) return;
    setRoleBusy(true);
    setError(null);
    try {
      await deleteCrewRole(getSupabase(), userId, role);
      setRoleOptions((previous) => previous.filter((item) => item !== role));
      setMainRoles((previous) => previous.filter((item) => item !== role));
      await reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setRoleBusy(false);
    }
  };

  const handleSave = async () => {
    if (busy) return;
    setError(null);
    const name = fullName.trim();
    if (!name) {
      setError("Vui lòng nhập họ tên AE.");
      return;
    }
    if (!normalizePhone(phone)) {
      setError("Vui lòng nhập số điện thoại AE hợp lệ.");
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    if (cleanEmail && !/^\S+@\S+\.\S+$/.test(cleanEmail)) {
      setError("Email AE không hợp lệ.");
      return;
    }
    setBusy(true);
    try {
      const savedId = await saveCrewMember(
        getSupabase(),
        userId,
        {
          full_name: name,
          email: cleanEmail || null,
          phone: phone.trim() || null,
          main_role: mainRoles[0] ?? null,
          main_roles: mainRoles,
          notes: notes.trim() || null,
          bank_name: bankName.trim() || null,
          bank_account_number: bankAccountNumber.trim() || null,
          bank_account_name: bankAccountName.trim() || null,
        },
        member?.id
      );
      const savedMember: CrewMember = {
        id: savedId,
        owner_id: userId,
        full_name: name,
        email: cleanEmail || null,
        phone: phone.trim(),
        phone_normalized: normalizePhone(phone),
        main_role: mainRoles[0] ?? null,
        main_roles: mainRoles,
        notes: notes.trim() || null,
        bank_name: bankName.trim() || null,
        bank_account_number: bankAccountNumber.trim() || null,
        bank_account_name: bankAccountName.trim() || null,
      };
      const warnings: string[] = [];
      try {
        await pushCrewMemberToGoogleSheet(savedMember);
      } catch (sheetError) {
        warnings.push(`Google Sheet chưa đồng bộ: ${errorMessage(sheetError)}`);
      }
      try {
        await reload();
      } catch (reloadError) {
        warnings.push(`Chưa tải lại được danh bạ CrewSync: ${errorMessage(reloadError)}`);
      }
      toast(
        `${member ? `Đã cập nhật ${name}` : `Đã thêm ${name} vào danh bạ AE`}.${warnings.length ? ` ${warnings.join(" ")}` : ""}`,
        warnings.length ? "err" : "ok"
      );
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!member || deleting) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteCrewMember(getSupabase(), member.id);
      const warnings: string[] = [];
      try {
        await removeCrewMemberFromGoogleSheet(member);
      } catch (sheetError) {
        warnings.push(`Google Sheet chưa đồng bộ: ${errorMessage(sheetError)}`);
      }
      try {
        await reload();
      } catch (reloadError) {
        warnings.push(`Chưa tải lại được danh bạ CrewSync: ${errorMessage(reloadError)}`);
      }
      toast(
        `Đã xóa ${member.full_name} khỏi danh bạ AE.${warnings.length ? ` ${warnings.join(" ")}` : ""}`,
        warnings.length ? "err" : "ok"
      );
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setConfirmDelete(false);
    } finally {
      setDeleting(false);
    }
  };

  const busyNow = busy || deleting;

  return (
    <Modal
      title={member ? "Sửa thông tin AE" : "Thêm AE vào danh bạ"}
      subtitle={member ? member.full_name : "Lưu liên hệ để gợi ý xếp ekip và kiểm tra trùng lịch nhanh hơn."}
      onClose={onClose}
      maxWidth="sm:max-w-lg"
      footer={
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className={cn("min-w-0 flex-1 text-xs font-medium leading-snug", error ? "text-rose-700" : "text-stone-500")}>
            {error ?? "Danh bạ AE chỉ hiển thị với tài khoản của bạn."}
          </p>
          <div className="flex shrink-0 gap-2">
            <button type="button" onClick={onClose} disabled={busyNow} className={cn(btnSecondary, "h-11 flex-1 sm:flex-none")}>
              Hủy
            </button>
            <button type="button" onClick={() => void handleSave()} disabled={busyNow} className={cn(btnPrimary, "h-11 flex-1 px-5 sm:flex-none")}>
              {busy ? <Spinner size={17} /> : <Check size={17} />}
              {busy ? "Đang lưu..." : member ? "Lưu thay đổi" : "Thêm AE"}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-3.5">
        <div>
          <label className={labelCls} htmlFor="cm-name">
            Họ và tên <span className="text-rose-600">*</span>
          </label>
          <div className="relative">
            <User size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400" />
            <input
              id="cm-name"
              className={cn(inputCls, "pl-10")}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Nguyễn Văn A"
              autoComplete="off"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className={labelCls} htmlFor="cm-phone">
              Số điện thoại <span className="text-rose-600">*</span>
            </label>
            <div className="relative">
              <Phone size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400" />
              <input
                id="cm-phone"
                type="tel"
                inputMode="tel"
                className={cn(inputCls, "pl-10")}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="09xx xxx xxx"
                autoComplete="off"
              />
            </div>
          </div>
          <div>
            <label className={labelCls} htmlFor="cm-role">
              Vai trò chính
            </label>
            <div className="space-y-2">
              <div className="flex flex-wrap gap-1.5">
                {roleOptions.map((role) => {
                  const selected = mainRoles.includes(role);
                  return (
                    <span key={role} className="inline-flex items-center rounded-full bg-stone-100 ring-1 ring-inset ring-stone-200">
                      <button
                        type="button"
                        onClick={() => setMainRoles((previous) => selected ? previous.filter((item) => item !== role) : [...previous, role])}
                        aria-pressed={selected}
                        className={cn(
                          "rounded-l-full px-2.5 py-1.5 text-xs font-semibold transition",
                          selected ? "bg-orange-100 text-orange-800" : "text-stone-600 hover:bg-stone-200"
                        )}
                      >
                        {role}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteRole(role)}
                        disabled={roleBusy}
                        aria-label={`Xóa vai trò ${role}`}
                        title={`Xóa vai trò ${role} khỏi danh sách của bạn`}
                        className="grid h-7 w-7 place-items-center rounded-r-full text-stone-400 transition hover:bg-rose-100 hover:text-rose-700 disabled:opacity-50"
                      >
                        <X size={13} />
                      </button>
                    </span>
                  );
                })}
              </div>
              {addingRole ? (
                <div className="flex gap-2">
                  <input
                    autoFocus
                    aria-label="Tên vai trò mới"
                    className={cn(inputCls, "h-10 min-w-0 flex-1 py-2 text-sm")}
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void handleAddRole();
                      }
                    }}
                    maxLength={80}
                    placeholder="Tên vai trò mới"
                  />
                  <button type="button" onClick={() => void handleAddRole()} disabled={roleBusy || !newRole.trim()} className={cn(btnSoft, "h-10")}>
                    {roleBusy ? <Spinner size={14} /> : <Check size={14} />} Lưu
                  </button>
                  <button type="button" onClick={() => { setAddingRole(false); setNewRole(""); }} className={cn(btnSecondary, "h-10 px-3")}>
                    Hủy
                  </button>
                </div>
              ) : (
                <button type="button" onClick={() => setAddingRole(true)} className="inline-flex h-8 items-center gap-1 rounded-full px-2 text-xs font-semibold text-orange-700 transition hover:bg-orange-50">
                  <Plus size={14} /> Thêm vai trò
                </button>
              )}
            </div>
          </div>
        </div>

        <div>
          <label className={labelCls} htmlFor="cm-email">
            Email
          </label>
          <div className="relative">
            <Mail size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400" />
            <input
              id="cm-email"
              type="email"
              inputMode="email"
              className={cn(inputCls, "pl-10")}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="ae@email.com"
              autoComplete="off"
            />
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-stone-500">
            Email không bắt buộc; có SĐT để liên kết job và kiểm tra trùng lịch.
          </p>
        </div>

        <div className="rounded-2xl border border-stone-200 bg-stone-50/70 p-3">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-bold text-stone-700">
            Thông tin nhận tiền công <span className="font-normal text-stone-400">(không bắt buộc)</span>
          </p>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <div>
              <label className={labelCls} htmlFor="cm-bank-name">Ngân hàng</label>
              <select
                id="cm-bank-name"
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
              <label className={labelCls} htmlFor="cm-bank-account-number">Số tài khoản</label>
              <input
                id="cm-bank-account-number"
                inputMode="numeric"
                autoComplete="off"
                className={inputCls}
                value={bankAccountNumber}
                onChange={(event) => setBankAccountNumber(event.target.value)}
                placeholder="Nhập số tài khoản"
              />
            </div>
            <div className="sm:col-span-2">
              <label className={labelCls} htmlFor="cm-bank-account-name">Tên chủ tài khoản</label>
              <input
                id="cm-bank-account-name"
                autoComplete="off"
                className={inputCls}
                value={bankAccountName}
                onChange={(event) => setBankAccountName(event.target.value)}
                placeholder="Tên in trên tài khoản ngân hàng"
              />
            </div>
          </div>
        </div>

        <div>
          <label className={labelCls} htmlFor="cm-notes">
            Ghi chú
          </label>
          <div className="relative">
            <StickyNote size={17} className="pointer-events-none absolute left-3.5 top-3.5 text-stone-400" />
            <textarea
              id="cm-notes"
              rows={2}
              className={cn(inputCls, "resize-none pl-10")}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Kinh nghiệm, khu vực nhận job, thế mạnh…"
            />
          </div>
        </div>

        {member ? (
          <div className="rounded-2xl bg-stone-50 p-3 ring-1 ring-inset ring-stone-200">
            {confirmDelete ? (
              <div className="space-y-2.5">
                <p className="text-sm font-semibold text-stone-800">
                  Xóa <span className="text-rose-700">{member.full_name}</span> khỏi danh bạ AE?
                </p>
                <p className="text-xs leading-relaxed text-stone-600">
                  Các job đã phân công cho AE vẫn được giữ nguyên trong “Job của tôi”. Thao tác này không thể hoàn tác.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => void handleDelete()} disabled={deleting} className={cn(btnDanger, "h-10")}>
                    {deleting ? <Spinner size={16} /> : <Trash2 size={15} />}
                    {deleting ? "Đang xóa..." : "Xác nhận xóa"}
                  </button>
                  <button type="button" onClick={() => setConfirmDelete(false)} disabled={deleting} className={cn(btnSecondary, "h-10")}>
                    Giữ lại
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-500">
                  <UserRound size={14} /> Xóa AE khỏi danh bạ nếu không còn hợp tác.
                </p>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  disabled={busyNow}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-rose-700 transition hover:bg-rose-50 active:scale-[0.98]"
                >
                  <Trash2 size={15} /> Xóa AE
                </button>
              </div>
            )}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
