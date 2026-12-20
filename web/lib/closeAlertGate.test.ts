import assert from "node:assert/strict";

import {
  canDispatchAlertNotice,
  CLOSE_SECTION_HISTORICAL_LABEL,
  CLOSE_SECTION_LOCK_NOTICE,
  closeSectionLocked,
  INTRADAY_PRECLOSE_TITLE,
  isActiveTradingSession,
  isCloseRecommendationLabel,
  prepareSessionAlert,
  quotesAllowAlertDispatch,
  sessionAlertTitle,
  STALE_ALERT_TAG,
} from "./closeAlertGate";
import type { MarketAlert } from "./notifications";

// Sunday 20 Dec 2026. Riyadh is UTC+3, so 11:41Z is 14:41 and 12:05Z is 15:05.
const openSession = new Date("2026-12-20T11:41:00Z");
const auction = new Date("2026-12-20T12:05:00Z");
const afterClose = new Date("2026-12-20T12:40:00Z");

assert.equal(isActiveTradingSession(openSession), true);
assert.equal(isActiveTradingSession(auction), false);
assert.equal(closeSectionLocked(openSession), true);
assert.equal(closeSectionLocked(auction), false);
assert.equal(closeSectionLocked(afterClose), false);
assert.equal(CLOSE_SECTION_LOCK_NOTICE, "بانتظار إغلاق الجلسة");
assert.equal(CLOSE_SECTION_HISTORICAL_LABEL.includes("مرجع تاريخي"), true);
assert.equal(isCloseRecommendationLabel("توصية إغلاق — اختراق بعد اختبار 📈"), true);
assert.equal(sessionAlertTitle("توصية إغلاق — اختراق 🚀", openSession), INTRADAY_PRECLOSE_TITLE);
assert.equal(sessionAlertTitle("توصية إغلاق — اختراق بعد اختبار 📈", openSession), INTRADAY_PRECLOSE_TITLE);
assert.equal(sessionAlertTitle("توصية إغلاق — اختراق 🚀", auction), "توصية إغلاق — اختراق 🚀");
assert.equal(sessionAlertTitle("توصية إغلاق — اختراق 🚀", afterClose), "توصية إغلاق — اختراق 🚀");
assert.equal(sessionAlertTitle("انطلاقة لحظية", openSession), "انطلاقة لحظية");

assert.equal(
  canDispatchAlertNotice({
    title: "توصية إغلاق — اختراق بعد اختبار 📈",
    quotesFresh: true,
    now: openSession,
  }),
  false,
);
assert.equal(
  canDispatchAlertNotice({
    title: INTRADAY_PRECLOSE_TITLE,
    quotesFresh: true,
    now: openSession,
  }),
  true,
);
assert.equal(
  canDispatchAlertNotice({
    title: INTRADAY_PRECLOSE_TITLE,
    quotesFresh: false,
    now: openSession,
  }),
  false,
);
assert.equal(
  canDispatchAlertNotice({
    title: INTRADAY_PRECLOSE_TITLE,
    quotesFresh: true,
    tasiStale: true,
    now: openSession,
  }),
  false,
);
assert.equal(
  canDispatchAlertNotice({
    title: "توصية إغلاق — اختراق 🚀",
    quotesFresh: true,
    now: afterClose,
  }),
  true,
);
assert.equal(quotesAllowAlertDispatch({ quotesFresh: false, now: afterClose }), true);

const sample: MarketAlert = {
  id: "reco-6016-bounce",
  kind: "opportunity",
  type: "info",
  symbol: "6016",
  name: "برغرايززر",
  title: "توصية إغلاق — اختراق بعد اختبار 📈",
  message: "اختراق بعد اختبار",
  at: "2026-12-20T11:41:00.000Z",
  time: "14:41",
};

const relabeled = prepareSessionAlert(sample, { quotesFresh: true, now: openSession });
assert.equal(relabeled.title, INTRADAY_PRECLOSE_TITLE);
assert.equal(relabeled.message, sample.message);

const stale = prepareSessionAlert(sample, { quotesFresh: false, tasiStale: true, now: openSession });
assert.equal(stale.title, `${INTRADAY_PRECLOSE_TITLE} · ${STALE_ALERT_TAG}`);

const closed = prepareSessionAlert(sample, { quotesFresh: true, now: afterClose });
assert.equal(closed.title, sample.title);

console.log("close alert gate ok");
