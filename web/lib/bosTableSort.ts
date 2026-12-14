import type { BosRow } from "@/lib/bosQuality";
import { bosTargets } from "@/lib/bosTargets";

export type BosSortColumn =
  | "name"
  | "symbol"
  | "price"
  | "entry"
  | "sweep"
  | "level"
  | "close"
  | "target1"
  | "target2"
  | "direction";

export type BosSortDir = "asc" | "desc";

export interface BosSort {
  column: BosSortColumn;
  dir: BosSortDir;
}

const DIRECTION_LABEL = { bullish: "صاعد", bearish: "هابط" } as const;

/** First click sorts ascending. The next click on the same header flips to descending. */
export function nextBosSort(current: BosSort | null, column: BosSortColumn): BosSort {
  if (current?.column !== column || current.dir === "desc") return { column, dir: "asc" };
  return { column, dir: "desc" };
}

function numberOf(column: BosSortColumn, row: BosRow): number | null {
  if (column === "symbol") return Number(row.symbol);
  if (column === "price") return row.lastPrice;
  if (column === "entry" || column === "close") return row.bosClose;
  if (column === "sweep") return row.sweep;
  if (column === "level") return row.bos;
  const targets = bosTargets(row);
  if (column === "target1") return targets?.target1 ?? null;
  if (column === "target2") return targets?.target2 ?? null;
  return null;
}

function textOf(column: BosSortColumn, row: BosRow): string {
  if (column === "name") return row.name;
  if (column === "direction") return DIRECTION_LABEL[row.direction];
  return row.symbol;
}

function compareColumn(column: BosSortColumn, left: BosRow, right: BosRow): number {
  if (column === "name" || column === "direction") {
    return textOf(column, left).localeCompare(textOf(column, right), "ar");
  }
  const leftValue = numberOf(column, left);
  const rightValue = numberOf(column, right);
  if (leftValue == null && rightValue == null) return 0;
  if (leftValue == null) return 1;
  if (rightValue == null) return -1;
  return leftValue - rightValue;
}

/**
 * Display order only. With no header chosen, bullish names stay ahead of bearish names
 * and each side stays in symbol order, matching the previous card list.
 */
export function orderBosRows(rows: BosRow[], sort: BosSort | null): BosRow[] {
  const indexed = rows.map((row, index) => ({ row, index }));
  indexed.sort((left, right) => {
    if (!sort) {
      if (left.row.direction !== right.row.direction) return left.row.direction === "bullish" ? -1 : 1;
      const bySymbol = left.row.symbol.localeCompare(right.row.symbol, "en");
      return bySymbol || left.index - right.index;
    }
    const delta = compareColumn(sort.column, left.row, right.row);
    if (delta === 0) return left.index - right.index;
    const textColumn = sort.column === "name" || sort.column === "direction";
    const leftMissing = !textColumn && numberOf(sort.column, left.row) == null;
    const rightMissing = !textColumn && numberOf(sort.column, right.row) == null;
    if (leftMissing || rightMissing) return delta;
    return sort.dir === "asc" ? delta : -delta;
  });
  return indexed.map((item) => item.row);
}
