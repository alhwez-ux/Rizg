"use client";

import { useEffect, useState } from "react";

export const READING_CONFIRMS = 2;

export type HeldReading<T extends string> = {
  published: T;
  pending: T | null;
  votes: number;
};

/** Keep the shown label until the same new reading arrives twice. The first reading shows at once. */
export function holdReading<T extends string>(
  held: HeldReading<T> | null,
  next: T,
  confirms = READING_CONFIRMS,
): HeldReading<T> {
  if (held == null || next === held.published) return { published: next, pending: null, votes: 0 };
  const votes = held.pending === next ? held.votes + 1 : 1;
  if (votes >= confirms) return { published: next, pending: null, votes: 0 };
  return { published: held.published, pending: next, votes };
}

const slots = new Map<string, HeldReading<string>>();
const seen = new Map<string, string>();

export function resetReadingHolds(): void {
  slots.clear();
  seen.clear();
}

export function useConfirmedReading<T extends string>(key: string, value: T | null): T | null {
  const [, bump] = useState(0);
  useEffect(() => {
    if (value == null) return;
    if (seen.get(key) === value) return;
    seen.set(key, value);
    const next = holdReading((slots.get(key) as HeldReading<T> | undefined) ?? null, value);
    slots.set(key, next);
    bump((count) => count + 1);
  }, [key, value]);
  if (value == null) return null;
  return ((slots.get(key) as HeldReading<T> | undefined)?.published ?? value) as T;
}
