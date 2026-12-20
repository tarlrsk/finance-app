// What each shop has been in the user's own sheet, worked out by code. A bank line names only the shop, so:
//   - a shop always put under one category keeps it (and its usual subcategory), so the same shop never
//     lands in two places by chance;
//   - a shop the user buys different things at ("mixed": Shopee, 7-Eleven) is put under its usual category
//     and listed as a guess the user can fix, never forced by a rule.
// It depends only on the user's history, so it differs from one user to another.
import { findMatchingRule, normalizeLabel } from "@/lib/finance/notes";
import type { Rule, Snapshot, Transaction, TxType } from "@/lib/finance/model";

export type ShopCategory = {
  category: string;
  subcategory: string;
  count: number;
};
export type ShopHistory = {
  name: string;
  count: number;
  cats: ShopCategory[];
  mixed: boolean;
};

/** Same shop despite spacing, case and branch numbers ("Shopee", "SHOPEE 2"). */
export const shopKey = (s: string) =>
  s
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\d\s.,()*#:/\\_+-]+/g, "");

const live = (t: Transaction) => t.status !== "void";

/** Groups rows by category (most used first), each with its most used subcategory. */
function group(rows: Transaction[]): ShopCategory[] {
  const cats = new Map<
    string,
    { count: number; last: string; subs: Map<string, number> }
  >();
  for (const t of rows) {
    const c = cats.get(t.category) ?? { count: 0, last: "", subs: new Map() };
    c.count++;
    if (t.date > c.last) c.last = t.date;
    c.subs.set(t.subcategory, (c.subs.get(t.subcategory) ?? 0) + 1);
    cats.set(t.category, c);
  }
  return [...cats]
    .sort(
      (a, b) => b[1].count - a[1].count || b[1].last.localeCompare(a[1].last),
    )
    .map(([category, c]) => ({
      category,
      // The most used subcategory; one that was set beats an empty one on a tie.
      subcategory: [...c.subs].sort(
        (a, b) => b[1] - a[1] || Number(!!b[0]) - Number(!!a[0]),
      )[0][0],
      count: c.count,
    }));
}

/** The shop's history among the user's rows of this type, or undefined if the shop is new. */
export function shopHistory(
  transactions: Transaction[],
  merchant: string,
  type: TxType,
): ShopHistory | undefined {
  const key = shopKey(merchant);
  if (key.length < 2) return undefined;
  const rows = transactions.filter(
    (t) => live(t) && t.type === type && shopKey(t.merchant) === key,
  );
  if (!rows.length) return undefined;
  const cats = group(rows);
  return {
    name: rows[rows.length - 1].merchant,
    count: rows.length,
    cats,
    mixed: cats.length > 1,
  };
}

/** The rows a rule would have matched (its pattern in the merchant, note or printed text). */
export function rowsForRule(
  transactions: Transaction[],
  rule: Pick<Rule, "pattern" | "match" | "type">,
): Transaction[] {
  const r = {
    ...rule,
    category: "",
    merchant: "",
    createdAt: "",
    note: "",
    subcategory: "",
    off: false,
  } as Rule;
  return transactions.filter(
    (t) =>
      live(t) &&
      t.type === rule.type &&
      [t.merchant, t.note, t.description].some(
        (s) => s && findMatchingRule(s, [r]),
      ),
  );
}

/** Categories a rule's rows were in, when there are several (a rule would force one of them). */
export function ruleWouldForce(
  data: Snapshot,
  rule: Pick<Rule, "pattern" | "match" | "type">,
): ShopCategory[] | undefined {
  const cats = group(rowsForRule(data.transactions, rule));
  return cats.length > 1 ? cats : undefined;
}

/** The rule (on) that would put this row under another category than the one it now has. */
export function conflictingRule(
  data: Snapshot,
  t: Transaction,
): Rule | undefined {
  const rule = [t.description, t.merchant, t.note]
    .filter(Boolean)
    .map((s) => findMatchingRule(s!, data.rules))
    .find(Boolean);
  return rule &&
    rule.type === t.type &&
    normalizeLabel(rule.category) !== normalizeLabel(t.category)
    ? rule
    : undefined;
}

/** Shops seen under several categories, most used first, for the AI's context. */
export function mixedShops(data: Snapshot, max = 15): ShopHistory[] {
  const byKey = new Map<string, Transaction[]>();
  for (const t of data.transactions) {
    const key = shopKey(t.merchant);
    if (!live(t) || key.length < 2) continue;
    byKey.set(`${t.type}:${key}`, [
      ...(byKey.get(`${t.type}:${key}`) ?? []),
      t,
    ]);
  }
  return [...byKey.values()]
    .map((rows) => ({
      name: rows[rows.length - 1].merchant,
      count: rows.length,
      cats: group(rows),
      mixed: true,
    }))
    .filter((h) => h.cats.length > 1)
    .sort((a, b) => b.count - a.count)
    .slice(0, max);
}

const describeCats = (cats: ShopCategory[]) =>
  cats
    .map(
      (c) =>
        `${c.category}${c.subcategory ? ` · ${c.subcategory}` : ""} ×${c.count}`,
    )
    .join(", ");

export function describeMixedShops(data: Snapshot): string {
  const shops = mixedShops(data);
  if (!shops.length) return "";
  return (
    "Shops the user buys different things at (worked out by code; on statements they go under the usual " +
    `category, the first, and are listed as guesses; no rules for them):\n${shops.map((s) => `- ${s.name}: ${describeCats(s.cats)}`).join("\n")}`
  );
}

export { describeCats };
