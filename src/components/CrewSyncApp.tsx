"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import {
  AlertTriangle,
  Briefcase,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  FileSpreadsheet,
  LogOut,
  Plus,
  Settings2,
  Sparkles,
  Tags,
  type LucideIcon,
  UsersRound,
} from "lucide-react";
import AiChatTab from "./AiChatTab";
import AssignedTab from "./AssignedTab";
import AuthScreen from "./AuthScreen";
import BrandLogo from "./BrandLogo";
import CrewDataProvider, { useCrewData } from "./CrewDataProvider";
import CrewModal from "./CrewModal";
import EditJobModal from "./EditJobModal";
import JobDeleteDialog from "./JobDeleteDialog";
import JobsTab from "./JobsTab";
import NotificationBell from "./NotificationBell";
import ProfileSettingsModal from "./ProfileSettingsModal";
import ReconcileTab, { type ReconcileTarget } from "./ReconcileTab";
import SearchBar from "./SearchBar";
import WorkspaceRightSidebar from "./WorkspaceRightSidebar";
import { Avatar, Spinner } from "./ui";
import { clearLocalChat } from "@/lib/chatStore";
import { getSupabase } from "@/lib/supabase";
import type { AppNotification, AssignmentResponse, CrewMember, JobWithAssignments } from "@/lib/types";
import type { NotificationTabCounts } from "@/lib/db";
import { cn, todayVN } from "@/lib/utils";

type TabKey = "ai" | "jobs" | "assigned" | "reconcile";
type ToastTone = "ok" | "err";
type ToastFn = (message: string, tone?: ToastTone) => void;

const TABS: Array<{ key: TabKey; label: string; short: string; icon: LucideIcon }> = [
  { key: "ai", label: "Trợ lý AI", short: "Trợ lý AI", icon: Sparkles },
  { key: "jobs", label: "Job của tôi", short: "Job của tôi", icon: Briefcase },
  { key: "assigned", label: "Được book", short: "Được book", icon: CalendarDays },
  { key: "reconcile", label: "Nhân sự", short: "Nhân sự", icon: UsersRound },
];

