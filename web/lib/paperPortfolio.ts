import { recordLocalBook } from "@/lib/portfolioSync";

export const PAPER_KEY = "rizg-paper-portfolio";
export const ADVISOR_ORDERS_KEY = "rizg-advisor-orders";
export const DEFAULT_CAPITAL = 100_000;
export const GIFT_SOURCE = "هدية منصة رزق";
export const ADVISOR_SOURCE = "المستشار الذكي";
export const CLOSE_SOURCE = "توصيات بعد الإغلاق";
export const PREOPEN_SOURCE = "توصيات ما قبل الافتتاح";
export const SURGE_SOURCE = "انطلاقة لحظية";
export const FOLLOWED_SOURCE = "أسهم المتابعة";
export const SAFE_SOURCE = "دخول آمن";
export const CATALOGUE_SOURCE = "قائمة الأسهم";
export const STRATEGY_SOURCE = "استراتيجية رزق";

export const PAPER_SOURCES = [GIFT_SOURCE, ADVISOR_SOURCE, CLOSE_SOURCE, PREOPEN_SOURCE, FOLLOWED_SOURCE, SAFE_SOURCE, SURGE_SOURCE, "ارتداد", CATALOGUE_SOURCE, STRATEGY_SOURCE] as const;
export type PaperSource = (typeof PAPER_SOURCES)[number];

export interface PaperPosition {
  id: string;
  symbol: string;
  name: string;
  qty: number;
  entryPrice: number;
  openedAt: string;
  source: string;
  targetPrice?: number;
  stopPrice?: number;
  sellQty?: number;
  /** Actual total cost in riyals. Source of truth for P&L; entryPrice is costBasis / qty. */
  costBasis?: number;
}

export const EXIT_TARGET = "بلوغ الهدف";
export const EXIT_STOP = "حد الخروج الصارم";

