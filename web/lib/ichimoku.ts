import { FULL_SERIES_BARS, type OhlcBar } from "@/lib/dailySeries";

const TENKAN = 9;
const KIJUN = 26;
const SENKOU_B = 52;
const SHIFT = 26;

export type IchimokuTrend = "up" | "range" | "down";

export interface IchimokuReading {
  trend: IchimokuTrend | null;
  position: "above" | "inside" | "below";
}

function mid(bars: OhlcBar[], end: number, length: number): number | null {
  if (end + 1 < length) return null;
  let high = -Infinity;
  let low = Infinity;
  for (let index = end + 1 - length; index <= end; index += 1) {
    high = Math.max(high, bars[index].high);
    low = Math.min(low, bars[index].low);
  }
  return (high + low) / 2;
}

function spanA(bars: OhlcBar[], index: number): number | null {
  const tenkan = mid(bars, index, TENKAN);
  const kijun = mid(bars, index, KIJUN);
  return tenkan == null || kijun == null ? null : (tenkan + kijun) / 2;
}

/** Same cloud trend as the backend `ichimoku_reading`: inside → range; above with a rising future cloud → up; below with a falling one → down. */
export function ichimokuReading(bars: OhlcBar[]): IchimokuReading | null {
  if (bars.length < FULL_SERIES_BARS) return null;
  const last = bars.length - 1;
  const source = last - SHIFT;
  const a = spanA(bars, source);
  const b = mid(bars, source, SENKOU_B);
  const futureA = spanA(bars, last);
  const futureB = mid(bars, last, SENKOU_B);
  if (a == null || b == null || futureA == null || futureB == null) return null;
  const top = Math.max(a, b);
  const bottom = Math.min(a, b);
  const close = bars[last].close;
  if (close >= bottom && close <= top) return { trend: "range", position: "inside" };
  if (close > top) return { trend: futureA > futureB ? "up" : null, position: "above" };
  return { trend: futureA < futureB ? "down" : null, position: "below" };
}
