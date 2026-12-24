import assert from "node:assert/strict";

import {
  anotherLot,
  buyExactShares,
  fillExactShares,
  applyAdvisorBuys,
  applyAutoExits,
  applyGiftBuys,
  applyTaggedBuys,
  availableCash,
  buyAmountWithCommission,
  buyCommission,
  CATALOGUE_SOURCE,
  closePosition,
  removeClosedTrade,
  removePosition,
  sellQuantity,
  emptyBook,
  marketValue,
  openCost,
  realizedPnl,
  roundRiyal,
  planAdvisorBuys,
  planCloseBuys,
  planPreopenBuys,
  planSurgeBuys,
  planBalancedBudgetBuys,
  planGiftBuys,
  planPercentBuys,
  SAFE_SOURCE,
  STRATEGY_SOURCE,
  totalPnl,
  winRate,
} from "./paperPortfolio";

const picks = [
  { symbol: "1120", name: "الراجحي", price: 80 },
  { symbol: "2222", name: "أرامكو", price: 25 },
];

const planned = planGiftBuys({ picks, cash: 10_000, allocation: 1_000, openSymbols: [] });
assert.equal(planned.status, "ok");
assert.equal(planned.orders[0]?.qty, 12);
assert.equal(planned.orders[1]?.qty, 40);

const none = planGiftBuys({ picks: [], cash: 10_000, allocation: null, openSymbols: [] });
assert.equal(none.status, "none");

const already = planGiftBuys({ picks, cash: 10_000, allocation: 1_000, openSymbols: ["1120", "2222"] });
assert.equal(already.status, "open");

const broke = planGiftBuys({ picks, cash: 10, allocation: null, openSymbols: [] });
assert.equal(broke.status, "cash");

const fund = planGiftBuys({
  picks: [{ symbol: "4701", name: "صندوق الخبير", price: 10 }],
  cash: 10_000,
  allocation: 1_000,
  openSymbols: [],
});
assert.equal(fund.status, "none");

const sukuk = planGiftBuys({
  picks: [{ symbol: "1120", name: "صكوك الراجحي", price: 80 }],
  cash: 10_000,
  allocation: 1_000,
  openSymbols: [],
});
assert.equal(sukuk.status, "none");

let book = applyGiftBuys(emptyBook(100_000), planned.orders, new Date("2026-12-07T12:00:00Z"));
assert.equal(book.positions.length, 2);
assert.equal(book.positions[0]?.source, "هدية منصة رزق");
assert.equal(book.positions[0]?.targetPrice, undefined);
assert.equal(book.positions[1]?.targetPrice, undefined);
assert.equal(availableCash(book), 100_000 - 12 * 80 - 40 * 25);

book = closePosition(book, book.positions[0]!.id, 90, new Date("2026-12-07T13:00:00Z"));
assert.equal(book.closed[0]?.realized, (90 - book.closed[0]!.entryPrice) * book.closed[0]!.qty);
assert.equal(winRate(book), 100);

const marks = new Map<string, number>([["2222", 26]]);
assert.equal(marketValue(book, marks), 40 * 26);
assert.equal(totalPnl(book, marks), book.closed[0]!.realized + (26 - 25) * 40);
assert.equal(roundRiyal(totalPnl(book, marks) - realizedPnl(book)), roundRiyal(marketValue(book, marks) - openCost(book)));

const advisorOrders = [
  { symbol: "1120", name: "الراجحي", qty: 10, price: 80, target: 84, stop: 77, sellQty: 5 },
  { symbol: "2222", name: "أرامكو", qty: 20, price: 25, target: 26, stop: 24, sellQty: 20 },
  { symbol: "4701", name: "صندوق الخبير للنمو والدخل المتداول", qty: 4, price: 10, target: 11, stop: 9, sellQty: 4 },
];
const advisorPlan = planAdvisorBuys({ orders: advisorOrders, cash: 600, openSymbols: [] });
assert.equal(advisorPlan.status, "ok");
assert.equal(advisorPlan.short, true);
assert.deepEqual(
  advisorPlan.orders.map((order) => order.symbol),
  ["2222"],
);
assert.equal(advisorPlan.orders[0]?.qty, 20);

