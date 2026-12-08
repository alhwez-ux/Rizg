import assert from "node:assert/strict";

import { writeUserShariah } from "./shariahAssignments";
import { catalogueBand, catalogueCompanies } from "./stockCatalogue";

const rows = catalogueCompanies();
const symbols = new Set(rows.map((row) => row.symbol));

assert.equal(symbols.has("1120"), true);
assert.equal(symbols.has("2222"), true);
assert.equal(symbols.has("1831"), true);
assert.equal(symbols.has("1010"), false);
assert.equal(symbols.has("1180"), false);
assert.equal(symbols.has("4701"), false);
assert.equal(rows.some((row) => row.name.includes("صندوق")), false);
assert.equal(rows.some((row) => /صكوك|سندات/.test(row.name)), false);
assert.deepEqual(
  rows.map((row) => row.symbol),
  [...rows].map((row) => row.symbol).sort((left, right) => left.localeCompare(right)),
);

writeUserShariah("1010", "PURE");
assert.equal(catalogueCompanies().some((row) => row.symbol === "1010"), false);

const before = catalogueCompanies().some((row) => row.symbol === "6012");
writeUserShariah("6012", "MIXED");
assert.equal(catalogueCompanies().some((row) => row.symbol === "6012"), true);
writeUserShariah("6012", "PROHIBITED");
assert.equal(before, false);
assert.equal(catalogueCompanies().some((row) => row.symbol === "6012"), false);

assert.equal(catalogueBand("1120", "الراجحي"), "pure");
assert.equal(catalogueBand("2222", "أرامكو"), "mixed");
assert.equal(catalogueBand("1010", "الرياض"), null);
assert.equal(catalogueCompanies(undefined, "pure").some((row) => row.symbol === "1120"), true);
assert.equal(catalogueCompanies(undefined, "pure").some((row) => row.symbol === "2222"), false);
assert.equal(catalogueCompanies(undefined, "permissible").some((row) => row.symbol === "1120"), true);
assert.equal(catalogueCompanies(undefined, "permissible").some((row) => row.symbol === "2222"), false);
assert.equal(catalogueCompanies(undefined, "mixed").some((row) => row.symbol === "2222"), true);
assert.equal(catalogueCompanies(undefined, "mixed").some((row) => row.symbol === "1120"), false);
assert.equal(catalogueCompanies(undefined, "mixed").some((row) => row.symbol === "1010"), false);

console.log("stock catalogue ok");
