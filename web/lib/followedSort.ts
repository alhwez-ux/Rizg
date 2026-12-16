import type { FinancialGrade } from "@/lib/compliance/grading";
import {
  GUIDANCE_CAUTIOUS_ENTRY,
  GUIDANCE_CAUTIOUS_EXIT,
  GUIDANCE_FULL_EXIT,
  GUIDANCE_SAFE_ENTRY,
  GUIDANCE_WATCH,
  type FollowedGuidance,
} from "@/lib/followedGuidance";

export type FollowedSortColumn = "grade" | "change" | "ichimoku" | "guidance" | "sector";
export type FollowedSortDir = "asc" | "desc";

export interface FollowedSort {
  column: FollowedSortColumn;
  dir: FollowedSortDir;
}

export interface FollowedSortMetrics {
  grade: FinancialGrade | null;
  change: number | null;
  ichimoku: "up" | "range" | "down" | null;
  guidance: FollowedGuidance | null;
  /** Tadawul sector sequence. Missing names stay at the bottom in either direction. */
  sectorRank?: number | null;
}

const GRADE_RANK: Record<FinancialGrade, number> = { A: 0, B: 1, C: 2, D: 3, E: 4 };
const ICHIMOKU_RANK = { up: 0, range: 1, down: 2 } as const;
const GUIDANCE_RANK: Record<FollowedGuidance, number> = {
  [GUIDANCE_SAFE_ENTRY]: 0,
  [GUIDANCE_CAUTIOUS_ENTRY]: 1,
  [GUIDANCE_WATCH]: 2,
  [GUIDANCE_CAUTIOUS_EXIT]: 3,
  [GUIDANCE_FULL_EXIT]: 4,
};

export function nextFollowedSort(current: FollowedSort | null, column: FollowedSortColumn): FollowedSort | null {
  if (current?.column !== column) return { column, dir: "asc" };
  if (current.dir === "asc") return { column, dir: "desc" };
  return null;
}

function rankOf(column: FollowedSortColumn, metrics: FollowedSortMetrics | undefined): number | null {
  if (!metrics) return null;
  if (column === "grade") return metrics.grade == null ? null : GRADE_RANK[metrics.grade];
  if (column === "change") return metrics.change == null || !Number.isFinite(metrics.change) ? null : metrics.change;
  if (column === "ichimoku") return metrics.ichimoku == null ? null : ICHIMOKU_RANK[metrics.ichimoku];
  if (column === "sector") {
    const rank = metrics.sectorRank;
    return rank == null || !Number.isFinite(rank) ? null : rank;
  }
  return metrics.guidance == null ? null : GUIDANCE_RANK[metrics.guidance];
}

/** Missing readings stay at the bottom. Equal readings keep the incoming order. */
export function compareFollowedMetrics(
  column: FollowedSortColumn,
  dir: FollowedSortDir,
  left: FollowedSortMetrics | undefined,
  right: FollowedSortMetrics | undefined,
): number {
  const a = rankOf(column, left);
  const b = rankOf(column, right);
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  const delta = a - b;
  if (delta === 0) return 0;
  return dir === "asc" ? delta : -delta;
}