const advisorFull = planAdvisorBuys({ orders: advisorOrders, cash: 5_000, openSymbols: [] });
assert.equal(advisorFull.orders.length, 2);
assert.equal(advisorFull.orders[0]?.qty, 10);
assert.equal(advisorFull.orders[0]?.price, 80);
assert.equal(advisorFull.short, false);

const advisorCash = planAdvisorBuys({ orders: advisorOrders.slice(0, 1), cash: 100, openSymbols: [] });
assert.equal(advisorCash.status, "cash");

const advisorOpen = planAdvisorBuys({ orders: advisorOrders, cash: 5_000, openSymbols: ["1120", "2222"] });
assert.equal(advisorOpen.status, "open");

const advisorBook = applyAdvisorBuys(emptyBook(5_000), advisorFull.orders, new Date("2026-12-08T08:00:00Z"));
assert.equal(advisorBook.positions[0]?.source, "المستشار الذكي");
assert.equal(advisorBook.positions[0]?.targetPrice, 84);
assert.equal(advisorBook.positions[0]?.stopPrice, 77);
assert.equal(advisorBook.positions[0]?.sellQty, 5);
const advisorClosed = closePosition(advisorBook, advisorBook.positions[1]!.id, 26);
assert.equal(advisorClosed.closed[0]?.source, "المستشار الذكي");
assert.equal(winRate(advisorClosed), 100);

const watched = applyAutoExits(advisorBook, new Map([["1120", 84], ["2222", 24]]), new Date("2026-12-08T09:00:00Z"));
const targetSale = watched.book.closed.find((item) => item.symbol === "1120");
const stopSale = watched.book.closed.find((item) => item.symbol === "2222");
const remainder = watched.book.positions.find((item) => item.symbol === "1120");
assert.equal(targetSale?.exitReason, "بلوغ الهدف");
assert.equal(targetSale?.qty, 5);
assert.equal(targetSale?.realized, (84 - 80) * 5);
assert.equal(remainder?.qty, 5);
assert.equal(remainder?.targetPrice, undefined);
assert.equal(remainder?.stopPrice, 77);
assert.equal(stopSale?.exitReason, "حد الخروج الصارم");
assert.equal(stopSale?.qty, 20);
assert.equal(stopSale?.realized, (24 - 25) * 20);
assert.equal(availableCash(watched.book), availableCash(advisorBook) + 84 * 5 + 24 * 20);
assert.equal(applyAutoExits(watched.book, new Map([["1120", 84], ["2222", 24]])).book, watched.book);

const quiet = applyAutoExits(advisorBook, new Map([["1120", 80]]));
assert.equal(quiet.book, advisorBook);
const unpriced = applyAutoExits(advisorBook, new Map());
assert.equal(unpriced.book, advisorBook);
const stopped = applyAutoExits(advisorBook, new Map([["1120", 70]]));
assert.equal(stopped.book.closed[0]?.exitReason, "حد الخروج الصارم");
assert.equal(stopped.book.closed[0]?.qty, 10);
assert.equal(stopped.book.positions.some((item) => item.symbol === "1120"), false);

