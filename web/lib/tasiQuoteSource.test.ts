import assert from "node:assert/strict";

import {
  classifyTasiQuoteSource,
  formatTasiQuoteAge,
  isTasiOpeningWindow,
  stocksPayloadFresh,
  tasiAlertsAllowed,
  tasiIndexPollMs,
  TASI_OPEN_POLL_MS,
  TASI_SESSION_POLL_MS,
} from "./tasiQuoteSource";

// Sunday 20 Dec 2026. Riyadh is UTC+3, so 07:05Z is 10:05 and 07:20Z is 10:20.
const opening = new Date("2026-12-20T07:05:00Z");
const session = new Date("2026-12-20T07:20:00Z");
const closed = new Date("2026-12-20T13:00:00Z");

assert.equal(isTasiOpeningWindow(opening), true);
assert.equal(isTasiOpeningWindow(session), false);
assert.equal(isTasiOpeningWindow(closed), false);

assert.equal(tasiIndexPollMs(opening, 0), TASI_OPEN_POLL_MS);
assert.equal(tasiIndexPollMs(session, 0), TASI_SESSION_POLL_MS);
assert.ok(tasiIndexPollMs(opening, 2) > TASI_OPEN_POLL_MS);
assert.ok(tasiIndexPollMs(opening, 8) <= 30_000);

assert.equal(
  classifyTasiQuoteSource({ marketTime: "2026-12-20T07:04:10Z", value: 9900, now: opening }),
  "live",
);
assert.equal(
  classifyTasiQuoteSource({ marketTime: "2026-12-18T12:00:00Z", value: 9831.03, now: opening }),
  "close",
);
assert.equal(
  classifyTasiQuoteSource({ marketTime: "2026-12-20T07:04:00Z", value: 9907.2, now: session }),
  "cache",
);
assert.equal(
  classifyTasiQuoteSource({ marketTime: "2026-12-20T07:19:10Z", value: 9907.2, fromCache: true, now: session }),
  "live",
);
assert.equal(classifyTasiQuoteSource({ marketTime: "2026-12-18T12:05:00Z", value: 9831.03, now: closed }), "close");
assert.equal(
  classifyTasiQuoteSource({
    marketTime: "2026-12-20T07:19:50Z",
    value: 9921.4,
    feed: "tickerchart-web",
    receivedAt: "2026-12-20T07:19:50Z",
    now: session,
  }),
  "live",
);
assert.equal(
  classifyTasiQuoteSource({
    marketTime: "2026-12-20T07:04:00Z",
    value: 9907.2,
    feed: "tickerchart-web",
    receivedAt: "2026-12-20T07:19:00Z",
    now: session,
  }),
  "cache",
);
assert.equal(tasiAlertsAllowed("live"), true);
assert.equal(tasiAlertsAllowed("close"), false);
assert.equal(tasiAlertsAllowed("cache"), false);

assert.equal(stocksPayloadFresh({ quotes_fresh: true, last_sync_at: "2026-12-20T07:00:00Z" }, session), true);
assert.equal(stocksPayloadFresh({ quotes_fresh: false, last_sync_at: "2026-12-20T07:19:50Z" }, session), false);
assert.equal(stocksPayloadFresh({ last_sync_at: "2026-12-20T07:19:20Z" }, session), true);
assert.equal(stocksPayloadFresh({ last_sync_at: "2026-12-20T07:10:00Z" }, session), false);
assert.equal(formatTasiQuoteAge(15_000), "15 ث");
assert.equal(formatTasiQuoteAge(15 * 60_000), "15 د");

console.log("tasi quote source ok");