export interface ClosedTrade extends PaperPosition {
  exitPrice: number;
  closedAt: string;
  realized: number;
  exitReason?: string;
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

export interface AdvisorBuyOrder {
  symbol: string;
  name: string;
  qty: number;
  price: number;
  target: number;
  stop: number;
  sellQty: number;
}

export function emptyBook(capital = DEFAULT_CAPITAL): PaperBook {
  return { capital, positions: [], closed: [] };
}

export function roundRiyal(value: number): number {
  const rounded = Math.round(value * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

/** الأهلي المالية 0.105% plus Tadawul 0.05%. Display only; it does not change quantity or P&L. */
export const SNB_COMMISSION_RATE = 0.00155;
export const COMMISSION_VAT = 0.15;

export function buyCommission(amount: number, rate = SNB_COMMISSION_RATE, vat = COMMISSION_VAT): number {
  if (!(amount > 0) || !(rate > 0)) return 0;
  const fee = amount * rate;
  const tax = vat > 0 ? fee * vat : 0;
  return roundRiyal(fee + tax);
}

export function buyAmountWithCommission(amount: number, rate = SNB_COMMISSION_RATE, vat = COMMISSION_VAT): number {
  if (!(amount > 0)) return 0;
  return roundRiyal(amount + buyCommission(amount, rate, vat));
}

export function positionCost(item: PaperPosition): number {
  const basis = Number(item.costBasis);
  return roundRiyal(Number.isFinite(basis) && basis > 0 ? basis : item.qty * item.entryPrice);
}

/** One row per symbol: a new lot folds into the open holding at the weighted average cost. */
function mergeHoldings(book: PaperBook, added: PaperPosition[]): PaperBook {
  let positions = book.positions;
  for (const lot of [...added].reverse()) {
    const index = positions.findIndex((item) => item.symbol === lot.symbol);
    if (index < 0) {
      positions = [lot, ...positions];
      continue;
    }
    const held = positions[index];
    const qty = held.qty + lot.qty;
    const costBasis = roundRiyal(positionCost(held) + positionCost(lot));
    const merged: PaperPosition = { ...held, qty, costBasis, entryPrice: qty > 0 ? costBasis / qty : held.entryPrice };
    positions = positions.map((item, at) => (at === index ? merged : item));
  }
  return { ...book, positions };
}

export function averageCost(item: PaperPosition): number {
  return item.qty > 0 ? positionCost(item) / item.qty : item.entryPrice;
}

export interface HoldingPlan {
  avg: number;
  toStopPct: number | null;
  toSellPct: number | null;
  rr: number | null;
  stopWarn: boolean;
  sellWarn: boolean;
}

/** Distance to the planned stop/sell and reward-to-risk from the stored cost basis. */
export function holdingPlan(item: PaperPosition, price: number): HoldingPlan {
  const avg = averageCost(item);
  const stop = item.stopPrice != null && item.stopPrice > 0 ? item.stopPrice : null;
  const sell = item.targetPrice != null && item.targetPrice > 0 ? item.targetPrice : null;
  const toStopPct = stop != null && price > 0 ? roundRiyal(((price - stop) / price) * 100) : null;
  const toSellPct = sell != null && price > 0 ? roundRiyal(((sell - price) / price) * 100) : null;
  const risk = stop != null ? avg - stop : 0;
  const reward = sell != null ? sell - avg : 0;
  const rr = risk > 0 && reward > 0 ? roundRiyal(reward / risk) : null;
  return {
    avg,
    toStopPct,
    toSellPct,
    rr,
    stopWarn: stop != null && price > 0 && stop + 1e-9 >= price,
    sellWarn: sell != null && sell <= avg + 1e-9,
  };
}

/** Rewrite the average cost and keep quantity. Cost basis stays qty × average. */
export function setPositionAverage(
  book: PaperBook,
  id: string,
  average: number,
): { book: PaperBook; status: "ok" | "cash" | "skip" } {
  const position = book.positions.find((item) => item.id === id);
  if (!position || !Number.isFinite(average) || !(average > 0) || !(position.qty > 0)) return { book, status: "skip" };
  const costBasis = roundRiyal(average * position.qty);
  if (Math.abs(costBasis - positionCost(position)) < 0.005 && Math.abs(average - position.entryPrice) < 0.00005) {
    return { book, status: "skip" };
  }
  if (costBasis - positionCost(position) > availableCash(book) + 1e-9) return { book, status: "cash" };
  return {
    book: {
      ...book,
      positions: book.positions.map((item) => (item.id === id ? { ...item, costBasis, entryPrice: average } : item)),
    },
    status: "ok",
  };
}

/** Persist the planned sell and stop on the open holding. Null clears that level. */
export function setPositionLevels(
  book: PaperBook,
  id: string,
  levels: { targetPrice?: number | null; stopPrice?: number | null },
): PaperBook {
  const position = book.positions.find((item) => item.id === id);
  if (!position) return book;
  const nextTarget =
    levels.targetPrice === undefined
      ? position.targetPrice
      : levels.targetPrice != null && levels.targetPrice > 0
        ? levels.targetPrice
        : undefined;
  const nextStop =
    levels.stopPrice === undefined
      ? position.stopPrice
      : levels.stopPrice != null && levels.stopPrice > 0
        ? levels.stopPrice
        : undefined;
  if (nextTarget === position.targetPrice && nextStop === position.stopPrice) return book;
  return {
    ...book,
    positions: book.positions.map((item) => (item.id === id ? { ...item, targetPrice: nextTarget, stopPrice: nextStop } : item)),
  };
}

/** Update quantity, buy price, sell target, and stop together. Cash is checked against the new cost. */
export function editOpenPosition(
  book: PaperBook,
  id: string,
  next: { qty: number; entryPrice: number; targetPrice: number | null; stopPrice: number | null },
): { book: PaperBook; status: "ok" | "removed" | "cash" | "skip" | "bad" } {
  const position = book.positions.find((item) => item.id === id);
  if (!position) return { book, status: "skip" };
  const qty = Math.floor(next.qty + 1e-9);
  const entryPrice = Number(next.entryPrice);
  if (!Number.isFinite(qty) || qty < 0 || !Number.isFinite(entryPrice) || !(entryPrice > 0)) return { book, status: "bad" };
  if (next.targetPrice != null && (!(next.targetPrice > 0) || !Number.isFinite(next.targetPrice))) return { book, status: "bad" };
  if (next.stopPrice != null && (!(next.stopPrice > 0) || !Number.isFinite(next.stopPrice))) return { book, status: "bad" };
  if (qty < 1) return { book: removePosition(book, id), status: "removed" };
  const costBasis = roundRiyal(qty * entryPrice);
  if (costBasis - positionCost(position) > availableCash(book) + 1e-9) return { book, status: "cash" };
  const sellQty = position.sellQty != null && position.sellQty >= qty ? undefined : position.sellQty;
  const updated: PaperPosition = {
    ...position,
    qty,
    entryPrice,
    costBasis,
    targetPrice: next.targetPrice != null && next.targetPrice > 0 ? next.targetPrice : undefined,
    stopPrice: next.stopPrice != null && next.stopPrice > 0 ? next.stopPrice : undefined,
    sellQty,
  };
  return {
    book: {
      ...book,
      positions: book.positions.map((item) => (item.id === id ? updated : item)),
    },
    status: "ok",
  };
}

/** Set the share count directly at the same average cost. Zero or less removes the holding. */
export function setPositionQty(book: PaperBook, id: string, qty: number): { book: PaperBook; status: "ok" | "removed" | "cash" | "skip" } {
  const position = book.positions.find((item) => item.id === id);
  if (!position || !Number.isFinite(qty)) return { book, status: "skip" };
  const shares = Math.floor(qty + 1e-9);
  if (shares <= 0) return { book: removePosition(book, id), status: "removed" };
  if (shares === position.qty) return { book, status: "skip" };
  const average = position.qty > 0 ? positionCost(position) / position.qty : position.entryPrice;
  const costBasis = roundRiyal(average * shares);
  if (costBasis - positionCost(position) > availableCash(book)) return { book, status: "cash" };
  const sellQty = position.sellQty != null && position.sellQty >= shares ? undefined : position.sellQty;
  return {
    book: {
      ...book,
      positions: book.positions.map((item) => (item.id === id ? { ...item, qty: shares, costBasis, entryPrice: average, sellQty } : item)),
    },
    status: "ok",
  };
}

function remainderCost(position: PaperPosition, remaining: number): number | undefined {
  if (position.costBasis == null || !(position.qty > 0)) return undefined;
  return roundRiyal((position.costBasis * remaining) / position.qty);
}

export function openCost(book: PaperBook): number {
  return roundRiyal(book.positions.reduce((sum, item) => sum + positionCost(item), 0));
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
      if (mark == null || !(mark > 0)) return sum;
      return sum + item.qty * mark;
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

export interface BalancedPick extends GiftBuyPick {
  targetPrice?: number;
  stopPrice?: number;
}

export interface BalancedBudgetPlan {
  status: GiftBuyStatus;
  orders: TaggedBuy[];
  allocated: number;
  remainder: number;
  total: number;
}

/**
 * Split one total budget into equal slices. Share count is floor(slice / price),
 * so the filled orders cannot spend more than that budget. Does not change planGiftBuys.
 */
export function planBalancedBudgetBuys(input: {
  picks: BalancedPick[];
  cash: number;
  totalBudget: number | null;
  openSymbols: string[];
}): BalancedBudgetPlan {
  const blank = (status: GiftBuyStatus, total = 0): BalancedBudgetPlan => ({
    status,
    orders: [],
    allocated: 0,
    remainder: 0,
    total,
  });
  const open = new Set(input.openSymbols.map((symbol) => symbol.trim().toUpperCase()));
  const tradable = input.picks.filter((pick) => tradableName(pick.symbol, pick.name) && pick.price > 0);
  if (tradable.length === 0) return blank("none");
  const eligible = tradable.filter((pick) => !open.has(pick.symbol.trim().toUpperCase()));
  if (eligible.length === 0) return blank("open");
  const cash = roundRiyal(Math.max(0, input.cash));
  const requested = input.totalBudget != null && input.totalBudget > 0 ? roundRiyal(input.totalBudget) : cash;
  const total = roundRiyal(Math.min(requested, cash));
  if (!(total > 0)) return blank("cash", requested);
  const perStock = total / eligible.length;
  let remaining = total;
  const orders: TaggedBuy[] = [];
  for (const pick of eligible) {
    const budget = Math.min(perStock, remaining);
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
      targetPrice: pick.targetPrice != null && pick.targetPrice > pick.price ? pick.targetPrice : undefined,
      stopPrice: pick.stopPrice != null && pick.stopPrice > 0 && pick.stopPrice < pick.price ? pick.stopPrice : undefined,
    });
    remaining = roundRiyal(remaining - cost);
  }
  if (orders.length === 0) return blank("cash", total);
  const allocated = roundRiyal(orders.reduce((sum, order) => sum + order.cost, 0));
  return {
    status: "ok",
    orders,
    allocated,
    remainder: roundRiyal(total - allocated),
    total,
  };
}

export interface PercentBuyPick extends GiftBuyPick {
  percent: number;
}

/** Spend a percent of the starting cash on each name. Does not change the equal-slice buy. */
export function planPercentBuys(input: {
  picks: PercentBuyPick[];
  cash: number;
  openSymbols: string[];
}): { status: GiftBuyStatus | "percent"; orders: PlannedGiftBuy[]; short: boolean } {
  const open = new Set(input.openSymbols.map((symbol) => symbol.trim().toUpperCase()));
  const tradable = input.picks.filter((pick) => {
    const symbol = pick.symbol.trim().toUpperCase();
    return (
      /^\d{4}$/.test(symbol) &&
      pick.price > 0 &&
      pick.percent > 0 &&
      pick.percent <= 100 &&
      !pick.name.includes("صندوق") &&
      !/صكوك|سندات|sukuk|bonds?/i.test(pick.name)
    );
  });
  if (tradable.length === 0) return { status: "percent", orders: [], short: false };
  const eligible = tradable.filter((pick) => !open.has(pick.symbol.trim().toUpperCase()));
  if (eligible.length === 0) return { status: "open", orders: [], short: false };
  let remaining = roundRiyal(input.cash);
  const orders: PlannedGiftBuy[] = [];
  let short = false;
  for (const pick of eligible) {
    const share = roundRiyal((input.cash * pick.percent) / 100);
    const budget = Math.min(share, remaining);
    if (share > remaining) short = true;
    let qty = Math.floor(budget / pick.price);
    let cost = roundRiyal(qty * pick.price);
    while (qty > 0 && cost > remaining) {
      qty -= 1;
      cost = roundRiyal(qty * pick.price);
    }
    if (qty < 1) {
      short = true;
      continue;
    }
    orders.push({
      symbol: pick.symbol.trim().toUpperCase(),
      name: pick.name,
      qty,
      price: pick.price,
      cost,
    });
    remaining = roundRiyal(remaining - cost);
  }
  if (orders.length === 0) return { status: "cash", orders: [], short: true };
  return { status: "ok", orders, short };
}

function tradableName(symbol: string, name: string): boolean {
  return /^\d{4}$/.test(symbol.trim().toUpperCase()) && symbol.trim() !== "4701" && !name.includes("صندوق") && !/صكوك|سندات|sukuk|bonds?/i.test(name);
}

export function planAdvisorBuys(input: {
  orders: AdvisorBuyOrder[];
  cash: number;
  openSymbols: string[];
}): { status: GiftBuyStatus; orders: AdvisorBuyOrder[]; short: boolean } {
  const open = new Set(input.openSymbols.map((symbol) => symbol.trim().toUpperCase()));
  const tradable = input.orders.filter(
    (order) => tradableName(order.symbol, order.name) && order.price > 0 && order.qty >= 1 && order.target > 0 && order.stop > 0,
  );
  if (tradable.length === 0) return { status: "none", orders: [], short: false };
  const eligible = tradable.filter((order) => !open.has(order.symbol.trim().toUpperCase()));
  if (eligible.length === 0) return { status: "open", orders: [], short: false };
  let remaining = roundRiyal(input.cash);
  const orders: AdvisorBuyOrder[] = [];
  let short = false;
  for (const order of eligible) {
    const cost = roundRiyal(order.qty * order.price);
    if (!(cost > 0) || cost > remaining) {
      short = true;
      continue;
    }
    orders.push({ ...order, symbol: order.symbol.trim().toUpperCase(), qty: Math.floor(order.qty) });
    remaining = roundRiyal(remaining - cost);
  }
  if (orders.length === 0) return { status: "cash", orders: [], short: true };
  return { status: "ok", orders, short };
}

export function applyAdvisorBuys(book: PaperBook, orders: AdvisorBuyOrder[], now = new Date()): PaperBook {
  return mergeHoldings(
    book,
    orders.map((order, index) => ({
      id: `${order.symbol}-advisor-${now.getTime()}-${index}`,
      symbol: order.symbol,
      name: order.name,
      qty: order.qty,
      entryPrice: order.price,
      openedAt: now.toISOString(),
      source: ADVISOR_SOURCE,
      targetPrice: order.target,
      stopPrice: order.stop,
      sellQty: order.sellQty,
    })),
  );
}

export function writeAdvisorOrders(orders: AdvisorBuyOrder[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(ADVISOR_ORDERS_KEY, JSON.stringify(orders));
  } catch {
    /* the portfolio still reads the last saved plan */
  }
}

export function readAdvisorOrders(): AdvisorBuyOrder[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = JSON.parse(window.localStorage.getItem(ADVISOR_ORDERS_KEY) || "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return raw
      .map((item) => {
        if (!item || typeof item !== "object") return null;
        const row = item as Partial<AdvisorBuyOrder>;
        const symbol = String(row.symbol ?? "").trim().toUpperCase();
        const qty = Number(row.qty);
        const price = Number(row.price);
        const target = Number(row.target);
        const stop = Number(row.stop);
        const sellQty = Number(row.sellQty);
        if (!/^\d{4}$/.test(symbol) || !(qty >= 1) || !(price > 0) || !(target > 0) || !(stop > 0)) return null;
        return {
          symbol,
          name: String(row.name ?? symbol),
          qty: Math.floor(qty),
          price,
          target,
          stop,
          sellQty: Number.isFinite(sellQty) && sellQty > 0 ? Math.floor(sellQty) : Math.floor(qty),
        };
      })
      .filter((item): item is AdvisorBuyOrder => item != null);
  } catch {
    return [];
  }
}

export interface ClosePick {
  symbol: string;
  name: string;
  price: number;
  retest: boolean;
  target?: number;
  stop?: number;
}

export interface TaggedBuy extends PlannedGiftBuy {
  targetPrice?: number;
  stopPrice?: number;
}

export type CloseBuyStatus = GiftBuyStatus | "unmet";

export interface PreopenPick {
  symbol: string;
  name: string;
  price: number;
  accumulation: boolean;
}

/** Buy only the pre-open names already marked as early accumulation. */
export function planPreopenBuys(input: {
  picks: PreopenPick[];
  cash: number;
  allocation: number | null;
  openSymbols: string[];
}): { status: CloseBuyStatus; orders: TaggedBuy[] } {
  const listed = input.picks.filter((pick) => tradableName(pick.symbol, pick.name) && pick.price > 0);
  if (listed.length === 0) return { status: "none", orders: [] };
  const ready = listed.filter((pick) => pick.accumulation);
  if (ready.length === 0) return { status: "unmet", orders: [] };
  const plan = planGiftBuys({
    picks: ready.map((pick) => ({ symbol: pick.symbol, name: pick.name, price: pick.price })),
    cash: input.cash,
    allocation: input.allocation,
    openSymbols: input.openSymbols,
  });
  return { status: plan.status, orders: plan.orders };
}

export interface SurgePick {
  symbol: string;
  name: string;
  price: number;
}

/** Buy the names the live tape already marked as an intraday launch. */
export function planSurgeBuys(input: {
  picks: SurgePick[];
  cash: number;
  allocation: number | null;
  openSymbols: string[];
}): { status: GiftBuyStatus; orders: TaggedBuy[] } {
  const listed = input.picks.filter((pick) => tradableName(pick.symbol, pick.name) && pick.price > 0);
  if (listed.length === 0) return { status: "none", orders: [] };
  const plan = planGiftBuys({
    picks: listed.map((pick) => ({ symbol: pick.symbol, name: pick.name, price: pick.price })),
    cash: input.cash,
    allocation: input.allocation,
    openSymbols: input.openSymbols,
  });
  return { status: plan.status, orders: plan.orders };
}

/** Buy only the picks the close scan already marked as a breakout after a retest. */
export function planCloseBuys(input: {
  picks: ClosePick[];
  cash: number;
  allocation: number | null;
  openSymbols: string[];
}): { status: CloseBuyStatus; orders: TaggedBuy[] } {
  const listed = input.picks.filter((pick) => tradableName(pick.symbol, pick.name) && pick.price > 0);
  if (listed.length === 0) return { status: "none", orders: [] };
  const ready = listed.filter((pick) => pick.retest);
  if (ready.length === 0) return { status: "unmet", orders: [] };
  const plan = planGiftBuys({
    picks: ready.map((pick) => ({ symbol: pick.symbol, name: pick.name, price: pick.price })),
    cash: input.cash,
    allocation: input.allocation,
    openSymbols: input.openSymbols,
  });
  const bySymbol = new Map(ready.map((pick) => [pick.symbol.trim().toUpperCase(), pick]));
  return {
    status: plan.status,
    orders: plan.orders.map((order) => {
      const pick = bySymbol.get(order.symbol);
      return {
        ...order,
        targetPrice: pick?.target != null && pick.target > order.price ? pick.target : undefined,
        stopPrice: pick?.stop != null && pick.stop > 0 && pick.stop < order.price ? pick.stop : undefined,
      };
    }),
  };
}

export function applyTaggedBuys(book: PaperBook, orders: TaggedBuy[], source: string, now = new Date()): PaperBook {
  return mergeHoldings(
    book,
    orders.map((order, index) => ({
      id: `${order.symbol}-${source}-${now.getTime()}-${index}`,
      symbol: order.symbol,
      name: order.name,
      qty: order.qty,
      entryPrice: order.price,
      openedAt: now.toISOString(),
      source,
      targetPrice: order.targetPrice,
      stopPrice: order.stopPrice,
    })),
  );
}

/** Add one more lot, including a company that is already open. An empty budget buys a single share. */
export function anotherLot(
  book: PaperBook,
  pick: GiftBuyPick,
  budget: number | null,
  source: string,
  now = new Date(),
): { book: PaperBook; status: GiftBuyStatus } {
  const allocation = budget != null && budget > 0 ? budget : pick.price;
  const plan = planGiftBuys({
    picks: [pick],
    cash: availableCash(book),
    allocation,
    openSymbols: [],
  });
  if (plan.status !== "ok") return { book, status: plan.status };
  return { book: applyTaggedBuys(book, plan.orders, source, now), status: "ok" };
}

/** Buy an exact share count from search. Leaves planGiftBuys and anotherLot unchanged. */
export function buyExactShares(
  book: PaperBook,
  pick: GiftBuyPick,
  qty: number,
  source: string,
  now = new Date(),
): { book: PaperBook; status: GiftBuyStatus } {
  const shares = Math.floor(qty);
  if (!tradableName(pick.symbol, pick.name) || !(pick.price > 0) || !(shares >= 1)) return { book, status: "none" };
  const cost = roundRiyal(shares * pick.price);
  if (!(cost > 0) || cost > availableCash(book)) return { book, status: "cash" };
  return {
    book: applyTaggedBuys(
      book,
      [{ symbol: pick.symbol.trim().toUpperCase(), name: pick.name, qty: shares, price: pick.price, cost }],
      source,
      now,
    ),
    status: "ok",
  };
}

export function fillExactShares(
  book: PaperBook,
  picks: GiftBuyPick[],
  qty: number,
  source: string,
  now = new Date(),
): { orders: PlannedGiftBuy[]; status: GiftBuyStatus } {
  let next = book;
  const orders: PlannedGiftBuy[] = [];
  let blocked: GiftBuyStatus = "none";
  for (const pick of picks) {
    const added = buyExactShares(next, pick, qty, source, now);
    if (added.status !== "ok") {
      if (added.status === "cash" || blocked !== "cash") blocked = added.status;
      continue;
    }
    const shares = Math.floor(qty);
    orders.push({
      symbol: pick.symbol.trim().toUpperCase(),
      name: pick.name,
      qty: shares,
      price: pick.price,
      cost: roundRiyal(shares * pick.price),
    });
    next = added.book;
  }
  return { orders, status: orders.length > 0 ? "ok" : blocked };
}

export function readStoredBook(): PaperBook {
  if (typeof window === "undefined") return emptyBook();
  try {
    const raw = JSON.parse(window.localStorage.getItem(PAPER_KEY) || "null") as Partial<PaperBook> | null;
    if (!raw || typeof raw !== "object") return emptyBook();
    const capital = Number(raw.capital);
    return {
      capital: Number.isFinite(capital) && capital > 0 ? capital : DEFAULT_CAPITAL,
      positions: Array.isArray(raw.positions) ? raw.positions.filter((item) => item && item.id && item.symbol) : [],
      closed: Array.isArray(raw.closed) ? raw.closed.filter((item) => item && item.id && item.symbol) : [],
    };
  } catch {
    return emptyBook();
  }
}

export function writeStoredBook(book: PaperBook): void {
  if (typeof window === "undefined") return;
  try {
    const next = JSON.stringify(book);
    if (window.localStorage.getItem(PAPER_KEY) !== next) window.localStorage.setItem(PAPER_KEY, next);
  } catch {
    /* the open page still shows the trades of this visit */
  }
  recordLocalBook(book);
}

export function storeAnotherLot(pick: GiftBuyPick, budget: number | null, source: string, now = new Date()): GiftBuyStatus {
  const next = anotherLot(readStoredBook(), pick, budget, source, now);
  if (next.status === "ok") writeStoredBook(next.book);
  return next.status;
}

export function applyGiftBuys(book: PaperBook, orders: PlannedGiftBuy[], now = new Date()): PaperBook {
  return mergeHoldings(
    book,
    orders.map((order) => ({
      id: `${order.symbol}-${now.getTime()}`,
      symbol: order.symbol,
      name: order.name,
      qty: order.qty,
      entryPrice: order.price,
      openedAt: now.toISOString(),
      source: GIFT_SOURCE,
    })),
  );
}

/** Drop one open company and return its cost to cash. Does not record a sale. */
export function removePosition(book: PaperBook, id: string): PaperBook {
  if (!book.positions.some((item) => item.id === id)) return book;
  return { ...book, positions: book.positions.filter((item) => item.id !== id) };
}

/** Drop one closed trade. Realized profit stays the sum of the trades that remain. */
export function removeClosedTrade(book: PaperBook, id: string): PaperBook {
  if (!book.closed.some((item) => item.id === id)) return book;
  return { ...book, closed: book.closed.filter((item) => item.id !== id) };
}

/** Drop every closed trade. Open holdings and capital stay. */
export function clearClosedTrades(book: PaperBook): PaperBook {
  if (book.closed.length === 0) return book;
  return { ...book, closed: [] };
}

export function closePosition(book: PaperBook, id: string, exitPrice: number, now = new Date()): PaperBook {
  const position = book.positions.find((item) => item.id === id);
  if (!position || !(exitPrice > 0)) return book;
  const realized = roundRiyal(exitPrice * position.qty - positionCost(position));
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

/** Manual sale. The full quantity uses closePosition. A smaller quantity uses the same riyal formula on the sold shares only. */
export function sellQuantity(
  book: PaperBook,
  id: string,
  exitPrice: number,
  qty: number | null,
  now = new Date(),
): { book: PaperBook; status: "ok" | "skip" } {
  const position = book.positions.find((item) => item.id === id);
  if (!position || !(exitPrice > 0) || !(position.qty > 0)) return { book, status: "skip" };
  const requested = qty == null || !Number.isFinite(qty) ? position.qty : qty;
  const sold = Math.floor(requested + 1e-9);
  if (sold < 1) return { book, status: "skip" };
  if (sold >= position.qty) return { book: closePosition(book, id, exitPrice, now), status: "ok" };
  const realized = roundRiyal((exitPrice - position.entryPrice) * sold);
  const closed: ClosedTrade = {
    ...position,
    id: `${position.id}-sell-${sold}-${now.getTime()}`,
    qty: sold,
    sellQty: sold,
    exitPrice,
    closedAt: now.toISOString(),
    realized,
    exitReason: "بيع",
  };
  const left = roundRiyal(position.qty - sold);
  const remainder: PaperPosition = { ...position, qty: left, costBasis: remainderCost(position, left) };
  return {
    book: {
      ...book,
      positions: book.positions.map((item) => (item.id === id ? remainder : item)),
      closed: [closed, ...book.closed],
    },
    status: "ok",
  };
}

function withExitReason(book: PaperBook, id: string, reason: string): PaperBook {
  return {
    ...book,
    closed: book.closed.map((item) => (item.id === id && item.exitReason == null ? { ...item, exitReason: reason } : item)),
  };
}

/** Full close uses closePosition. A smaller target sale keeps the same riyal formula on the sold quantity only. */
function sellPlannedQuantity(book: PaperBook, id: string, exitPrice: number, now: Date): PaperBook {
  const position = book.positions.find((item) => item.id === id);
  if (!position || !(exitPrice > 0)) return book;
  const whole = Math.floor(position.qty);
  const requested = position.sellQty;
  const sold = requested == null || !Number.isFinite(requested) || requested < 1 || requested >= whole ? whole : Math.floor(requested);
  if (sold >= whole) return withExitReason(closePosition(book, id, exitPrice, now), id, EXIT_TARGET);
  const realized = roundRiyal((exitPrice - position.entryPrice) * sold);
  const closed: ClosedTrade = {
    ...position,
    id: `${position.id}-target-${sold}`,
    qty: sold,
    sellQty: sold,
    exitPrice,
    closedAt: now.toISOString(),
    realized,
    exitReason: EXIT_TARGET,
  };
  const remainder: PaperPosition = {
    ...position,
    qty: roundRiyal(position.qty - sold),
    costBasis: remainderCost(position, roundRiyal(position.qty - sold)),
    targetPrice: undefined,
    sellQty: undefined,
  };
  return {
    ...book,
    positions: book.positions.map((item) => (item.id === id ? remainder : item)),
    closed: [closed, ...book.closed],
  };
}

export function applyAutoExits(
  book: PaperBook,
  marks: ReadonlyMap<string, number>,
  now = new Date(),
): { book: PaperBook; notes: string[] } {
  let next = book;
  const notes: string[] = [];
  for (const position of book.positions) {
    const mark = marks.get(position.symbol);
    if (mark == null || !(mark > 0)) continue;
    const live = next.positions.find((item) => item.id === position.id);
    if (!live) continue;
    if (live.stopPrice != null && live.stopPrice > 0 && mark <= live.stopPrice) {
      const closed = closePosition(next, live.id, mark, now);
      if (closed === next) continue;
      next = withExitReason(closed, live.id, EXIT_STOP);
      notes.push(`${live.name} · ${EXIT_STOP}`);
      continue;
    }
    if (live.targetPrice != null && live.targetPrice > 0 && mark >= live.targetPrice) {
      const sold = sellPlannedQuantity(next, live.id, mark, now);
      if (sold === next) continue;
      next = sold;
      notes.push(`${live.name} · ${EXIT_TARGET}`);
    }
  }
  return next === book ? { book, notes: [] } : { book: next, notes };
}
