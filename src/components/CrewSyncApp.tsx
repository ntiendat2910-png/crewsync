"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import {
  AlertTriangle,
  ArrowLeftRight,
  Briefcase,
  Camera,
  CheckCircle2,
  HardHat,
  LogOut,
  Settings2,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import AiChatTab from "./AiChatTab";
import AssignedTab from "./AssignedTab";
import AuthScreen from "./AuthScreen";
import CrewDataProvider, { useCrewData } from "./CrewDataProvider";
import CrewModal from "./CrewModal";
import EditJobModal from "./EditJobModal";
import JobDeleteDialog from "./JobDeleteDialog";
import JobsTab from "./JobsTab";
import NotificationBell from "./NotificationBell";
import ProfileSettingsModal from "./ProfileSettingsModal";
import ReconcileTab, { type ReconcileTarget } from "./ReconcileTab";
import SearchBar from "./SearchBar";
import { Spinner } from "./ui";
import { clearLocalChat } from "@/lib/chatStore";
import { getSupabase } from "@/lib/supabase";
import type { AppNotification, AssignmentResponse, CrewMember, JobWithAssignments } from "@/lib/types";
import type { NotificationTabCounts } from "@/lib/db";
import { cn } from "@/lib/utils";

type TabKey = "ai" | "jobs" | "assigned" | "reconcile";
type ToastTone = "ok" | "err";
type ToastFn = (message: string, tone?: ToastTone) => void;

const TABS: Array<{ key: TabKey; label: string; short: string; icon: LucideIcon }> = [
  { key: "ai", label: "Trợ lý AI", short: "Trợ lý AI", icon: Sparkles },
  { key: "jobs", label: "Job của tôi", short: "Job của tôi", icon: Briefcase },
  { key: "assigned", label: "Job đi phụ", short: "Đi phụ", icon: HardHat },
  { key: "reconcile", label: "Tra cứu & Đối soát", short: "Đối soát", icon: ArrowLeftRight },
];

function Splash() {
  return (
    <div className="grid min-h-dvh place-items-center px-6">
      <div className="flex flex-col items-center gap-3 text-center">
        <span className="grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-orange-400 to-orange-700 text-white shadow-lg shadow-orange-600/25">
          <Camera size={28} strokeWidth={2.4} />
        </span>
        <p className="text-lg font-extrabold tracking-tight text-stone-900">CrewSync</p>
        <p className="inline-flex items-center gap-2 text-sm text-stone-500">
          <Spinner size={15} /> Đang kiểm tra đăng nhập…
        </p>
      </div>
    </div>
  );
}

