"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  AlertTriangle,
  CalendarDays,
  Camera,
  Check,
  CheckCircle2,
  CircleAlert,
  Clock,
  Copy,
  Mail,
  MapPin,
  Mic,
  Navigation,
  Pencil,
  RotateCcw,
  Send,
  Sparkles,
  StickyNote,
  Trash2,
  Users,
} from "lucide-react";
import { useCrewData } from "./CrewDataProvider";
import JobDeleteDialog from "./JobDeleteDialog";
import JobEmailApproval, { type JobEmailTarget } from "./JobEmailApproval";
import QuickGmailModal from "./QuickGmailModal";
import { Badge, btnDanger, btnSecondary, btnSoft, JobStatusBadge, Modal, PaymentBadge, RichText, Spinner } from "./ui";
import {
  clearLocalChat,
  deleteRemoteChat,
  fetchRemoteChat,
  insertRemoteChat,
  loadLocalChat,
  pushChatHistoryRemote,
  saveLocalChat,
  type StoredChatMessage,
} from "@/lib/chatStore";
import { getSupabase } from "@/lib/supabase";
import type { Assignment, CrewMember, JobWithAssignments } from "@/lib/types";
import {
  buildCleanScheduleText,
  buildMapsUrl,
  cn,
  copyToClipboard,
  errorMessage,
  formatDateVN,
  formatMoney,
  isNegotiatedPackage,
} from "@/lib/utils";

/* ------------------------------------------------------------------ */
/* Minimal Web Speech API typings (not in all TS lib versions)         */
/* ------------------------------------------------------------------ */

