import { NextResponse } from "next/server";

import { API_BASE } from "@/lib/api";
import { buildExpectedRatioSnapshots } from "@/lib/sessionCloseFallback";
import { isPostCloseSession } from "@/lib/tasiClock";

export const dynamic = "force-dynamic";

type RatioPayload = {
  data?: unknown[];
  near?: unknown[];
  count?: number;
};

async function proxyBackend(query: string): Promise<{ ok: boolean; status: number; payload: RatioPayload | null }> {
  const response = await fetch(`${API_BASE}/api/v1/opportunities/expected-ratios${query}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(25_000),
  });
  const payload = (await response.json().catch(() => null)) as RatioPayload | null;
  return { ok: response.ok, status: response.status, payload };
}

export async function GET(request: Request) {
  const query = new URL(request.url).search;
  try {
    if (isPostCloseSession()) {
      const snapshots = await buildExpectedRatioSnapshots();
      if (snapshots.length) {
        const scanned = await fetch(`${API_BASE}/api/v1/opportunities/expected-ratios/scan${query}`, {
          method: "POST",
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ snapshots }),
          signal: AbortSignal.timeout(30_000),
        });
        const payload = (await scanned.json().catch(() => null)) as RatioPayload | null;
        if (scanned.ok && payload) return NextResponse.json(payload);
      }
    }
    const backend = await proxyBackend(query);
    if (backend.ok && backend.payload) return NextResponse.json(backend.payload);
    return NextResponse.json(backend.payload ?? { success: false, data: [], near: [] }, { status: backend.status || 502 });
  } catch {
    return NextResponse.json({ success: false, data: [], near: [], message: "تعذر جلب النسب المتوقعة" }, { status: 502 });
  }
}
