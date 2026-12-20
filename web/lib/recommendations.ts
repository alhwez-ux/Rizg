import { apiFetch } from "@/lib/api";
import { isValidLongPlan } from "@/lib/tradeGeometry";

const ANALYSIS_TIMEOUT_MS = 10_000;

export type RecommendationKind = "bounce" | "momentum";
export type RecommendationScanMode = "live" | "end_of_day";

export interface MarketRecommendation {
  symbol: string;
  name: string;
  close_price: number;
  last_price?: number | null;
  signal_type: string;
  signal_kind: RecommendationKind;
  confidence: string;
  confidence_score: number;
  entry_price: string;
  target_price: string;
  stop_loss: string;
  reason: string;
  volume_ratio: number | null;
  mfi: number | null;
  scan_mode?: RecommendationScanMode | string | null;
  horizon?: string | null;
  entry?: boolean;
  entry_rule?: string | null;
  entry_locked_at?: string | null;
  target_hit?: boolean;
  stop_hit?: boolean;
  change_percent?: number | null;
  session_vwap?: number | null;
  net_flow?: number | null;
}

export interface RecommendationsResponse {
  success: boolean;
  count: number;
  total?: number;
  source: string;
  scan_mode?: RecommendationScanMode | string;
  session_phase?: string;
  session_label?: string;
  data: MarketRecommendation[];
}

let inflight: Promise<RecommendationsResponse> | null = null;
let closeBookInflight: Promise<RecommendationsResponse> | null = null;

export async function fetchMarketRecommendations(options?: {
  refresh?: boolean;
  closeBook?: boolean;
}): Promise<RecommendationsResponse> {
  const closeBook = options?.closeBook === true;
  if (closeBook) {
    if (closeBookInflight) return closeBookInflight;
    const run = pullMarketRecommendations(false, true).finally(() => {
      if (closeBookInflight === run) closeBookInflight = null;
    });
    closeBookInflight = run;
    return run;
  }
  if (!options?.refresh && inflight) return inflight;
  const run = pullMarketRecommendations(options?.refresh === true, false).finally(() => {
    if (inflight === run) inflight = null;
  });
  if (!options?.refresh) inflight = run;
  return run;
}

async function pullMarketRecommendations(refresh = false, closeBook = false): Promise<RecommendationsResponse> {
  const params = new URLSearchParams();
  if (refresh) params.set("refresh", "1");
  if (closeBook) params.set("close_book", "1");
  const query = params.toString();
  const path = query ? `/api/v1/market/recommendations?${query}` : "/api/v1/market/recommendations";
  const response = await apiFetch(path, {
    timeoutMs: ANALYSIS_TIMEOUT_MS,
  });
  const payload = (await response.json().catch(() => null)) as RecommendationsResponse | null;
  if (!response.ok || !payload) {
    throw new Error("تعذر جلب التوصيات");
  }
  const data = (payload.data || []).filter(
    (row) =>
      !row.target_hit &&
      !row.stop_hit &&
      isValidLongPlan(row.entry_price || row.close_price, row.target_price, row.stop_loss),
  );
  return { ...payload, data, count: data.length };
}

export type FrozenEntry = {
  entry_price: string;
  target_price: string;
  stop_loss: string;
  locked_at: string;
};

export function recommendationResolved(
  row: Pick<MarketRecommendation, "last_price" | "close_price" | "target_price" | "stop_loss" | "target_hit" | "stop_hit">,
  lastOverride?: number | null,
): boolean {
  if (row.target_hit || row.stop_hit) return true;
  const last = Number(lastOverride ?? row.last_price ?? row.close_price);
  const target = Number(row.target_price);
  const stop = Number(row.stop_loss);
  if (Number.isFinite(last) && Number.isFinite(target) && last >= target) return true;
  if (Number.isFinite(last) && Number.isFinite(stop) && last <= stop) return true;
  return false;
}

export function freezeRecommendationEntry(
  incoming: MarketRecommendation,
  previous: FrozenEntry | undefined,
): { row: MarketRecommendation; lock: FrozenEntry } {
  const lock = previous ?? {
    entry_price: incoming.entry_price,
    target_price: incoming.target_price,
    stop_loss: incoming.stop_loss,
    locked_at: incoming.entry_locked_at || new Date().toISOString(),
  };
  const last = Number(incoming.last_price ?? incoming.close_price);
  const target = Number(lock.target_price);
  const stop = Number(lock.stop_loss);
  return {
    lock,
    row: {
      ...incoming,
      entry_price: lock.entry_price,
      target_price: lock.target_price,
      stop_loss: lock.stop_loss,
      entry_locked_at: lock.locked_at,
      target_hit: Number.isFinite(last) && Number.isFinite(target) && last >= target,
      stop_hit: Number.isFinite(last) && Number.isFinite(stop) && last <= stop,
    },
  };
}

export function riyadhSessionDate(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(now);
}
