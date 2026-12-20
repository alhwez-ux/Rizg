import { NextResponse } from "next/server";

import { readOsaimiReference, refreshOsaimiReference } from "@/lib/osaimiShariahStore";

export const dynamic = "force-dynamic";

export async function GET() {
  const dataset = await readOsaimiReference();
  return NextResponse.json(dataset, {
    headers: { "Cache-Control": "private, no-store" },
  });
}

export async function POST() {
  const result = await refreshOsaimiReference();
  return NextResponse.json(result, {
    status: result.ok ? 200 : 502,
    headers: { "Cache-Control": "private, no-store" },
  });
}
