"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { loadSnapshot } from "@/lib/db";
import { maybeAutoSyncGoogleCalendar } from "@/lib/googleCalendarClient";
import { getSupabase } from "@/lib/supabase";
import type { CrewMember, JobWithAssignments, PriceItem, Profile } from "@/lib/types";
import { errorMessage } from "@/lib/utils";

interface CrewDataValue {
  userId: string;
  userEmail: string | null;
  profile: Profile | null;
  jobs: JobWithAssignments[];
  crew: CrewMember[];
  prices: PriceItem[];
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
}

const CrewDataContext = createContext<CrewDataValue | null>(null);

export function useCrewData(): CrewDataValue {
  const ctx = useContext(CrewDataContext);
  if (!ctx) throw new Error("useCrewData phải được dùng bên trong CrewDataProvider");
  return ctx;
}

interface State {
  profile: Profile | null;
  jobs: JobWithAssignments[];
  crew: CrewMember[];
  prices: PriceItem[];
  loading: boolean;
  error: string | null;
}

const INITIAL_STATE: State = { profile: null, jobs: [], crew: [], prices: [], loading: true, error: null };

export default function CrewDataProvider({ session, children }: { session: Session; children: ReactNode }) {
  const userId = session.user.id;
  const userEmail = session.user.email ?? null;
  const meta = session.user.user_metadata as Record<string, unknown> | undefined;
  const metaFullName = typeof meta?.full_name === "string" ? meta.full_name : "";
  const metaPhone = typeof meta?.phone === "string" ? meta.phone : "";

  const [state, setState] = useState<State>(INITIAL_STATE);
  const requestRef = useRef(0);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const snapshot = await loadSnapshot(getSupabase(), userId, userEmail, metaFullName, metaPhone);
        if (active) setState({ ...snapshot, loading: false, error: null });
      } catch (e) {
        if (active) setState((prev) => ({ ...prev, loading: false, error: errorMessage(e) }));
      }
    })();
    return () => {
      active = false;
    };
  }, [userId, userEmail, metaFullName, metaPhone]);

  const reload = useCallback(async () => {
    requestRef.current += 1;
    const requestId = requestRef.current;
    try {
      const snapshot = await loadSnapshot(getSupabase(), userId, userEmail, metaFullName, metaPhone);
      if (requestRef.current === requestId) setState({ ...snapshot, loading: false, error: null });
    } catch (e) {
      if (requestRef.current === requestId) {
        setState((prev) => ({ ...prev, loading: false, error: errorMessage(e) }));
      }
    }
  }, [userId, userEmail, metaFullName, metaPhone]);

  // Realtime: khi chủ job thêm/sửa phân công, tài khoản AE tự đồng bộ không cần F5.
  // Kèm làm mới khi quay lại tab trình duyệt (visibilitychange/focus) để không lỡ sự kiện khi tab bị treo.
  useEffect(() => {
    const supabase = getSupabase();
    let timer: number | null = null;
    const scheduleReload = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        void reload();
      }, 350);
    };
    const channel = supabase
      .channel(`crewsync-assignments-${userId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "assignments" }, scheduleReload)
      .subscribe();
    const runAutoSync = () => {
      void maybeAutoSyncGoogleCalendar(userId, reload);
    };
    // Đồng bộ Google Lịch nhẹ lúc mở app / quay lại tab (tự throttle tối đa 1 lần/2 phút).
    runAutoSync();
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        scheduleReload();
        runAutoSync();
      }
    };
    const onFocus = () => {
      scheduleReload();
      runAutoSync();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onFocus);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
      void supabase.removeChannel(channel);
    };
  }, [userId, reload]);

  const value = useMemo<CrewDataValue>(
    () => ({ userId, userEmail, ...state, reload }),
    [userId, userEmail, state, reload]
  );

  return <CrewDataContext.Provider value={value}>{children}</CrewDataContext.Provider>;
}
