import { pullbackReadiness, type PullbackKind, type PullbackRow } from "@/lib/pullbackDip";

export type PullbackSortColumn = "name" | "symbol" | "price" | "entry" | "stop" | "target1" | "target2" | "kind" | "ready";

export type PullbackSortDir = "asc" | "desc";

export interface PullbackSort {
  column: PullbackSortColumn;
  dir: PullbackSortDir;
}

const KIND_RANK: Record<PullbackKind, number> = { bos: 0, sweep: 1, fvg: 2, support: 3 };
const KIND_LABEL: Record<PullbackKind, string> = {
  bos: "كسر هيكل",
  sweep: "سحب سيولة",
  fvg: "فجوة",
  support: "دعم",
};

/** First click sorts ascending. The next click on the same header flips to descending. */
export function nextPullbackSort(current: PullbackSort | null, column: PullbackSortColumn): PullbackSort {
  if (current?.column !== column || current.dir === "desc") return { column, dir: "asc" };
  return { column, dir: "desc" };
}

export function pullbackKindLabel(kind: PullbackKind): string {
  return KIND_LABEL[kind];
}

function numberOf(column: PullbackSortColumn, row: PullbackRow): number | null {
  if (column === "symbol") return Number(row.symbol);
  if (column === "price") return row.lastPrice;
  if (column === "entry") return row.entry;
  if (column === "stop") return row.stop;
  if (column === "target1") return row.target1;
  if (column === "target2") return row.target2;
  if (column === "kind") return KIND_RANK[row.kind];
  if (column === "ready") {
    const readiness = pullbackReadiness(row);
    if (readiness === "confirmed") return 0;
    if (readiness === "waiting") return 1;
    return 2;
  }
  return null;
}

function compareColumn(column: PullbackSortColumn, left: PullbackRow, right: PullbackRow): number {
  if (column === "name") return left.name.localeCompare(right.name, "ar");
  const a = numberOf(column, left);
  const b = numberOf(column, right);
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return a - b;
}

/** Display order only. With no header chosen, ready names stay ahead, then by setup, then symbol. */
export function orderPullbackRows(rows: PullbackRow[], sort: PullbackSort | null): PullbackRow[] {
  const indexed = rows.map((row, index) => ({ row, index }));
  indexed.sort((left, right) => {
    if (!sort) {
      if (left.row.status !== right.row.status) return left.row.status === "entry" ? -1 : 1;
      if (left.row.kind !== right.row.kind) return KIND_RANK[left.row.kind] - KIND_RANK[right.row.kind];
      const bySymbol = left.row.symbol.localeCompare(right.row.symbol, "en");
      return bySymbol || left.index - right.index;
    }
    const delta = compareColumn(sort.column, left.row, right.row);
    if (delta === 0) return left.index - right.index;
    return sort.dir === "asc" ? delta : -delta;
  });
  return indexed.map((item) => item.row);
}
