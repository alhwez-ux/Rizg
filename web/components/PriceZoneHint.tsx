"use client";

import { useState, type ReactNode } from "react";

import { ar } from "@/lib/ar";
import { priceZoneClass, type PriceZoneReading } from "@/lib/priceZone";

export function PriceZoneHint({
  reading,
  children,
  className = "",
}: {
  reading: PriceZoneReading;
  children: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const tint = priceZoneClass(reading.zone);
  if (reading.zone === "neutral" || !reading.tooltip) {
    return <span className={className}>{children}</span>;
  }
  return (
    <span className={`group relative inline-flex max-w-full ${className}`}>
      <button
        type="button"
        title={reading.tooltip}
        aria-label={reading.tooltip}
        data-price-zone={reading.zone}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setOpen((value) => !value);
        }}
        className={`rounded-md px-1 py-0.5 ${tint}`}
      >
        {children}
      </button>
      <span
        role="tooltip"
        className={`absolute start-1/2 top-full z-20 mt-1 w-max max-w-[14rem] -translate-x-1/2 rounded-lg border border-zinc-600 bg-zinc-950 px-2 py-1 text-[10px] font-semibold text-zinc-100 shadow-lg ${
          open ? "block" : "hidden group-hover:block"
        }`}
      >
        {reading.tooltip}
      </span>
    </span>
  );
}

export function PriceZoneFilterChips({
  value,
  onChange,
}: {
  value: "all" | "support" | "resistance";
  onChange: (next: "all" | "support" | "resistance") => void;
}) {
  const chips = [
    ["all", ar.priceZoneAll],
    ["support", ar.priceZoneSupport],
    ["resistance", ar.priceZoneResistance],
  ] as const;
  return (
    <span className="inline-flex overflow-hidden rounded-full border border-zinc-700 text-[11px] font-bold" data-price-zone-filter>
      {chips.map(([id, label]) => (
        <button
          key={id}
          type="button"
          aria-pressed={value === id}
          onClick={() => onChange(id)}
          className={`px-2.5 py-1 ${
            value === id
              ? id === "support"
                ? "bg-emerald-500/20 text-emerald-50"
                : id === "resistance"
                  ? "bg-amber-500/20 text-amber-50"
                  : "bg-cyan-500/20 text-cyan-50"
              : "text-zinc-400"
          }`}
        >
          {label}
        </button>
      ))}
    </span>
  );
}
