export async function fetchYahooLast(_symbol: string): Promise<number | null> {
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

export async function fetchYahooSessionQuote(_symbol: string): Promise<YahooSessionQuote | null> {
  return null;
}

export async function fetchYahooSessionQuotes(_symbols: string[]): Promise<YahooSessionQuote[]> {
  return [];
}

export async function fetchYahooLasts(_symbols: string[]): Promise<Record<string, number>> {
  return {};
}
