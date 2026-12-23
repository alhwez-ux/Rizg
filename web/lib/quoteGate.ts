import type { LiveStockQuote } from "@/lib/liveFeed";

/** Per-symbol price and alert verification: where the price came from, how old it is, and why alerts are held. */
export interface QuoteGate {
  price_source: string;
  age_sec: number | null;
  prev_close_used: number | null;
  alert_suppressed_reason: string | null;
}

function finiteOrNull(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function parseQuoteGate(raw: unknown): QuoteGate | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const reason = row.alert_suppressed_reason;
  return {
    price_source: String(row.price_source ?? ""),
    age_sec: finiteOrNull(row.age_sec),
    prev_close_used: finiteOrNull(row.prev_close_used),
    alert_suppressed_reason: typeof reason === "string" && reason ? reason : null,
  };
}

function bridgePrevClose(quote: LiveStockQuote): number | null {
  if (!(quote.price > 0)) return null;
  if (quote.change != null && Number.isFinite(quote.change)) {
    const previous = quote.price - quote.change;
    return previous > 0 ? previous : null;
  }
  if (quote.changePct != null && Number.isFinite(quote.changePct) && quote.changePct > -100) {
    return quote.price / (1 + quote.changePct / 100);
  }
  return null;
}

/**
 * The quote a symbol's alerts are judged on. A TickerChart bridge row wins; otherwise the server gate.
 * A reason held in this tab overrides the server's when the server reports none.
 */
export function symbolQuoteGate(input: {
  bridge: LiveStockQuote | null;
  bridgeLive: boolean;
  receivedAt: string | null;
  server: QuoteGate | null | undefined;
  localReason?: string | null;
  now?: Date;
}): QuoteGate | null {
  const now = input.now ?? new Date();
  if (input.bridge) {
    const at = input.receivedAt ? Date.parse(input.receivedAt) : Number.NaN;
    const age = Number.isFinite(at) ? Math.max(0, Math.round((now.getTime() - at) / 100) / 10) : null;
    const previous = bridgePrevClose(input.bridge);
    const held = input.bridgeLive ? null : "FEED_STALE";
    return {
      price_source: input.bridgeLive ? "tickerchart-web" : "tickerchart-web-cached",
      age_sec: age,
      prev_close_used: previous == null ? null : Math.round(previous * 100) / 100,
      alert_suppressed_reason: held ?? input.localReason ?? (previous == null ? "PREV_CLOSE_MISSING" : null),
    };
  }
  if (!input.server) return null;
  return {
    ...input.server,
    alert_suppressed_reason: input.server.alert_suppressed_reason ?? input.localReason ?? null,
  };
}

export function quoteGateLabel(gate: QuoteGate): string {
  const age = gate.age_sec == null ? "—" : `${Math.round(gate.age_sec)}s`;
  const previous = gate.prev_close_used == null ? "—" : gate.prev_close_used.toFixed(2);
  return `${gate.price_source || "—"} · ${age} · prev ${previous} · ${gate.alert_suppressed_reason ?? "OK"}`;
}

/** Green only for a live TickerChart source with nothing held. */
export function quoteGateHealthy(gate: QuoteGate): boolean {
  return gate.alert_suppressed_reason == null && /^tick(er)?chart-/.test(gate.price_source) && !gate.price_source.endsWith("cached");
}
