// Totals and search over transactions. Voided rows never count; Transfer is not spending.
import { normalizeLabel } from "@/lib/finance/notes";
import type { Transaction } from "@/lib/finance/model";
import { periodOf, type StartDay } from "@/lib/finance/periods";

export type MonthTotals = {
  month: string; // YYYY-MM: the period's name (see periods.ts)
  from: string; // first day of the period
  to: string; // last day
  spent: number; // expenses, excluding Transfer
  income: number;
  transfers: number;
  paybacks: number; // money back for shared costs or refunds: lowers spending, not income
  count: number;
  byCategory: { category: string; amount: number; count: number }[];
};

const round = (n: number) => Math.round(n * 100) / 100;

/** Totals for one month, following the user's month start day (default: calendar month). */
export function monthTotals(
  transactions: Transaction[],
  month: string,
  startDay: StartDay = 1,
  kindOf: (category: string) => string | undefined = () => undefined,
): MonthTotals {
  const { from, to } = periodOf(month, startDay);
  const rows = transactions.filter(
    (t) => t.status !== "void" && t.date >= from && t.date <= to,
  );
  const cats = new Map<string, { amount: number; count: number }>();
  let spent = 0;
  let income = 0;
  let transfers = 0;
  let paybacks = 0;
  for (const t of rows) {
    if (t.category === "Transfer" || kindOf(t.category) === "transfer") {
      // Moves between own accounts and card payments: neither spending nor income.
      transfers += t.amount;
      continue;
    }
    // Money in under a spending category is a payback or refund: it lowers that category.
    const payback = t.type === "income" && kindOf(t.category) === "expense";
    if (t.type === "income" && !payback) {
      income += t.amount;
      continue;
    }
    const amount = payback ? -t.amount : t.amount;
    if (payback) paybacks += t.amount;
    spent += amount;
    const c = cats.get(t.category) ?? { amount: 0, count: 0 };
    c.amount += amount;
    c.count += 1;
    cats.set(t.category, c);
  }
  return {
    month,
    from,
    to,
    spent: round(spent),
    income: round(income),
    transfers: round(transfers),
    paybacks: round(paybacks),
    count: rows.length,
    byCategory: [...cats]
      .map(([category, c]) => ({
        category,
        amount: round(c.amount),
        count: c.count,
      }))
      .sort((a, b) => b.amount - a.amount),
  };
}

/** What one entry adds to spending: nothing for a transfer or income, less for a payback or refund. */
export function spendingOf(
  t: Transaction,
  kindOf: (category: string) => string | undefined,
): number {
  if (t.category === "Transfer" || kindOf(t.category) === "transfer") return 0;
  if (t.type === "income")
    return kindOf(t.category) === "expense" ? -t.amount : 0;
  return t.amount;
}

export type SearchQuery = {
  text?: string | null;
  from?: string | null; // YYYY-MM-DD inclusive
  to?: string | null;
  category?: string | null;
  minAmount?: number | null;
  maxAmount?: number | null;
  includeVoid?: boolean | null;
  limit?: number | null;
  oldestFirst?: boolean | null;
};

export const MAX_SEARCH = 300;

/** Every match, newest first (oldest first if asked). Text matches merchant, note, category, account or the statement/slip text. */
export function matchTransactions(
  transactions: Transaction[],
  q: SearchQuery,
): Transaction[] {
  const text = q.text ? normalizeLabel(q.text) : "";
  const matches = transactions.filter((t) => {
    if (!q.includeVoid && t.status === "void") return false;
    if (q.from && t.date < q.from) return false;
    if (q.to && t.date > q.to) return false;
    if (q.category && t.category.toLowerCase() !== q.category.toLowerCase())
      return false;
    if (q.minAmount != null && t.amount < q.minAmount) return false;
    if (q.maxAmount != null && t.amount > q.maxAmount) return false;
    if (text) {
      const hay = normalizeLabel(
        `${t.merchant} ${t.note} ${t.category} ${t.account} ${t.description}`,
      );
      if (!hay.includes(text)) return false;
    }
    return true;
  });
  const newest = matches.sort((a, b) =>
    a.date === b.date
      ? b.createdAt.localeCompare(a.createdAt)
      : b.date.localeCompare(a.date),
  );
  return q.oldestFirst ? newest.reverse() : newest;
}

/** The first `limit` matches (default 20, at most MAX_SEARCH). */
export function searchTransactions(
  transactions: Transaction[],
  q: SearchQuery,
): Transaction[] {
  return matchTransactions(transactions, q).slice(
    0,
    Math.min(Math.max(q.limit ?? 20, 1), MAX_SEARCH),
  );
}