const closePicks = [
  { symbol: "1120", name: "الراجحي", price: 80, retest: true, target: 88, stop: 76 },
  { symbol: "2010", name: "سابك", price: 60, retest: false, target: 66, stop: 57 },
  { symbol: "4701", name: "صندوق الخبير", price: 10, retest: true },
];
const closePlan = planCloseBuys({ picks: closePicks, cash: 10_000, allocation: 1_000, openSymbols: [] });
assert.equal(closePlan.status, "ok");
assert.deepEqual(closePlan.orders.map((order) => order.symbol), ["1120"]);
assert.equal(closePlan.orders[0]?.targetPrice, 88);
assert.equal(closePlan.orders[0]?.stopPrice, 76);
const unmet = planCloseBuys({
  picks: [{ symbol: "2010", name: "سابك", price: 60, retest: false }],
  cash: 10_000,
  allocation: 1_000,
  openSymbols: [],
});
assert.equal(unmet.status, "unmet");
const closeBook = applyTaggedBuys(emptyBook(10_000), closePlan.orders, "توصيات بعد الإغلاق", new Date("2026-12-08T13:00:00Z"));
assert.equal(closeBook.positions[0]?.source, "توصيات بعد الإغلاق");
const followedBook = applyTaggedBuys(
  closeBook,
  [{ symbol: "2222", name: "أرامكو", qty: 10, price: 25, cost: 250 }],
  "أسهم المتابعة",
  new Date("2026-12-08T13:01:00Z"),
);
assert.equal(followedBook.positions[0]?.source, "أسهم المتابعة");
assert.equal(followedBook.positions[0]?.targetPrice, undefined);
const removed = removePosition(followedBook, followedBook.positions[0]!.id);
assert.equal(removed.positions.some((item) => item.symbol === "2222"), false);
assert.equal(removed.positions.some((item) => item.symbol === "1120"), true);
assert.equal(removed.closed.length, followedBook.closed.length);
assert.equal(availableCash(removed), availableCash(followedBook) + 250);
assert.equal(removePosition(removed, "missing"), removed);
const sold = closePosition(removed, removed.positions[0]!.id, removed.positions[0]!.entryPrice + 1);
const dropped = removeClosedTrade(sold, sold.closed[0]!.id);
assert.equal(dropped.closed.length, 0);
assert.equal(dropped.positions.length, sold.positions.length);
assert.equal(availableCash(dropped), availableCash(sold) - sold.closed[0]!.realized);
assert.equal(removeClosedTrade(dropped, "missing"), dropped);
const firstLot = anotherLot(emptyBook(10_000), { symbol: "1120", name: "الراجحي", price: 80 }, null, "أسهم المتابعة");
const secondLot = anotherLot(firstLot.book, { symbol: "1120", name: "الراجحي", price: 80 }, 1_000, "أسهم المتابعة");
assert.equal(firstLot.status, "ok");
assert.equal(firstLot.book.positions[0]?.qty, 1);
assert.equal(secondLot.status, "ok");
assert.equal(secondLot.book.positions.filter((item) => item.symbol === "1120").length, 1);
assert.equal(secondLot.book.positions[0]?.qty, 13);
assert.equal(secondLot.book.positions[0]?.entryPrice, 80);
assert.equal(planCloseBuys({ picks: closePicks, cash: 10, allocation: null, openSymbols: [] }).status, "cash");

const preopenPicks = [
  { symbol: "1120", name: "الراجحي", price: 80, accumulation: true },
  { symbol: "2010", name: "سابك", price: 60, accumulation: false },
  { symbol: "4701", name: "صندوق الخبير", price: 10, accumulation: true },
  { symbol: "7771", name: "صكوك", price: 100, accumulation: true },
];
const preopenPlan = planPreopenBuys({ picks: preopenPicks, cash: 10_000, allocation: 1_000, openSymbols: [] });
assert.equal(preopenPlan.status, "ok");
assert.deepEqual(preopenPlan.orders.map((order) => order.symbol), ["1120"]);
const preopenUnmet = planPreopenBuys({
  picks: [{ symbol: "2010", name: "سابك", price: 60, accumulation: false }],
  cash: 10_000,
  allocation: 1_000,
  openSymbols: [],
});
assert.equal(preopenUnmet.status, "unmet");
const preopenBook = applyTaggedBuys(emptyBook(10_000), preopenPlan.orders, "توصيات ما قبل الافتتاح", new Date("2026-12-08T06:40:00Z"));
assert.equal(preopenBook.positions[0]?.source, "توصيات ما قبل الافتتاح");

