import { dataCompleteness, type CompletenessReading } from "@/lib/dataCompleteness";

export function DataCompletenessBadge({
  symbol,
  report,
}: {
  symbol: string;
  report: CompletenessReading | null;
}) {
  const notice = dataCompleteness(symbol, report);
  if (!notice) return null;
  return (
    <span
      data-completeness={notice.label}
      title={notice.title}
      aria-label={notice.title}
      className="data-gap box-border inline-flex min-w-0 max-w-full items-center overflow-hidden text-ellipsis whitespace-nowrap rounded-full border px-1.5 py-0.5 text-[10px] font-bold leading-none"
    >
      {notice.label}
    </span>
  );
}
