import { NextResponse } from "next/server";

import { API_BASE } from "@/lib/api";
import { buildCompletedGiftSnapshots } from "@/lib/sessionCloseFallback";
import { isPostCloseSession } from "@/lib/tasiClock";

export const dynamic = "force-dynamic";

type GiftPayload = {
  picks?: unknown[];
  watch?: unknown;
  message?: string;
};

function giftReady(payload: GiftPayload | null): boolean {
  if (!payload) return false;
  if (Array.isArray(payload.picks) && payload.picks.length > 0) return true;
  return payload.watch != null;
}

export async function GET(request: Request) {
  const incoming = new URL(request.url);
  const query = incoming.search;
  try {
    const response = await fetch(`${API_BASE}/api/v1/opportunities/weekly-gift${query}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    const payload = (await response.json().catch(() => null)) as GiftPayload | null;
    if (response.ok && giftReady(payload)) return NextResponse.json(payload);
    if (!isPostCloseSession()) {
      return NextResponse.json(payload ?? { success: false, picks: [], message: "تعذر جلب هدية منصة رزق" }, { status: response.ok ? 200 : response.status || 502 });
    }
    const snapshots = await buildCompletedGiftSnapshots();
    if (!snapshots.length) {
      return NextResponse.json(payload ?? { success: false, picks: [], message: "لا تتوفر بيانات إغلاق كافية لهدية منصة رزق." }, { status: 200 });
    }
    const scanned = await fetch(`${API_BASE}/api/v1/opportunities/weekly-gift/scan${query}`, {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ snapshots }),
      signal: AbortSignal.timeout(25_000),
    });
    const next = (await scanned.json().catch(() => null)) as GiftPayload | null;
    if (scanned.ok && next) return NextResponse.json(next);
    return NextResponse.json(payload ?? next ?? { success: false, picks: [] }, { status: 200 });
  } catch {
    return NextResponse.json(
      { success: false, picks: [], pick: null, watch: null, message: "لا تتوفر بيانات إغلاق كافية لهدية منصة رزق." },
      { status: 502 },
    );
  }
}
