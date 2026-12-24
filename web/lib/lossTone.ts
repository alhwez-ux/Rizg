export function isLosing(...values: (number | null | undefined)[]): boolean {
  return values.some((value) => typeof value === "number" && Number.isFinite(value) && value < 0);
}
