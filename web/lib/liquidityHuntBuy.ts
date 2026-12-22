import { anotherLot, readStoredBook, writeStoredBook, type GiftBuyStatus, type PaperBook } from "@/lib/paperPortfolio";

export const HUNT_SOURCE = "صيد السيولة";

export interface HuntEntryBuy {
  symbol: string;
  name: string;
  entry: number;
  stop?: number | null;
  target?: number | null;
}

/** One share at the confirmed entry. Quantity still comes from anotherLot. */
export function planHuntEntryBuy(book: PaperBook, input: HuntEntryBuy, now = new Date()): { book: PaperBook; status: GiftBuyStatus } {
  const next = anotherLot(book, { symbol: input.symbol, name: input.name, price: input.entry }, null, HUNT_SOURCE, now);
  if (next.status !== "ok") return next;
  const symbol = input.symbol.trim().toUpperCase();
  const index = next.book.positions.findIndex((item) => item.symbol === symbol);
  if (index < 0) return next;
  const stop = input.stop != null && input.stop > 0 && input.stop < input.entry ? input.stop : undefined;
  const target = input.target != null && input.target > input.entry ? input.target : undefined;
  const positions = next.book.positions.map((item, at) => (at === index ? { ...item, stopPrice: stop, targetPrice: target } : item));
  return { book: { ...next.book, positions }, status: "ok" };
}

export function storeHuntEntryBuy(input: HuntEntryBuy, now = new Date()): GiftBuyStatus {
  const next = planHuntEntryBuy(readStoredBook(), input, now);
  if (next.status === "ok") writeStoredBook(next.book);
  return next.status;
}
