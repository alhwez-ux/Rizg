import assert from "node:assert/strict";

import type { PaperPosition } from "./paperPortfolio";
import { formatHoldingPnl, holdingPnl, portfolioTickers, shouldDispatchTargetAlert, targetNoticeBody } from "./targetNotice";

function lot(symbol: string, qty: number, entryPrice: number): PaperPosition {
  return { id: symbol, symbol, name: symbol, qty, entryPrice, openedAt: "", source: "محفظة" };
}

const book = [lot("1120", 10, 100), lot("2222", 0, 25), lot("2010", 4, 50), lot("2010", 6, 40)];
assert.deepEqual([...portfolioTickers(book)].sort(), ["1120", "2010", "2222"]);

const up = holdingPnl(book, "1120", 110);
assert.equal(up.amount, 100);
assert.equal(up.percent, 10);
assert.equal(formatHoldingPnl(up), "+10.00% (+100.00 ر.س)");

const down = holdingPnl(book, "2010", 40);
assert.equal(down.amount, -40);
assert.equal(down.percent, -9.09);
assert.equal(formatHoldingPnl(down), "−9.09% (−40.00 ر.س)");

const empty = holdingPnl(book, "2222", 26);
assert.deepEqual(empty, { percent: null, amount: null });
assert.equal(formatHoldingPnl(empty), "الربح والخسارة غير متاح");
assert.equal(formatHoldingPnl({ percent: Number.NaN, amount: 1 }), "الربح والخسارة غير متاح");

assert.equal(targetNoticeBody("الراجحي", "1120", up), "اقتراب من الهدف الأول الراجحي 1120 +10.00% (+100.00 ر.س)");
assert.equal(shouldDispatchTargetAlert(true, true), true);
assert.equal(shouldDispatchTargetAlert(false, true), false);
assert.equal(shouldDispatchTargetAlert(true, false), false);

console.log("target notice ok");
