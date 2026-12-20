import bundled from "../data/osaimi-shariah.json";
import { isOsaimiDataset, type OsaimiShariahDataset } from "./osaimiShariahParse";

export const OSAIMI_SHARIAH_EVENT = "rizg-osaimi-shariah";

const BUNDLED = bundled as OsaimiShariahDataset;

let overlay: OsaimiShariahDataset | null = null;
let index = buildIndex(BUNDLED);

function buildIndex(dataset: OsaimiShariahDataset): Map<string, boolean> {
  return new Map(dataset.companies.map((item) => [item.symbol.trim().toUpperCase(), Boolean(item.compliant)]));
}

export function osaimiReference(): OsaimiShariahDataset {
  return overlay ?? BUNDLED;
}

export function osaimiLastUpdated(): string {
  return osaimiReference().lastUpdated;
}

export function osaimiListed(symbol: string): boolean {
  return index.has(symbol.trim().toUpperCase());
}

export function osaimiCompliant(symbol: string): boolean | null {
  const ticker = symbol.trim().toUpperCase();
  if (!index.has(ticker)) return null;
  return index.get(ticker) === true;
}

export function applyOsaimiReference(dataset: unknown): boolean {
  if (!isOsaimiDataset(dataset)) return false;
  overlay = dataset;
  index = buildIndex(dataset);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OSAIMI_SHARIAH_EVENT));
  }
  return true;
}

export function resetOsaimiReference(): void {
  overlay = null;
  index = buildIndex(BUNDLED);
}
