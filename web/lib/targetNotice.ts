import { roundRiyal, type PaperPosition } from "@/lib/paperPortfolio";

export interface HoldingPnl {
  percent: number | null;
  amount: number | null;
}

export function normalizeTicker(symbol: string): string {
  return symbol.trim().toUpperCase();
}

export function portfolioTickers(positions: PaperPosition[]): Set<string> {
  return new Set(positions.map((item) => normalizeTicker(item.symbol)).filter((symbol) => /^\d{4}$/.test(symbol)));
}

/** Same mark as a محفظة رزق row: (price − entry) × shares, and that difference over entry. */
export function holdingPnl(positions: PaperPosition[], symbol: string, price: number | null | undefined): HoldingPnl {
  const ticker = normalizeTicker(symbol);
  let qty = 0;
  let cost = 0;
  for (const item of positions) {
    if (normalizeTicker(item.symbol) !== ticker) continue;
    if (!(item.qty > 0) || !(item.entryPrice > 0)) continue;
    qty += item.qty;
    cost += item.qty * item.entryPrice;
  }
  if (!(qty > 0) || !(cost > 0)) return { percent: null, amount: null };
  const mark = price != null && Number.isFinite(price) && price > 0 ? price : cost / qty;
  const average = cost / qty;
  return {
    amount: roundRiyal((mark - average) * qty),
    percent: roundRiyal(((mark - average) / average) * 100),
  };
}

export function formatHoldingPnl(pnl: HoldingPnl): string {
  const { percent, amount } = pnl;
  if (percent == null || amount == null || !Number.isFinite(percent) || !Number.isFinite(amount)) {
    return "الربح والخسارة غير متاح";
  }
  return `${signed(percent)}% (${signed(amount)} ر.س)`;
}

export function targetNoticeBody(name: string, symbol: string, pnl: HoldingPnl): string {
  const title = name.trim() || symbol;
  return `اقتراب من الهدف الأول ${title} ${symbol} ${formatHoldingPnl(pnl)}`;
}

export function shouldDispatchTargetAlert(held: boolean, eligible: boolean): boolean {
  return held && eligible;
}

function signed(value: number): string {
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${Math.abs(value).toFixed(2)}`;
}
