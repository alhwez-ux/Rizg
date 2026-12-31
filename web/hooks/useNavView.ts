"use client";

import { useEffect } from "react";

import { consumeNavRestore, publishNavView, subscribeNavRestore } from "@/lib/navSnapshot";

/** Publishes a drill-down sub-filter and reapplies it when browser Back restores the history entry. */
export function useNavView(id: string, value: string, apply: (value: string) => void) {
  useEffect(() => {
    publishNavView(id, value);
  }, [id, value]);

  useEffect(() => {
    const saved = consumeNavRestore(id);
    if (saved != null && saved !== value) apply(saved);
    return subscribeNavRestore((views) => {
      const next = views[id];
      if (next != null && next !== value) apply(next);
    });
    // Restore once per mount and on each Back event; the live value is only the comparison baseline.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
}
