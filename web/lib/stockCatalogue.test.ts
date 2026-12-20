import assert from "node:assert/strict";

import { addCatalogueCompany, removeCatalogueAddition } from "./catalogueAdditions";
import { writeUserShariah } from "./shariahAssignments";
import { catalogueBand, catalogueCompanies } from "./stockCatalogue";

const rows = catalogueCompanies();
const symbols = new Set(rows.map((row) => row.symbol));

assert.equal(symbols.has("1120"), true);
assert.equal(symbols.has("7010"), true);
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
assert.equal(before, true);
assert.equal(catalogueCompanies().some((row) => row.symbol === "6012"), true);
writeUserShariah("6012", "PROHIBITED");
assert.equal(catalogueCompanies().some((row) => row.symbol === "6012"), true);

assert.equal(catalogueBand("7010", "اس تي سي"), "pure");
assert.equal(catalogueBand("1120", "الراجحي"), "mixed");
assert.equal(catalogueBand("2222", "أرامكو"), "mixed");
assert.equal(catalogueBand("1010", "الرياض"), null);
assert.equal(catalogueCompanies(undefined, "pure").some((row) => row.symbol === "7010"), true);
assert.equal(catalogueCompanies(undefined, "pure").some((row) => row.symbol === "1120"), false);
assert.equal(catalogueCompanies(undefined, "pure").some((row) => row.symbol === "2222"), false);
assert.equal(catalogueCompanies(undefined, "permissible").some((row) => row.symbol === "7010"), true);
assert.equal(catalogueCompanies(undefined, "permissible").some((row) => row.symbol === "2222"), false);
assert.equal(catalogueCompanies(undefined, "mixed").some((row) => row.symbol === "2222"), true);
assert.equal(catalogueCompanies(undefined, "mixed").some((row) => row.symbol === "1120"), true);
assert.equal(catalogueCompanies(undefined, "mixed").some((row) => row.symbol === "7010"), false);
assert.equal(catalogueCompanies(undefined, "mixed").some((row) => row.symbol === "1010"), false);

const added = addCatalogueCompany({ symbol: "٧٧٧١", name: "  شركة   الاختبار  ", status: "MIXED" });
assert.equal(added.ok, true);
if (added.ok) {
  assert.equal(added.symbol, "7771");
  assert.equal(added.name, "شركة الاختبار");
  assert.equal(added.classificationSaved, true);
}
assert.equal(catalogueCompanies().find((row) => row.symbol === "7771")?.name, "شركة الاختبار");
assert.equal(catalogueCompanies(undefined, "mixed").some((row) => row.symbol === "7771"), true);
assert.equal(catalogueCompanies(undefined, "pure").some((row) => row.symbol === "7771"), false);
assert.equal(catalogueCompanies(undefined, "permissible").some((row) => row.symbol === "7771"), false);

const permissible = addCatalogueCompany({ symbol: "7775", name: "مباحة تجريبية", status: "PERMISSIBLE" });
assert.equal(permissible.ok, true);
assert.equal(catalogueCompanies(undefined, "pure").some((row) => row.symbol === "7775"), true);
assert.equal(catalogueCompanies(undefined, "permissible").some((row) => row.symbol === "7775"), true);
assert.equal(catalogueCompanies().find((row) => row.symbol === "7775")?.name, "مباحة تجريبية");

const kept = addCatalogueCompany({ symbol: "1120", name: "راجحي المثبت", status: "PURE" });
assert.equal(kept.ok, true);
if (kept.ok) assert.equal(kept.classificationSaved, false);
assert.equal(catalogueCompanies().find((row) => row.symbol === "1120")?.name, "راجحي المثبت");
assert.equal(catalogueCompanies(undefined, "pure").some((row) => row.symbol === "1120"), false);
assert.equal(catalogueCompanies(undefined, "mixed").some((row) => row.symbol === "1120"), true);

assert.equal(addCatalogueCompany({ symbol: "1010", name: "الرياض", status: "PURE" }).ok, false);
assert.equal(addCatalogueCompany({ symbol: "4701", name: "الخبير", status: "PURE" }).ok, false);
assert.equal(addCatalogueCompany({ symbol: "7772", name: "صندوق النمو", status: "PURE" }).ok, false);
assert.equal(addCatalogueCompany({ symbol: "7773", name: "صكوك الرياض", status: "MIXED" }).ok, false);
assert.equal(addCatalogueCompany({ symbol: "5999", name: "سندات", status: "PURE" }).ok, false);
assert.equal(catalogueCompanies().some((row) => row.symbol === "7772"), false);
assert.equal(catalogueCompanies().some((row) => row.name.includes("صندوق")), false);

removeCatalogueAddition("7771");
removeCatalogueAddition("7775");
removeCatalogueAddition("1120");
assert.equal(catalogueCompanies().some((row) => row.symbol === "7771"), false);
assert.equal(catalogueCompanies().find((row) => row.symbol === "1120")?.name.includes("راجحي المثبت"), false);

const ordered = catalogueCompanies();
assert.deepEqual(
  ordered.map((row) => row.symbol),
  [...ordered].map((row) => row.symbol).sort((left, right) => left.localeCompare(right)),
);

console.log("stock catalogue ok");
