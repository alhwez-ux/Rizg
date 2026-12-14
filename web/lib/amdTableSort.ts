import { amdTargetNotice, type AmdRow } from "@/lib/amdRadar";

export type AmdSortColumn =
  | "name"
  | "symbol"
  | "price"
  | "phase"
  | "range"
  | "sweep"
  | "bms"
  | "zone"
  | "stop"
  | "target"
  | "status";

export type AmdSortDir = "asc" | "desc";

export interface AmdSort {
  column: AmdSortColumn;
  dir: AmdSortDir;
}

/** First click sorts ascending. The next click on the same header flips to descending. */
export function nextAmdSort(current: AmdSort | null, column: AmdSortColumn): AmdSort {
  if (current?.column !== column || current.dir === "desc") return { column, dir: "asc" };
  return { column, dir: "desc" };
}

function statusRank(row: AmdRow): number | null {
  const notice = amdTargetNotice(row);
  if (!notice || row.target == null) return null;
  return notice.achieved ? 0 : 1;
}

function numberOf(column: AmdSortColumn, row: AmdRow): number | null {
  if (column === "symbol") return Number(row.symbol);
  if (column === "price") return row.lastPrice;
  if (column === "phase") return row.status === "entry" ? 0 : 1;
  if (column === "range") return row.rangeLow;
  if (column === "sweep") return row.sweep;
  if (column === "bms") return row.bms;
  if (column === "zone") return row.fvgLow;
  if (column === "stop") return row.stop;
  if (column === "target") return row.target;
  if (column === "status") return statusRank(row);
  return null;
}

function compareColumn(column: AmdSortColumn, left: AmdRow, right: AmdRow): number {
  if (column === "name") return left.name.localeCompare(right.name, "ar");
  const a = numberOf(column, left);
  const b = numberOf(column, right);
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return a - b;
}

/** Display order only. With no header chosen, ready entries stay ahead of watches, then by symbol. */
export function orderAmdRows(rows: AmdRow[], sort: AmdSort | null): AmdRow[] {
  const indexed = rows.map((row, index) => ({ row, index }));
  indexed.sort((left, right) => {
    if (!sort) {
      if (left.row.status !== right.row.status) return left.row.status === "entry" ? -1 : 1;
      const bySymbol = left.row.symbol.localeCompare(right.row.symbol, "en");
      return bySymbol || left.index - right.index;
    }
    const delta = compareColumn(sort.column, left.row, right.row);
    if (delta === 0) return left.index - right.index;
    const leftMissing = sort.column !== "name" && numberOf(sort.column, left.row) == null;
    const rightMissing = sort.column !== "name" && numberOf(sort.column, right.row) == null;
    if (leftMissing || rightMissing) return delta;
    return sort.dir === "asc" ? delta : -delta;
  });
  return indexed.map((item) => item.row);
}
