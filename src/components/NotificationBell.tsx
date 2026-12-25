"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, CheckCheck } from "lucide-react";
import {
  fetchNotificationTabCounts,
  fetchNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  type NotificationTabCounts,
} from "@/lib/db";
import { getSupabase } from "@/lib/supabase";
import type { AppNotification } from "@/lib/types";
import { cn, errorMessage } from "@/lib/utils";
import { Spinner } from "./ui";

interface NotificationBellProps {
  userId: string;
  refreshKey?: string;
  onUnreadCounts?: (counts: NotificationTabCounts) => void;
  onOpenNotification?: (item: AppNotification) => void;
  onOpenJob?: (jobId: string) => void;
}

function timeLabel(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function NotificationBell({
  userId,
  refreshKey,
  onUnreadCounts,
  onOpenNotification,
  onOpenJob,
}: NotificationBellProps) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<AppNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [tabCounts, setTabCounts] = useState<NotificationTabCounts>({ jobAssigned: 0, assignmentResponse: 0 });
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchNotifications(getSupabase(), userId);
      setItems(data.items);
      setUnread(data.unread);
      try {
        const counts = await fetchNotificationTabCounts(getSupabase(), userId);
        setTabCounts(counts);
        onUnreadCounts?.(counts);
      } catch (e) {
        console.error(`[CrewSync] Không tải được số thông báo theo tab: ${errorMessage(e)}`);
      }
    } catch (e) {
      // Bảng notifications có thể chưa được tạo (chưa chạy migration) — không được làm hỏng app.
      console.error(`[CrewSync] Không tải được thông báo: ${errorMessage(e)}`);
    } finally {
      setLoading(false);
    }
  }, [onUnreadCounts, userId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load, refreshKey]);

  useEffect(() => {
    const supabase = getSupabase();
    let timer: number | null = null;
    const schedule = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        void load();
      }, 350);
    };
    const channel = supabase
      .channel(`crewsync-notifications-${userId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "notifications", filter: `recipient_id=eq.${userId}` },
        schedule
      )
      .subscribe();
    const onFocus = () => schedule();
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") schedule();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") schedule();
    }, 30_000);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      void supabase.removeChannel(channel);
    };
  }, [userId, load]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const handleOpenItem = async (item: AppNotification) => {
    setOpen(false);
    if (!item.is_read) {
      setItems((prev) => prev.map((n) => (n.id === item.id ? { ...n, is_read: true } : n)));
      setUnread((n) => Math.max(0, n - 1));
      try {
        await markNotificationRead(getSupabase(), item.id);
        const nextCounts = {
          jobAssigned: Math.max(0, tabCounts.jobAssigned - (item.type === "job_assigned" || item.type === "assignment_received" ? 1 : 0)),
          assignmentResponse: Math.max(0, tabCounts.assignmentResponse - (item.type === "assignment_response" ? 1 : 0)),
        };
        setTabCounts(nextCounts);
        onUnreadCounts?.(nextCounts);
      } catch (e) {
        console.error(`[CrewSync] Không đánh dấu đã đọc được: ${errorMessage(e)}`);
      }
    }
    if (item.job_id && onOpenNotification) onOpenNotification(item);
    else if (item.job_id && onOpenJob) onOpenJob(item.job_id);
  };

  const handleMarkAll = async () => {
    if (busy || unread === 0) return;
    setBusy(true);
    try {
      await markAllNotificationsRead(getSupabase(), userId);
      setItems((prev) => prev.map((n) => ({ ...n, is_read: true })));
      setUnread(0);
      const nextCounts = { jobAssigned: 0, assignmentResponse: 0 };
      setTabCounts(nextCounts);
      onUnreadCounts?.(nextCounts);
    } catch (e) {
      console.error(`[CrewSync] Không đánh dấu đã đọc được: ${errorMessage(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={wrapRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          if (!open) void load();
        }}
        title="Thông báo"
        aria-label={unread > 0 ? `Thông báo (${unread} chưa đọc)` : "Thông báo"}
        className="relative grid h-11 w-11 place-items-center rounded-2xl bg-white text-stone-500 shadow-sm ring-1 ring-stone-200 transition hover:bg-stone-50 hover:text-orange-600 active:scale-95"
      >
        <Bell size={18} />
        {unread > 0 ? (
          <span className="absolute -right-1 -top-1 grid h-5 min-w-[20px] place-items-center rounded-full bg-rose-600 px-1 text-[11px] font-extrabold tabular-nums text-white shadow-sm">
            {unread > 99 ? "99+" : unread}
          </span>
        ) : null}
      </button>

      {open ? (
        <div className="absolute right-0 top-12 z-40 w-[min(22rem,calc(100vw-1.5rem))] overflow-hidden rounded-2xl bg-white shadow-xl ring-1 ring-stone-200">
          <div className="flex items-center justify-between gap-2 border-b border-stone-200 px-3.5 py-2.5">
            <p className="text-sm font-bold text-stone-900">Thông báo</p>
            <button
              type="button"
              onClick={() => void handleMarkAll()}
              disabled={busy || unread === 0}
              className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-bold text-orange-700 transition hover:bg-orange-50 disabled:opacity-50"
            >
              {busy ? <Spinner size={12} /> : <CheckCheck size={13} />} Đánh dấu đã đọc
            </button>
          </div>

          <div className="thin-scrollbar max-h-[60dvh] overflow-y-auto">
            {loading && items.length === 0 ? (
              <p className="flex items-center justify-center gap-2 px-4 py-8 text-sm text-stone-500">
                <Spinner size={15} /> Đang tải thông báo…
              </p>
            ) : items.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-stone-500">Chưa có thông báo nào.</p>
            ) : (
              <ul className="divide-y divide-stone-100">
                {items.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => void handleOpenItem(item)}
                      className={cn(
                        "block w-full px-3.5 py-3 text-left transition hover:bg-stone-50",
                        item.is_read ? "" : "bg-orange-50/60"
                      )}
                    >
                      <div className="flex items-start gap-2">
                        {!item.is_read ? (
                          <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-orange-500" aria-hidden />
                        ) : null}
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-stone-900">{item.title}</p>
                          {item.body ? <p className="mt-0.5 break-words text-xs leading-relaxed text-stone-600">{item.body}</p> : null}
                          <p className="mt-1 text-[11px] font-medium text-stone-400">{timeLabel(item.created_at)}</p>
                        </div>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
