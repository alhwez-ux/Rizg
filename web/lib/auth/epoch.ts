import { BlobNotFoundError, get, put } from "@vercel/blob";

import { authSecret } from "./config";

const BLOB_PATH = "rizg-session-epoch.json";
const CACHE_MS = 2_500;

let cached: { epoch: number; at: number } | null = null;

function hasBlob(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN?.trim());
}

function backendBase(): string {
  const fromEnv = (process.env.API_PROXY_URL || process.env.NEXT_PUBLIC_API_URL || "")
    .trim()
    .replace(/\/$/, "");
  if (fromEnv) return fromEnv;
  return process.env.VERCEL ? "https://rizg-backend.onrender.com" : "http://127.0.0.1:8000";
}

export function rememberSessionEpoch(epoch: number): void {
  cached = { epoch, at: Date.now() };
}

function freshCache(fresh: boolean | undefined): number | null {
  if (fresh || !cached) return null;
  if (Date.now() - cached.at >= CACHE_MS) return null;
  return cached.epoch;
}

function asEpoch(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) return null;
  return value;
}

async function readBlob(timeoutMs: number): Promise<number | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const result = await get(BLOB_PATH, {
      access: "private",
      useCache: false,
      abortSignal: controller.signal,
    });
    if (!result || result.statusCode !== 200 || !result.stream) return 0;
    const body = JSON.parse(await new Response(result.stream).text()) as { epoch?: unknown };
    return asEpoch(body.epoch) ?? 0;
  } catch (error) {
    if (error instanceof BlobNotFoundError) return 0;
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function writeBlob(epoch: number): Promise<boolean> {
  try {
    await put(BLOB_PATH, JSON.stringify({ epoch }), {
      access: "private",
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: "application/json",
      cacheControlMaxAge: 60,
    });
    return true;
  } catch {
    return false;
  }
}

async function readRender(timeoutMs: number): Promise<number | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${backendBase()}/api/v1/session/epoch`, {
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { epoch?: unknown };
    return asEpoch(body.epoch);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function advanceRender(): Promise<number | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch(`${backendBase()}/api/v1/session/revoke`, {
      method: "POST",
      cache: "no-store",
      headers: { "x-rizg-gate": authSecret() },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { epoch?: unknown };
    const epoch = asEpoch(body.epoch);
    return epoch != null && epoch >= 1 ? epoch : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function currentSessionEpoch(options?: {
  fresh?: boolean;
  timeoutMs?: number;
}): Promise<number | null> {
  const hit = freshCache(options?.fresh);
  if (hit != null) return hit;
  const timeoutMs = options?.timeoutMs ?? 1_500;
  const epoch = hasBlob() ? await readBlob(timeoutMs) : await readRender(timeoutMs);
  if (epoch == null) return options?.fresh ? null : (cached?.epoch ?? null);
  rememberSessionEpoch(epoch);
  return epoch;
}

export async function revokeAllSessions(): Promise<number | null> {
  if (!hasBlob()) {
    const epoch = await advanceRender();
    if (epoch == null) return null;
    rememberSessionEpoch(epoch);
    return epoch;
  }
  const current = await readBlob(20_000);
  if (current == null) return null;
  const next = current + 1;
  if (!(await writeBlob(next))) return null;
  rememberSessionEpoch(next);
  return next;
}
