import type { MarketAlert } from "@/lib/notifications";

/** Display-only room from the fired price up to the nearest target. */

export function surgeUpsideRoom(alertPrice: number | null | undefined, targetPrice: number | null | undefined): string | null {
  if (alertPrice == null || targetPrice == null || !(alertPrice > 0) || !(targetPrice > alertPrice)) return null;
  const room = ((targetPrice - alertPrice) / alertPrice) * 100;
  return `+${room.toFixed(2)}%`;
}

export function formatSurgePrice(value: number | null | undefined): string | null {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  return value.toFixed(2);
}

export interface SurgeFactView {
  price: string | null;
  target: string | null;
  room: string | null;
  liquidity: string | null;
  retrace: boolean;
}

/** Structured fields win. Older notices still show the fired price written in the message. */
export function surgeFactView(alert: Pick<MarketAlert, "message" | "alertPrice" | "targetPrice" | "liquidityState" | "liquidityMultiple" | "retrace">): SurgeFactView {
  const message = alert.message || "";
  const retrace = alert.retrace === true || message.includes("تراجع دون سعر الإشارة");
  const fired = alert.alertPrice ?? quotedPrice(message, /تراجع دون سعر الإشارة\s+([0-9]+(?:\.[0-9]+)?)/) ?? quotedPrice(message, /السعر\s+([0-9]+(?:\.[0-9]+)?)/);
  const target = alert.targetPrice ?? quotedPrice(message, /الهدف\s+([0-9]+(?:\.[0-9]+)?)/);
  let liquidity: string | null = null;
  if (alert.liquidityState === "strong" || message.includes("سيولة قوية")) {
    liquidity = alert.liquidityMultiple != null ? `قوية ×${alert.liquidityMultiple.toFixed(2)}` : "قوية";
  } else if (alert.liquidityState === "absent" || message.includes("السيولة غير متوفرة")) {
    liquidity = "غير متوفرة";
  }
  return {
    price: formatSurgePrice(fired),
    target: formatSurgePrice(target),
    room: surgeUpsideRoom(fired, target),
    liquidity,
    retrace,
  };
}

function quotedPrice(message: string, pattern: RegExp): number | null {
  const match = message.match(pattern);
  if (!match) return null;
  const number = Number(match[1]);
  return Number.isFinite(number) && number > 0 ? number : null;
}
