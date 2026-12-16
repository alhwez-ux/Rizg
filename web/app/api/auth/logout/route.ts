import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import { SESSION_COOKIE } from "@/lib/auth/config";
import { currentSessionEpoch, revokeAllSessions } from "@/lib/auth/epoch";
import { applyClearedSessionCookie } from "@/lib/auth/session";
import { readSessionClaims } from "@/lib/auth/token";

export const dynamic = "force-dynamic";

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) {
    return NextResponse.json({ message: "forbidden" }, { status: 403 });
  }

  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const claims = await readSessionClaims(token);
  if (!claims) {
    return applyClearedSessionCookie(NextResponse.json({ ok: true }));
  }

  const epoch = await currentSessionEpoch({ fresh: true, timeoutMs: 20_000 });
  if (epoch == null) {
    return NextResponse.json({ message: "revoke_failed" }, { status: 503 });
  }
  if (claims.epoch !== epoch) {
    return applyClearedSessionCookie(NextResponse.json({ ok: true }));
  }

  const next = await revokeAllSessions();
  if (next == null) {
    return NextResponse.json({ message: "revoke_failed" }, { status: 503 });
  }
  return applyClearedSessionCookie(NextResponse.json({ ok: true }));
}
