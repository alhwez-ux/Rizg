import assert from "node:assert/strict";

import { availableCash, emptyBook } from "./paperPortfolio";
import { planHuntEntryBuy } from "./liquidityHuntBuy";

const bought = planHuntEntryBuy(emptyBook(10_000), {
  symbol: "2222",
  name: "أرامكو",
  entry: 11.05,
  stop: 9.69,
  target: 12.4,
});
assert.equal(bought.status, "ok");
assert.equal(bought.book.positions[0]?.source, "صيد السيولة");
assert.equal(bought.book.positions[0]?.qty, 1);
assert.equal(bought.book.positions[0]?.entryPrice, 11.05);
assert.equal(bought.book.positions[0]?.stopPrice, 9.69);
assert.equal(bought.book.positions[0]?.targetPrice, 12.4);
assert.equal(availableCash(bought.book), 10_000 - 11.05);

const lastPriceIgnored = planHuntEntryBuy(emptyBook(10_000), {
  symbol: "1120",
  name: "الراجحي",
  entry: 80,
  stop: 90,
  target: 70,
});
assert.equal(lastPriceIgnored.book.positions[0]?.entryPrice, 80);
assert.equal(lastPriceIgnored.book.positions[0]?.stopPrice, undefined);
assert.equal(lastPriceIgnored.book.positions[0]?.targetPrice, undefined);

const blocked = planHuntEntryBuy(emptyBook(10_000), {
  symbol: "4701",
  name: "صندوق الخبير للنمو والدخل المتداول",
  entry: 10,
});
assert.equal(blocked.status, "none");
assert.equal(blocked.book.positions.length, 0);

const short = planHuntEntryBuy(emptyBook(10), { symbol: "2222", name: "أرامكو", entry: 11.05 });
assert.equal(short.status, "cash");

console.log("liquidity hunt buy ok");
