import { ar } from "@/lib/ar";
import { continuationRead } from "@/lib/continuation";
import { PATH_DOWN_LABEL, PATH_UP_LABEL, sessionPath } from "@/lib/sessionPath";

export function PathBadge({
  price,
  vwap,
  change,
}: {
  price?: number | null;
  vwap?: number | null;
  change?: number | null;
}) {
  const path = sessionPath({ price, vwap, change });
  if (!path) return null;
  const up = path === "up";
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-bold ${
        up
          ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-200"
          : "border-rose-400/40 bg-rose-500/15 text-rose-200"
      }`}
    >
      {up ? PATH_UP_LABEL : PATH_DOWN_LABEL}
    </span>
  );
}

export function ContinuationBadge({
  price,
  vwap,
  high,
  low,
  change,
}: {
  price?: number | null;
  vwap?: number | null;
  high?: number | null;
  low?: number | null;
  change?: number | null;
}) {
  const read = continuationRead({ price, vwap, high, low, change });
  if (!read) return null;
  const tone =
    read.kind === "up"
      ? "border-emerald-400/40 bg-emerald-500/10 text-emerald-100"
      : read.kind === "down"
        ? "border-rose-400/40 bg-rose-500/10 text-rose-100"
        : "border-amber-400/40 bg-amber-500/10 text-amber-100";
  const money = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (
    <span className={`inline-flex max-w-full flex-wrap items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-bold leading-tight ${tone}`}>
      {read.kind === "range" ? (
        <>
          {ar.tasiContinueRange} {ar.tasiLampBetween}{" "}
          <span dir="ltr" className="font-mono tabular-nums">
            {money(read.low)}
          </span>{" "}
          {ar.tasiLampAnd}{" "}
          <span dir="ltr" className="font-mono tabular-nums">
            {money(read.high)}
          </span>
        </>
      ) : (
        <>
          {read.kind === "up" ? ar.tasiContinueUp : ar.tasiContinueDown} {ar.tasiLampAt}{" "}
          <span dir="ltr" className="font-mono tabular-nums">
            {money(read.level)}
          </span>
        </>
      )}
    </span>
  );
}
