"use client";

import { useEffect, type ReactNode } from "react";
import { CheckCircle2, Clock, Loader2, X, XCircle, type LucideIcon } from "lucide-react";
import { RESPONSE_LABELS, type AssignmentResponseStatus } from "@/lib/types";
import { cn, initials, isCancelledStatus, isDoneStatus, normalizeVi } from "@/lib/utils";

export type Tone = "stone" | "orange" | "amber" | "emerald" | "rose" | "sky" | "violet";

/* ------------------------------------------------------------------ */
/* Shared class strings                                                */
/* ------------------------------------------------------------------ */

export const inputCls =
  "w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-base text-stone-900 placeholder:text-stone-400 shadow-sm outline-none transition focus:border-orange-500 focus:ring-[3px] focus:ring-orange-500/15 disabled:cursor-not-allowed disabled:bg-stone-100 disabled:text-stone-500";

export const labelCls = "mb-1.5 block text-sm font-semibold text-stone-700";

export const btnPrimary =
  "inline-flex items-center justify-center gap-2 rounded-xl bg-orange-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-orange-700 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60";

export const btnSecondary =
  "inline-flex items-center justify-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-stone-800 shadow-sm ring-1 ring-inset ring-stone-300 transition hover:bg-stone-50 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60";

export const btnSoft =
  "inline-flex items-center justify-center gap-1.5 rounded-xl bg-orange-50 px-3 py-2 text-sm font-semibold text-orange-700 ring-1 ring-inset ring-orange-200 transition hover:bg-orange-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60";

export const btnGhost =
  "inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold text-stone-600 transition hover:bg-stone-100 hover:text-stone-900 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60";

export const btnDanger =
  "inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-rose-700 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60";

/* ------------------------------------------------------------------ */
/* Badges                                                              */
/* ------------------------------------------------------------------ */

const TONE_CLS: Record<Tone, string> = {
  stone: "bg-stone-100 text-stone-700 ring-stone-200",
  orange: "bg-orange-50 text-orange-700 ring-orange-200",
  amber: "bg-amber-50 text-amber-800 ring-amber-200",
  emerald: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  rose: "bg-rose-50 text-rose-700 ring-rose-200",
  sky: "bg-sky-50 text-sky-700 ring-sky-200",
  violet: "bg-violet-50 text-violet-700 ring-violet-200",
};

export function Badge({
  tone = "stone",
  children,
  icon: Icon,
  className,
}: {
  tone?: Tone;
  children: ReactNode;
  icon?: LucideIcon;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset",
        TONE_CLS[tone],
        className
      )}
    >
      {Icon ? <Icon size={13} strokeWidth={2.4} /> : null}
      {children}
    </span>
  );
}

export function jobStatusTone(status: string | null | undefined): Tone {
  const n = normalizeVi(status);
  if (!n) return "stone";
  if (isCancelledStatus(status)) return "rose";
  if (isDoneStatus(status)) return "emerald";
  if (n.includes("dang") || n.includes("doing")) return "sky";
  if (n.includes("moi") || n.includes("cho") || n.includes("sap")) return "amber";
  return "orange";
}

export function JobStatusBadge({ status }: { status: string | null | undefined }) {
  const label = (status ?? "").trim() || "Chưa xác định";
  return <Badge tone={jobStatusTone(status)}>{label}</Badge>;
}

export function PaymentBadge({ status, className }: { status: string | null | undefined; className?: string }) {
  const paid = (status ?? "").trim() === "Đã trả";
  return (
    <Badge tone={paid ? "emerald" : "amber"} icon={paid ? CheckCircle2 : Clock} className={className}>
      {paid ? "Đã trả" : "Chưa chuyển công"}
    </Badge>
  );
}

/** Trạng thái phản hồi của AE trên một phân công: Chờ nhận / Đã nhận / Đã từ chối. */
export function ResponseBadge({
  status,
  pendingLabel = RESPONSE_LABELS.pending,
}: {
  status: AssignmentResponseStatus | null | undefined;
  pendingLabel?: string;
}) {
  const value = status ?? "pending";
  const tone: Tone = value === "accepted" ? "emerald" : value === "declined" ? "rose" : "amber";
  const Icon = value === "accepted" ? CheckCircle2 : value === "declined" ? XCircle : Clock;
  return (
    <Badge tone={tone} icon={Icon}>
      {value === "pending" ? pendingLabel : RESPONSE_LABELS[value]}
    </Badge>
  );
}

