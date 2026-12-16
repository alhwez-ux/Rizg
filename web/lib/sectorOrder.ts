import { TASI_COMPLIANCE_UNIVERSE } from "@/prisma/tasiUniverse";

/** Tadawul sector sequence, using the labels already stored on each company. */
export const SECTOR_ORDER = [
  "الطاقة",
  "المواد الأساسية",
  "الأسمنت",
  "الصناعة",
  "النقل",
  "التجزئة",
  "الأغذية",
  "الرعاية الصحية",
  "الخدمات",
  "السياحة",
  "التعليم",
  "الإعلام",
  "المصارف",
  "الخدمات المالية",
  "الاستثمار",
  "التأمين",
  "الاتصالات",
  "المرافق",
  "الصناديق العقارية",
  "العقارات",
] as const;

const RANK = new Map<string, number>(SECTOR_ORDER.map((name, index) => [name, index]));

const SYMBOL_RANK = new Map<string, number>();
for (const row of TASI_COMPLIANCE_UNIVERSE) {
  const rank = RANK.get(row.sector.trim());
  if (rank == null) continue;
  SYMBOL_RANK.set(row.symbol.trim().toUpperCase(), rank);
}

export function sectorRank(sector: string | null | undefined): number | null {
  const rank = RANK.get((sector ?? "").trim());
  return rank == null ? null : rank;
}

export function sectorRankForSymbol(symbol: string): number | null {
  const rank = SYMBOL_RANK.get(symbol.trim().toUpperCase());
  return rank == null ? null : rank;
}
