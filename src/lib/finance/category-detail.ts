// What is behind each category's amount on the dashboard: the change from the month before, the last
// months, the kinds and shops it went to, and the entries. All by code, with the same rules as monthTotals.
import type { Transaction } from "@/lib/finance/model";
import type { Period } from "@/lib/finance/periods";
import { spendingOf } from "@/lib/finance/queries";
import { shopKey } from "@/lib/finance/shops";

/** A shop or kind (subcategory): this month against the month before. */
export type Part = {
  name: string; // '' = entries without a subcategory
  amount: number;
  count: number;
  before: number;
};

export type Entry = {
  id: string;
  date: string;
  label: string;
  sub: string;
  account: string;
  amount: number; // below 0: a payback or refund
};

export type CategoryDetail = {
  category: string;
  amount: number;
  count: number;
  before: { amount: number; count: number };
  months: (Period & { amount: number })[]; // oldest first
  kinds: Part[]; // biggest first; empty when no entry has a subcategory
  shops: Part[]; // biggest first, with the ones only in the month before (amount 0) at the end
  entries: Entry[]; // newest first
};

const round = (n: number) => Math.round(n * 100) / 100;
const within = (t: Transaction, r: { from: string; to: string }) =>
  t.date >= r.from && t.date <= r.to;
const labelOf = (t: Transaction) =>
  (t.merchant || t.note || t.description).trim() || "No name";

/** Groups this month's and the month before's entries by a key; the name is the newest entry's. */
function parts(
  now: Row[],
  before: Row[],
  key: (t: Transaction) => string,
  name: (t: Transaction) => string,
): Part[] {
  const map = new Map<string, Part>();
  const at = (t: Transaction) => {
    const k = key(t);
    const p = map.get(k) ?? { name: name(t), amount: 0, count: 0, before: 0 };
    map.set(k, p);
    return p;
  };
  for (const { t, spent } of now) {
    const p = at(t);
    p.amount += spent;
    p.count++;
  }
  for (const { t, spent } of before) at(t).before += spent;
  return [...map.values()]
    .map((p) => ({ ...p, amount: round(p.amount), before: round(p.before) }))
    .sort((a, b) => b.amount - a.amount || b.before - a.before);
}

type Row = { t: Transaction; spent: number };
const sum = (rows: Row[]) => round(rows.reduce((n, r) => n + r.spent, 0));

/**
 * One detail per category with spending in any of these months, plus `also` (budgets with nothing spent).
 * before: the days to compare with (the month before, or as many days of it as this month has had).
 */
export function categoryDetails(
  transactions: Transaction[],
  kindOf: (category: string) => string | undefined,
  shown: Period,
  before: { from: string; to: string },
  months: Period[],
  also: string[] = [],
): CategoryDetail[] {
  const byCategory = new Map<string, Row[]>(also.map((c) => [c, []]));
  const ranges = [shown, before, ...months];
  for (const t of transactions) {
    if (t.status === "void" || !ranges.some((r) => within(t, r))) continue;
    const spent = spendingOf(t, kindOf);
    if (!spent) continue;
    const rows = byCategory.get(t.category);
    if (rows) rows.push({ t, spent });
    else byCategory.set(t.category, [{ t, spent }]);
  }
  return [...byCategory]
    .map(([category, rows]) => {
      const now = rows
        .filter((r) => within(r.t, shown))
        .sort(
          (a, b) =>
            b.t.date.localeCompare(a.t.date) ||
            b.t.createdAt.localeCompare(a.t.createdAt),
        );
      const old = rows.filter((r) => within(r.t, before));
      const shopOf = (t: Transaction) => {
        const label = labelOf(t);
        const key = shopKey(label);
        return key.length < 2 ? label.toLowerCase() : key;
      };
      const kinds = parts(
        now,
        old,
        (t) => t.subcategory.trim().toLowerCase(),
        (t) => t.subcategory.trim(),
      );
      return {
        category,
        amount: sum(now),
        count: now.length,
        before: { amount: sum(old), count: old.length },
        months: months.map((m) => ({
          ...m,
          amount: sum(rows.filter((r) => within(r.t, m))),
        })),
        kinds: kinds.some((k) => k.name) ? kinds : [],
        shops: parts(now, old, shopOf, labelOf),
        entries: now.map(({ t, spent }) => ({
          id: t.id,
          date: t.date,
          label: labelOf(t),
          sub: t.subcategory,
          account: t.account,
          amount: spent,
        })),
      };
    })
    .sort((a, b) => b.amount - a.amount);
}

/** The shops that explain most of the change, biggest first: only those that moved the same way as the total. */
export function mainChanges(
  d: CategoryDetail,
  max = 2,
): { name: string; diff: number }[] {
  const total = d.amount - d.before.amount;
  return d.shops
    .map((s) => ({ name: s.name, diff: round(s.amount - s.before) }))
    .filter((s) => s.diff * total > 0 && Math.abs(s.diff) >= 1)
    .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff))
    .slice(0, max);
}
