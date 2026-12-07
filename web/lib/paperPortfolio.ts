export const PAPER_KEY = "rizg-paper-portfolio";
export const DEFAULT_CAPITAL = 100_000;
export const GIFT_SOURCE = "هدية رزق";

export const PAPER_SOURCES = [GIFT_SOURCE, "دخول آمن", "انطلاقة لحظية", "ارتداد"] as const;
export type PaperSource = (typeof PAPER_SOURCES)[number];

export interface PaperPosition {
  id: string;
  symbol: string;
  name: string;
  qty: number;
  entryPrice: number;
  openedAt: string;
  source: string;
}

export interface ClosedTrade extends PaperPosition {
  exitPrice: number;
  closedAt: string;
  realized: number;
}

export interface PaperBook {
  capital: number;
  positions: PaperPosition[];
  closed: ClosedTrade[];
}

export interface GiftBuyPick {
  symbol: string;
  name: string;
  price: number;
}

export interface PlannedGiftBuy {
  symbol: string;
  name: string;
  qty: number;
  price: number;
  cost: number;
}

export type GiftBuyStatus = "ok" | "none" | "cash" | "open";

export function emptyBook(capital = DEFAULT_CAPITAL): PaperBook {
  return { capital, positions: [], closed: [] };
}

export function roundRiyal(value: number): number {
  const rounded = Math.round(value * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

export function openCost(book: PaperBook): number {
  return roundRiyal(book.positions.reduce((sum, item) => sum + item.qty * item.entryPrice, 0));
}

export function realizedPnl(book: PaperBook): number {
  return roundRiyal(book.closed.reduce((sum, item) => sum + item.realized, 0));
}

export function availableCash(book: PaperBook): number {
  return roundRiyal(book.capital - openCost(book) + realizedPnl(book));
}

export function marketValue(book: PaperBook, marks: ReadonlyMap<string, number>): number {
  return roundRiyal(
    book.positions.reduce((sum, item) => {
      const mark = marks.get(item.symbol);
      const price = mark != null && mark > 0 ? mark : item.entryPrice;
      return sum + item.qty * price;
    }, 0),
  );
}

export function totalPnl(book: PaperBook, marks: ReadonlyMap<string, number>): number {
  return roundRiyal(availableCash(book) + marketValue(book, marks) - book.capital);
}

export function totalPnlPercent(book: PaperBook, marks: ReadonlyMap<string, number>): number | null {
  if (!(book.capital > 0)) return null;
  return roundRiyal((totalPnl(book, marks) / book.capital) * 100);
}

export function winRate(book: PaperBook): number | null {
  if (book.closed.length === 0) return null;
  const wins = book.closed.filter((item) => item.realized > 0).length;
  return roundRiyal((wins / book.closed.length) * 100);
}

export function planGiftBuys(input: {
  picks: GiftBuyPick[];
  cash: number;
  allocation: number | null;
  openSymbols: string[];
}): { status: GiftBuyStatus; orders: PlannedGiftBuy[] } {
  const open = new Set(input.openSymbols.map((symbol) => symbol.trim().toUpperCase()));
  const tradable = input.picks.filter((pick) => {
    const symbol = pick.symbol.trim().toUpperCase();
    return /^\d{4}$/.test(symbol) && pick.price > 0 && !pick.name.includes("صندوق") && !/صكوك|سندات|sukuk|bonds?/i.test(pick.name);
  });
  if (tradable.length === 0) return { status: "none", orders: [] };
  const eligible = tradable.filter((pick) => !open.has(pick.symbol.trim().toUpperCase()));
  if (eligible.length === 0) return { status: "open", orders: [] };
  const slice = input.allocation != null && input.allocation > 0 ? input.allocation : input.cash / eligible.length;
  let remaining = roundRiyal(input.cash);
  const orders: PlannedGiftBuy[] = [];
  for (const pick of eligible) {
    const budget = Math.min(slice, remaining);
    let qty = Math.floor(budget / pick.price);
    let cost = roundRiyal(qty * pick.price);
    while (qty > 0 && cost > remaining) {
      qty -= 1;
      cost = roundRiyal(qty * pick.price);
    }
    if (qty < 1) continue;
    orders.push({
      symbol: pick.symbol.trim().toUpperCase(),
      name: pick.name,
      qty,
      price: pick.price,
      cost,
    });
    remaining = roundRiyal(remaining - cost);
  }
  if (orders.length === 0) return { status: "cash", orders: [] };
  return { status: "ok", orders };
}

export function applyGiftBuys(book: PaperBook, orders: PlannedGiftBuy[], now = new Date()): PaperBook {
  const positions = [
    ...orders.map((order) => ({
      id: `${order.symbol}-${now.getTime()}`,
      symbol: order.symbol,
      name: order.name,
      qty: order.qty,
      entryPrice: order.price,
      openedAt: now.toISOString(),
      source: GIFT_SOURCE,
    })),
    ...book.positions,
  ];
  return { ...book, positions };
}

export function closePosition(book: PaperBook, id: string, exitPrice: number, now = new Date()): PaperBook {
  const position = book.positions.find((item) => item.id === id);
  if (!position || !(exitPrice > 0)) return book;
  const realized = roundRiyal((exitPrice - position.entryPrice) * position.qty);
  const closed: ClosedTrade = {
    ...position,
    exitPrice,
    closedAt: now.toISOString(),
    realized,
  };
  return {
    ...book,
    positions: book.positions.filter((item) => item.id !== id),
    closed: [closed, ...book.closed],
  };
}
