// Each user's categories live in the Categories tab of their sheet (one row per category + subcategory),
// so anyone can add, rename or remove them. New sheets start with DEFAULT_CATEGORIES.
// Kind: expense (counts as spending), income (counts as income), transfer (neither: own accounts, card bills).

export type CategoryKind = "expense" | "income" | "transfer";

export type CategoryRow = { category: string; subcategory: string; kind: CategoryKind; note: string; row?: number };

export const TRANSFER = "Transfer"; // always available: card bill payments and moves between own accounts

const d = (kind: CategoryKind, category: string, subs: string[]): CategoryRow[] =>
  (subs.length ? subs : [""]).map((subcategory) => ({ category, subcategory, kind, note: "" }));

export const DEFAULT_CATEGORIES: CategoryRow[] = [
  ...d("expense", "Food", ["Eating out", "Delivery", "Convenience store", "Snacks & groceries"]),
  ...d("expense", "Transport", ["Public transit", "Taxi & Grab", "Fuel", "Parking", "Car"]),
  ...d("expense", "Shopping", ["Online", "Clothing", "Home", "Gadgets"]),
  ...d("expense", "Bills", ["Electricity", "Water", "Phone", "Internet"]),
  ...d("expense", "Subscriptions", ["Streaming", "Apps & AI", "Cloud storage", "Gym", "Other apps"]),
  ...d("expense", "Health", ["Pharmacy", "Medical", "Eyewear", "Insurance"]),
  ...d("expense", "Personal care", ["Skincare", "Haircut"]),
  ...d("expense", "Entertainment", ["Movies", "Games", "Hobbies"]),
  ...d("expense", "Travel", ["Trips"]),
  ...d("expense", "Education", ["Courses", "Books"]),
  ...d("expense", "Family & partner", ["Family", "Partner", "Gifts"]),
  ...d("expense", "Installments", ["Pay later", "Card installments"]),
  ...d("expense", "Other", []),
  ...d("income", "Salary", []),
  ...d("income", "Other income", ["Cashback", "Interest", "Other"]),
  ...d("transfer", TRANSFER, ["Own accounts", "Card payment", "Loans"]),
];

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/** A user's category list, read from their Categories tab (defaults when the tab is empty). */
export class Categories {
  private byName = new Map<string, { name: string; kind: CategoryKind; subs: string[] }>();

  constructor(rows: CategoryRow[]) {
    const source = rows.some((r) => r.category.trim()) ? rows : DEFAULT_CATEGORIES;
    for (const r of [...source, ...d("transfer", TRANSFER, [])]) {
      const name = r.category.trim();
      if (!name) continue;
      const entry = this.byName.get(norm(name)) ?? { name, kind: r.kind, subs: [] };
      const sub = r.subcategory.trim();
      if (sub && !entry.subs.some((s) => norm(s) === norm(sub))) entry.subs.push(sub);
      this.byName.set(norm(name), entry);
    }
  }

  get names(): string[] {
    return [...this.byName.values()].map((c) => c.name);
  }

  /** The category's name as written in the tab (case and spacing ignored), or undefined. */
  find(name: string): string | undefined {
    return this.byName.get(norm(name))?.name;
  }

  kindOf(name: string): CategoryKind | undefined {
    return this.byName.get(norm(name))?.kind;
  }

  subcategories(name: string): string[] {
    return this.byName.get(norm(name))?.subs ?? [];
  }

  /** The subcategory as written in the tab, '' for none, or undefined when it isn't one of this category's. */
  findSub(category: string, sub: string): string | undefined {
    if (!sub.trim()) return "";
    return this.subcategories(category).find((s) => norm(s) === norm(sub));
  }

  /** Whether money of this type may use this category: income only in income or transfer categories. */
  fits(type: "expense" | "income", category: string): boolean {
    const kind = this.kindOf(category);
    if (!kind) return false;
    return kind === "transfer" || (type === "income" ? kind === "income" : kind === "expense");
  }

  /** For the AI's context: one line per kind, subcategories in brackets. */
  describe(): string {
    const line = (kind: CategoryKind) =>
      [...this.byName.values()]
        .filter((c) => c.kind === kind)
        .map((c) => (c.subs.length ? `${c.name} (${c.subs.join(", ")})` : c.name))
        .join("; ");
    return `Spending: ${line("expense")}\nIncome: ${line("income")}\nNeither (not spending or income): ${line("transfer")}`;
  }
}
