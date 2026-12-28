export async function fetchYahooLast(symbol: string): Promise<number | null> {
  const ticker = symbol.trim().toUpperCase();
  if (!/^\d{4}$/.test(ticker)) return null;
  const response = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${ticker}.SR?interval=1m&range=1d`, {
    cache: "no-store",
    headers: {
      "User-Agent": "Mozilla/5.0 RizgRadar",
      Accept: "application/json",
    },
  });
  if (!response.ok) return null;
  const payload = (await response.json()) as {
    chart?: {
      result?: Array<{
        meta?: { regularMarketPrice?: number };
        indicators?: { quote?: Array<{ close?: Array<number | null> }> };
      }>;
    };
  };
  const result = payload.chart?.result?.[0];
  const live = result?.meta?.regularMarketPrice;
  if (typeof live === "number" && Number.isFinite(live) && live > 0) return live;
  const closes = result?.indicators?.quote?.[0]?.close ?? [];
  for (let index = closes.length - 1; index >= 0; index -= 1) {
    const close = closes[index];
    if (typeof close === "number" && Number.isFinite(close) && close > 0) return close;
  }
  return null;
}

export interface YahooSessionQuote {
  symbol: string;
  price: number;
  open: number | null;
  high: number | null;
  low: number | null;
  prevClose: number | null;
  changePct: number | null;
  asOf: string;
  sessionDate: string;
}

function finitePositive(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function riyadhDay(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date(iso));
}

export async function fetchYahooSessionQuote(symbol: string): Promise<YahooSessionQuote | null> {
  const ticker = symbol.trim().toUpperCase();
  if (!/^\d{4}$/.test(ticker)) return null;
  const response = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${ticker}.SR?interval=1m&range=1d`, {
    cache: "no-store",
    headers: {
      "User-Agent": "Mozilla/5.0 RizgRadar",
      Accept: "application/json",
    },
  });
  if (!response.ok) return null;
  const payload = (await response.json()) as {
    chart?: {
      result?: Array<{
        meta?: {
          regularMarketPrice?: number;
          regularMarketTime?: number;
          chartPreviousClose?: number;
          previousClose?: number;
          regularMarketDayHigh?: number;
          regularMarketDayLow?: number;
        };
        timestamp?: number[];
        indicators?: { quote?: Array<{ open?: Array<number | null>; high?: Array<number | null>; low?: Array<number | null>; close?: Array<number | null> }> };
      }>;
    };
  };
  const result = payload.chart?.result?.[0];
  if (!result) return null;
  const quote = result.indicators?.quote?.[0];
  const closes = quote?.close ?? [];
  const opens = quote?.open ?? [];
  const highs = quote?.high ?? [];
  const lows = quote?.low ?? [];
  let price = finitePositive(result.meta?.regularMarketPrice);
  if (price == null) {
    for (let index = closes.length - 1; index >= 0; index -= 1) {
      price = finitePositive(closes[index]);
      if (price != null) break;
    }
  }
  if (price == null) return null;
  const open = opens.map(finitePositive).find((value) => value != null) ?? price;
  const highCandidates = [finitePositive(result.meta?.regularMarketDayHigh), ...highs.map(finitePositive), price].filter(
    (value): value is number => value != null,
  );
  const lowCandidates = [finitePositive(result.meta?.regularMarketDayLow), ...lows.map(finitePositive), price].filter(
    (value): value is number => value != null,
  );
  const high = highCandidates.length ? Math.max(...highCandidates) : price;
  const low = lowCandidates.length ? Math.min(...lowCandidates) : price;
  const prevClose = finitePositive(result.meta?.chartPreviousClose) ?? finitePositive(result.meta?.previousClose);
  const changePct = prevClose != null ? ((price - prevClose) / prevClose) * 100 : null;
  const stamp = result.meta?.regularMarketTime
    ? new Date(result.meta.regularMarketTime * 1000).toISOString()
    : result.timestamp?.length
      ? new Date(result.timestamp[result.timestamp.length - 1] * 1000).toISOString()
      : new Date().toISOString();
  return {
    symbol: ticker,
    price,
    open,
    high,
    low,
    prevClose,
    changePct,
    asOf: stamp,
    sessionDate: riyadhDay(stamp),
  };
}

export async function fetchYahooSessionQuotes(symbols: string[]): Promise<YahooSessionQuote[]> {
  const unique = [...new Set(symbols.map((symbol) => symbol.trim().toUpperCase()).filter((symbol) => /^\d{4}$/.test(symbol)))];
  const rows = await Promise.all(
    unique.map(async (symbol) => {
      try {
        return await fetchYahooSessionQuote(symbol);
      } catch {
        return null;
      }
    }),
  );
  return rows.filter((row): row is YahooSessionQuote => row != null);
}

export async function fetchYahooLasts(symbols: string[]): Promise<Record<string, number>> {
  const unique = [...new Set(symbols.map((symbol) => symbol.trim().toUpperCase()).filter((symbol) => /^\d{4}$/.test(symbol)))];
  const pairs = await Promise.all(
    unique.map(async (symbol) => {
      try {
        const price = await fetchYahooLast(symbol);
        return [symbol, price] as const;
      } catch {
        return [symbol, null] as const;
      }
    }),
  );
  const prices: Record<string, number> = {};
  for (const [symbol, price] of pairs) {
    if (price != null) prices[symbol] = price;
  }
  return prices;
}
