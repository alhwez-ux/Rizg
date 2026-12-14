import type { MarketAlert } from "@/lib/notifications";
import { formatSurgePrice, surgeUpsideRoom } from "@/lib/surgeFacts";

/** Compact سعر الإشارة / الهدف القريب / قوة السيولة row for one انطلاقة لحظية alert. */
export function SurgeAlertFacts({ alert }: { alert: MarketAlert }) {
  if (alert.kind !== "surge") return null;
  const price = formatSurgePrice(alert.alertPrice);
  const target = formatSurgePrice(alert.targetPrice);
  const room = surgeUpsideRoom(alert.alertPrice, alert.targetPrice);
  const liquidity =
    alert.liquidityState === "strong"
      ? alert.liquidityMultiple != null
        ? `قوية ×${alert.liquidityMultiple.toFixed(2)}`
        : "قوية"
      : alert.liquidityState === "absent"
        ? "غير متوفرة"
        : null;
  if (!price && !target && !liquidity && !alert.retrace) return null;
  return (
    <div data-surge-facts className="flex min-w-0 flex-wrap items-center gap-1.5">
      {price ? <Fact label="سعر الإشارة" value={price} tone="text-[#f6c445]" /> : null}
      {target ? (
        <Fact label="الهدف القريب المتوقع" value={room ? `${target}  ${room}` : target} tone="text-emerald-300" />
      ) : null}
      {liquidity ? <Fact label="قوة السيولة" value={liquidity} tone={alert.liquidityState === "strong" ? "text-sky-200" : "text-zinc-300"} /> : null}
      {alert.retrace ? (
        <span className="max-w-full rounded-full border border-amber-400/40 bg-amber-400/10 px-2 py-0.5 text-[11px] font-bold leading-none text-amber-100">
          تراجع دون سعر الإشارة
        </span>
      ) : null}
    </div>
  );
}

function Fact({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <span className="inline-flex max-w-full items-baseline gap-1 rounded-full border border-zinc-700/80 bg-zinc-950/50 px-2 py-0.5 text-[11px] leading-none">
      <span className="text-zinc-400">{label}</span>
      <span dir="ltr" className={`font-mono font-bold tabular-nums ${tone}`}>
        {value}
      </span>
    </span>
  );
}
