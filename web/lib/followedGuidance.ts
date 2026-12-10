import type { LiveRadarReport, LiveRadarSignal } from "@/lib/liveRadar";
import { sessionPath } from "@/lib/sessionPath";

export const GUIDANCE_SAFE_ENTRY = "دخول آمن";
export const GUIDANCE_CAUTIOUS_ENTRY = "دخول حذر";
export const GUIDANCE_WATCH = "مراقبة";
export const GUIDANCE_CAUTIOUS_EXIT = "خروج حذر";
export const GUIDANCE_FULL_EXIT = "خروج كلي";

export type FollowedGuidance =
  | typeof GUIDANCE_SAFE_ENTRY
  | typeof GUIDANCE_CAUTIOUS_ENTRY
  | typeof GUIDANCE_WATCH
  | typeof GUIDANCE_CAUTIOUS_EXIT
  | typeof GUIDANCE_FULL_EXIT;

type Vote = 1 | 0 | -1 | null;

export interface GuidanceReading {
  signal?: LiveRadarSignal | null;
  entry?: boolean;
  exit?: boolean;
  flow_verified?: boolean;
  net_flow?: number | null;
  change_percent?: number | null;
  last_price?: number | null;
  session_vwap?: number | null;
  vwap?: number | null;
  ichimoku_trend?: LiveRadarReport["ichimoku_trend"];
  ichimoku_signal?: LiveRadarReport["ichimoku_signal"];
  /** Published breakout level. Read only; it does not change the vote counts. */
  suggested_entry?: number | null;
  /** Published target. Read only; it does not change the vote counts. */
  target_price?: number | null;
  session_open?: number | null;
  book_open?: number | null;
  session_high?: number | null;
  book_high?: number | null;
  session_low?: number | null;
  book_low?: number | null;
}

/**
 * Cloud vote for التوجيه. The agreement counts in followedGuidance stay as they are.
 * عطاء and دخول add the bullish vote. قرب هبوط adds one bearish vote, so it can
 * tighten the label only when another reading agrees. بداية الهبوط is the down vote.
 * A range, or a cloud that disagrees with itself, stays neither vote.
 */
export function ichimokuTone(report: GuidanceReading | null): "up" | "down" | "mixed" | "none" {
  if (!report?.ichimoku_trend && !report?.ichimoku_signal) return "none";
  const trend = report.ichimoku_trend;
  const signal = report.ichimoku_signal;
  if (signal === "weaken") return "down";
  if (trend === "range" || signal === "watch") return "mixed";
  if ((trend === "up" && signal === "exit") || (trend === "down" && (signal === "entry" || signal === "give"))) {
    return "mixed";
  }
  if ((signal === "give" || signal === "entry") && trend !== "up") return "mixed";
  if (signal === "give" || signal === "entry" || trend === "up") return "up";
  if (signal === "exit" || trend === "down") return "down";
  return "mixed";
}

function flowVote(report: GuidanceReading): Vote {
  if (report.entry || report.signal === "entry") return 1;
  if (report.exit || report.signal === "exit" || report.signal === "trap") return -1;
  if (report.flow_verified && report.net_flow != null && Number.isFinite(report.net_flow)) {
    if (report.net_flow > 0) return 1;
    if (report.net_flow < 0) return -1;
  }
  return 0;
}

function momentumVote(change: number | null | undefined): Vote {
  if (change == null || !Number.isFinite(change)) return null;
  if (change > 0) return 1;
  if (change < 0) return -1;
  return 0;
}

function cloudVote(report: GuidanceReading): Vote {
  const tone = ichimokuTone(report);
  if (tone === "up") return 1;
  if (tone === "down") return -1;
  if (tone === "mixed") return 0;
  return null;
}

/**
 * Safe entry when a published break is still being held on the way to its target.
 * Either the quoted plan is holding above its entry, or the cloud breakout is
 * holding above the open without a failed pullback. Vote counts stay as they are.
 */
function confirmedBreakoutTowardTarget(report: GuidanceReading): boolean {
  if (report.exit || report.signal === "exit" || report.signal === "trap") return false;
  if (ichimokuTone(report) === "down") return false;
  const change = finite(report.change_percent);
  if (change != null && change < 0) return false;
  return heldPlanBreakout(report) || heldCloudBreakout(report);
}