function AppShell({ session }: { session: Session }) {
  const { profile, userEmail, userId, jobs, reload } = useCrewData();
  const [tab, setTab] = useState<TabKey>("ai");
  const [unreadNotificationCounts, setUnreadNotificationCounts] = useState<NotificationTabCounts>({
    jobAssigned: 0,
    assignmentResponse: 0,
  });
  const [pendingAssignmentCount, setPendingAssignmentCount] = useState(0);
  const [notificationTarget, setNotificationTarget] = useState<{
    tab: "jobs" | "assigned";
    jobId: string;
    assignmentId: string | null;
  } | null>(null);

  const [toastState, setToastState] = useState<{ id: number; message: string; tone: ToastTone } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const toastSeqRef = useRef(0);

  const toast = useCallback<ToastFn>((message, tone = "ok") => {
    toastSeqRef.current += 1;
    setToastState({ id: toastSeqRef.current, message, tone });
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastState(null), tone === "err" ? 4200 : 2600);
  }, []);

  useEffect(
    () => () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    },
    []
  );

  // Hiển thị kết quả OAuth Google Lịch sau khi Google chuyển hướng về `/?gcal=...`, rồi xóa query khỏi URL.
  useEffect(() => {
    let alive = true;
    const run = async () => {
      await Promise.resolve();
      if (!alive || typeof window === "undefined") return;
      const params = new URLSearchParams(window.location.search);
      const gcal = params.get("gcal");
      if (!gcal) return;
      if (gcal === "connected") {
        toast("Đã kết nối Google Lịch! Mở mục Google Lịch để chọn hoặc tạo lịch đích.", "ok");
      } else if (gcal === "error") {
        const reason = (params.get("reason") ?? "").trim();
        const reasons: Record<string, string> = {
          access_denied: "bạn đã từ chối cấp quyền",
          invalid_state: "phiên kết nối hết hạn hoặc không hợp lệ, hãy thử lại",
          missing_state: "thiếu mã xác thực",
          missing_code: "Google không trả về mã cấp quyền",
          invalid_grant: "mã cấp quyền không hợp lệ hoặc đã dùng",
          redirect_uri_mismatch: "Redirect URI chưa khớp cấu hình Google Cloud",
          not_configured: "server chưa cấu hình đủ biến môi trường Google",
        };
        toast(`Kết nối Google Lịch thất bại: ${reasons[reason] ?? reason ?? "không xác định"}.`, "err");
      }
      params.delete("gcal");
      params.delete("reason");
      const qs = params.toString();
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`
      );
    };
    void run();
    return () => {
      alive = false;
    };
  }, [toast]);

  const [editJob, setEditJob] = useState<{ jobId: string; fallback?: JobWithAssignments } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<JobWithAssignments | null>(null);
  const [crewModal, setCrewModal] = useState<{
    member: CrewMember | null;
    initialValues?: { fullName?: string; phone?: string; email?: string };
  } | null>(null);
  const [profileSettingsOpen, setProfileSettingsOpen] = useState(false);
  const [reconcileTarget, setReconcileTarget] = useState<ReconcileTarget | null>(null);
  const [reconcileStamp, setReconcileStamp] = useState(0);
  const [assignmentResponseUpdates, setAssignmentResponseUpdates] = useState<AssignmentResponse[]>([]);

  const openEditJob = useCallback((jobId: string, fallback?: JobWithAssignments) => {
    setEditJob({ jobId, fallback });
  }, []);

  const handleOpenJob = useCallback((jobId: string) => {
    setEditJob({ jobId });
  }, []);

  const handleOpenNotification = useCallback((item: AppNotification) => {
    if (!item.job_id) return;
    if (item.type === "job_assigned" || item.type === "assignment_received") {
      setNotificationTarget({ tab: "assigned", jobId: item.job_id, assignmentId: item.assignment_id });
      setTab("assigned");
      return;
    }
    if (item.type === "assignment_response") {
      setNotificationTarget({ tab: "jobs", jobId: item.job_id, assignmentId: item.assignment_id });
      setTab("jobs");
      return;
    }
    handleOpenJob(item.job_id);
  }, [handleOpenJob]);

  const clearNotificationTarget = useCallback(() => setNotificationTarget(null), []);

  const handleReconcile = useCallback((target: ReconcileTarget) => {
    setReconcileTarget(target);
    setReconcileStamp((s) => s + 1);
    setTab("reconcile");
  }, []);

  const handleEditCrew = useCallback((member: CrewMember) => {
    setCrewModal({ member });
  }, []);

  const handleAddCrew = useCallback((initialValues?: { fullName?: string; phone?: string; email?: string }) => {
    setCrewModal({ member: null, initialValues });
  }, []);

  const handleAssignmentResponse = useCallback((response: AssignmentResponse) => {
    setAssignmentResponseUpdates((previous) => [
      ...previous.filter((item) => item.assignment_id !== response.assignment_id),
      response,
    ]);
  }, []);

  const handleLogout = useCallback(() => {
    // Chỉ xóa cache tạm trên UI (localStorage); lịch sử trên Supabase vẫn giữ nguyên cho lần đăng nhập sau.
    clearLocalChat(session.user.id);
    void getSupabase().auth.signOut();
  }, [session.user.id]);

  const editingJob = editJob ? jobs.find((j) => j.id === editJob.jobId) ?? editJob.fallback ?? null : null;
  const userName = profile?.full_name || session.user.user_metadata?.full_name || userEmail || "Tài khoản của bạn";
  const userSub = profile?.main_role || profile?.email || userEmail || "";

  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      <header className="z-20 shrink-0 border-b border-stone-200/80 bg-white/85 backdrop-blur-md">
        <div className="mx-auto w-full max-w-5xl px-3 pb-2.5 pt-2.5 sm:px-6">
          <div className="flex items-center gap-2.5 sm:gap-4">
            <div className="flex min-w-0 shrink-0 items-center gap-2">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-orange-400 to-orange-700 text-white shadow-md shadow-orange-600/25">
                <Camera size={20} strokeWidth={2.4} />
              </span>
              <span className="hidden min-w-0 lg:block">
                <span className="block text-base font-extrabold leading-tight tracking-tight text-stone-900">CrewSync</span>
                <span className="block max-w-[160px] truncate text-[11px] leading-tight text-stone-500">
                  {String(userName)}
                  {userSub ? ` · ${userSub}` : ""}
                </span>
              </span>
            </div>

            <div className="min-w-0 flex-1">
              <SearchBar onOpenJob={handleOpenJob} onReconcile={handleReconcile} onEditCrew={handleEditCrew} />
            </div>

            <NotificationBell
              userId={userId}
              refreshKey={tab}
              onUnreadCounts={setUnreadNotificationCounts}
              onOpenNotification={handleOpenNotification}
              onOpenJob={handleOpenJob}
            />

            <button
              type="button"
              onClick={() => setProfileSettingsOpen(true)}
              title="Cài đặt tài khoản"
              aria-label="Cài đặt tài khoản"
              className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-white text-stone-500 shadow-sm ring-1 ring-stone-200 transition hover:bg-stone-50 hover:text-orange-600 active:scale-95"
            >
              <Settings2 size={18} />
            </button>

            <button
              type="button"
              onClick={handleLogout}
              title="Đăng xuất"
              aria-label="Đăng xuất"
              className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-white text-stone-500 shadow-sm ring-1 ring-stone-200 transition hover:bg-stone-50 hover:text-rose-600 active:scale-95"
            >
              <LogOut size={18} />
            </button>
          </div>

          <nav aria-label="Điều hướng chính" className="mt-2.5 hidden items-center gap-1 rounded-2xl bg-stone-100/80 p-1 md:flex">
            {TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                aria-current={tab === t.key ? "page" : undefined}
                className={cn(
                  "inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-xl px-3 text-sm font-semibold transition",
                  tab === t.key
                    ? "bg-white text-orange-700 shadow-sm ring-1 ring-stone-200"
                    : "text-stone-600 hover:text-stone-900"
                )}
              >
                <span className="relative">
                  <t.icon size={17} strokeWidth={tab === t.key ? 2.4 : 2} />
                  {(() => {
                    const count =
                      t.key === "assigned"
                        ? pendingAssignmentCount + unreadNotificationCounts.jobAssigned
                        : t.key === "jobs"
                          ? unreadNotificationCounts.assignmentResponse
                          : 0;
                    return count > 0 ? (
                      <span className="absolute -right-3 -top-2 grid h-4 min-w-4 place-items-center rounded-full bg-rose-600 px-1 text-[10px] font-extrabold leading-none text-white">
                        {count > 99 ? "99+" : count}
                      </span>
                    ) : null;
                  })()}
                </span>
                {t.label}
              </button>
            ))}
          </nav>
        </div>
      </header>

      <main className="min-h-0 flex-1">
        <div className="mx-auto h-full w-full max-w-5xl px-3 pt-3 sm:px-6 sm:pt-4 md:pb-5">
          <div
            className={cn(
              "h-full min-h-0 pb-[calc(4.75rem+env(safe-area-inset-bottom))] md:pb-0",
              tab === "ai" ? "block" : "hidden"
            )}
          >
            <AiChatTab onEditJob={openEditJob} toast={toast} />
          </div>

          <div
            className={cn(
              "thin-scrollbar h-full overflow-y-auto pb-28 md:pb-4",
              tab === "jobs" ? "block" : "hidden"
            )}
          >
            <JobsTab
              onEditJob={handleOpenJob}
              onEditCrew={handleEditCrew}
              onAddCrew={handleAddCrew}
              toast={toast}
              assignmentResponseUpdates={assignmentResponseUpdates}
              highlightJobId={notificationTarget?.tab === "jobs" ? notificationTarget.jobId : null}
              onHighlightHandled={clearNotificationTarget}
            />
          </div>

          <div
            className={cn(
              "thin-scrollbar h-full overflow-y-auto pb-28 md:pb-4",
              tab === "assigned" ? "block" : "hidden"
            )}
          >
            <AssignedTab
              active={tab === "assigned"}
              toast={toast}
              onAssignmentResponse={handleAssignmentResponse}
              onPendingCount={setPendingAssignmentCount}
              highlightAssignmentId={notificationTarget?.tab === "assigned" ? notificationTarget.assignmentId : null}
              highlightJobId={notificationTarget?.tab === "assigned" ? notificationTarget.jobId : null}
              onHighlightHandled={clearNotificationTarget}
            />
          </div>

          <div
            className={cn(
              "thin-scrollbar h-full overflow-y-auto pb-28 md:pb-4",
              tab === "reconcile" ? "block" : "hidden"
            )}
          >
            <ReconcileTab
              key={reconcileStamp}
              target={reconcileTarget}
              toast={toast}
              onEditCrew={handleEditCrew}
              onAddCrew={handleAddCrew}
            />
          </div>
        </div>
      </main>

      <nav
        aria-label="Điều hướng chính"
        className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-stone-200 bg-white/95 backdrop-blur-md md:hidden"
      >
        <div className="mx-auto grid max-w-lg grid-cols-4">
          {TABS.map((t) => {
            const active = tab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex flex-col items-center gap-0.5 px-1 pb-1.5 pt-2 text-[11px] font-semibold transition",
                  active ? "text-orange-600" : "text-stone-500 active:text-stone-800"
                )}
              >
                <span className={cn("relative grid h-7 w-12 place-items-center rounded-full transition", active ? "bg-orange-100" : "")}>
                  <t.icon size={20} strokeWidth={active ? 2.4 : 2} />
                  {(() => {
                    const count =
                      t.key === "assigned"
                        ? pendingAssignmentCount + unreadNotificationCounts.jobAssigned
                        : t.key === "jobs"
                          ? unreadNotificationCounts.assignmentResponse
                          : 0;
                    return count > 0 ? (
                      <span className="absolute right-0 top-0 grid h-4 min-w-4 place-items-center rounded-full bg-rose-600 px-1 text-[10px] font-extrabold leading-none text-white">
                        {count > 99 ? "99+" : count}
                      </span>
                    ) : null;
                  })()}
                </span>
                <span className="truncate">{t.short}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {toastState ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-[70] flex justify-center px-4 md:bottom-6">
          <div
            key={toastState.id}
            role="status"
            className={cn(
              "animate-pop pointer-events-auto flex max-w-md items-start gap-2 rounded-2xl px-4 py-3 text-sm font-semibold shadow-xl ring-1",
              toastState.tone === "ok" ? "bg-stone-900 text-white ring-stone-900" : "bg-rose-600 text-white ring-rose-600"
            )}
          >
            {toastState.tone === "ok" ? (
              <CheckCircle2 size={17} className="mt-0.5 shrink-0 text-emerald-400" />
            ) : (
              <AlertTriangle size={17} className="mt-0.5 shrink-0" />
            )}
            <span className="min-w-0 break-words">{toastState.message}</span>
          </div>
        </div>
      ) : null}

      {editJob && editingJob ? (
        <EditJobModal
          key={editingJob.id}
          job={editingJob}
          onClose={() => setEditJob(null)}
          onSaved={reload}
          onRequestDelete={(job) => {
            setEditJob(null);
            setDeleteTarget(job);
          }}
          toast={toast}
        />
      ) : null}

      {deleteTarget ? (
        <JobDeleteDialog
          key={deleteTarget.id}
          job={deleteTarget}
          onClose={() => setDeleteTarget(null)}
          onDone={async () => {
            await reload();
          }}
          toast={toast}
        />
      ) : null}

      {crewModal ? (
        <CrewModal
          key={crewModal.member?.id ?? "new"}
          member={crewModal.member}
          initialValues={crewModal.initialValues}
          onClose={() => setCrewModal(null)}
          toast={toast}
        />
      ) : null}

      {profileSettingsOpen ? (
        <ProfileSettingsModal onClose={() => setProfileSettingsOpen(false)} toast={toast} />
      ) : null}
    </div>
  );
}

export default function CrewSyncApp() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    const supabase = getSupabase();
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (alive) setSession(data.session ?? null);
      })
      .catch(() => {
        if (alive) setSession(null);
      });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession ?? null);
    });
    return () => {
      alive = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  if (session === undefined) return <Splash />;
  if (!session) return <AuthScreen />;

  return (
    <CrewDataProvider key={session.user.id} session={session}>
      <AppShell session={session} />
    </CrewDataProvider>
  );
}
