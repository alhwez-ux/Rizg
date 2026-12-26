import { NextResponse } from "next/server";

import { loadTasiHistoryServer } from "@/lib/tasiHistoryServer";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const history = await loadTasiHistoryServer();
    return NextResponse.json({
      success: history.bars.length > 0,
      source: history.source,
      lastDate: history.lastDate,
      count: history.bars.length,
      bars: history.bars,
    });
  } catch {
    return NextResponse.json({ success: false, source: "none", lastDate: null, count: 0, bars: [] }, { status: 502 });
  }
}