const surgePlan = planSurgeBuys({
  picks: [
    { symbol: "2222", name: "أرامكو", price: 27.4 },
    { symbol: "4701", name: "صندوق الخبير", price: 10 },
    { symbol: "7771", name: "صكوك", price: 100 },
  ],
  cash: 10_000,
  allocation: 1_000,
  openSymbols: [],
});
assert.equal(surgePlan.status, "ok");
assert.deepEqual(surgePlan.orders.map((order) => order.symbol), ["2222"]);
assert.equal(surgePlan.orders[0]?.price, 27.4);
const surgeBook = applyTaggedBuys(emptyBook(10_000), surgePlan.orders, "انطلاقة لحظية", new Date("2026-12-08T08:00:00Z"));
assert.equal(surgeBook.positions[0]?.source, "انطلاقة لحظية");
assert.equal(planSurgeBuys({ picks: [], cash: 10_000, allocation: null, openSymbols: [] }).status, "none");

const percentPlan = planPercentBuys({
  picks: [
    { symbol: "2170", name: "اللجين", price: 40, percent: 5 },
    { symbol: "1150", name: "الإنماء", price: 25, percent: 10 },
  ],
  cash: 100_000,
  openSymbols: [],
});
assert.equal(percentPlan.status, "ok");
assert.equal(percentPlan.short, false);
assert.equal(percentPlan.orders[0]?.cost, 5_000);
assert.equal(percentPlan.orders[0]?.qty, 125);
assert.equal(percentPlan.orders[1]?.cost, 10_000);
assert.equal(percentPlan.orders[1]?.qty, 400);
assert.equal(planPercentBuys({ picks: [{ symbol: "2170", name: "اللجين", price: 40, percent: 0 }], cash: 100_000, openSymbols: [] }).status, "percent");
assert.equal(
  planPercentBuys({
    picks: [
      { symbol: "2170", name: "اللجين", price: 40, percent: 80 },
      { symbol: "1150", name: "الإنماء", price: 25, percent: 80 },
    ],
    cash: 1_000,
    openSymbols: [],
  }).short,
  true,
);

const safePlan = planGiftBuys({
  picks: [
    { symbol: "4084", name: "دراية", price: 21 },
    { symbol: "4701", name: "صندوق الخبير للنمو والدخل المتداول", price: 10 },
    { symbol: "7771", name: "صكوك", price: 100 },
  ],
  cash: 10_000,
  allocation: 1_000,
  openSymbols: [],
});
assert.equal(safePlan.status, "ok");
assert.deepEqual(safePlan.orders.map((order) => order.symbol), ["4084"]);
const safeBook = applyTaggedBuys(emptyBook(10_000), safePlan.orders, SAFE_SOURCE, new Date("2026-12-10T09:00:00Z"));
assert.equal(safeBook.positions[0]?.source, "دخول آمن");
assert.equal(planGiftBuys({ picks: [{ symbol: "4084", name: "دراية", price: 21 }], cash: 10, allocation: null, openSymbols: [] }).status, "cash");
assert.equal(planGiftBuys({ picks: [], cash: 10_000, allocation: null, openSymbols: [] }).status, "none");

const catalogueLot = anotherLot(emptyBook(10_000), { symbol: "1120", name: "الراجحي", price: 80 }, 800, CATALOGUE_SOURCE);
assert.equal(catalogueLot.status, "ok");
assert.equal(catalogueLot.book.positions[0]?.source, "قائمة الأسهم");
assert.equal(catalogueLot.book.positions[0]?.qty, 10);
assert.equal(availableCash(catalogueLot.book), 10_000 - 800);
const catalogueFund = anotherLot(
  emptyBook(10_000),
  { symbol: "4701", name: "صندوق الخبير للنمو والدخل المتداول", price: 10 },
  100,
  CATALOGUE_SOURCE,
);
assert.equal(catalogueFund.status, "none");
const catalogueSukuk = anotherLot(emptyBook(10_000), { symbol: "1120", name: "صكوك الراجحي", price: 80 }, 800, CATALOGUE_SOURCE);
assert.equal(catalogueSukuk.status, "none");

