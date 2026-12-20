import assert from "node:assert/strict";

import { INTRADAY_PRECLOSE_TITLE } from "./closeAlertGate";
import { alertCompanyTarget, alertMessageLine, parseLiveAlert, parseSurgeQuotes } from "./notifications";

const surge = {
  id: "surge-2222-1764759720",
  kind: "surge" as const,
  symbol: "2222",
  name: "أرامكو السعودية",
  title: "انطلاقة لحظية",
  message: "أرامكو السعودية (2222) — السعر 27.40 · +3.20%",
  at: "2026-12-03T12:02:00.000Z",
};

const first = parseLiveAlert(surge);
const second = parseLiveAlert(surge);
assert.ok(first);
assert.ok(second);
assert.equal(first.time, "15:02 · 3 ديسمبر 2026");
assert.equal(second.time, first.time);
assert.equal(second.at, first.at);
assert.match(first.time, /\d{2}:\d{2}/);
assert.match(first.time, /3 ديسمبر 2026/);
assert.doesNotMatch(first.time, /[٠-٩]/);

const line = alertMessageLine(first.time, first.message);
const again = alertMessageLine(second.time, second.message);
assert.equal(again, line);
assert.match(line, /\d{2}:\d{2}/);
assert.match(line, /ديسمبر/);
assert.match(line, /2026/);
assert.ok(line.includes("15:02"));
assert.ok(line.includes("3 ديسمبر 2026"));
assert.ok(line.includes("أرامكو السعودية"));
assert.ok(line.includes("(2222)"));
assert.ok(line.includes("27.40"));
assert.equal(first.name, "أرامكو السعودية");
const explained = parseLiveAlert({
  ...surge,
  id: "surge-2222-reason",
  reason: "انطلاقة مبكرة · سيولة قوية · الهدف محاذٍ للحركة",
});
assert.equal(explained?.reason, "انطلاقة مبكرة · سيولة قوية · الهدف محاذٍ للحركة");
const watched = parseLiveAlert({
  id: "watch-1120",
  kind: "opportunity",
  symbol: "1120",
  name: "الراجحي",
  title: "تحت المراقبة",
  message: "ارتفاع الحجم",
  reason: "مراقبة · فحص الحجم والزخم اللحظي",
});
assert.equal(watched?.reason, "مراقبة · فحص الحجم والزخم اللحظي");
assert.equal(first.symbol, "2222");
assert.deepEqual(alertCompanyTarget(first), { symbol: "2222", name: "أرامكو السعودية" });
assert.equal(first.time, "15:02 · 3 ديسمبر 2026");
assert.deepEqual(alertCompanyTarget({ symbol: "2110", name: "الكابلات السعودية" }), {
  symbol: "2110",
  name: "الكابلات السعودية",
});
assert.equal(alertCompanyTarget({ symbol: "", name: "تاسي" }), null);
assert.equal(alertCompanyTarget({ symbol: "TASI", name: "مؤشر تاسي" }), null);
assert.equal(alertCompanyTarget({ symbol: "1010", name: "الرياض" }), null);
assert.equal(alertCompanyTarget({ symbol: "1120", name: "صكوك الراجحي" }), null);

let ticks = 0;
const moving = () => new Date(Date.UTC(2026, 11, 3, 9, ticks++));
const bare = {
  id: "entry-7010-stable",
  kind: "opportunity" as const,
  symbol: "7010",
  name: "اس تي سي",
  title: "فرصة دخول",
  message: "إشارة دخول على اس تي سي (7010)",
};
const opened = parseLiveAlert(bare, moving);
const refreshed = parseLiveAlert(bare, moving);
assert.ok(opened);
assert.ok(refreshed);
assert.equal(opened.time, "12:00 · 3 ديسمبر 2026");
assert.equal(refreshed.time, opened.time);
assert.equal(ticks, 2);
assert.match(alertMessageLine(refreshed.time, refreshed.message), /12:00/);
assert.match(alertMessageLine(refreshed.time, refreshed.message), /3 ديسمبر 2026/);
assert.ok(alertMessageLine(refreshed.time, refreshed.message).includes("اس تي سي"));

assert.equal(parseLiveAlert({ ...bare, id: "entry-1010", symbol: "1010", name: "الرياض" }), null);
assert.equal(
  parseLiveAlert({ ...bare, id: "entry-sukuk", symbol: "1120", name: "صكوك الراجحي", message: "صكوك الراجحي" }),
  null,
);

const quotes = parseSurgeQuotes([
  { kind: "surge", symbol: "2222", name: "أرامكو السعودية", last_price: 27.4 },
  { kind: "surge", symbol: "2222", name: "أرامكو السعودية", last_price: 28 },
  { kind: "trap", symbol: "1120", name: "الراجحي", last_price: 80 },
  { kind: "surge", symbol: "1010", name: "الرياض", last_price: 20 },
  { kind: "surge", symbol: "4701", name: "صندوق الخبير", last_price: 10 },
  { kind: "surge", symbol: "2010", name: "سابك", last_price: 0 },
]);
assert.deepEqual(quotes, [{ symbol: "2222", name: "أرامكو السعودية", price: 27.4 }]);

const openSession = () => new Date("2026-12-20T11:41:00Z");
const closeReco = parseLiveAlert(
  {
    id: "reco-6016-bounce",
    kind: "opportunity",
    symbol: "6016",
    name: "برغرايززر",
    title: "توصية إغلاق — اختراق بعد اختبار 📈",
    message: "اختراق بعد اختبار",
  },
  openSession,
);
assert.equal(closeReco?.title, INTRADAY_PRECLOSE_TITLE);
const afterClose = parseLiveAlert(
  {
    id: "reco-6016-bounce-close",
    kind: "opportunity",
    symbol: "6016",
    name: "برغرايززر",
    title: "توصية إغلاق — اختراق بعد اختبار 📈",
    message: "اختراق بعد اختبار",
  },
  () => new Date("2026-12-20T12:40:00Z"),
);
assert.equal(afterClose?.title, "توصية إغلاق — اختراق بعد اختبار 📈");

console.log("alert timestamp checks passed");
