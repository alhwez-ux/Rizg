import type { StrategyRow } from "@/lib/rizgStrategy";

export type StrategySortColumn = "name" | "symbol" | "price" | "entry" | "stop" | "target1" | "target2" | "note";

export type StrategySortDir = "asc" | "desc";

export interface StrategySort {
  column: StrategySortColumn;
  dir: StrategySortDir;
}

/** First click sorts ascending. The next click on the same header flips to descending. */
export function nextStrategySort(current: StrategySort | null, column: StrategySortColumn): StrategySort {
  if (current?.column !== column || current.dir === "desc") return { column, dir: "asc" };
  return { column, dir: "desc" };
}

function readiness(row: StrategyRow): number {
  if (row.price >= row.target2) return 0;
  if (row.price >= row.target1) return 1;
  if (row.price >= row.entry) return 2;
  if (row.price <= row.stop) return 4;
  return 3;
}

function compareColumn(column: StrategySortColumn, left: StrategyRow, right: StrategyRow): number {
  if (column === "name") return left.name.localeCompare(right.name, "ar");
  if (column === "note") return left.note.localeCompare(right.note, "ar");
  const a = numberOf(column, left);
  const b = numberOf(column, right);
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return a - b;
}

function numberOf(column: StrategySortColumn, row: StrategyRow): number | null {
  if (column === "symbol") return Number(row.symbol);
  if (column === "price") return row.price;
  if (column === "entry") return row.entry;
  if (column === "stop") return row.stop;
  if (column === "target1") return row.target1;
  if (column === "target2") return row.target2;
  return null;
}

/** Display order only. With no header chosen, names closest to a completed plan stay first. */
export function orderStrategyRows(rows: StrategyRow[], sort: StrategySort | null): StrategyRow[] {
  const indexed = rows.map((row, index) => ({ row, index }));
  indexed.sort((left, right) => {
    if (!sort) {
      const byReady = readiness(left.row) - readiness(right.row);
      if (byReady !== 0) return byReady;
      return left.row.symbol.localeCompare(right.row.symbol, "en") || left.index - right.index;
    }
    const delta = compareColumn(sort.column, left.row, right.row);
    if (delta === 0) return left.index - right.index;
    return sort.dir === "asc" ? delta : -delta;
  });
  return indexed.map((item) => item.row);
}
