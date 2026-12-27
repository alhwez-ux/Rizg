import type { DailySeries, OhlcBar } from "@/lib/dailySeries";
import { ichimokuReading, type IchimokuTrend } from "@/lib/ichimoku";
import {
  dailyBarsToKell,
  kellSourceNote,
  kellTargets,
  readOliverKell,
  type KellReading,
} from "@/lib/oliverKell";
import type { FinancialGrade } from "@/lib/rankingGrade";
import {
  dailyBarsToValley,
  detectRisingValleys,
  RV3_CONFIRMED,
  RV3_SETUP,
  type RisingValleySetup,
} from "@/lib/risingValleys";
import { graduatedTargets } from "@/lib/tradeTargets";
import { rsi } from "@/lib/wadaaniStructure";

export interface RecoveryEngineSnapshot {
  kell: KellReading | null;
  rv3: RisingValleySetup | null;
  ichimokuTrend: IchimokuTrend | null;
  ichimokuNote: string;
  rsi: number | null;
  rvol: number | null;
  grade: FinancialGrade | null;
  sourceNote: string;
}

export interface RecoveryEnginePlan {
  score: number;
  reasons: string[];
  stop: number | null;
  target1: number | null;
  target2: number | null;
  rr: number | null;
  sourceNote: string;
}

const GRADE_SCORE: Record<FinancialGrade, number> = { A: 3, B: 2, C: 1, D: 0, E: -3 };

export function readRecoveryEngines(series: DailySeries | undefined, grade: FinancialGrade | null): RecoveryEngineSnapshot {
  const bars = series?.bars ?? [];
  const sourceNote = series ? kellSourceNote(series.source) : "المصدر: غير متاح";
  const kell = bars.length ? readOliverKell(dailyBarsToKell(bars), sourceNote) : null;
  const rv3 = bars.length ? detectRisingValleys(dailyBarsToValley(bars), { fallback: series?.source === "yahoo" || series?.source === "merged" }) : null;
  const cloud = bars.length ? ichimokuReading(bars) : null;
  const closes = bars.map((bar) => bar.close);
  return {
    kell,
    rv3,
    ichimokuTrend: cloud?.trend ?? null,
    ichimokuNote: cloud
      ? `${sourceNote} · ${cloud.trend === "up" ? "اتجاه صاعد" : cloud.position === "above" ? "فوق السحابة" : cloud.position === "inside" ? "داخل السحابة" : "تحت السحابة"}`
      : `${sourceNote} · سحابة غير مكتملة`,
    rsi: rsi(closes),
    rvol: relativeVolume(bars),
    grade,
    sourceNote,
  };
}

export function scoreRecoveryEngines(
  entry: number,
  stop: number,
  snapshot: RecoveryEngineSnapshot | undefined,
): RecoveryEnginePlan {
  const reasons: string[] = [];
  let score = 0;
  if (!snapshot) {
    return { score, reasons, stop: null, target1: null, target2: null, rr: null, sourceNote: "" };
  }
  const kell = snapshot.kell;
  if (kell) {
    if (kell.crossback) {
      score -= 3;
      reasons.push("EMA Crossback");
    } else if (kell.overextended) {
      score -= 2;
      reasons.push("امتداد سعري");
    } else if (kell.alignment === "bull") {
      score += 3;
      reasons.push("Oliver Kell متوافق");
    }
  }
  if (snapshot.rv3) {
    if (snapshot.rv3.state === "confirmed") {
      score += 3;
      reasons.push(RV3_CONFIRMED);
    } else {
      score += 2;
      reasons.push(RV3_SETUP);
    }
  }
  if (snapshot.ichimokuTrend === "up") {
    score += 2;
    reasons.push("إيشيموكو صاعد");
  }
  if (snapshot.rvol != null && snapshot.rvol >= 1.2) {
    score += 2;
    reasons.push(`سيولة ${snapshot.rvol.toFixed(1)}×`);
  }
  if (snapshot.rsi != null && snapshot.rsi >= 45 && snapshot.rsi <= 70) {
    score += 1;
    reasons.push(`RSI ${snapshot.rsi.toFixed(1)}`);
  }
  if (snapshot.grade) {
    score += GRADE_SCORE[snapshot.grade];
    reasons.push(`تصنيف ${snapshot.grade}`);
  }
  const structural = structuralStop(entry, stop, snapshot);
  const targets = planTargets(entry, structural ?? stop, snapshot);
  const risk = structural != null && structural < entry ? entry - structural : entry - stop;
  const rr = targets && risk > 0 ? Math.round(((targets.t1 - entry) / risk) * 10) / 10 : null;
  return {
    score,
    reasons,
    stop: structural,
    target1: targets?.t1 ?? null,
    target2: targets?.t2 ?? null,
    rr,
    sourceNote: snapshot.ichimokuNote || snapshot.sourceNote,
  };
}

function structuralStop(entry: number, fallback: number, snapshot: RecoveryEngineSnapshot): number | null {
  const candidates = [snapshot.rv3?.stop, snapshot.kell?.stop, fallback].filter(
    (value): value is number => value != null && value > 0 && value < entry,
  );
  if (!candidates.length) return null;
  return Math.max(...candidates);
}

function planTargets(
  entry: number,
  stop: number,
  snapshot: RecoveryEngineSnapshot,
): { t1: number; t2: number } | null {
  if (!(entry > stop) || !(stop > 0)) return null;
  const kell = snapshot.kell ? kellTargets(entry, stop, snapshot.kell.resistance) : null;
  if (kell) return { t1: kell.t1, t2: kell.t2 };
  const graduated = graduatedTargets(entry, stop, snapshot.rv3 ? [snapshot.rv3.t1, snapshot.rv3.t2] : []);
  if (graduated) return { t1: graduated.t1, t2: graduated.t2 };
  return null;
}

function relativeVolume(bars: OhlcBar[]): number | null {
  const last = bars.at(-1);
  if (!last || last.volume == null || !(last.volume > 0)) return null;
  const prior = bars
    .slice(Math.max(0, bars.length - 21), bars.length - 1)
    .map((bar) => bar.volume)
    .filter((value): value is number => value != null && value > 0);
  if (prior.length < 8) return null;
  const average = prior.reduce((sum, value) => sum + value, 0) / prior.length;
  return average > 0 ? Math.round((last.volume / average) * 10) / 10 : null;
}
