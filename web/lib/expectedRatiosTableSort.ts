import type { ExpectedRatioRow, OpeningSurpriseRow } from "@/lib/expectedRatios";

export type RatioSortColumn = "name" | "symbol" | "close" | "trigger" | "confidence" | "gain" | "note" | "verified";
export type SurpriseSortColumn = "name" | "symbol" | "price" | "move" | "liquidity" | "note";
export type RatioSortDir = "asc" | "desc";

export interface RatioSort<Column extends string> {
  column: Column;
  dir: RatioSortDir;
}

/** First click sorts ascending. The next click on the same header flips to descending. */
export function nextRatioSort<Column extends string>(current: RatioSort<Column> | null, column: Column): RatioSort<Column> {
  if (current?.column !== column || current.dir === "desc") return { column, dir: "asc" };
  return { column, dir: "desc" };
}

/** A set marks verified symbols; a map carries a status rank (higher is further along). */
type VerifiedLookup = ReadonlySet<string> | ReadonlyMap<string, number>;

function ratioNumber(column: RatioSortColumn, row: ExpectedRatioRow, verified: VerifiedLookup): number | null {
  if (column === "symbol") return Number(row.symbol);
  if (column === "close") return row.closePrice;
  if (column === "trigger") return Number(row.triggerPrice);
  if (column === "confidence") return row.confidence;
  if (column === "gain") return row.expectedLow;
  if (column === "verified") return verified instanceof Map ? (verified.get(row.symbol) ?? 0) : verified.has(row.symbol) ? 1 : 0;
  return null;
}

function ratioText(column: RatioSortColumn, row: ExpectedRatioRow): string {
  if (column === "name") return row.name;
  if (column === "note") return row.reboundBadge || row.badge;
  return row.symbol;
}

function surpriseNumber(column: SurpriseSortColumn, row: OpeningSurpriseRow): number | null {
  if (column === "symbol") return Number(row.symbol);
  if (column === "price") return row.lastPrice;
  if (column === "move") return row.changePercent;
  if (column === "liquidity") return row.liquidityMultiple;
  return null;
}

function surpriseText(column: SurpriseSortColumn, row: OpeningSurpriseRow): string {
  if (column === "name") return row.name;
  if (column === "note") return row.badge;
  return row.symbol;
}

function compareNumbers(left: number | null, right: number | null): number {
  if (left == null && right == null) return 0;
  if (left == null) return 1;
  if (right == null) return -1;
  return left - right;
}

/**
 * Display order only. With no header chosen, the published list stays as it arrived.
 */
export function orderExpectedRows(
  rows: ExpectedRatioRow[],
  sort: RatioSort<RatioSortColumn> | null,
  verified: VerifiedLookup = new Set(),
): ExpectedRatioRow[] {
  const indexed = rows.map((row, index) => ({ row, index }));
  indexed.sort((left, right) => {
    if (!sort) return left.index - right.index;
    const text = sort.column === "name" || sort.column === "note";
    const leftNumber = ratioNumber(sort.column, left.row, verified);
    const rightNumber = ratioNumber(sort.column, right.row, verified);
    const delta = text
      ? ratioText(sort.column, left.row).localeCompare(ratioText(sort.column, right.row), "ar")
      : compareNumbers(leftNumber, rightNumber);
    if (delta === 0) return left.index - right.index;
    const leftMissing = !text && leftNumber == null;
    const rightMissing = !text && rightNumber == null;
    if (leftMissing || rightMissing) return delta;
    return sort.dir === "asc" ? delta : -delta;
  });
  return indexed.map((item) => item.row);
}

export function orderSurpriseRows(rows: OpeningSurpriseRow[], sort: RatioSort<SurpriseSortColumn> | null): OpeningSurpriseRow[] {
  const indexed = rows.map((row, index) => ({ row, index }));
  indexed.sort((left, right) => {
    if (!sort) return left.index - right.index;
    const text = sort.column === "name" || sort.column === "note";
    const delta = text
      ? surpriseText(sort.column, left.row).localeCompare(surpriseText(sort.column, right.row), "ar")
      : compareNumbers(surpriseNumber(sort.column, left.row), surpriseNumber(sort.column, right.row));
    if (delta === 0) return left.index - right.index;
    const leftMissing = !text && surpriseNumber(sort.column, left.row) == null;
    const rightMissing = !text && surpriseNumber(sort.column, right.row) == null;
    if (leftMissing || rightMissing) return delta;
    return sort.dir === "asc" ? delta : -delta;
  });
  return indexed.map((item) => item.row);
}