function Splash() {
  return (
    <div className="grid min-h-dvh place-items-center px-6">
      <div className="flex flex-col items-center gap-3 text-center">
        <BrandLogo className="h-14 w-14 rounded-2xl" />
        <p className="text-lg font-extrabold tracking-tight text-stone-900">JobSync</p>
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
  const [assignedRefreshKey, setAssignedRefreshKey] = useState(0);
  const [createRequest, setCreateRequest] = useState<{ id: number; date: string } | null>(null);
  const createRequestSequence = useRef(0);
  const [calendarRequest, setCalendarRequest] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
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

  const handleOpenReconcileSection = useCallback((section: NonNullable<ReconcileTarget["section"]>) => {
    setReconcileTarget({ section });
    setReconcileStamp((s) => s + 1);
    setTab("reconcile");
  }, []);

  const handleCreateQuickJob = useCallback(() => {
    createRequestSequence.current += 1;
    setCreateRequest({ id: createRequestSequence.current, date: todayVN() });
    setTab("jobs");
  }, []);

  const handleOpenAssignedJob = useCallback((jobId: string, assignmentId: string | null) => {
    setNotificationTarget({ tab: "assigned", jobId, assignmentId });
    setTab("assigned");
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
  const tabCount = (key: TabKey) => key === "assigned"
    ? pendingAssignmentCount + unreadNotificationCounts.jobAssigned
    : key === "jobs" ? unreadNotificationCounts.assignmentResponse : 0;
  const handleOpenCalendar = useCallback(() => {
    setCalendarRequest(true);
    setTab("jobs");
  }, []);

  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      <header className="sticky top-0 z-20 h-14 shrink-0 border-b border-stone-200 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex h-full w-full max-w-[1800px] items-center gap-3 px-3 sm:px-5">
          <div className="flex min-w-0 flex-1 basis-[280px] items-center gap-2.5">
            <BrandLogo className="h-9 w-9 rounded-xl" />
            <span className="shrink-0 text-lg font-extrabold tracking-tight text-stone-900">JobSync</span>
            <div className="ml-2 hidden min-w-0 max-w-[320px] flex-1 xl:block">
              <SearchBar onOpenJob={handleOpenJob} onReconcile={handleReconcile} onEditCrew={handleEditCrew} />
            </div>
          </div>

          <nav aria-label="Điều hướng chính" className="hidden h-full flex-1 items-center justify-center gap-1 lg:flex">
            {TABS.map((item) => {
              const active = tab === item.key;
              const count = tabCount(item.key);
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setTab(item.key)}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "relative inline-flex h-full min-w-[92px] flex-col items-center justify-center gap-0.5 px-4 text-xs font-bold transition",
                    active ? "text-orange-500 after:absolute after:bottom-0 after:left-3 after:right-3 after:h-[3px] after:rounded-full after:bg-orange-500" : "text-stone-500 hover:text-stone-900"
                  )}
                >
                  <span className="relative">
                    <item.icon size={19} strokeWidth={active ? 2.5 : 2} />
                    {count > 0 ? (
                      <span className="absolute -right-3 -top-2 grid h-4 min-w-4 place-items-center rounded-full bg-rose-600 px-1 text-[10px] font-extrabold leading-none text-white">
                        {count > 99 ? "99+" : count}
                      </span>
                    ) : null}
                  </span>
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="flex shrink-0 items-center justify-end gap-2">
            <button
              type="button"
              onClick={handleCreateQuickJob}
              title="Tạo job mới"
              aria-label="Tạo job mới"
              className="inline-flex h-10 w-10 items-center justify-center gap-1.5 rounded-full bg-orange-600 text-sm font-bold text-white shadow-sm transition hover:bg-orange-700 sm:w-auto sm:px-3"
            >
              <Plus size={19} />
              <span className="hidden sm:inline">Tạo job</span>
            </button>
            <NotificationBell
              userId={userId}
              refreshKey={tab}
              onUnreadCounts={setUnreadNotificationCounts}
              onOpenNotification={handleOpenNotification}
              onOpenJob={handleOpenJob}
            />
            <div className="relative">
              <button
                type="button"
                onClick={() => setProfileMenuOpen((open) => !open)}
                aria-expanded={profileMenuOpen}
                aria-label="Mở menu tài khoản"
                className="inline-flex h-10 items-center gap-1 rounded-full bg-stone-100 p-1 pr-2 text-stone-700 transition hover:bg-stone-200"
              >
                <Avatar name={userName} size="sm" />
                <ChevronDown size={14} />
              </button>
              {profileMenuOpen ? (
                <div className="absolute right-0 top-12 z-50 w-56 rounded-2xl bg-white p-2 shadow-xl ring-1 ring-stone-200">
                  <p className="truncate px-3 py-2 text-xs font-bold text-stone-500">{userName}</p>
                  <button
                    type="button"
                    onClick={() => { setProfileMenuOpen(false); setProfileSettingsOpen(true); }}
                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-stone-800 hover:bg-stone-50"
                  >
                    <Settings2 size={16} /> Cài đặt tài khoản
                  </button>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-rose-700 hover:bg-rose-50"
                  >
                    <LogOut size={16} /> Đăng xuất
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </header>

      <main className="min-h-0 flex-1">
        <div className="mx-auto grid h-full w-full max-w-[1800px] grid-cols-1 items-stretch gap-4 px-3 pt-3 sm:px-5 lg:grid-cols-[260px_minmax(0,1fr)] xl:grid-cols-[260px_minmax(0,1fr)_280px]">
          <aside className="thin-scrollbar sticky top-[4.5rem] hidden max-h-[calc(100dvh-4.5rem)] space-y-4 overflow-y-auto pb-4 lg:block">
            <button
              type="button"
              onClick={() => setProfileSettingsOpen(true)}
              className="flex w-full items-center gap-3 rounded-2xl bg-white p-3 text-left ring-1 ring-stone-200 transition hover:bg-stone-50"
            >
              <Avatar name={userName} size="lg" />
              <span className="min-w-0">
                <span className="block truncate text-sm font-bold text-stone-900">{userName}</span>
                <span className="mt-0.5 block truncate text-xs text-stone-500">{userSub || "Mở cài đặt tài khoản"}</span>
              </span>
            </button>

            <section className="rounded-2xl bg-white p-2 ring-1 ring-stone-200">
              <p className="px-2.5 pb-1 pt-2 text-[10px] font-extrabold uppercase tracking-[0.14em] text-stone-400">Không gian làm việc</p>
              <nav aria-label="Menu chính" className="space-y-1">
                {TABS.map((item) => {
                  const active = tab === item.key;
                  const count = tabCount(item.key);
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setTab(item.key)}
                      className={cn(
                        "flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-left text-sm font-bold transition",
                        active ? "bg-orange-50 text-orange-700" : "text-stone-600 hover:bg-stone-50 hover:text-stone-900"
                      )}
                    >
                      <span className={cn("grid h-8 w-8 shrink-0 place-items-center rounded-lg", active ? "bg-orange-100 text-orange-700" : "bg-stone-100 text-stone-500")}>
                        <item.icon size={17} />
                      </span>
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      {count > 0 ? <span className="rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-extrabold text-white">{count > 99 ? "99+" : count}</span> : null}
                    </button>
                  );
                })}
              </nav>
            </section>

            <section className="rounded-2xl bg-white p-2 ring-1 ring-stone-200">
              <p className="px-2.5 pb-1 pt-2 text-[10px] font-extrabold uppercase tracking-[0.14em] text-stone-400">Kết nối & tiện ích</p>
              <div className="space-y-1">
                <button type="button" onClick={handleOpenCalendar} className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm font-semibold text-stone-700 hover:bg-stone-50">
                  <CalendarDays size={17} className="text-sky-400" /> Google Lịch
                </button>
                <button type="button" onClick={() => handleOpenReconcileSection("tools")} className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm font-semibold text-stone-700 hover:bg-stone-50">
                  <FileSpreadsheet size={17} className="text-emerald-400" /> Google Sheets
                </button>
                <button type="button" onClick={() => handleOpenReconcileSection("tools")} className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm font-semibold text-stone-700 hover:bg-stone-50">
                  <Tags size={17} className="text-orange-400" /> Bảng giá gói
                </button>
              </div>
            </section>

            <section className="rounded-2xl border border-dashed border-stone-300 bg-stone-50/70 p-3">
              <p className="text-sm font-bold text-stone-800">Tiện ích mở rộng</p>
              <p className="mt-1 text-xs leading-relaxed text-stone-500">Khu vực dành cho các công cụ mới của JobSync.</p>
            </section>
          </aside>

          <section className="h-full min-h-0 min-w-0">
          <div
            className={cn(
              "h-full min-h-0 pb-[calc(4.75rem+env(safe-area-inset-bottom))] lg:pb-0",
              tab === "ai" ? "block" : "hidden"
            )}
          >
            <AiChatTab onEditJob={openEditJob} toast={toast} />
          </div>

          <div
            className={cn(
              "thin-scrollbar h-full overflow-y-auto pb-28 lg:pb-4",
              tab === "jobs" ? "block" : "hidden"
            )}
          >
            <JobsTab
              key="owner-jobs"
              onEditJob={handleOpenJob}
              onEditCrew={handleEditCrew}
              onAddCrew={handleAddCrew}
              createRequest={createRequest}
              onCreateRequestHandled={() => setCreateRequest(null)}
              showCalendarRequest={calendarRequest}
              onCalendarRequestHandled={() => setCalendarRequest(false)}
              toast={toast}
              assignmentResponseUpdates={assignmentResponseUpdates}
              highlightJobId={notificationTarget?.tab === "jobs" ? notificationTarget.jobId : null}
              onHighlightHandled={clearNotificationTarget}
            />
          </div>

          <div
            className={cn(
              "thin-scrollbar h-full overflow-y-auto pb-28 lg:pb-4",
              tab === "assigned" ? "block" : "hidden"
            )}
          >
            <AssignedTab
              key={assignedRefreshKey}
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
              "thin-scrollbar h-full overflow-y-auto pb-28 lg:pb-4",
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
          </section>

          <WorkspaceRightSidebar
            jobs={jobs}
            onOpenJob={handleOpenJob}
            onOpenAssigned={handleOpenAssignedJob}
            onAssignmentResponse={handleAssignmentResponse}
            onRefreshAssigned={() => setAssignedRefreshKey((key) => key + 1)}
            toast={toast}
          />
        </div>
      </main>

      <nav
        aria-label="Điều hướng chính"
        className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-stone-200 bg-white/95 backdrop-blur-md lg:hidden"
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
        <div className="pointer-events-none fixed inset-x-0 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-[70] flex justify-center px-4 lg:bottom-6">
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
