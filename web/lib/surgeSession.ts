export const SURGE_FIRED_KEY = "rizg-surge-session";
export const SURGE_EVENT = "rizg-surge-promote";

export function riyadhSessionDay(date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function readFiredSurges(date = new Date()): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = JSON.parse(window.localStorage.getItem(SURGE_FIRED_KEY) || "{}") as { day?: unknown; symbols?: unknown };
    if (raw?.day !== riyadhSessionDay(date) || !Array.isArray(raw.symbols)) return new Set();
    return new Set(raw.symbols.map((item) => String(item).trim().toUpperCase()).filter(Boolean));
  } catch {
    return new Set();
  }
}

export function writeFiredSurges(symbols: Set<string>, date = new Date()): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      SURGE_FIRED_KEY,
      JSON.stringify({ day: riyadhSessionDay(date), symbols: [...symbols].slice(-400) }),
    );
  } catch {
    /* the in-memory lock still blocks a second popup this visit */
  }
  window.dispatchEvent(new CustomEvent(SURGE_EVENT));
}

export function promoteSurgeSymbol(symbol: string): void {
  const ticker = symbol.trim().toUpperCase();
  if (!ticker || typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(SURGE_EVENT, { detail: { symbol: ticker } }));
}
