import { followedGuidance, guidanceBadgeClass, type GuidanceReading } from "@/lib/followedGuidance";

export function GuidanceBadge({ report, className = "" }: { report: GuidanceReading | null; className?: string }) {
  if (!report) return null;
  const guidance = followedGuidance(report);
  return (
    <span
      data-guidance={guidance}
      className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-bold leading-none ${guidanceBadgeClass(guidance)} ${className}`}
    >
      {guidance}
    </span>
  );
}
