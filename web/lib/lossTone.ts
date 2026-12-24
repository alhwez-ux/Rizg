export interface FinancialLossInput {
  net_income?: number | null;
  accumulated_loss_ratio?: number | null;
  category?: string | null;
}

export const ACCUMULATED_LOSS_FLOOR = 0.5;

/**
 * Financial-position loss from company fundamentals only. Daily price change and trade P&L never count.
 * Returns the tooltip text, or null when the reported financials show no loss.
 */
export function financialLossStatus(row: FinancialLossInput | null | undefined): string | null {
  if (!row) return null;
  const accumulated = row.accumulated_loss_ratio;
  if (accumulated != null && Number.isFinite(accumulated) && accumulated >= ACCUMULATED_LOSS_FLOOR) {
    return `خسائر متراكمة ${Math.round(accumulated * 100)}% من رأس المال`;
  }
  const income = row.net_income;
  if (income != null && Number.isFinite(income) && income < 0) return "وضع مالي خاسر: صافي خسارة في آخر القوائم";
  if (String(row.category ?? "").includes("خاسر")) return "وضع مالي خاسر";
  return null;
}