interface SpeechAlternative {
  transcript: string;
}
interface SpeechResult {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechAlternative;
}
interface SpeechResultList {
  length: number;
  [index: number]: SpeechResult;
}
interface SpeechResultEvent {
  resultIndex: number;
  results: SpeechResultList;
}
interface SpeechErrorEvent {
  error: string;
}
interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechResultEvent) => void) | null;
  onerror: ((event: SpeechErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;
interface SpeechWindow {
  SpeechRecognition?: SpeechRecognitionCtor;
  webkitSpeechRecognition?: SpeechRecognitionCtor;
}

interface ChatTurn {
  role: "user" | "model";
  text: string;
}

type ChatMessage = StoredChatMessage;

function historyFromMessages(messages: ChatMessage[]): ChatTurn[] {
  return messages
    .filter((m) => m.role === "user" || (m.role === "model" && !m.failed))
    .map((m) => ({ role: m.role, text: m.text }));
}

const SUGGESTIONS = [
  "Lịch quay sắp tới của tôi thế nào?",
  "Tạo job cưới gói GC-02 thứ Bảy tuần này tại Quận 1, ekip 2 AE",
  "Tháng này doanh thu và tiền công AE bao nhiêu?",
  "Đối soát công nợ với AE trong danh bạ",
];

/* ------------------------------------------------------------------ */
/* Job card shown inside the chat after the AI creates/updates a job   */
/* ------------------------------------------------------------------ */

function ChatJobCard({
  job,
  crew,
  onEdit,
  onDelete,
  onApproveEmail,
  onQuickGmail,
}: {
  job: JobWithAssignments;
  crew: CrewMember[];
  onEdit: (job: JobWithAssignments) => void;
  onDelete: (job: JobWithAssignments) => void;
  onApproveEmail: (job: JobWithAssignments, assignment: Assignment) => void;
  onQuickGmail: (job: JobWithAssignments, assignment: Assignment) => void;
}) {
  const [copied, setCopied] = useState(false);
  const isDeleted = job.status === "Đã xóa";
  const maps = buildMapsUrl(job.location, job.maps_url);
  const totalWage = job.assignments.reduce(
    (sum, assignment) => sum + (assignment.response_status === "declined" ? 0 : assignment.total_wage),
    0
  );
  const hasRange = Boolean(job.end_date && job.end_date !== job.job_date);
  const dateLabel = hasRange ? `${formatDateVN(job.job_date)} → ${formatDateVN(job.end_date)}` : formatDateVN(job.job_date);

  const handleCopy = async () => {
    const ok = await copyToClipboard(buildCleanScheduleText(job, crew));
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <div className={cn("animate-rise overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-stone-200", isDeleted && "opacity-75")}>
      <div className="flex items-start gap-3 bg-gradient-to-r from-orange-50 via-amber-50/60 to-white px-3.5 py-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-orange-600 text-white shadow-sm">
          <Camera size={17} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className={cn("text-[15px] font-bold leading-snug text-stone-900", isDeleted && "line-through text-stone-500")}>{job.title}</p>
            {isDeleted ? (
              <Badge tone="rose" icon={Trash2}>
                Đã xóa
              </Badge>
            ) : (
              <JobStatusBadge status={job.status} />
            )}
            {job.package_code ? (
              isNegotiatedPackage(job.package_code) ? (
                <Badge tone="stone">THỎA THUẬN</Badge>
              ) : (
                <Badge tone="orange">{job.package_code}</Badge>
              )
            ) : null}
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs font-medium text-stone-600">
            <span className="inline-flex items-center gap-1">
              <CalendarDays size={13} className="text-stone-400" />
              {dateLabel}
            </span>
            {job.time_range ? (
              <span className="inline-flex items-center gap-1">
                <Clock size={13} className="text-stone-400" />
                {job.time_range}
              </span>
            ) : null}
          </p>
        </div>
      </div>

      <div className="space-y-2.5 px-3.5 py-3">
        {job.location || job.area_code ? (
          <p className="flex items-start gap-2 text-sm leading-relaxed text-stone-700">
            <MapPin size={15} className="mt-0.5 shrink-0 text-orange-500" />
            <span>
              {job.location || "Chưa có địa chỉ"}
              {job.area_code ? <span className="text-stone-500"> · KV {job.area_code}</span> : null}
            </span>
          </p>
        ) : null}

        {job.assignments.length > 0 ? (
          <div className="rounded-xl bg-stone-50 p-2.5 ring-1 ring-inset ring-stone-100">
            <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-stone-400">
              <Users size={12} /> Ekip ({job.assignments.length})
            </p>
            <ul className="space-y-1.5">
              {job.assignments.map((a) => (
                <li key={a.id} className="rounded-lg bg-white/80 px-2 py-1.5 ring-1 ring-stone-100">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                    <span className="font-semibold text-stone-800">{a.worker_name || a.worker_email || "AE"}</span>
                    {a.role ? (
                      <span className="text-xs text-stone-500">
                        {a.role}
                        {a.quantity > 1 ? ` ×${a.quantity}` : ""}
                      </span>
                    ) : null}
                    <span className="ml-auto flex items-center gap-2">
                      <span className={cn("font-semibold tabular-nums", a.response_status === "declined" ? "text-stone-400 line-through" : "text-stone-800")}>
                        {formatMoney(a.total_wage)}
                      </span>
                      <PaymentBadge status={a.payment_status} />
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    {a.worker_email ? (
                      <>
                        {a.email_sent_at ? (
                          <Badge tone="emerald" icon={CheckCircle2}>
                            Đã gửi mail
                          </Badge>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => onApproveEmail(job, a)}
                          className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-1 text-[11px] font-bold text-sky-700 ring-1 ring-inset ring-sky-200 transition hover:bg-sky-100 active:scale-95"
                          title="Xem lại và duyệt gửi mail thông báo lịch cho AE"
                        >
                          <Send size={11} /> {a.email_sent_at ? "Gửi lại mail" : "Duyệt gửi mail"}
                        </button>
                      </>
                    ) : (
                      <>
                        <Badge tone="amber" icon={AlertTriangle}>
                          Chưa có email — SĐT vẫn liên kết job và lịch
                        </Badge>
                        <button
                          type="button"
                          onClick={() => onQuickGmail(job, a)}
                          className="inline-flex items-center gap-1 rounded-full bg-orange-50 px-2 py-1 text-[11px] font-bold text-orange-700 ring-1 ring-inset ring-orange-200 transition hover:bg-orange-100 active:scale-95"
                          title="Bổ sung email tùy chọn nếu AE muốn nhận email"
                        >
                          <Mail size={11} /> + Bổ sung email
                        </button>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-xl bg-stone-50 px-2 py-2">
            <p className="text-[11px] font-medium text-stone-500">Giá trị</p>
            <p className="mt-0.5 text-sm font-bold tabular-nums text-stone-900">{formatMoney(job.total_price)}</p>
          </div>
          <div className="rounded-xl bg-stone-50 px-2 py-2">
            <p className="text-[11px] font-medium text-stone-500">Đã cọc</p>
            <p className="mt-0.5 text-sm font-bold tabular-nums text-emerald-700">{formatMoney(job.deposit)}</p>
          </div>
          <div className="rounded-xl bg-stone-50 px-2 py-2">
            <p className="text-[11px] font-medium text-stone-500">Công AE</p>
            <p className="mt-0.5 text-sm font-bold tabular-nums text-orange-700">{formatMoney(totalWage)}</p>
          </div>
        </div>

        {job.notes ? (
          <p className="flex items-start gap-1.5 text-xs leading-relaxed text-stone-600">
            <StickyNote size={13} className="mt-0.5 shrink-0 text-stone-400" />
            <span>{job.notes}</span>
          </p>
        ) : null}

        {isDeleted ? (
          <p className="rounded-xl bg-stone-100 px-3 py-2 text-xs font-medium text-stone-500">
            Job này đã bị xóa khỏi lịch.
          </p>
        ) : (
          <div className="flex flex-wrap gap-2 pt-1">
            <button type="button" onClick={() => onEdit(job)} className={cn(btnSoft, "h-10")}>
              <Pencil size={15} /> Chỉnh sửa
            </button>
            {maps ? (
              <a href={maps} target="_blank" rel="noopener noreferrer" className={cn(btnSecondary, "h-10")}>
                <Navigation size={15} className="text-orange-600" /> Chỉ đường Google Maps
              </a>
            ) : (
              <button type="button" disabled className={cn(btnSecondary, "h-10")}>
                <Navigation size={15} /> Chỉ đường Google Maps
              </button>
            )}
            <button
              type="button"
              onClick={handleCopy}
              className={cn(
                copied
                  ? "inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-emerald-50 px-4 py-2.5 text-sm font-semibold text-emerald-700 shadow-sm ring-1 ring-inset ring-emerald-200"
                  : btnSecondary,
                "h-10"
              )}
            >
              {copied ? <Check size={15} /> : <Copy size={15} />}
              {copied ? "Đã copy" : "Copy lịch sạch"}
            </button>
            <button
              type="button"
              onClick={() => onDelete(job)}
              title="Xóa job"
              className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-rose-50 px-4 text-sm font-semibold text-rose-700 shadow-sm ring-1 ring-inset ring-rose-200 transition hover:bg-rose-100 active:scale-[0.98]"
            >
              <Trash2 size={15} /> Xóa
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Chat tab                                                            */
/* ------------------------------------------------------------------ */

interface AiChatTabProps {
  onEditJob: (jobId: string, fallback?: JobWithAssignments) => void;
  toast: (message: string, tone?: "ok" | "err") => void;
}

export default function AiChatTab({ onEditJob, toast }: AiChatTabProps) {
  const { userId, profile, crew, prices, reload } = useCrewData();
  const [messages, setMessages] = useState<ChatMessage[]>(() => loadLocalChat(userId));
  const [history, setHistory] = useState<ChatTurn[]>(() => historyFromMessages(loadLocalChat(userId)));
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [listening, setListening] = useState(false);
  const [emailTargets, setEmailTargets] = useState<JobEmailTarget[]>([]);
  const [quickGmail, setQuickGmail] = useState<JobEmailTarget | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<JobWithAssignments | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const recRef = useRef<SpeechRecognitionInstance | null>(null);
  const ctorRef = useRef<SpeechRecognitionCtor | null>(null);
  const baseTextRef = useRef("");
  const idRef = useRef(0);
  const initialMessagesRef = useRef(messages);

  const nextId = () => {
    idRef.current += 1;
    const rand =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID().slice(0, 8)
        : Math.random().toString(36).slice(2, 8);
    return `msg-${Date.now()}-${idRef.current}-${rand}`;
  };

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, sending]);

  // Lưu tức thì vào localStorage theo tài khoản để F5 / mở lại web không bị chớp trắng.
  useEffect(() => {
    saveLocalChat(userId, messages);
  }, [userId, messages]);

  // Đồng bộ với bảng ai_chat_messages để xem lịch sử giữa máy tính và điện thoại.
  useEffect(() => {
    let alive = true;
    const localAtMount = initialMessagesRef.current;
    (async () => {
      await Promise.resolve();
      if (!alive) return;
      const supabase = getSupabase();
      const remote = await fetchRemoteChat(supabase, userId);
      if (!alive || remote === null) return;
      if (remote.length > 0) {
        setMessages(remote);
        setHistory(historyFromMessages(remote));
        saveLocalChat(userId, remote);
      } else if (localAtMount.length > 0) {
        await pushChatHistoryRemote(supabase, userId, localAtMount);
      }
    })();
    return () => {
      alive = false;
    };
  }, [userId]);

  useEffect(() => {
    const w = window as unknown as SpeechWindow;
    ctorRef.current = w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
    return () => {
      const rec = recRef.current;
      if (rec) {
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        try {
          rec.abort();
        } catch {
          // ignore
        }
        recRef.current = null;
      }
    };
  }, []);

  const toggleMic = () => {
    if (listening) {
      recRef.current?.stop();
      return;
    }
    const Ctor = ctorRef.current;
    if (!Ctor) {
      toast("Trình duyệt không hỗ trợ nhập giọng nói. Hãy dùng Chrome hoặc Safari.", "err");
      return;
    }
    try {
      const rec = new Ctor();
      rec.lang = "vi-VN";
      rec.continuous = false;
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      baseTextRef.current = input.trim() ? `${input.trim()} ` : "";
      rec.onresult = (event) => {
        let transcript = "";
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          transcript += event.results[i][0]?.transcript ?? "";
        }
        setInput(`${baseTextRef.current}${transcript}`);
      };
      rec.onerror = (event) => {
        setListening(false);
        if (event.error === "not-allowed" || event.error === "service-not-allowed") {
          toast("Trình duyệt chưa được cấp quyền micro. Hãy cho phép micro và thử lại.", "err");
        } else if (event.error === "no-speech") {
          toast("Không nghe thấy giọng nói. Bạn thử lại nhé.", "err");
        } else if (event.error !== "aborted") {
          toast("Lỗi nhận giọng nói. Bạn thử lại nhé.", "err");
        }
      };
      rec.onend = () => {
        setListening(false);
        recRef.current = null;
      };
      recRef.current = rec;
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
      toast("Không khởi động được micro.", "err");
    }
  };

  const stopListening = () => {
    const rec = recRef.current;
    if (rec) {
      try {
        rec.stop();
      } catch {
        // ignore
      }
    }
  };

  const send = async (raw?: string) => {
    const text = (raw ?? input).trim();
    if (!text || sending) return;
    stopListening();

    const userMessage: ChatMessage = { id: nextId(), role: "user", text };
    const outgoingHistory: ChatTurn[] = [...history, { role: "user", text }];

    setMessages((prev) => [...prev, userMessage]);
    const supabase = getSupabase();
    void insertRemoteChat(supabase, userId, userMessage);
    setInput("");
    setSending(true);

    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (sessionError || !token) {
        throw new Error("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.");
      }

      const crewCache = crew.map((c) => ({
        full_name: c.full_name,
        email: c.email,
        phone: c.phone,
        phone_normalized: c.phone_normalized,
        main_role: c.main_role,
      }));
      const priceCache = prices.map((p) => ({
        category: p.category,
        code: p.code,
        name: p.name,
        price: p.price,
        crew_cost: p.crew_cost,
        gift_cost: p.gift_cost,
        gas_cost: p.gas_cost,
        food_cost: p.food_cost,
        unit: p.unit,
      }));

      const res = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ messages: outgoingHistory, crewCache, priceCache }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        reply?: string;
        jobs?: JobWithAssignments[];
        createdJobIds?: string[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || `Máy chủ trả về lỗi ${res.status}.`);

      const reply = data.reply?.trim() || "Mình đã xử lý xong.";
      const jobs = Array.isArray(data.jobs) ? data.jobs : [];
      const createdIds = new Set(Array.isArray(data.createdJobIds) ? data.createdJobIds : []);
      const modelMessage: ChatMessage = {
        id: nextId(),
        role: "model",
        text: reply,
        jobs: jobs.length ? jobs : undefined,
      };

      setMessages((prev) => [...prev, modelMessage]);
      setHistory([...outgoingHistory, { role: "model", text: reply }]);
      void insertRemoteChat(supabase, userId, modelMessage);

      // Job vừa tạo có AE đã có Gmail → mở modal duyệt gửi mail (không bao giờ tự gửi).
      const newTargets = jobs
        .filter((j) => createdIds.has(j.id))
        .flatMap((j) => j.assignments.filter((a) => a.worker_email).map((a) => ({ job: j, assignment: a })));
      if (newTargets.length > 0) setEmailTargets(newTargets);

      if (jobs.length > 0) await reload();
    } catch (e) {
      setMessages((prev) => [
        ...prev,
        {
          id: nextId(),
          role: "model",
          text: `Không gửi được tin nhắn: ${errorMessage(e)}`,
          failed: true,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void send();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };

  const clearChat = () => {
    stopListening();
    setConfirmClear(false);
    setMessages([]);
    setHistory([]);
    clearLocalChat(userId);
    const supabase = getSupabase();
    void deleteRemoteChat(supabase, userId).then((ok) => {
      if (!ok) toast("Đã xóa khung chat trên máy này. Chưa xóa được lịch sử trên Supabase.", "err");
    });
    toast("Đã xóa khung chat. Bắt đầu hội thoại mới nhé!", "ok");
  };

  const firstName = (profile?.full_name ?? "").trim().split(/\s+/).pop() || "bạn";

  return (
    <>
    <section className="flex h-full min-h-0 flex-col overflow-hidden rounded-3xl bg-white/90 shadow-sm ring-1 ring-stone-200 backdrop-blur">
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-stone-100 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-orange-500 to-rose-500 text-white shadow-sm">
            <Sparkles size={18} />
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-stone-900">Trợ lý AI Gemini</p>
            <p className="truncate text-xs text-stone-500">Tạo job · xếp AE · tra cứu · đối soát</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Badge tone="violet" className="hidden sm:inline-flex">
            gemini-3.5-flash-lite
          </Badge>
          {messages.length > 0 ? (
            <button type="button" onClick={() => setConfirmClear(true)} className="inline-flex h-9 items-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold text-stone-500 transition hover:bg-stone-100 hover:text-stone-800" title="Hội thoại mới">
              <RotateCcw size={14} /> <span className="hidden sm:inline">Hội thoại mới</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Messages */}
      <div ref={scrollRef} className="thin-scrollbar flex-1 overflow-y-auto px-3 py-4 sm:px-4">
        {messages.length === 0 && !sending ? (
          <div className="flex min-h-full flex-col items-center justify-center py-4">
            <div className="w-full max-w-xl text-center">
              <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-orange-500 via-orange-600 to-rose-600 text-white shadow-lg shadow-orange-600/25">
                <Sparkles size={26} />
              </span>
              <h2 className="mt-4 text-xl font-extrabold tracking-tight text-stone-900 sm:text-2xl">
                Xin chào {firstName}! Mình giúp gì được cho bạn?
              </h2>
              <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-stone-600">
                Nhắn tự nhiên bằng tiếng Việt hoặc bấm nút micro để nói. Mình có thể tạo job, phân công AE, kiểm tra trùng lịch, sửa job, xem doanh thu và đối soát công nợ.
              </p>
              <div className="mt-6 grid grid-cols-1 gap-2 text-left sm:grid-cols-2">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => void send(s)}
                    className="group flex items-start gap-2 rounded-2xl bg-white px-3.5 py-3 text-sm font-medium leading-snug text-stone-700 ring-1 ring-stone-200 transition hover:-translate-y-0.5 hover:bg-orange-50/60 hover:text-stone-900 hover:ring-orange-300 active:scale-[0.99]"
                  >
                    <Sparkles size={15} className="mt-0.5 shrink-0 text-orange-500" />
                    <span>{s}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-4">
            {messages.map((m) =>
              m.role === "user" ? (
                <div key={m.id} className="animate-rise flex justify-end">
                  <div className="max-w-[88%] rounded-2xl rounded-br-md bg-orange-600 px-3.5 py-2.5 text-[15px] leading-relaxed text-white shadow-sm sm:max-w-[80%]">
                    <p className="whitespace-pre-wrap break-words">{m.text}</p>
                  </div>
                </div>
              ) : (
                <div key={m.id} className="animate-rise flex items-start gap-2.5">
                  <span className={cn("mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-xl text-white shadow-sm", m.failed ? "bg-rose-500" : "bg-gradient-to-br from-orange-500 to-rose-500")}>
                    {m.failed ? <CircleAlert size={16} /> : <Sparkles size={16} />}
                  </span>
                  <div className="min-w-0 flex-1 space-y-2.5">
                    <div
                      className={cn(
                        "inline-block max-w-full rounded-2xl rounded-tl-md px-3.5 py-2.5 text-[15px] leading-relaxed break-words shadow-sm ring-1",
                        m.failed ? "bg-rose-50 text-rose-800 ring-rose-200" : "bg-stone-50 text-stone-800 ring-stone-200/80"
                      )}
                    >
                      <RichText text={m.text} />
                    </div>
                    {m.jobs && m.jobs.length > 0 ? (
                      <div className="space-y-2.5">
                        {m.jobs.map((job) => (
                          <ChatJobCard
                            key={job.id}
                            job={job}
                            crew={crew}
                            onEdit={(j) => onEditJob(j.id, j)}
                            onDelete={(j) => setDeleteTarget(j)}
                            onApproveEmail={(j, a) => setEmailTargets([{ job: j, assignment: a }])}
                            onQuickGmail={(j, a) => setQuickGmail({ job: j, assignment: a })}
                          />
                        ))}
                      </div>
                    ) : null}
                  </div>
                </div>
              )
            )}

            {sending ? (
              <div className="animate-rise flex items-start gap-2.5">
                <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-orange-500 to-rose-500 text-white shadow-sm">
                  <Sparkles size={16} />
                </span>
                <div className="inline-flex items-center gap-2 rounded-2xl rounded-tl-md bg-stone-50 px-4 py-3 text-sm text-stone-600 shadow-sm ring-1 ring-stone-200/80">
                  <span className="flex items-center gap-1">
                    <span className="typing-dot h-1.5 w-1.5 rounded-full bg-orange-500" />
                    <span className="typing-dot h-1.5 w-1.5 rounded-full bg-orange-500" />
                    <span className="typing-dot h-1.5 w-1.5 rounded-full bg-orange-500" />
                  </span>
                  <span>Đang suy nghĩ và kiểm tra dữ liệu…</span>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </div>

      {/* Composer */}
      <div className="shrink-0 border-t border-stone-100 bg-white px-3 pb-3 pt-2.5 sm:px-4">
        {listening ? (
          <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-rose-600">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400 opacity-75" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-rose-500" />
            </span>
            Đang nghe… hãy nói yêu cầu bằng tiếng Việt, bấm micro lần nữa để dừng.
          </p>
        ) : null}
        <form onSubmit={handleSubmit} className="flex items-end gap-2 rounded-2xl bg-stone-100 p-1.5 ring-1 ring-inset ring-stone-200 transition focus-within:bg-white focus-within:ring-orange-400">
          <button
            type="button"
            onClick={toggleMic}
            aria-label={listening ? "Dừng nhập giọng nói" : "Nhập bằng giọng nói tiếng Việt"}
            title={listening ? "Dừng ghi âm" : "Nhập bằng giọng nói (tiếng Việt)"}
            className={cn(
              "grid h-10 w-10 shrink-0 place-items-center rounded-xl transition active:scale-95",
              listening ? "mic-live bg-rose-600 text-white" : "bg-white text-stone-600 shadow-sm ring-1 ring-stone-200 hover:text-orange-600"
            )}
          >
            <Mic size={18} />
          </button>
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={1}
            enterKeyHint="send"
            placeholder="Nhắn cho trợ lý… vd: Tạo job cưới GC-02 thứ Bảy này ở Quận 1, 2 AE"
            aria-label="Tin nhắn cho trợ lý AI"
            className="field-sizing-content max-h-36 min-h-[40px] flex-1 resize-none bg-transparent px-1 py-2 text-base leading-snug text-stone-900 outline-none placeholder:text-stone-400"
          />
          <button
            type="submit"
            disabled={sending || input.trim().length === 0}
            aria-label="Gửi tin nhắn"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-orange-600 text-white shadow-sm transition hover:bg-orange-700 active:scale-95 disabled:cursor-not-allowed disabled:bg-stone-300 disabled:text-stone-500"
          >
            {sending ? <Spinner size={18} /> : <Send size={17} />}
          </button>
        </form>
        <p className="mt-1.5 hidden text-center text-[11px] text-stone-400 sm:block">
          Enter để gửi · Shift + Enter để xuống dòng · Trợ lý chỉ thao tác trên dữ liệu của chính bạn.
        </p>
      </div>
    </section>

    {confirmClear ? (
      <Modal
        title="Hội thoại mới"
        onClose={() => setConfirmClear(false)}
        maxWidth="sm:max-w-sm"
        footer={
          <div className="flex gap-2">
            <button type="button" onClick={() => setConfirmClear(false)} className={cn(btnSecondary, "h-11 flex-1")}>
              Hủy
            </button>
            <button type="button" onClick={clearChat} className={cn(btnDanger, "h-11 flex-1")}>
              Xóa & bắt đầu mới
            </button>
          </div>
        }
      >
        <p className="text-sm leading-relaxed text-stone-600">
          Xóa khung chat này để bắt đầu cuộc trò chuyện mới? Lịch sử chat trên máy và trên Supabase của tài khoản sẽ bị xóa.
        </p>
      </Modal>
    ) : null}

    {quickGmail ? (
      <QuickGmailModal
        key={quickGmail.assignment.id}
        job={quickGmail.job}
        assignment={quickGmail.assignment}
        onClose={() => setQuickGmail(null)}
        onDone={async (updated) => {
          const targetJob = quickGmail.job;
          setQuickGmail(null);
          await reload();
          setEmailTargets([{ job: targetJob, assignment: updated }]);
        }}
        toast={toast}
      />
    ) : null}

    {emailTargets.length > 0 ? (
      <JobEmailApproval
        key={`${emailTargets[0]?.assignment.id ?? "mail"}-${emailTargets.length}`}
        targets={emailTargets}
        ownerName={profile?.full_name}
        onClose={() => setEmailTargets([])}
        onSent={reload}
        toast={toast}
      />
    ) : null}

    {deleteTarget ? (
      <JobDeleteDialog
        key={deleteTarget.id}
        job={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onDone={async (mode) => {
          const targetId = deleteTarget.id;
          const nextStatus = mode === "deleted" ? "Đã xóa" : "Đã hủy";
          setMessages((prev) =>
            prev.map((m) =>
              m.jobs && m.jobs.some((j) => j.id === targetId)
                ? { ...m, jobs: m.jobs.map((j) => (j.id === targetId ? { ...j, status: nextStatus } : j)) }
                : m
            )
          );
          await reload();
        }}
        toast={toast}
      />
    ) : null}
    </>
  );
}
