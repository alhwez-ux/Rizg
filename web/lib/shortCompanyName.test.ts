import assert from "node:assert/strict";

import listedNames from "@/prisma/tasi-listed-names.json";

import { shortCompanyName } from "./shortCompanyName";

assert.equal(shortCompanyName("أرامكو السعودية"), "أرامكو");
assert.equal(shortCompanyName("المركز الكندي الطبي"), "المركز الكندي");
assert.equal(shortCompanyName("مهارة"), "مهارة");
assert.equal(shortCompanyName("ريدان"), "ريدان");
assert.equal(shortCompanyName("سينومي ريتيل"), "سينومي ريتيل");
assert.equal(shortCompanyName("أنعام القابضة"), "أنعام");
assert.equal(shortCompanyName("الإستثمار"), "الاستثمار");
assert.equal(shortCompanyName("أسمنت ام القرى"), "أسمنت أم القرى");
assert.equal(shortCompanyName("ارتيكس"), "أرتيكس");
assert.equal(shortCompanyName("تْشب"), "تشب");
assert.equal(shortCompanyName("اس تي سي"), "إس تي سي");

const FUND = /صندوق|(?:^|\s)ريت(?:\s|$)/;
const collisions: string[] = [];
const seen = new Map<string, string>();
for (const [symbol, name] of Object.entries(listedNames as Record<string, string>)) {
  if (FUND.test(name)) continue;
  const short = shortCompanyName(name);
  assert.ok(short.length > 0, `${symbol} ${name} -> ${short}`);
  const prior = seen.get(short);
  const priorName = prior ? (listedNames as Record<string, string>)[prior] : "";
  if (prior && priorName !== name) collisions.push(`${short} <= ${prior} ${priorName} | ${symbol} ${name}`);
  seen.set(short, symbol);
}
assert.deepEqual(collisions, []);

console.log("short company names ok", seen.size);
