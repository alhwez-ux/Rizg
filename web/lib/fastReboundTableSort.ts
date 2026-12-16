import { fastReboundClassLabel, type FastReboundReadiness, type FastReboundRow } from "@/lib/fastRebound";

export type FastReboundSortColumn =
  | "name"
  | "symbol"
  | "class"
  | "score"
  | "range"
  | "ready"
  | "guidance"
  | "entry"
  | "price";

export type FastReboundSortDir = "asc" | "desc";

export interface FastReboundSort {
  column: FastReboundSortColumn;
  dir: FastReboundSortDir;
}

const READY_RANK: Record<FastReboundReadiness, number> = {
  confirmed: 0,
  near: 1,
  stable: 2,
  waiting: 3,
};

/** First click sorts ascending. The next click on the same header flips to descending. */
export function nextFastReboundSort(current: FastReboundSort | null, column: FastReboundSortColumn): FastReboundSort {
  if (current?.column !== column || current.dir === "desc") return { column, dir: "asc" };
  return { column, dir: "desc" };
}

function numberOf(column: FastReboundSortColumn, row: FastReboundRow): number | null {
  if (column === "symbol") return Number(row.symbol);
  if (column === "score") return row.score;
  if (column === "range") return row.rangePct;
  if (column === "ready") return READY_RANK[row.readiness];
  if (column === "entry") return row.entry;
  if (column === "price") return row.lastPrice;
  if (column === "class") {
    const label = fastReboundClassLabel(row.symbol, row.shariahStatus);
    if (label === "نقية") return 0;
    if (label === "مختلطة") return 1;
    return null;
  }
  return null;
}

function compareColumn(column: FastReboundSortColumn, left: FastReboundRow, right: FastReboundRow): number {
  if (column === "name") return left.name.localeCompare(right.name, "ar");
  if (column === "guidance") return (left.guidance ?? "").localeCompare(right.guidance ?? "", "ar");
  const a = numberOf(column, left);
  const b = numberOf(column, right);
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return a - b;
}

/** Display order only. With no header chosen, the scan order stays (highest score first). */
export function orderFastReboundRows(rows: FastReboundRow[], sort: FastReboundSort | null): FastReboundRow[] {
  if (!sort) return rows;
  const indexed = rows.map((row, index) => ({ row, index }));
  indexed.sort((left, right) => {
    const delta = compareColumn(sort.column, left.row, right.row);
    if (delta === 0) return left.index - right.index;
    return sort.dir === "asc" ? delta : -delta;
  });
  return indexed.map((item) => item.row);
}
