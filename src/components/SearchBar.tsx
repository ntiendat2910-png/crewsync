"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeftRight, CalendarDays, MapPin, Navigation, Pencil, Search, Users, X } from "lucide-react";
import { useCrewData } from "./CrewDataProvider";
import { Avatar } from "./ui";
import type { CrewMember } from "@/lib/types";
import { buildMapsUrl, cn, formatDateShort, normalizeVi } from "@/lib/utils";

interface SearchBarProps {
  onOpenJob: (jobId: string) => void;
  onReconcile: (target: { crewId?: string; email?: string; jobId?: string }) => void;
  onEditCrew: (member: CrewMember) => void;
}

export default function SearchBar({ onOpenJob, onReconcile, onEditCrew }: SearchBarProps) {
  const { crew, jobs } = useCrewData();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const q = normalizeVi(query);

  const crewMatches = useMemo(() => {
    if (!q) return [];
    return crew
      .filter((c) => [c.full_name, c.email, c.phone, c.main_role, c.notes].some((v) => v && normalizeVi(v).includes(q)))
      .slice(0, 5);
  }, [crew, q]);

  const jobMatches = useMemo(() => {
    if (!q) return [];
    return jobs
      .filter((j) => {
        const hay = [
          j.title,
          j.location,
          j.area_code,
          j.package_code,
          j.notes,
          j.time_range,
          formatDateShort(j.job_date),
          j.status,
          ...j.assignments.map((a) => `${a.worker_name ?? ""} ${a.worker_email ?? ""}`),
        ];
        return hay.some((v) => v && normalizeVi(v).includes(q));
      })
      .slice(0, 6);
  }, [jobs, q]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const root = rootRef.current;
      if (root && e.target instanceof Node && !root.contains(e.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const close = () => {
    setOpen(false);
    setQuery("");
    inputRef.current?.blur();
  };

  const showPanel = open && q.length > 0;
  const noResults = showPanel && crewMatches.length === 0 && jobMatches.length === 0;

  return (
    <div ref={rootRef} className="relative w-full">
      <div className="relative">
        <Search size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400" />
        <input
          ref={inputRef}
          type="search"
          enterKeyHint="search"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          placeholder="Tìm AE, tên job, địa điểm… (gõ không dấu được)"
          aria-label="Tìm kiếm nhân sự và job"
          className="h-11 w-full rounded-2xl border-0 bg-white pl-10 pr-10 text-[15px] text-stone-900 shadow-sm ring-1 ring-stone-200 outline-none transition placeholder:text-stone-400 focus:ring-2 focus:ring-orange-500 [&::-webkit-search-cancel-button]:hidden"
        />
        {query ? (
          <button
            type="button"
            aria-label="Xóa tìm kiếm"
            onClick={() => {
              setQuery("");
              inputRef.current?.focus();
            }}
            className="absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full text-stone-400 transition hover:bg-stone-100 hover:text-stone-700"
          >
            <X size={16} />
          </button>
        ) : null}
      </div>

      {showPanel ? (
        <div className="animate-rise thin-scrollbar absolute left-0 right-0 top-full z-40 mt-2 max-h-[68dvh] overflow-y-auto rounded-2xl bg-white shadow-2xl shadow-stone-900/15 ring-1 ring-stone-200">
          {noResults ? (
            <div className="px-4 py-6 text-center">
              <p className="text-sm font-semibold text-stone-700">Không tìm thấy kết quả cho “{query.trim()}”</p>
              <p className="mt-1 text-xs text-stone-500">Thử tên AE, tên job, địa điểm hoặc ngày (vd 27/12).</p>
            </div>
          ) : null}

          {crewMatches.length > 0 ? (
            <div className="border-b border-stone-100">
              <p className="flex items-center gap-1.5 px-4 pb-1 pt-3 text-[11px] font-bold uppercase tracking-wider text-stone-400">
                <Users size={13} /> Nhân sự (AE) · {crewMatches.length}
              </p>
              {crewMatches.map((c) => (
                <div key={c.id} className="flex items-center gap-1 px-2 py-1">
                  <button type="button" onClick={() => { onReconcile({ crewId: c.id, email: c.email ?? undefined }); close(); }} className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-2 py-2 text-left transition hover:bg-stone-50 active:bg-stone-100">
                    <Avatar name={c.full_name} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-stone-900">
                        {c.full_name}
                        {c.main_role ? <span className="ml-1.5 font-normal text-stone-500">· {c.main_role}</span> : null}
                      </span>
                      <span className="block truncate text-xs text-stone-500">
                        {[c.email, c.phone].filter(Boolean).join(" · ") || "Chưa có liên hệ"}
                      </span>
                    </span>
                    <span className="hidden shrink-0 items-center gap-1 rounded-lg bg-orange-50 px-2 py-1 text-xs font-semibold text-orange-700 sm:inline-flex">
                      <ArrowLeftRight size={12} /> Đối soát
                    </span>
                  </button>
                  <button type="button" title="Sửa thông tin AE" aria-label={`Sửa ${c.full_name}`} onClick={() => { onEditCrew(c); close(); }} className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-stone-500 transition hover:bg-stone-100 hover:text-stone-900">
                    <Pencil size={15} />
                  </button>
                </div>
              ))}
            </div>
          ) : null}

          {jobMatches.length > 0 ? (
            <div>
              <p className="flex items-center gap-1.5 px-4 pb-1 pt-3 text-[11px] font-bold uppercase tracking-wider text-stone-400">
                <CalendarDays size={13} /> Job · {jobMatches.length}
              </p>
              {jobMatches.map((j) => {
                const maps = buildMapsUrl(j.location, j.maps_url);
                return (
                  <div key={j.id} className="flex items-center gap-1 px-2 py-1">
                    <button type="button" onClick={() => { onOpenJob(j.id); close(); }} className="flex min-w-0 flex-1 items-start gap-3 rounded-xl px-2 py-2 text-left transition hover:bg-stone-50 active:bg-stone-100">
                      <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-orange-50 text-orange-600">
                        <MapPin size={15} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-stone-900">{j.title}</span>
                        <span className="block truncate text-xs text-stone-500">
                          {formatDateShort(j.job_date)}
                          {j.time_range ? ` · ${j.time_range}` : ""}
                          {j.location ? ` · ${j.location}` : ""}
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      title="Xem đối soát"
                      aria-label={`Đối soát job ${j.title}`}
                      onClick={() => {
                        const first = j.assignments[0];
                        onReconcile({ jobId: j.id, email: first?.worker_email ?? undefined });
                        close();
                      }}
                      className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-stone-500 transition hover:bg-orange-50 hover:text-orange-700"
                    >
                      <ArrowLeftRight size={16} />
                    </button>
                    {maps ? (
                      <a
                        href={maps}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Chỉ đường Google Maps"
                        aria-label={`Chỉ đường tới ${j.title}`}
                        className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-xl text-stone-500 transition hover:bg-sky-50 hover:text-sky-700")}
                      >
                        <Navigation size={16} />
                      </a>
                    ) : null}
                    <button
                      type="button"
                      title="Chỉnh sửa job"
                      aria-label={`Chỉnh sửa job ${j.title}`}
                      onClick={() => { onOpenJob(j.id); close(); }}
                      className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-stone-500 transition hover:bg-stone-100 hover:text-stone-900"
                    >
                      <Pencil size={16} />
                    </button>
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
