import type { ReversalRow } from "@/lib/reversalRadar";
import { reversalProgress } from "@/lib/reversalRadar";

export type ReversalSortColumn = "name" | "symbol" | "price" | "rsi" | "liquidity" | "progress" | "status" | "checks";
export type ReversalSortDir = "asc" | "desc";

export interface ReversalSort {
  column: ReversalSortColumn;
  dir: ReversalSortDir;
}

const LIQUIDITY_RANK: Record<ReversalRow["liquidity"], number> = {
  confirmed: 3,
  thin: 2,
  absent: 1,
  anomalous: 0,
};

/** First click sorts ascending. The next click on the same header flips to descending. */
export function nextReversalSort(current: ReversalSort | null, column: ReversalSortColumn): ReversalSort {
  if (current?.column !== column || current.dir === "desc") return { column, dir: "asc" };
  return { column, dir: "desc" };
}

function statusRank(row: ReversalRow): number {
  if (row.entryReady) return 4;
  if (row.exitReady) return 3;
  if (row.partialReady) return 2;
  if (row.stopHit) return 0;
  return 1;
}

function reversalNumber(column: ReversalSortColumn, row: ReversalRow): number | null {
  if (column === "symbol") return Number(row.symbol);
  if (column === "price") return row.lastPrice;
  if (column === "rsi") return row.rsi;
  if (column === "liquidity") return LIQUIDITY_RANK[row.liquidity];
  if (column === "progress" || column === "checks") return reversalProgress(row).met;
  if (column === "status") return statusRank(row);
  return null;
}

/**
 * Display order only. With no header chosen, nearer setups stay above weaker ones
 * and a fully ready row stays above a partial one.
 */
export function orderReversalRows(rows: ReversalRow[], sort: ReversalSort | null): ReversalRow[] {
  const indexed = rows.map((row, index) => ({ row, index }));
  indexed.sort((left, right) => {
    if (!sort) {
      const progress = reversalProgress(right.row).met - reversalProgress(left.row).met;
      if (progress !== 0) return progress;
      const ready = Number(right.row.entryReady || right.row.exitReady) - Number(left.row.entryReady || left.row.exitReady);
      if (ready !== 0) return ready;
      return left.index - right.index;
    }
    const text = sort.column === "name";
    const delta = text
      ? left.row.name.localeCompare(right.row.name, "ar")
      : (reversalNumber(sort.column, left.row) ?? 0) - (reversalNumber(sort.column, right.row) ?? 0);
    if (delta === 0) return left.index - right.index;
    return sort.dir === "asc" ? delta : -delta;
  });
  return indexed.map((item) => item.row);
}
