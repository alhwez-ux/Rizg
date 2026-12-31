import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

let cached: { at: number; value: number } | null = null;

export async function GET() {
  if (process.env.VERCEL) {
    return NextResponse.json({ session_turnover: null, source: "local-bridge" });
  }
  try {
    const local = await fetch("http://127.0.0.1:4000/ingest", { cache: "no-store" });
    if (local.ok) {
      const body = (await local.json()) as { tasi?: { turnover?: number | null; liquidity?: number | null } };
      const value = Number(body?.tasi?.turnover ?? body?.tasi?.liquidity);
      if (Number.isFinite(value) && value > 1000) {
        cached = { at: Date.now(), value };
        return NextResponse.json({ session_turnover: value, source: "local-bridge" });
      }
    }
  } catch {
    /* local ingest is optional until the open window publishes */
  }
  return NextResponse.json({ session_turnover: cached?.value ?? null, source: "local-bridge" });
}
