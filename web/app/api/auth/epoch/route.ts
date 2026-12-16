import { NextResponse } from "next/server";

import { currentSessionEpoch } from "@/lib/auth/epoch";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const fresh = new URL(request.url).searchParams.get("fresh") === "1";
  const epoch = await currentSessionEpoch({ fresh, timeoutMs: fresh ? 8_000 : 2_500 });
  if (epoch == null) {
    return NextResponse.json({ epoch: null }, { status: 503 });
  }
  return NextResponse.json({ epoch });
}
