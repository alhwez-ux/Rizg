import type { MarketRecommendation } from "@/lib/recommendations";

export type CloseRecoSortColumn = "name" | "symbol" | "close" | "entry" | "target" | "stop" | "confidence" | "note";
export type CloseRecoSortDir = "asc" | "desc";

export interface CloseRecoSort {
  column: CloseRecoSortColumn;
  dir: CloseRecoSortDir;
}

/** First click sorts ascending. The next click on the same header flips to descending. */
export function nextCloseRecoSort(current: CloseRecoSort | null, column: CloseRecoSortColumn): CloseRecoSort {
  if (current?.column !== column || current.dir === "desc") return { column, dir: "asc" };
  return { column, dir: "desc" };
}

function numberOf(column: CloseRecoSortColumn, row: MarketRecommendation): number | null {
  if (column === "symbol") {
    const value = Number(row.symbol);
    return Number.isFinite(value) ? value : null;
  }
  if (column === "close") return row.close_price;
  if (column === "entry") return finite(row.entry_price);
  if (column === "target") return finite(row.target_price);
  if (column === "stop") return finite(row.stop_loss);
  if (column === "confidence") return row.confidence_score;
  return null;
}

function finite(value: string): number | null {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function textOf(column: CloseRecoSortColumn, row: MarketRecommendation): string {
  if (column === "name") return row.name;
  if (column === "note") return row.signal_type;
  return row.symbol;
}

/**
 * Display order only. With no header chosen, the board keeps the order it was given.
 */
export function orderCloseRecoRows(rows: MarketRecommendation[], sort: CloseRecoSort | null): MarketRecommendation[] {
  const indexed = rows.map((row, index) => ({ row, index }));
  indexed.sort((left, right) => {
    if (!sort) return left.index - right.index;
    const text = sort.column === "name" || sort.column === "note";
    const delta = text
      ? textOf(sort.column, left.row).localeCompare(textOf(sort.column, right.row), "ar")
      : compareNumbers(numberOf(sort.column, left.row), numberOf(sort.column, right.row));
    if (delta === 0) return left.index - right.index;
    const leftMissing = !text && numberOf(sort.column, left.row) == null;
    const rightMissing = !text && numberOf(sort.column, right.row) == null;
    if (leftMissing || rightMissing) return delta;
    return sort.dir === "asc" ? delta : -delta;
  });
  return indexed.map((item) => item.row);
}

function compareNumbers(left: number | null, right: number | null): number {
  if (left == null && right == null) return 0;
  if (left == null) return 1;
  if (right == null) return -1;
  return left - right;
}
