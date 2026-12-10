import assert from "node:assert/strict";

import { isPostCloseSession, isPreOpenSession, isSurgeSession, recommendationsNavLabel } from "./tasiClock";

// Sunday 6 Dec 2026. Riyadh is UTC+3, so 06:30Z is 09:30 and 07:00Z is 10:00.
assert.equal(recommendationsNavLabel(new Date("2026-12-06T06:29:00Z")), "توصيات الاغلاق");
assert.equal(recommendationsNavLabel(new Date("2026-12-06T06:30:00Z")), "توصيات ما قبل الافتتاح");
assert.equal(recommendationsNavLabel(new Date("2026-12-06T06:59:00Z")), "توصيات ما قبل الافتتاح");
assert.equal(recommendationsNavLabel(new Date("2026-12-06T07:00:00Z")), "توصيات الاغلاق");
// Friday stays on the close label even inside that clock window.
assert.equal(recommendationsNavLabel(new Date("2026-12-04T06:45:00Z")), "توصيات الاغلاق");
assert.equal(isPostCloseSession(new Date("2026-12-06T07:00:00Z")), false);
assert.equal(isPostCloseSession(new Date("2026-12-06T12:29:00Z")), false);
assert.equal(isPostCloseSession(new Date("2026-12-06T12:30:00Z")), true);
assert.equal(isPreOpenSession(new Date("2026-12-06T06:30:00Z")), true);
assert.equal(isPreOpenSession(new Date("2026-12-06T07:00:00Z")), false);
assert.equal(isPreOpenSession(new Date("2026-12-06T06:00:00Z")), false);
assert.equal(isSurgeSession(new Date("2026-12-06T06:30:00Z")), true);
assert.equal(isSurgeSession(new Date("2026-12-06T07:00:00Z")), true);
assert.equal(isSurgeSession(new Date("2026-12-06T12:15:00Z")), true);
assert.equal(isSurgeSession(new Date("2026-12-06T12:30:00Z")), false);
assert.equal(isSurgeSession(new Date("2026-12-04T07:00:00Z")), false);
assert.equal(isPostCloseSession(new Date("2026-12-04T12:00:00Z")), true);
