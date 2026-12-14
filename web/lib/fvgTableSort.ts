import type { FvgRow } from "@/lib/fvgRadar";
import { fvgTargetNotice } from "@/lib/fvgRadar";

export type FvgSortColumn = "name" | "symbol" | "price" | "entry" | "zone" | "stop" | "target" | "status";

export type FvgSortDir = "asc" | "desc";

export interface FvgSort {
  column: FvgSortColumn;
  dir: FvgSortDir;
}

/** First click sorts ascending. The next click on the same header flips to descending. */
export function nextFvgSort(current: FvgSort | null, column: FvgSortColumn): FvgSort {
  if (current?.column !== column || current.dir === "desc") return { column, dir: "asc" };
  return { column, dir: "desc" };
}

function statusRank(row: FvgRow): number | null {
  const notice = fvgTargetNotice(row);
  if (!notice || row.target == null) return null;
  return notice.achieved ? 0 : 1;
}

function numberOf(column: FvgSortColumn, row: FvgRow): number | null {
  if (column === "symbol") return Number(row.symbol);
  if (column === "price") return row.lastPrice;
  if (column === "entry") return row.entry;
  if (column === "zone") return row.fvgLow;
  if (column === "stop") return row.stop;
  if (column === "target") return row.target;
  if (column === "status") return statusRank(row);
  return null;
}

function compareColumn(column: FvgSortColumn, left: FvgRow, right: FvgRow): number {
  if (column === "name") return left.name.localeCompare(right.name, "ar");
  const a = numberOf(column, left);
  const b = numberOf(column, right);
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return a - b;
}

/** Display order only. With no header chosen, ready entries stay ahead of watches, then by symbol. */
export function orderFvgRows(rows: FvgRow[], sort: FvgSort | null): FvgRow[] {
  const indexed = rows.map((row, index) => ({ row, index }));
  indexed.sort((left, right) => {
    if (!sort) {
      if (left.row.status !== right.row.status) return left.row.status === "entry" ? -1 : 1;
      const bySymbol = left.row.symbol.localeCompare(right.row.symbol, "en");
      return bySymbol || left.index - right.index;
    }
    const delta = compareColumn(sort.column, left.row, right.row);
    if (delta === 0) return left.index - right.index;
    return sort.dir === "asc" ? delta : -delta;
  });
  return indexed.map((item) => item.row);
}
