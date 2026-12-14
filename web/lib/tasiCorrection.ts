import { apiFetch } from "@/lib/api";

export type TasiCorrectionState =
  | "safe"
  | "approach"
  | "confirmed"
  | "ending"
  | "rebound"
  | "continue_up"
  | "continue_down"
  | "range";

export type TasiCorrectionPayload = {
  success?: boolean;
  symbol?: string;
  state?: TasiCorrectionState | null;
  label?: string;
  alert?: boolean;
  value?: number | null;
  change_percent?: number | null;
  reasons?: string[];
  level?: number | null;
  level_high?: number | null;
  strong_support?: number | null;
  strong_resistance?: number | null;
};

const STATES = new Set<TasiCorrectionState>([
  "safe",
  "approach",
  "confirmed",
  "ending",
  "rebound",
  "continue_up",
  "continue_down",
  "range",
]);

export function parseTasiCorrection(payload: TasiCorrectionPayload | null | undefined): TasiCorrectionPayload | null {
  if (!payload || typeof payload !== "object") return null;
  const state = payload.state;
  if (state != null && !STATES.has(state)) return null;
  return {
    state: state ?? null,
    label: typeof payload.label === "string" ? payload.label : "",
    alert: payload.alert === true,
    reasons: Array.isArray(payload.reasons) ? payload.reasons.filter((item) => typeof item === "string") : [],
    value: finiteLevel(payload.value),
    level: finiteLevel(payload.level),
    level_high: finiteLevel(payload.level_high),
    strong_support: finiteLevel(payload.strong_support),
    strong_resistance: finiteLevel(payload.strong_resistance),
  };
}

function finiteLevel(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/** Move a structural index level onto the live print. A far stale basis is dropped. */
export function anchorIndexLevel(
  level: number | null | undefined,
  basis: number | null | undefined,
  live: number | null | undefined,
): number | null {
  if (level == null || !Number.isFinite(level) || level <= 0) return null;
  if (live == null || !Number.isFinite(live) || live <= 0 || basis == null || !Number.isFinite(basis) || basis <= 0) {
    return Math.round(level * 100) / 100;
  }
  const scaled = live * (level / basis);
  if (!Number.isFinite(scaled) || scaled <= 0) return null;
  if (Math.abs(scaled - live) / live > 0.08) return null;
  return Math.round(scaled * 100) / 100;
}

export async function fetchTasiCorrection(): Promise<TasiCorrectionPayload | null> {
  const response = await apiFetch("/api/v1/correction-radar/index", { timeoutMs: 12_000 });
  if (!response.ok) return null;
  return parseTasiCorrection((await response.json()) as TasiCorrectionPayload);
}

const BREAK_CUSHION = 0.0015;

/** Drop a recovery phrase when the live index is already through that level on a down day. */
export function indexAlertState(
  state: TasiCorrectionState | null | undefined,
  level: number | null | undefined,
  live: number | null | undefined,
  change: number | null | undefined,
): TasiCorrectionState | null {
  if (state == null) return null;
  if (state !== "ending" && state !== "rebound") return state;
  if (level == null || live == null || !Number.isFinite(level) || !Number.isFinite(live) || level <= 0 || live <= 0) {
    return state;
  }
  if (change == null || !Number.isFinite(change) || change >= 0) return state;
  if (live >= level * (1 - BREAK_CUSHION)) return state;
  return "confirmed";
}

export function correctionLamp(state: TasiCorrectionState | null | undefined): "danger" | "warn" | "calm" | "settle" | "soft" | "off" {
  if (state === "confirmed") return "danger";
  if (state === "approach") return "warn";
  if (state === "safe" || state === "rebound" || state === "continue_up") return "calm";
  if (state === "ending" || state === "range") return "settle";
  if (state === "continue_down") return "soft";
  return "off";
}