/* ------------------------------------------------------------------ */
/* Small pieces                                                        */
/* ------------------------------------------------------------------ */

export function Spinner({ size = 16, className }: { size?: number; className?: string }) {
  return <Loader2 size={size} className={cn("animate-spin", className)} aria-hidden />;
}

const AVATAR_GRADIENTS = [
  "from-orange-500 to-rose-500",
  "from-sky-500 to-indigo-500",
  "from-emerald-500 to-teal-600",
  "from-violet-500 to-fuchsia-500",
  "from-amber-500 to-orange-600",
  "from-rose-500 to-pink-600",
  "from-cyan-500 to-blue-600",
];

export function Avatar({ name, size = "md" }: { name: string | null | undefined; size?: "sm" | "md" | "lg" }) {
  const label = (name ?? "").trim() || "?";
  let hash = 0;
  for (let i = 0; i < label.length; i += 1) hash = (hash * 31 + label.charCodeAt(i)) >>> 0;
  const grad = AVATAR_GRADIENTS[hash % AVATAR_GRADIENTS.length];
  const sizeCls = size === "sm" ? "h-8 w-8 text-[11px]" : size === "lg" ? "h-12 w-12 text-base" : "h-10 w-10 text-sm";
  return (
    <span
      className={cn(
        "inline-grid shrink-0 place-items-center rounded-full bg-gradient-to-br font-bold text-white shadow-sm",
        grad,
        sizeCls
      )}
      aria-hidden
    >
      {initials(label)}
    </span>
  );
}

/** Minimal markdown-ish renderer: **bold** + line breaks. */
export function RichText({ text }: { text: string }) {
  const lines = text.split("\n");
  return (
    <>
      {lines.map((line, i) => {
        if (!line.trim()) return <span key={i} className="block h-2.5" aria-hidden />;
        const parts = line.split(/(\*\*[^*]+\*\*)/g);
        return (
          <span key={i} className="block">
            {parts.map((part, j) =>
              part.startsWith("**") && part.endsWith("**") && part.length > 4 ? (
                <strong key={j} className="font-bold text-stone-900">
                  {part.slice(2, -2)}
                </strong>
              ) : (
                <span key={j}>{part}</span>
              )
            )}
          </span>
        );
      })}
    </>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  tone = "orange",
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: ReactNode;
  tone?: Tone;
}) {
  return (
    <div className="flex flex-col items-center rounded-3xl border border-dashed border-stone-300 bg-white/70 px-6 py-10 text-center">
      <div
        className={cn(
          "grid h-14 w-14 place-items-center rounded-2xl ring-1 ring-inset",
          tone === "stone" ? TONE_CLS.stone : TONE_CLS[tone]
        )}
      >
        <Icon size={26} strokeWidth={2} />
      </div>
      <h3 className="mt-4 text-base font-bold text-stone-900">{title}</h3>
      {description ? <p className="mt-1.5 max-w-md text-sm leading-relaxed text-stone-600">{description}</p> : null}
      {action ? <div className="mt-5 flex flex-wrap items-center justify-center gap-2">{action}</div> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Modal                                                               */
/* ------------------------------------------------------------------ */

export function Modal({
  title,
  subtitle,
  onClose,
  children,
  footer,
  maxWidth = "sm:max-w-2xl",
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  maxWidth?: string;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose]);

  return (
    <div
      className="animate-fade fixed inset-0 z-50 flex items-end justify-center bg-stone-950/50 backdrop-blur-[2px] sm:items-center sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cn(
          "animate-pop flex max-h-[93dvh] w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:max-h-[90dvh] sm:rounded-3xl",
          maxWidth
        )}
      >
        <div className="flex items-start justify-between gap-3 border-b border-stone-200 px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-lg font-bold leading-snug text-stone-900">{title}</h2>
            {subtitle ? <p className="mt-0.5 text-sm text-stone-500">{subtitle}</p> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-stone-500 transition hover:bg-stone-100 hover:text-stone-800 active:scale-95"
          >
            <X size={20} />
          </button>
        </div>
        <div className="thin-scrollbar flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer ? (
          <div className="border-t border-stone-200 bg-stone-50/80 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
