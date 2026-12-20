import assert from "node:assert/strict";

import {
  calculatePurification,
  holdingDaysPurification,
  dividendBase,
  percentFromStoredRate,
  purificationPercentFor,
  searchPurificationCompanies,
} from "./purification";

assert.equal(percentFromStoredRate(0.0018), 0.18);
assert.equal(purificationPercentFor("2222"), 0.18);
assert.equal(purificationPercentFor("1120"), 0);
assert.equal(purificationPercentFor("7010") != null, true);
assert.equal(purificationPercentFor("1010"), null);
assert.equal(purificationPercentFor("4701"), null);
assert.deepEqual(
  searchPurificationCompanies("1010", "all").map((item) => item.symbol),
  [],
);
assert.deepEqual(
  searchPurificationCompanies("4701", "all").map((item) => item.symbol),
  [],
);
assert.equal(
  searchPurificationCompanies("صندوق", "all").some((item) => item.name.includes("صندوق")),
  false,
);
assert.deepEqual(
  searchPurificationCompanies("2222", "pure").map((item) => item.symbol),
  [],
);
assert.equal(searchPurificationCompanies("1120", "pure").some((item) => item.symbol === "1120"), false);
assert.equal(searchPurificationCompanies("1120", "all").some((item) => item.symbol === "1120"), true);
assert.equal(searchPurificationCompanies("7010", "pure").some((item) => item.symbol === "7010"), true);

assert.equal(dividendBase(1000, 0.7, null, "shares"), 700);
assert.equal(dividendBase(null, null, 700, "total"), 700);

const both = calculatePurification({
  dividendBase: 700,
  profitBase: 5000,
  percent: 0.18,
  holdingDays: 180,
  prorate: true,
});
assert.equal(both.dividendDue, 1.26);
assert.equal(both.profitDue, 4.44);
assert.equal(both.total, 5.7);

const fullYear = calculatePurification({
  dividendBase: null,
  profitBase: 1000,
  percent: 1,
  holdingDays: null,
});
assert.equal(fullYear.profitDue, 10);
assert.equal(fullYear.total, 10);

assert.equal(
  calculatePurification({ dividendBase: null, profitBase: null, percent: 0.18, holdingDays: null }).total,
  null,
);

assert.equal(holdingDaysPurification(1000, 0.05, 365), 50);
assert.equal(holdingDaysPurification(1000, 0.05, 180), 24.66);
assert.equal(holdingDaysPurification(200, 0, 365), 0);
assert.equal(holdingDaysPurification(null, 0.05, 365), null);
assert.equal(holdingDaysPurification(1000, 0.05, 0), null);

console.log("purification ok");