const exactShares = buyExactShares(emptyBook(10_000), { symbol: "1120", name: "الراجحي", price: 80 }, 5, CATALOGUE_SOURCE);
assert.equal(exactShares.status, "ok");
assert.equal(exactShares.book.positions[0]?.qty, 5);
assert.equal(exactShares.book.positions[0]?.entryPrice, 80);
assert.equal(availableCash(exactShares.book), 10_000 - 400);
assert.equal(buyExactShares(emptyBook(300), { symbol: "1120", name: "الراجحي", price: 80 }, 5, CATALOGUE_SOURCE).status, "cash");
assert.equal(buyExactShares(emptyBook(10_000), { symbol: "1120", name: "الراجحي", price: 80 }, 0, CATALOGUE_SOURCE).status, "none");
assert.equal(buyExactShares(emptyBook(10_000), { symbol: "4701", name: "صندوق الخبير للنمو والدخل المتداول", price: 10 }, 5, CATALOGUE_SOURCE).status, "none");
assert.equal(buyExactShares(emptyBook(10_000), { symbol: "1113", name: "صكوك", price: 20 }, 5, CATALOGUE_SOURCE).status, "none");
const exactMany = fillExactShares(
  emptyBook(1_000),
  [
    { symbol: "1120", name: "الراجحي", price: 80 },
    { symbol: "2222", name: "أرامكو", price: 25 },
  ],
  10,
  CATALOGUE_SOURCE,
);
assert.equal(exactMany.status, "ok");
assert.equal(exactMany.orders.length, 1);
assert.equal(exactMany.orders[0]?.symbol, "1120");
assert.equal(exactMany.orders[0]?.qty, 10);

const partialSale = sellQuantity(catalogueLot.book, catalogueLot.book.positions[0]!.id, 90, 4, new Date("2026-12-10T12:00:00Z"));
assert.equal(partialSale.status, "ok");
assert.equal(partialSale.book.positions[0]?.qty, 6);
assert.equal(partialSale.book.positions[0]?.entryPrice, 80);
assert.equal(partialSale.book.closed[0]?.qty, 4);
assert.equal(partialSale.book.closed[0]?.realized, (90 - 80) * 4);
assert.equal(partialSale.book.closed[0]?.exitReason, "بيع");
assert.equal(partialSale.book.closed[0]?.source, "قائمة الأسهم");
assert.equal(availableCash(partialSale.book), availableCash(catalogueLot.book) + 90 * 4);
assert.equal(winRate(partialSale.book), 100);
const fullSale = sellQuantity(partialSale.book, partialSale.book.positions[0]!.id, 70, null, new Date("2026-12-10T12:05:00Z"));
assert.equal(fullSale.status, "ok");
assert.equal(fullSale.book.positions.length, 0);
assert.equal(fullSale.book.closed[0]?.qty, 6);
assert.equal(fullSale.book.closed[0]?.realized, (70 - 80) * 6);
assert.equal(fullSale.book.closed[0]?.exitReason, undefined);
assert.equal(winRate(fullSale.book), 50);
assert.equal(availableCash(fullSale.book), availableCash(partialSale.book) + 70 * 6);
const skippedSale = sellQuantity(catalogueLot.book, catalogueLot.book.positions[0]!.id, 90, 0);
assert.equal(skippedSale.status, "skip");
assert.equal(skippedSale.book, catalogueLot.book);

const balanced = planBalancedBudgetBuys({
  picks: [
    { symbol: "1120", name: "الراجحي", price: 80, targetPrice: 88, stopPrice: 76 },
    { symbol: "2222", name: "أرامكو", price: 25, targetPrice: 30, stopPrice: 23 },
  ],
  cash: 20_000,
  totalBudget: 10_000,
  openSymbols: [],
});
assert.equal(balanced.status, "ok");
assert.equal(balanced.total, 10_000);
assert.equal(balanced.orders[0]?.qty, Math.floor(5_000 / 80));
assert.equal(balanced.orders[1]?.qty, Math.floor(5_000 / 25));
assert.equal(balanced.orders[0]?.cost, 62 * 80);
assert.equal(balanced.orders[1]?.cost, 200 * 25);
assert.equal(balanced.allocated, 62 * 80 + 200 * 25);
assert.equal(balanced.remainder, 10_000 - balanced.allocated);
assert.ok(balanced.allocated <= balanced.total);
assert.equal(balanced.orders[0]?.targetPrice, 88);
assert.equal(balanced.orders[0]?.stopPrice, 76);

