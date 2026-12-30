import { NextResponse } from "next/server";

import { API_BASE } from "@/lib/api";
import { alignRecommendationCloses, readCompletedSessionCloses } from "@/lib/sessionCloseFallback";
import { isPostCloseSession } from "@/lib/tasiClock";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const incoming = new URL(request.url);
  const target = `${API_BASE}/api/v1/market/recommendations${incoming.search}`;
  try {
    const response = await fetch(target, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !payload) {
      return NextResponse.json(payload ?? { success: false, data: [] }, { status: response.status || 502 });
    }
    if (!isPostCloseSession()) return NextResponse.json(payload);
    const closes = await readCompletedSessionCloses();
    const data = alignRecommendationCloses(payload.data, closes);
    return NextResponse.json({ ...payload, data, count: data.length });
  } catch {
    return NextResponse.json({ success: false, data: [], message: "تعذر جلب التوصيات" }, { status: 502 });
  }
}
