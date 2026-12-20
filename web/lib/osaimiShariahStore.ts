import { BlobNotFoundError, get, put } from "@vercel/blob";

import { applyOsaimiReference, osaimiReference } from "@/lib/osaimiShariah";
import { isOsaimiDataset, OSAIMI_SOURCE, parseOsaimiShariahHtml, type OsaimiShariahDataset } from "@/lib/osaimiShariahParse";

const BLOB_PATH = "rizg-osaimi-shariah.json";
const FETCH_MS = 8_000;

function hasBlob(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN?.trim());
}

export async function readOsaimiReference(): Promise<OsaimiShariahDataset> {
  if (!hasBlob()) return osaimiReference();
  try {
    const result = await get(BLOB_PATH, { access: "private", useCache: false });
    if (!result || result.statusCode !== 200 || !result.stream) return osaimiReference();
    const body = JSON.parse(await new Response(result.stream).text()) as unknown;
    if (!isOsaimiDataset(body)) return osaimiReference();
    applyOsaimiReference(body);
    return body;
  } catch (error) {
    if (error instanceof BlobNotFoundError) return osaimiReference();
    return osaimiReference();
  }
}

export async function refreshOsaimiReference(): Promise<{ ok: boolean; dataset: OsaimiShariahDataset; message: string }> {
  const current = await readOsaimiReference();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_MS);
  try {
    const response = await fetch(OSAIMI_SOURCE, {
      signal: controller.signal,
      headers: { "User-Agent": "Mozilla/5.0 RizgShariahRefresh" },
      cache: "no-store",
    });
    if (!response.ok) {
      return { ok: false, dataset: current, message: "تعذر جلب قائمة أرقام" };
    }
    const parsed = parseOsaimiShariahHtml(await response.text());
    if (!parsed) {
      return { ok: false, dataset: current, message: "تعذر قراءة عمود د. محمد العصيمي" };
    }
    applyOsaimiReference(parsed);
    if (hasBlob()) {
      try {
        await put(BLOB_PATH, JSON.stringify(parsed), {
          access: "private",
          addRandomSuffix: false,
          allowOverwrite: true,
          contentType: "application/json",
          cacheControlMaxAge: 0,
        });
      } catch {
        /* the instance still holds the refreshed list */
      }
    }
    return { ok: true, dataset: parsed, message: "تم تحديث قائمة د. محمد العصيمي" };
  } catch {
    return { ok: false, dataset: current, message: "تعذر تحديث القائمة الآن" };
  } finally {
    clearTimeout(timer);
  }
}
