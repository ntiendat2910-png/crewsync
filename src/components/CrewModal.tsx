"use client";

import { useEffect, useState } from "react";
import { Check, Mail, Phone, Plus, RefreshCw, StickyNote, Trash2, User, UserRound, X } from "lucide-react";
import { useCrewData } from "./CrewDataProvider";
import { Badge, btnDanger, btnPrimary, btnSecondary, btnSoft, inputCls, labelCls, Modal, Spinner } from "./ui";
import {
  addCrewRole,
  deleteCrewMember,
  deleteCrewRole,
  fetchCrewRoles,
  fetchLinkedProfileByPhone,
  saveCrewMember,
} from "@/lib/db";
import { pushCrewMemberToGoogleSheet, removeCrewMemberFromGoogleSheet } from "@/lib/googleSheetsClient";
import { getSupabase } from "@/lib/supabase";
import type { CrewMember } from "@/lib/types";
import { cn, errorMessage, normalizePhone } from "@/lib/utils";
import { normalizeVietnamBankCode, validateBankAccountNumber } from "@/lib/vietqr";
import BankAccountEditor from "./BankAccountEditor";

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
  const [workingArea, setWorkingArea] = useState(member?.working_area ?? "");
  const [bankName, setBankName] = useState(
    normalizeVietnamBankCode(member?.bank_name) ?? member?.bank_name ?? ""
  );
  const [bankAccountNumber, setBankAccountNumber] = useState(member?.bank_account_number ?? "");
  const [bankAccountName, setBankAccountName] = useState(member?.bank_account_name ?? "");
  const [linkedProfile, setLinkedProfile] = useState(member?.linked_profile ?? null);
  const [syncingProfile, setSyncingProfile] = useState(false);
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
  const normalizedPhone = normalizePhone(phone);
  const validCrewPhone = Boolean(normalizedPhone && /^0\d{9}$/.test(normalizedPhone));
  const currentLinkedProfile =
    validCrewPhone && linkedProfile?.phone_normalized === normalizedPhone ? linkedProfile : null;
  const linkedBankReady = Boolean(currentLinkedProfile?.bank_name && currentLinkedProfile.bank_account_number);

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

  useEffect(() => {
    if (!validCrewPhone || !normalizedPhone) return;
    let alive = true;
    const timer = window.setTimeout(() => {
      void fetchLinkedProfileByPhone(getSupabase(), normalizedPhone)
        .then((profile) => {
          if (!alive) return;
          setLinkedProfile(profile);
          if (!profile) return;
          setFullName((current) => current.trim() ? current : profile.full_name ?? current);
          if (profile.main_role) setMainRoles([profile.main_role]);
          if (profile.working_area) setWorkingArea(profile.working_area);
        })
        .catch((error) => {
          if (alive) setError(`Không kiểm tra được liên kết tài khoản JobSync: ${errorMessage(error)}`);
        });
    }, 350);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [normalizedPhone, validCrewPhone]);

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
    const enteredName = fullName.trim();
    const name = enteredName || (validCrewPhone ? `AE ${normalizedPhone}` : "");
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
    if (!linkedBankReady && bankAccountNumber.trim() && validateBankAccountNumber(bankAccountNumber)) {
      setError(validateBankAccountNumber(bankAccountNumber));
      return;
    }
    if (!linkedBankReady && bankAccountNumber.trim() && !normalizeVietnamBankCode(bankName)) {
      setError("Hãy chọn ngân hàng trong danh sách để lưu thông tin VietQR.");
      return;
    }
    setBusy(true);
    try {
      const supabase = getSupabase();
      const initialInput = {
        full_name: name,
        email: cleanEmail || null,
        phone: phone.trim() || null,
        main_role: mainRoles[0] ?? null,
        main_roles: mainRoles,
        working_area: workingArea.trim() || null,
        notes: notes.trim() || null,
        bank_name: normalizeVietnamBankCode(bankName),
        bank_account_number: bankAccountNumber.trim() || null,
        bank_account_name: bankAccountName.trim() || null,
      };
      const savedId = await saveCrewMember(
        supabase,
        userId,
        initialInput,
        member?.id
      );
      let savedInput = initialInput;
      let savedMember: CrewMember = {
        id: savedId,
        owner_id: userId,
        full_name: name,
        email: cleanEmail || null,
        phone: phone.trim(),
        phone_normalized: normalizePhone(phone),
        main_role: mainRoles[0] ?? null,
        main_roles: mainRoles,
        working_area: workingArea.trim() || null,
        notes: notes.trim() || null,
        bank_name: normalizeVietnamBankCode(bankName),
        bank_account_number: bankAccountNumber.trim() || null,
        bank_account_name: bankAccountName.trim() || null,
      };
      const warnings: string[] = [];
      if (!member && validCrewPhone && normalizedPhone) {
        try {
          const linked = await fetchLinkedProfileByPhone(supabase, normalizedPhone);
          if (linked) {
            setLinkedProfile(linked);
            const syncedRoles = mainRoles.length ? mainRoles : linked.main_role ? [linked.main_role] : [];
            savedInput = {
              ...initialInput,
              full_name: enteredName || linked.full_name || name,
              main_role: syncedRoles[0] ?? null,
              main_roles: syncedRoles,
              working_area: workingArea.trim() || linked.working_area,
              bank_name: linked.bank_name && linked.bank_account_number
                ? normalizeVietnamBankCode(linked.bank_name)
                : initialInput.bank_name,
              bank_account_number: linked.bank_account_number ?? initialInput.bank_account_number,
              bank_account_name: linked.bank_account_name ?? initialInput.bank_account_name,
            };
            await saveCrewMember(supabase, userId, savedInput, savedId);
            savedMember = {
              ...savedMember,
              full_name: savedInput.full_name,
              main_role: savedInput.main_role,
              main_roles: savedInput.main_roles,
              working_area: savedInput.working_area,
              bank_name: savedInput.bank_name,
              bank_account_number: savedInput.bank_account_number,
              bank_account_name: savedInput.bank_account_name,
              linked_profile: linked,
            };
          }
        } catch (syncError) {
          warnings.push(`Danh bạ đã lưu nhưng chưa kiểm tra được tài khoản liên kết: ${errorMessage(syncError)}`);
        }
      }
      try {
        await pushCrewMemberToGoogleSheet(savedMember);
      } catch (sheetError) {
        warnings.push(`Google Sheet chưa đồng bộ: ${errorMessage(sheetError)}`);
      }
      try {
        await reload();
      } catch (reloadError) {
        warnings.push(`Chưa tải lại được danh bạ: ${errorMessage(reloadError)}`);
      }
      toast(
        `${member ? `Đã cập nhật ${name}` : `Đã thêm ${savedMember.full_name} vào danh bạ Ekip`}${savedMember.linked_profile ? " và đồng bộ hồ sơ JobSync" : ""}.${warnings.length ? ` ${warnings.join(" ")}` : ""}`,
        warnings.length ? "err" : "ok"
      );
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const handleSyncLinkedProfile = async () => {
    if (!validCrewPhone || !normalizedPhone || syncingProfile) return;
    setSyncingProfile(true);
    setError(null);
    try {
      const latest = await fetchLinkedProfileByPhone(getSupabase(), normalizedPhone);
      if (!latest) {
        setLinkedProfile(null);
        setError("Không tìm thấy tài khoản JobSync được phép liên kết với số điện thoại này.");
        return;
      }
      setLinkedProfile(latest);
      const latestRole = latest.main_role?.trim() || "";
      const latestArea = latest.working_area?.trim() || "";
      const nextRoles = latestRole ? [latestRole] : mainRoles;
      setMainRoles(nextRoles);
      setWorkingArea(latestArea || workingArea);
      if (latest.bank_name && latest.bank_account_number) {
        setBankName(normalizeVietnamBankCode(latest.bank_name) ?? latest.bank_name);
        setBankAccountNumber(latest.bank_account_number);
        setBankAccountName(latest.bank_account_name ?? "");
      }
      if (member) {
        const input = {
          full_name: fullName.trim() || member.full_name,
          email: email.trim().toLowerCase() || null,
          phone: phone.trim() || null,
          main_role: nextRoles[0] ?? null,
          main_roles: nextRoles,
          working_area: latestArea || workingArea.trim() || null,
          notes: notes.trim() || null,
          bank_name: latest.bank_name && latest.bank_account_number
            ? normalizeVietnamBankCode(latest.bank_name)
            : normalizeVietnamBankCode(bankName),
          bank_account_number: latest.bank_account_number ?? (bankAccountNumber.trim() || null),
          bank_account_name: latest.bank_account_name ?? (bankAccountName.trim() || null),
        };
        await saveCrewMember(getSupabase(), userId, input, member.id);
        await reload();
      }
      toast("Đã cập nhật vai trò, khu vực và thông tin ngân hàng từ tài khoản JobSync.", "ok");
    } catch (error) {
      setError(`Không đồng bộ được hồ sơ JobSync: ${errorMessage(error)}`);
    } finally {
      setSyncingProfile(false);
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
        warnings.push(`Chưa tải lại được danh bạ: ${errorMessage(reloadError)}`);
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
          {validCrewPhone ? (
            <div className="mt-1.5">
              {currentLinkedProfile ? (
                <span className="inline-flex flex-wrap items-center gap-2">
                  <Badge tone="emerald">Đã liên kết số điện thoại • JobSync</Badge>
                  {member ? (
                    <button
                      type="button"
                      onClick={() => void handleSyncLinkedProfile()}
                      disabled={syncingProfile || busyNow}
                      className="inline-flex h-7 items-center gap-1 rounded-full bg-white px-2.5 text-[11px] font-bold text-emerald-800 ring-1 ring-inset ring-emerald-200 hover:bg-emerald-50 disabled:opacity-60"
                    >
                      {syncingProfile ? <Spinner size={12} /> : <RefreshCw size={12} />}
                      Cập nhật từ tài khoản
                    </button>
                  ) : null}
                </span>
              ) : member ? (
                <p className="text-[11px] text-stone-500">Chưa tìm thấy tài khoản JobSync được phép liên kết với số điện thoại này.</p>
              ) : (
                <p className="text-[11px] text-stone-500">Sau khi lưu vào Danh bạ, JobSync sẽ kiểm tra liên kết theo số điện thoại để đồng bộ hồ sơ an toàn.</p>
              )}
            </div>
          ) : null}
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
          <label className={labelCls} htmlFor="cm-working-area">Khu vực hoạt động</label>
          <input
            id="cm-working-area"
            className={inputCls}
            value={workingArea}
            onChange={(event) => setWorkingArea(event.target.value)}
            placeholder="TP.HCM, Đồng Nai..."
          />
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
          {currentLinkedProfile ? <Badge tone="emerald">Đã liên kết số điện thoại • JobSync</Badge> : null}
          {currentLinkedProfile && !linkedBankReady ? (
            <p className="mb-2 mt-2 text-xs leading-relaxed text-stone-600">
              Tài khoản đã liên kết nhưng chưa có STK; bạn có thể lưu thông tin dự phòng trong Danh bạ AE.
            </p>
          ) : null}
          <BankAccountEditor
            idPrefix="cm-bank"
            bankName={linkedBankReady ? currentLinkedProfile?.bank_name ?? "" : bankName}
            accountNumber={linkedBankReady ? currentLinkedProfile?.bank_account_number ?? "" : bankAccountNumber}
            accountName={linkedBankReady ? currentLinkedProfile?.bank_account_name ?? "" : bankAccountName}
            onBankNameChange={setBankName}
            onAccountNumberChange={setBankAccountNumber}
            onAccountNameChange={setBankAccountName}
            readOnly={linkedBankReady}
            syncNotice={linkedBankReady ? "Đang đồng bộ tự động từ tài khoản JobSync — bạn không cần nhập tay." : undefined}
          />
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
