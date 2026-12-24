"use client";

import { useState } from "react";
import { Database } from "lucide-react";
import { useCrewData } from "./CrewDataProvider";
import { seedInitialData } from "@/lib/db";
import { getSupabase } from "@/lib/supabase";
import { cn, errorMessage } from "@/lib/utils";
import { btnPrimary, Spinner } from "./ui";

interface SeedCardProps {
  compact?: boolean;
  toast: (message: string, tone?: "ok" | "err") => void;
}

export default function SeedCard({ compact = false, toast }: SeedCardProps) {
  const { reload } = useCrewData();
  const [busy, setBusy] = useState(false);

  const run = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await seedInitialData(getSupabase());
      await reload();
      toast("Đã nạp dữ liệu mẫu: job, bảng giá 4 gói cưới và danh bạ AE.", "ok");
    } catch (e) {
      toast(`Không nạp được dữ liệu mẫu: ${errorMessage(e)}`, "err");
    } finally {
      setBusy(false);
    }
  };

  if (compact) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-orange-300 bg-orange-50/60 px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-stone-800">Chưa có dữ liệu? Nạp dữ liệu mẫu</p>
          <p className="mt-0.5 text-xs leading-relaxed text-stone-600">
            Tạo sẵn job mẫu, bảng giá gói cưới GC-01 → GC-04 và danh bạ AE để thử nghiệm nhanh.
          </p>
        </div>
        <button type="button" onClick={run} disabled={busy} className={cn(btnPrimary, "h-10 shrink-0 px-3.5")}>
          {busy ? <Spinner size={16} /> : <Database size={16} />}
          {busy ? "Đang nạp..." : "Nạp dữ liệu mẫu"}
        </button>
      </div>
    );
  }

  return (
    <div className="rounded-3xl border border-dashed border-orange-300 bg-gradient-to-br from-orange-50/80 via-white to-amber-50/70 px-5 py-9 text-center">
      <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-orange-100 text-orange-700 ring-1 ring-inset ring-orange-200">
        <Database size={26} />
      </span>
      <h3 className="mt-4 text-lg font-bold text-stone-900">Tài khoản chưa có job nào</h3>
      <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-stone-600">
        Nạp dữ liệu mẫu để bắt đầu ngay: job quay chụp thực tế, bảng giá 4 gói cưới (GC-01 → GC-04) và danh bạ AE.
      </p>
      <button type="button" onClick={run} disabled={busy} className={cn(btnPrimary, "mt-5 h-11 px-5")}>
        {busy ? <Spinner size={17} /> : <Database size={17} />}
        {busy ? "Đang nạp dữ liệu..." : "Nạp dữ liệu mẫu"}
      </button>
      <p className="mt-3 text-xs text-stone-500">Chỉ cần bấm một lần — dữ liệu sẽ được tạo cho tài khoản của bạn.</p>
    </div>
  );
}
