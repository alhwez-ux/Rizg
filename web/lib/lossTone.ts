export const LOSING_NAME_CLASS = "num-down";

export function isLosing(...values: (number | null | undefined)[]): boolean {
  return values.some((value) => typeof value === "number" && Number.isFinite(value) && value < 0);
}

export function nameTone(losing: boolean, base = "text-zinc-50"): string {
  return losing ? LOSING_NAME_CLASS : base;
}
