import assert from "node:assert/strict";

import {
  applyAdvisorBuys,
  applyAutoExits,
  applyGiftBuys,
  availableCash,
  closePosition,
  emptyBook,
  marketValue,
  planAdvisorBuys,
  planGiftBuys,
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

console.log("paper portfolio ok");
