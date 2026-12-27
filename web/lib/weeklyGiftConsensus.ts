import type { DailySeries } from "@/lib/dailySeries";
import { ichimokuReading } from "@/lib/ichimoku";
import { dailyBarsToKell, kellSourceNote, readOliverKell } from "@/lib/oliverKell";
import { dailyBarsToValley, detectRisingValleys } from "@/lib/risingValleys";
import { rsi } from "@/lib/wadaaniStructure";
import type { WeeklyGiftCheck, WeeklyGiftPick } from "@/lib/weeklyGift";

export const GIFT_CONSENSUS_MIN = 4;
export const GIFT_CONSENSUS_TOTAL = 6;

export function giftHasServerConsensus(pick: WeeklyGiftPick): boolean {
  return pick.checks.length >= GIFT_CONSENSUS_TOTAL;
}

export function scoreGiftFromSeries(pick: WeeklyGiftPick, series: DailySeries | undefined): WeeklyGiftPick {
  if (giftHasServerConsensus(pick) || !series?.bars.length) return pick;
  const bars = series.bars;
  const sourceNote = kellSourceNote(series.source);
  const last = bars.at(-1);
  const close = last?.close ?? pick.closePrice;
  const prior = bars.slice(0, -1);
  const rvol = relativeVolume(bars);
  const higherLow = risingLow(prior);
  const resistance = prior.slice(-15).reduce((high, bar) => Math.max(high, bar.high), 0);
  const extension = resistance > 0 ? (close - resistance) / resistance : null;
  const breakoutMet = Boolean(resistance > 0 && extension != null && extension > 0 && extension <= 0.06) || pick.breakoutMet;
  const accumulationMet = Boolean(rvol != null && rvol >= 1.2 && close >= (bars.at(-2)?.close ?? close)) || pick.accumulationMet;
  const rv3 = detectRisingValleys(dailyBarsToValley(bars), { fallback: series.source === "yahoo" || series.source === "merged" });
  const structureMet = Boolean((rv3 && close > rv3.l3) || (higherLow != null && close > higherLow) || pick.reboundMet);
  const kell = readOliverKell(dailyBarsToKell(bars), sourceNote);
  const kellMet = Boolean(kell && kell.alignment === "bull" && !kell.crossback && !kell.overextended);
  const cloud = ichimokuReading(bars);
  const rsiValue = rsi(bars.map((bar) => bar.close));
  const contextMet = Boolean(
    rsiValue != null &&
      rsiValue >= 45 &&
      rsiValue <= 70 &&
      (cloud == null ? rsiValue >= 50 : cloud.trend === "up" || cloud.position === "above"),
  );
  const gateMet = close > 0 && (bars.at(-2)?.close ?? 0) > 0;
  const checks: WeeklyGiftCheck[] = [
    check("breakout", "اختراق / BOS", breakoutMet, pick.breakout),
    check("accumulation", "تجميع / سيولة", accumulationMet, pick.accumulation),
    check("structure", "هيكل 3RV / قاع أعلى", structureMet, rv3 ? `3RV ${rv3.state === "confirmed" ? "اختراق مؤكد" : "تهيؤ"}` : pick.rebound),
    check(
      "kell",
      "Oliver Kell EMA 10/20",
      kellMet,
      kell?.crossback ? "لم يتحقق: EMA Crossback" : kell?.overextended ? "لم يتحقق: امتداد سعري" : kellMet ? "توافق صاعد" : "لم يتحقق: لا يوجد توافق EMA 10/20",
    ),
    check(
      "ichimoku_rsi",
      "إيشيموكو / RSI",
      contextMet,
      `${cloud?.trend === "up" ? "إيشيموكو صاعد" : "سياق السحابة"} · RSI ${rsiValue == null ? "—" : rsiValue.toFixed(1)}`,
      sourceNote,
    ),
    check("alert_gate", "alert_quality_gate", gateMet, gateMet ? "alert_quality_gate يسمح بالقراءة على إغلاق الجلسة" : "لم يتحقق: alert_quality_gate"),
  ];
  const consensusMet = checks.filter((item) => item.met).length;
  return {
    ...pick,
    checks,
    consensusMet,
    consensusTotal: GIFT_CONSENSUS_TOTAL,
    consensusLabel: `${consensusMet}/${GIFT_CONSENSUS_TOTAL}`,
    qualified: consensusMet >= GIFT_CONSENSUS_MIN,
    breakoutMet,
    accumulationMet,
    reboundMet: structureMet,
    ichimokuSource: sourceNote,
    rsi: rsiValue,
  };
}

function check(id: string, label: string, met: boolean, text: string, tooltip = ""): WeeklyGiftCheck {
  return { id, label, met, text, tooltip };
}

function relativeVolume(bars: DailySeries["bars"]): number | null {
  const last = bars.at(-1)?.volume;
  if (last == null || !(last > 0)) return null;
  const prior = bars
    .slice(Math.max(0, bars.length - 21), bars.length - 1)
    .map((bar) => bar.volume)
    .filter((value): value is number => value != null && value > 0);
  if (prior.length < 8) return null;
  const average = prior.reduce((sum, value) => sum + value, 0) / prior.length;
  return average > 0 ? last / average : null;
}

function risingLow(prior: DailySeries["bars"]): number | null {
  const lows: number[] = [];
  for (let index = 2; index < prior.length - 2; index += 1) {
    const low = prior[index].low;
    const neighbors = [prior[index - 2].low, prior[index - 1].low, prior[index + 1].low, prior[index + 2].low];
    if (neighbors.every((value) => low < value)) lows.push(low);
  }
  if (lows.length < 2 || lows[lows.length - 1] <= lows[lows.length - 2]) return null;
  return lows[lows.length - 1];
}
