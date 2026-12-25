"use client";

import { useMemo, useState } from "react";
import { Check, ChevronDown, X } from "lucide-react";
import { VIETNAM_BANKS, getVietnamBank, normalizeVietnamBankCode } from "@/lib/vietqr";
import { cn } from "@/lib/utils";
import { inputCls } from "./ui";

export default function BankCombobox({
  id,
  value,
  onChange,
  disabled = false,
}: {
  id: string;
  value: string;
  onChange: (bankCode: string) => void;
  disabled?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const selectedBank = getVietnamBank(value);
  const selectedCode = normalizeVietnamBankCode(value);
  const selectedLabel = selectedBank ? `${selectedBank.code} · ${selectedBank.shortName}` : value;

  const filteredBanks = useMemo(() => {
    const needle = query.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").trim().toLowerCase();
    if (!needle) return VIETNAM_BANKS;
    return VIETNAM_BANKS.filter((bank) =>
      `${bank.code} ${bank.shortName} ${bank.name}`
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/đ/gi, "d")
        .toLowerCase()
        .includes(needle)
    );
  }, [query]);

  const chooseBank = (code: string) => {
    const bank = VIETNAM_BANKS.find((item) => item.code === code);
    if (!bank) return;
    onChange(bank.code);
    setQuery(`${bank.code} · ${bank.shortName}`);
    setOpen(false);
  };

  return (
    <div className="relative">
      <div className="relative">
        <input
          id={id}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={`${id}-options`}
          autoComplete="off"
          disabled={disabled}
          className={cn(inputCls, "pr-16")}
          value={open ? query : selectedLabel}
          onFocus={() => {
            setQuery(selectedLabel);
            setOpen(true);
            setActiveIndex(0);
          }}
          onBlur={() => {
            window.setTimeout(() => {
              setOpen(false);
            }, 120);
          }}
          onChange={(event) => {
            setQuery(event.target.value);
            onChange("");
            setOpen(true);
            setActiveIndex(0);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" && filteredBanks.length) {
              event.preventDefault();
              setOpen(true);
              setActiveIndex((index) => (index + 1) % filteredBanks.length);
            } else if (event.key === "ArrowUp" && filteredBanks.length) {
              event.preventDefault();
              setActiveIndex((index) => (index - 1 + filteredBanks.length) % filteredBanks.length);
            } else if (event.key === "Enter" && open && filteredBanks[activeIndex]) {
              event.preventDefault();
              chooseBank(filteredBanks[activeIndex].code);
            } else if (event.key === "Escape") {
              setOpen(false);
            }
          }}
          placeholder="Gõ mã hoặc tên ngân hàng"
        />
        {query || value ? (
          <button
            type="button"
            aria-label="Xóa ngân hàng đã chọn"
            title="Xóa ngân hàng"
            disabled={disabled}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              onChange("");
              setQuery("");
              setOpen(false);
            }}
            className="absolute right-8 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-lg text-stone-400 hover:bg-stone-100 hover:text-stone-700 disabled:opacity-50"
          >
            <X size={15} />
          </button>
        ) : null}
        <ChevronDown size={15} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-stone-400" />
      </div>
      {open ? (
        <ul
          id={`${id}-options`}
          role="listbox"
          aria-label="Danh sách ngân hàng"
          className="absolute z-40 mt-1 max-h-60 w-full overflow-y-auto rounded-xl border border-stone-200 bg-white p-1 shadow-xl"
        >
          {filteredBanks.length ? filteredBanks.map((bank, index) => (
            <li key={bank.code} role="option" aria-selected={selectedCode === bank.code}>
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => chooseBank(bank.code)}
                className={cn(
                  "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left transition",
                  index === activeIndex ? "bg-orange-50" : "hover:bg-stone-50"
                )}
              >
                <span className="min-w-12 rounded-md bg-stone-100 px-1.5 py-1 text-center text-xs font-extrabold text-stone-700">
                  {bank.code}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-stone-800">{bank.shortName}</span>
                  <span className="block truncate text-[11px] text-stone-500">{bank.name}</span>
                </span>
                {selectedCode === bank.code ? <Check size={15} className="shrink-0 text-emerald-600" /> : null}
              </button>
            </li>
          )) : (
            <li className="px-3 py-3 text-sm text-stone-500">Không tìm thấy ngân hàng phù hợp.</li>
          )}
        </ul>
      ) : null}
    </div>
  );
}
