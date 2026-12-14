/** Display-only room from the fired price up to the nearest target. */

export function surgeUpsideRoom(alertPrice: number | null | undefined, targetPrice: number | null | undefined): string | null {
  if (alertPrice == null || targetPrice == null || !(alertPrice > 0) || !(targetPrice > alertPrice)) return null;
  const room = ((targetPrice - alertPrice) / alertPrice) * 100;
  return `+${room.toFixed(2)}%`;
}

export function formatSurgePrice(value: number | null | undefined): string | null {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  return value.toFixed(2);
}