const balancedBook = applyTaggedBuys(emptyBook(10_000), balanced.orders, STRATEGY_SOURCE, new Date("2026-12-16T08:00:00Z"));
assert.equal(balancedBook.positions[0]?.source, "استراتيجية رزق");
assert.equal(balancedBook.positions[0]?.qty, 62);
assert.equal(balancedBook.positions[0]?.targetPrice, 88);
assert.equal(availableCash(balancedBook), 10_000 - balanced.allocated);

const blockedBalance = planBalancedBudgetBuys({
  picks: [
    { symbol: "4701", name: "صندوق الخبير للنمو والدخل المتداول", price: 10 },
    { symbol: "1113", name: "صكوك", price: 20 },
    { symbol: "1120", name: "صكوك الراجحي", price: 80 },
    { symbol: "2010", name: "صندوق سابك", price: 60 },
  ],
  cash: 10_000,
  totalBudget: 4_000,
  openSymbols: [],
});
assert.equal(blockedBalance.status, "none");
assert.equal(blockedBalance.orders.length, 0);

const priceyBalance = planBalancedBudgetBuys({
  picks: [
    { symbol: "1120", name: "الراجحي", price: 80 },
    { symbol: "2222", name: "أرامكو", price: 30 },
  ],
  cash: 1_000,
  totalBudget: 100,
  openSymbols: [],
});
assert.equal(priceyBalance.status, "ok");
assert.deepEqual(
  priceyBalance.orders.map((order) => order.symbol),
  ["2222"],
);
assert.equal(priceyBalance.orders[0]?.qty, 1);
assert.equal(priceyBalance.allocated, 30);
assert.equal(priceyBalance.remainder, 70);
assert.ok(priceyBalance.allocated + priceyBalance.remainder <= priceyBalance.total);

const poorBalance = planBalancedBudgetBuys({
  picks: [{ symbol: "1120", name: "الراجحي", price: 80 }],
  cash: 1_000,
  totalBudget: 10,
  openSymbols: [],
});
assert.equal(poorBalance.status, "cash");
assert.equal(poorBalance.allocated, 0);

const cashBalance = planBalancedBudgetBuys({
  picks: [
    { symbol: "1120", name: "الراجحي", price: 80 },
    { symbol: "2222", name: "أرامكو", price: 25 },
  ],
  cash: 1_000,
  totalBudget: null,
  openSymbols: [],
});
assert.equal(cashBalance.total, 1_000);
assert.equal(cashBalance.orders[0]?.qty, Math.floor(500 / 80));
assert.equal(cashBalance.orders[1]?.qty, Math.floor(500 / 25));
assert.ok(cashBalance.allocated <= 1_000);
assert.ok(Math.abs(cashBalance.allocated + cashBalance.remainder - cashBalance.total) < 0.02);

const cappedBalance = planBalancedBudgetBuys({
  picks: [{ symbol: "2222", name: "أرامكو", price: 25 }],
  cash: 100,
  totalBudget: 10_000,
  openSymbols: [],
});
assert.equal(cappedBalance.total, 100);
assert.equal(cappedBalance.orders[0]?.qty, 4);
assert.equal(cappedBalance.allocated, 100);
assert.equal(cappedBalance.remainder, 0);

const openBalance = planBalancedBudgetBuys({
  picks: [{ symbol: "1120", name: "الراجحي", price: 80 }],
  cash: 10_000,
  totalBudget: 1_000,
  openSymbols: ["1120"],
});
assert.equal(openBalance.status, "open");

assert.equal(buyCommission(10_000), 17.83);
assert.equal(buyAmountWithCommission(10_000), 10_017.83);
assert.equal(buyCommission(10_000, 0.00155, 0), 15.5);
assert.equal(buyAmountWithCommission(0), 0);

const giftStill = planGiftBuys({ picks, cash: 10_000, allocation: 1_000, openSymbols: [] });
assert.equal(giftStill.orders[0]?.qty, 12);
assert.equal(giftStill.orders[1]?.qty, 40);

console.log("paper portfolio ok");
