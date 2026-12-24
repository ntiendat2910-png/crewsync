"use client";

import { useMemo, useState } from "react";
import { Check, Mail, Phone, StickyNote, Trash2, User, UserRound, Briefcase } from "lucide-react";
import { useCrewData } from "./CrewDataProvider";
import { btnDanger, btnPrimary, btnSecondary, inputCls, labelCls, Modal, Spinner } from "./ui";
import { deleteCrewMember, saveCrewMember } from "@/lib/db";
import { getSupabase } from "@/lib/supabase";
import type { CrewMember } from "@/lib/types";
import { cn, defaultRoles, errorMessage } from "@/lib/utils";

interface CrewModalProps {
  member: CrewMember | null;
  onClose: () => void;
  toast: (message: string, tone?: "ok" | "err") => void;
}

export default function CrewModal({ member, onClose, toast }: CrewModalProps) {
  const { userId, crew, reload } = useCrewData();
  const [fullName, setFullName] = useState(member?.full_name ?? "");
  const [email, setEmail] = useState(member?.email ?? "");
  const [phone, setPhone] = useState(member?.phone ?? "");
  const [mainRole, setMainRole] = useState(member?.main_role ?? "");
  const [notes, setNotes] = useState(member?.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const roleOptions = useMemo(() => {
    const set = new Set<string>(defaultRoles());
    for (const c of crew) if (c.main_role) set.add(c.main_role.trim());
    return Array.from(set);
  }, [crew]);

  const handleSave = async () => {
    if (busy) return;
    setError(null);
    const name = fullName.trim();
    if (!name) {
      setError("Vui lòng nhập họ tên AE.");
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    if (cleanEmail && !/^\S+@\S+\.\S+$/.test(cleanEmail)) {
      setError("Email AE không hợp lệ.");
      return;
    }
    setBusy(true);
    try {
      await saveCrewMember(
        getSupabase(),
        userId,
        {
          full_name: name,
          email: cleanEmail || null,
          phone: phone.trim() || null,
          main_role: mainRole.trim() || null,
          notes: notes.trim() || null,
        },
        member?.id
      );
      await reload();
      toast(member ? `Đã cập nhật thông tin ${name}.` : `Đã thêm ${name} vào danh bạ AE.`, "ok");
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
      await reload();
      toast(`Đã xóa ${member.full_name} khỏi danh bạ AE.`, "ok");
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
              Số điện thoại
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
            <div className="relative">
              <Briefcase size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400" />
              <input
                id="cm-role"
                list="cm-role-options"
                className={cn(inputCls, "pl-10")}
                value={mainRole}
                onChange={(e) => setMainRole(e.target.value)}
                placeholder="Thợ chính, Makeup…"
                autoComplete="off"
              />
              <datalist id="cm-role-options">
                {roleOptions.map((r) => (
                  <option key={r} value={r} />
                ))}
              </datalist>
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
            Email dùng để kiểm tra trùng lịch và để AE đăng nhập thấy job được giao trong mục “Job đi phụ”.
          </p>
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
