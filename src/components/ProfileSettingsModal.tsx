"use client";

import { useState } from "react";
import { Check, Phone } from "lucide-react";
import { useCrewData } from "./CrewDataProvider";
import { btnPrimary, btnSecondary, inputCls, labelCls, Modal, Spinner } from "./ui";
import { getSupabase } from "@/lib/supabase";
import { cn, errorMessage, normalizePhone } from "@/lib/utils";

export default function ProfileSettingsModal({
  onClose,
  toast,
}: {
  onClose: () => void;
  toast: (message: string, tone?: "ok" | "err") => void;
}) {
  const { profile, userId, userEmail, reload } = useCrewData();
  const [phone, setPhone] = useState(profile?.phone ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSave = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const normalized = normalizePhone(phone);
      const { data, error: updateError } = await getSupabase()
        .from("profiles")
        .update({ phone: phone.trim() || null, phone_normalized: normalized })
        .eq("id", userId)
        .select("id")
        .maybeSingle();
      if (updateError) throw new Error(`Không lưu được số điện thoại: ${updateError.message}`);
      if (!data) throw new Error("Không tìm thấy hồ sơ tài khoản để cập nhật.");
      await reload();
      toast("Đã cập nhật số điện thoại tài khoản.", "ok");
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Cài đặt tài khoản"
      subtitle={profile?.full_name || userEmail || "Cập nhật thông tin liên hệ"}
      onClose={onClose}
      maxWidth="sm:max-w-md"
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className={cn(btnSecondary, "h-10")}>Hủy</button>
          <button type="button" onClick={() => void handleSave()} disabled={busy} className={cn(btnPrimary, "h-10")}>
            {busy ? <Spinner size={15} /> : <Check size={15} />} Lưu
          </button>
        </div>
      }
    >
      <div>
        <label className={labelCls} htmlFor="profile-phone">Số điện thoại</label>
        <div className="relative">
          <Phone size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400" />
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
        <p className="mt-1.5 text-xs leading-relaxed text-stone-500">
          Dùng để tự liên kết job được giao khi email AE để trống. Có thể nhập đầu số 0 hoặc +84.
        </p>
        {error ? <p role="alert" className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p> : null}
      </div>
    </Modal>
  );
}
