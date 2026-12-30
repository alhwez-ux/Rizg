import { BlobNotFoundError, get, put } from "@vercel/blob";

import { LIVE_FEED_SOURCE, type LiveFeedSnapshot } from "@/lib/liveFeed";
import { newerLiveFeed } from "@/lib/liveFeedQuote";

const BLOB_PATH = "rizg-live-feed.json";
const MEMORY_MS = 1_000;
const LOCAL_BRIDGE_INGEST = "http://127.0.0.1:4000/ingest";

let memory: { at: number; snapshot: LiveFeedSnapshot } | null = null;
let lastLocal: { snapshot: LiveFeedSnapshot; live: boolean } | null = null;

function hasBlob(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN?.trim());
}

export function rememberLiveFeed(snapshot: LiveFeedSnapshot): void {
  memory = { at: Date.now(), snapshot };
}

export type LocalBridgeSnapshot = LiveFeedSnapshot & { live: boolean };

/** Canonical TickChart snapshot from the local ingest listener. */
export async function readLocalBridgeFeed(): Promise<LocalBridgeSnapshot | null> {
  if (process.env.VERCEL) return null;
  try {
    const response = await fetch(LOCAL_BRIDGE_INGEST, {
      cache: "no-store",
      signal: AbortSignal.timeout(3_000),
    });
    if (!response.ok) return lastLocal ? { ...lastLocal.snapshot, live: false } : null;
    const body = (await response.json()) as LiveFeedSnapshot & { live?: boolean };
    if (!body || typeof body !== "object" || !body.receivedAt) {
      return lastLocal ? { ...lastLocal.snapshot, live: false } : null;
    }
    const snapshot: LiveFeedSnapshot = {
      source: LIVE_FEED_SOURCE,
      receivedAt: String(body.receivedAt),
      tasi: body.tasi ?? null,
      stocks: Array.isArray(body.stocks) ? body.stocks : [],
      fidelity: body.fidelity === "trades" || body.fidelity === "depth" ? body.fidelity : "watch",
      expectedCount: typeof body.expectedCount === "number" && body.expectedCount > 0 ? body.expectedCount : null,
    };
    const live = body.live === true;
    if (snapshot.tasi || snapshot.stocks.length) lastLocal = { snapshot, live };
    rememberLiveFeed(snapshot);
    return { ...snapshot, live };
  } catch {
    return lastLocal ? { ...lastLocal.snapshot, live: false } : null;
  }
}

export async function readRemoteLiveFeed(): Promise<LiveFeedSnapshot | null> {
  if (memory && Date.now() - memory.at < MEMORY_MS) return memory.snapshot;
  if (!hasBlob()) return memory?.snapshot ?? null;
  const remote = await readBlob();
  const chosen = newerLiveFeed(memory?.snapshot ?? null, remote);
  if (chosen) rememberLiveFeed(chosen);
  return chosen;
}

export async function readLiveFeed(): Promise<LiveFeedSnapshot | null> {
  const local = await readLocalBridgeFeed();
  const remote = await readRemoteLiveFeed();
  return newerLiveFeed(local, remote);
}

export async function writeLiveFeed(snapshot: LiveFeedSnapshot): Promise<void> {
  rememberLiveFeed(snapshot);
  if (!hasBlob()) return;
  try {
    await put(BLOB_PATH, JSON.stringify(snapshot), {
      access: "private",
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: "application/json",
      cacheControlMaxAge: 0,
    });
  } catch {
    /* memory still serves the instance that accepted the push */
  }
}

async function readBlob(): Promise<LiveFeedSnapshot | null> {
  try {
    const result = await get(BLOB_PATH, { access: "private", useCache: false });
    if (!result || result.statusCode !== 200 || !result.stream) return null;
    const body = JSON.parse(await new Response(result.stream).text()) as LiveFeedSnapshot;
    if (!body || typeof body !== "object" || !body.receivedAt) return null;
    return {
      source: "tickerchart-web",
      receivedAt: String(body.receivedAt),
      tasi: body.tasi ?? null,
      stocks: Array.isArray(body.stocks) ? body.stocks : [],
      fidelity: body.fidelity === "trades" || body.fidelity === "depth" ? body.fidelity : "watch",
      expectedCount: typeof body.expectedCount === "number" && body.expectedCount > 0 ? body.expectedCount : null,
    };
  } catch (error) {
    if (error instanceof BlobNotFoundError) return null;
    return null;
  }
}
