import assert from "node:assert/strict";

import {
  anotherLot,
  attachAdvisorLevels,
  applyAdvisorBuys,
  applyAutoExits,
  applyGiftBuys,
  applyTaggedBuys,
  availableCash,
  closePosition,
  removeClosedTrade,
  removePosition,
  emptyBook,
  marketValue,
  planAdvisorBuys,
  planCloseBuys,
  planPreopenBuys,
  planSurgeBuys,
  planGiftBuys,
  planPercentBuys,
  SAFE_SOURCE,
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
assert.equal(book.positions[0]?.source, "هدية رزق");
assert.equal(book.positions[0]?.targetPrice, 81.44);
assert.equal(book.positions[0]?.stopPrice, 79.04);
assert.equal(book.positions[1]?.targetPrice, 25.45);
assert.equal(book.positions[1]?.stopPrice, 24.7);
assert.equal(availableCash(book), 100_000 - 12 * 80 - 40 * 25);

book = closePosition(book, book.positions[0]!.id, 90, new Date("2026-12-07T13:00:00Z"));
assert.equal(book.closed[0]?.realized, (90 - book.closed[0]!.entryPrice) * book.closed[0]!.qty);
assert.equal(winRate(book), 100);

const marks = new Map<string, number>([["2222", 26]]);
assert.equal(marketValue(book, marks), 40 * 26);
assert.equal(totalPnl(book, marks), book.closed[0]!.realized + (26 - 25) * 40);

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
assert.equal(followedBook.positions[0]?.targetPrice, 25.45);
assert.equal(followedBook.positions[0]?.stopPrice, 24.7);
const kept = attachAdvisorLevels({
  capital: 1_000,
  positions: [
    {
      id: "1120-open",
      symbol: "1120",
      name: "الراجحي",
      qty: 5,
      entryPrice: 80,
      openedAt: "2026-12-08T08:00:00Z",
      source: "المستشار الذكي",
      stopPrice: 77,
    },
  ],
  closed: [],
});
assert.equal(kept.positions[0]?.targetPrice, undefined);
assert.equal(kept.positions[0]?.stopPrice, 77);
assert.equal(kept, attachAdvisorLevels(kept));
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
assert.equal(secondLot.book.positions.filter((item) => item.symbol === "1120").length, 2);
assert.equal(secondLot.book.positions[0]?.qty, 12);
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

console.log("paper portfolio ok");
