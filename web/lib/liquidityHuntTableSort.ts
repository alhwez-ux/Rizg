import type { HuntRow } from "@/lib/liquidityHunt";
import { huntTargetNotice } from "@/lib/liquidityHunt";

export type HuntSortColumn = "name" | "symbol" | "price" | "entry" | "zone" | "target" | "stop" | "status";
export type HuntSortDir = "asc" | "desc";

export interface HuntSort {
  column: HuntSortColumn;
  dir: HuntSortDir;
}

/** First click sorts ascending. The next click on the same header flips to descending. */
export function nextHuntSort(current: HuntSort | null, column: HuntSortColumn): HuntSort {
  if (current?.column !== column || current.dir === "desc") return { column, dir: "asc" };
  return { column, dir: "desc" };
}

function huntNumber(column: HuntSortColumn, row: HuntRow): number | null {
  if (column === "symbol") return Number(row.symbol);
  if (column === "price") return row.lastPrice;
  if (column === "entry") return row.entry;
  if (column === "zone") return row.support;
  if (column === "target") return row.target;
  if (column === "stop") return row.stop;
  if (column === "status") return statusRank(row);
  return null;
}

function statusRank(row: HuntRow): number {
  const notice = huntTargetNotice(row);
  if (notice?.achieved) return 3;
  if (notice?.stopHit) return 2;
  if (row.status === "entry") return 1;
  return 0;
}

/**
 * Display order only. With no header chosen, confirmed entries stay ahead of watches.
 */
export function orderHuntRows(rows: HuntRow[], sort: HuntSort | null): HuntRow[] {
  const indexed = rows.map((row, index) => ({ row, index }));
  indexed.sort((left, right) => {
    if (!sort) {
      const status = (left.row.status === "entry" ? 0 : 1) - (right.row.status === "entry" ? 0 : 1);
      if (status !== 0) return status;
      return left.row.symbol.localeCompare(right.row.symbol, "en");
    }
    const text = sort.column === "name";
    const delta = text
      ? left.row.name.localeCompare(right.row.name, "ar")
      : compareNumbers(huntNumber(sort.column, left.row), huntNumber(sort.column, right.row));
    if (delta === 0) return left.index - right.index;
    const leftNumber = huntNumber(sort.column, left.row);
    const rightNumber = huntNumber(sort.column, right.row);
    if (!text && (leftNumber == null || rightNumber == null)) return delta;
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
