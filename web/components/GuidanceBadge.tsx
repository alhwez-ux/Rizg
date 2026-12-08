"use client";

import { followedGuidance, guidanceBadgeClass, type GuidanceReading } from "@/lib/followedGuidance";
import { useConfirmedReading } from "@/lib/readingHold";

export function GuidanceBadge({
  report,
  symbol = "",
  className = "",
}: {
  report: GuidanceReading | null;
  symbol?: string;
  className?: string;
}) {
  const raw = report ? followedGuidance(report) : null;
  const guidance = useConfirmedReading(symbol ? `guide:${symbol}` : "", symbol ? raw : null) ?? raw;
  if (!guidance) return null;
  return (
    <span
      data-guidance={guidance}
      className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-bold leading-none ${guidanceBadgeClass(guidance)} ${className}`}
    >
      {guidance}
    </span>
  );
}
