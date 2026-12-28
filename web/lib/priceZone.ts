/** Nearby support/resistance band, percent of last price. */
export const PRICE_ZONE_TOLERANCE_PCT = 1;

export type PriceZoneKind = "support" | "resistance";
export type PriceZoneFilter = "all" | PriceZoneKind;

export interface PriceLevel {
  price: number;
  source: string;
  kind: PriceZoneKind;
}

export interface PriceZoneReading {
  zone: PriceZoneKind | "neutral";
  distancePct: number | null;
  level: number | null;
  source: string | null;
  label: string;
  tooltip: string;
}

function positive(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value) && value > 0 ? value : null;
}

export function distancePct(price: number, level: number): number {
  return (Math.abs(price - level) / price) * 100;
}

export function supportLevel(price: number | null | undefined, level: number | null | undefined, source: string): PriceLevel | null {
  const last = positive(price);
  const mark = positive(level);
  if (last == null || mark == null || mark > last) return null;
  return { price: mark, source, kind: "support" };
}

export function resistanceLevel(price: number | null | undefined, level: number | null | undefined, source: string): PriceLevel | null {
  const last = positive(price);
  const mark = positive(level);
  if (last == null || mark == null || mark < last) return null;
  return { price: mark, source, kind: "resistance" };
}

export function emaLevel(price: number | null | undefined, ema: number | null | undefined, source: string): PriceLevel | null {
  const last = positive(price);
  const mark = positive(ema);
  if (last == null || mark == null) return null;
  return { price: mark, source, kind: mark <= last ? "support" : "resistance" };
}

export function readPriceZone(
  price: number | null | undefined,
  levels: Array<PriceLevel | null | undefined>,
  tolerancePct = PRICE_ZONE_TOLERANCE_PCT,
): PriceZoneReading {
  const last = positive(price);
  const band = Number.isFinite(tolerancePct) && tolerancePct > 0 ? tolerancePct : PRICE_ZONE_TOLERANCE_PCT;
  if (last == null) {
    return { zone: "neutral", distancePct: null, level: null, source: null, label: "", tooltip: "" };
  }
  let best: { level: PriceLevel; distance: number } | null = null;
  for (const item of levels) {
    if (!item) continue;
    const distance = distancePct(last, item.price);
    if (distance > band) continue;
    if (!best || distance < best.distance - 1e-9) best = { level: item, distance };
  }
  if (!best) {
    return { zone: "neutral", distancePct: null, level: null, source: null, label: "", tooltip: "" };
  }
  const label = best.level.kind === "support" ? "قرب دعم" : "قرب مقاومة";
  const tooltip = `${label} · ${best.distance.toFixed(2)}% · ${best.level.source} ${best.level.price.toFixed(2)}`;
  return {
    zone: best.level.kind,
    distancePct: best.distance,
    level: best.level.price,
    source: best.level.source,
    label,
    tooltip,
  };
}

export function priceZoneClass(zone: PriceZoneReading["zone"]): string {
  if (zone === "support") return "bg-slate-500/10 text-zinc-100 ring-1 ring-slate-400/25";
  if (zone === "resistance") return "bg-stone-500/10 text-zinc-100 ring-1 ring-stone-400/25";
  return "";
}

export function priceZoneAlertClass(): string {
  return "bg-rose-500/20 text-rose-50 ring-1 ring-rose-400/50";
}

export function matchesPriceZoneFilter(zone: PriceZoneReading["zone"], filter: PriceZoneFilter): boolean {
  return filter === "all" || zone === filter;
}
