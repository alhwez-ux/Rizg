import { NextRequest, NextResponse } from "next/server";

import { CLIENT_BUILD, SESSION_COOKIE } from "@/lib/auth/config";
import { readSessionToken, sessionCookieFromRequest } from "@/lib/auth/token";
import { bridgeToken } from "@/lib/bridgeToken";

const EPOCH_CACHE_MS = 2_500;
let epochCache: { epoch: number; at: number } | null = null;

const PUBLIC_PATHS = ["/login", "/api/auth", "/api/version", "/sw.js", "/version.json"];
const STALE_COOKIES = [
  "rizg_session",
  "rizg_session_v3",
  "rizg_session_v4",
  "rizg_session_v5",
  "rizg_session_v6",
  "rizg_session_v7",
  "rizg_session_v8",
  "rizg_session_v9",
  "rizg_session_v10",
  "rizg_pin_cfg",
  "rizg_pin_cfg_v3",
  "rizg_pin_cfg_v4",
  "rizg_pin_cfg_v5",
  "rizg_pin_cfg_v6",
  "rizg_pin_cfg_v7",
  "rizg_pin_cfg_v8",
  "rizg_pin_cfg_v9",
  "rizg_pin_cfg_v10",
];

function withNoStore(response: NextResponse, auth: string): NextResponse {
  response.headers.set("x-rizg-build", CLIENT_BUILD);
  response.headers.set("x-rizg-auth", auth);
  response.headers.set("Cache-Control", "private, no-store, no-cache, must-revalidate, max-age=0");
  response.headers.set("Pragma", "no-cache");
  response.headers.set("CDN-Cache-Control", "no-store");
  response.headers.set("Vercel-CDN-Cache-Control", "no-store");
  return response;
}

async function sessionEpoch(request: NextRequest): Promise<number | null> {
  const now = Date.now();
  if (epochCache && now - epochCache.at < EPOCH_CACHE_MS) return epochCache.epoch;
  const url = request.nextUrl.clone();
  url.pathname = "/api/auth/epoch";
  url.search = "";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2_500);
  try {
    const response = await fetch(url, { cache: "no-store", signal: controller.signal });
    if (!response.ok) return epochCache?.epoch ?? null;
    const body = (await response.json()) as { epoch?: unknown };
    const epoch = body.epoch;
    if (typeof epoch !== "number" || !Number.isInteger(epoch) || epoch < 0) return epochCache?.epoch ?? null;
    epochCache = { epoch, at: now };
    return epoch;
  } catch {
    return epochCache?.epoch ?? null;
  } finally {
    clearTimeout(timer);
  }
}

function clearStale(request: NextRequest, response: NextResponse): void {
  for (const name of STALE_COOKIES) {
    if (name !== SESSION_COOKIE && request.cookies.has(name)) {
      response.cookies.set(name, "", { path: "/", maxAge: 0 });
    }
  }
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/icons") ||
    pathname === "/favicon.ico" ||
    pathname === "/manifest.webmanifest" ||
    pathname === "/sw.js" ||
    pathname === "/version.json" ||
    PUBLIC_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`))
  ) {
    const pass = withNoStore(NextResponse.next(), "public");
    clearStale(request, pass);
    return pass;
  }

  if (pathname === "/api/live-feed") {
    const offered =
      request.headers.get("x-rizg-bridge-token")?.trim() ||
      request.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ||
      request.nextUrl.searchParams.get("token")?.trim() ||
      "";
    if (offered && offered === bridgeToken()) {
      const pass = withNoStore(NextResponse.next(), "bridge");
      clearStale(request, pass);
      return pass;
    }
    if (request.method === "OPTIONS") {
      const preflight = withNoStore(new NextResponse(null, { status: 204 }), "public");
      preflight.headers.set("Access-Control-Allow-Origin", "*");
      preflight.headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      preflight.headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Rizg-Bridge-Token");
      return preflight;
    }
  }

  const token = sessionCookieFromRequest(request.cookies);
  const ok = await readSessionToken(token, await sessionEpoch(request));
  if (ok) {
    return withNoStore(NextResponse.next(), "ok");
  }

  if (pathname.startsWith("/api/")) {
    return withNoStore(NextResponse.json({ message: "unauthorized" }, { status: 401 }), token ? "invalid" : "missing");
  }

  const loginUrl = request.nextUrl.clone();
  loginUrl.pathname = "/login";
  loginUrl.search = "";
  const next = `${pathname}${request.nextUrl.search}`;
  if (next !== "/") loginUrl.searchParams.set("next", next);
  const page = withNoStore(NextResponse.redirect(loginUrl), token ? "invalid" : "missing");
  clearStale(request, page);
  return page;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
};