function heldPlanBreakout(report: GuidanceReading): boolean {
  const price = finite(report.last_price);
  const level = finite(report.suggested_entry);
  const target = finite(report.target_price);
  if (price == null || level == null || target == null) return false;
  if (!(target > price && price > level && level > 0)) return false;
  if ((price - level) / level < 0.0015) return false;
  const high = finite(report.session_high) ?? finite(report.book_high);
  if (high != null && high > level && high >= price) {
    const span = high - level;
    if (span > 0 && (high - price) / span >= 0.5) return false;
  }
  return true;
}

function heldCloudBreakout(report: GuidanceReading): boolean {
  const signal = report.ichimoku_signal;
  if (signal !== "entry" && signal !== "give") return false;
  if (ichimokuTone(report) !== "up") return false;
  const price = finite(report.last_price);
  const open = finite(report.session_open) ?? finite(report.book_open);
  const high = finite(report.session_high) ?? finite(report.book_high);
  const low = finite(report.session_low) ?? finite(report.book_low);
  if (price == null || open == null || high == null || low == null) return false;
  if (!(price > open && high >= price && low > 0)) return false;
  if (low < open * (1 - 1e-4)) return false;
  if ((price - open) / open < 0.0015) return false;
  const span = high - open;
  if (!(span > 0) || (high - price) / span >= 0.5) return false;
  const target = finite(report.target_price);
  if (target != null && !(price < target)) return false;
  return true;
}

function finite(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value) ? value : null;
}

function priceVote(report: GuidanceReading): Vote {
  const path = sessionPath({
    price: report.last_price,
    vwap: report.session_vwap ?? report.vwap,
  });
  if (path === "up") return 1;
  if (path === "down") return -1;
  return null;
}

/**
 * Labels the agreement of readings the radar already publishes.
 * Liquidity keeps its entry/exit/trap decision, momentum is the signed change,
 * the cloud keeps its existing tone, and price keeps the session path.
 */
export function followedGuidance(report: GuidanceReading | null): FollowedGuidance {
  if (!report) return GUIDANCE_WATCH;
  const flow = flowVote(report);
  const votes = [flow, momentumVote(report.change_percent), cloudVote(report), priceVote(report)].filter(
    (vote): vote is 1 | 0 | -1 => vote != null,
  );
  const bull = votes.filter((vote) => vote === 1).length;
  const bear = votes.filter((vote) => vote === -1).length;
  const agreed = votes.length > 0 && (bull === votes.length || bear === votes.length);
  if (confirmedBreakoutTowardTarget(report)) return GUIDANCE_SAFE_ENTRY;
  if (agreed && bull >= 3 && flow === 1 && report.flow_verified) return GUIDANCE_SAFE_ENTRY;
  if (bull > bear && bull >= 2 && flow !== -1) return GUIDANCE_CAUTIOUS_ENTRY;
  if (agreed && bear >= 3 && flow === -1) return GUIDANCE_FULL_EXIT;
  if (bear > bull && bear >= 2 && flow !== 1) return GUIDANCE_CAUTIOUS_EXIT;
  return GUIDANCE_WATCH;
}

export function guidanceTone(guidance: FollowedGuidance): "safe" | "cautious-entry" | "watch" | "cautious-exit" | "exit" {
  if (guidance === GUIDANCE_SAFE_ENTRY) return "safe";
  if (guidance === GUIDANCE_CAUTIOUS_ENTRY) return "cautious-entry";
  if (guidance === GUIDANCE_CAUTIOUS_EXIT) return "cautious-exit";
  if (guidance === GUIDANCE_FULL_EXIT) return "exit";
  return "watch";
}

/** Shared badge paint for the followed table and the radar cards. */
export function guidanceBadgeClass(guidance: FollowedGuidance): string {
  if (guidance === GUIDANCE_SAFE_ENTRY) return "border-emerald-400/70 bg-emerald-500/20 text-emerald-100";
  if (guidance === GUIDANCE_CAUTIOUS_ENTRY) return "border-cyan-400/30 bg-cyan-500/10 text-cyan-100";
  if (guidance === GUIDANCE_CAUTIOUS_EXIT) return "border-orange-400/50 bg-orange-500/15 text-orange-100";
  if (guidance === GUIDANCE_FULL_EXIT) return "border-rose-400/70 bg-rose-500/20 text-rose-100";
  return "border-amber-400/50 bg-amber-500/20 text-amber-100";
}
