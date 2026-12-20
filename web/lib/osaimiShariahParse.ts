export const OSAIMI_SOURCE = "https://www.argaam.com/ar/company/shariahcompanies/3//3";
export const OSAIMI_SCHOLAR = "د. محمد بن سعود العصيمي";

export type OsaimiCompany = {
  symbol: string;
  name: string;
  compliant: boolean;
};

export type OsaimiShariahDataset = {
  version: number;
  scholar: string;
  source: string;
  lastUpdated: string;
  fetchedAt: string;
  companies: OsaimiCompany[];
};

const ROW_RE =
  /<td class="stock-symbol">\s*([0-9]{4})\s*<\/td>[\s\S]*?<td class="argaam-font company-name">\s*<a[^>]*>([^<]*)<\/a>[\s\S]*?<td class="center">([\s\S]*?)<\/td>\s*<td class="center">([\s\S]*?)<\/td>\s*<td class="center">([\s\S]*?)<\/td>/g;

function marked(cell: string): boolean {
  return /✔|✓/.test(cell);
}

export function parseOsaimiShariahHtml(html: string, fetchedAt = new Date().toISOString()): OsaimiShariahDataset | null {
  const updated = html.match(/د\.محمد بن سعود العصيمي[\s\S]{0,240}?(\d{4}-\d{2}-\d{2})/);
  const companies: OsaimiCompany[] = [];
  const seen = new Set<string>();
  ROW_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ROW_RE.exec(html))) {
    const symbol = match[1];
    if (seen.has(symbol)) continue;
    seen.add(symbol);
    companies.push({
      symbol,
      name: match[2].trim(),
      compliant: marked(match[4]),
    });
  }
  if (!updated?.[1] || companies.length < 200) return null;
  return {
    version: 1,
    scholar: OSAIMI_SCHOLAR,
    source: OSAIMI_SOURCE,
    lastUpdated: updated[1],
    fetchedAt,
    companies,
  };
}

export function isOsaimiDataset(value: unknown): value is OsaimiShariahDataset {
  if (!value || typeof value !== "object") return false;
  const row = value as OsaimiShariahDataset;
  return (
    typeof row.lastUpdated === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(row.lastUpdated) &&
    Array.isArray(row.companies) &&
    row.companies.length >= 200
  );
}
