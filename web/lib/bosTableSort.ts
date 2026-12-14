import type { BosRow } from "@/lib/bosQuality";

export type BosSortColumn =
  | "name"
  | "symbol"
  | "price"
  | "entry"
  | "inducement"
  | "sweep"
  | "level"
  | "close"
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
  if (column === "inducement") return row.inducement;
  if (column === "sweep") return row.sweep;
  if (column === "level") return row.bos;
  return null;
}

function textOf(column: BosSortColumn, row: BosRow): string {
  if (column === "name") return row.name;
  if (column === "direction") return DIRECTION_LABEL[row.direction];
  return row.symbol;
}

function compareColumn(column: BosSortColumn, left: BosRow, right: BosRow): number {
  const numeric = numberOf(column, left);
  if (numeric != null) {
    const other = numberOf(column, right) ?? numeric;
    return numeric - other;
  }
  return textOf(column, left).localeCompare(textOf(column, right), "ar");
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
    return sort.dir === "asc" ? delta : -delta;
  });
  return indexed.map((item) => item.row);
}
