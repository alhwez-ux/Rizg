"use client";

import type { ReactNode } from "react";

import { ar } from "@/lib/ar";
import { priceZoneAlertClass, priceZoneClass, type PriceZoneReading } from "@/lib/priceZone";

export function PriceZoneHint({
  reading,
  children,
  className = "",
  override = false,
}: {
  reading: PriceZoneReading;
  children: ReactNode;
  className?: string;
  override?: boolean;
}) {
  const tint = override ? priceZoneAlertClass() : priceZoneClass(reading.zone);
  const title = override ? undefined : reading.tooltip || undefined;
  if (!override && (reading.zone === "neutral" || !reading.tooltip)) {
    return <span className={className}>{children}</span>;
  }
  return (
    <span
      title={title}
      aria-label={title}
      data-price-zone={override ? "alert" : reading.zone}
      className={`inline-flex max-w-full rounded-md px-1 py-0.5 ${tint} ${className}`}
    >
      {children}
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
                ? "bg-slate-500/20 text-zinc-50"
                : id === "resistance"
                  ? "bg-stone-500/20 text-zinc-50"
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
