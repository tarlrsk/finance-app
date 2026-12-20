// Budget cards and charts shown in the chat. Every number is computed here from the sheet; the AI
// only chooses which card to show, so a chart can never show a made-up amount.
import { daysBetween } from "@/lib/finance/dates";
import { Categories } from "@/lib/finance/categories";
import { TOTAL_BUDGET, type Snapshot } from "@/lib/finance/model";
import { addMonths, periodContaining, startDayOf } from "@/lib/finance/periods";
import { monthTotals, type MonthTotals } from "@/lib/finance/queries";

type Range = { month: string; from: string; to: string };

export type BudgetLine = { category: string; budget: number; spent: number };

export type Card =
  | (Range & {
      kind: "budget";
      lines: BudgetLine[]; // categories with a budget, biggest budget first
      total: BudgetLine | null; // the "Total" budget, if set
      spent: number; // all spending this month
      daysLeft: number; // including today; 0 for a past month
    })
  | (Range & {
      kind: "categories";
      spent: number;
      lines: { category: string; amount: number }[];
    })
  | { kind: "trend"; category: string; points: (Range & { amount: number })[] }
  | {
      kind: "compare";
      a: Range;
      b: Range;
      lines: { category: string; a: number; b: number }[];
    };

export type CardKind = Card["kind"];

const MAX_LINES = 8; // more categories fold into one line
const EVERYTHING_ELSE = "Everything else";

export class CardMaker {
  private readonly cats: Categories;
  private readonly startDay;

  constructor(
    private readonly data: Snapshot,
    private readonly today: string,
  ) {
    this.cats = new Categories(data.categories);
    this.startDay = startDayOf(data);
  }

  /** The month (period name) today is in. */
  get currentMonth(): string {
    return periodContaining(this.today, this.startDay).month;
  }

  totals(month: string): MonthTotals {
    return monthTotals(this.data.transactions, month, this.startDay, (c) =>
      this.cats.kindOf(c),
    );
  }

  /** Monthly budgets that are set (amount > 0), with names as in the Categories tab. */
  budgets(): { category: string; amount: number }[] {
    return this.data.budgets
      .filter((b) => b.amount > 0)
      .map((b) => ({
        category:
          b.category.trim().toLowerCase() === TOTAL_BUDGET.toLowerCase()
            ? TOTAL_BUDGET
            : (this.cats.find(b.category) ?? b.category),
        amount: b.amount,
      }));
  }

  budget(month: string): Extract<Card, { kind: "budget" }> {
    const t = this.totals(month);
    const spentOn = (c: string) =>
      t.byCategory.find((x) => x.category === c)?.amount ?? 0;
    const all = this.budgets();
    const total = all.find((b) => b.category === TOTAL_BUDGET);
    const lines = all
      .filter((b) => b.category !== TOTAL_BUDGET)
      .map((b) => ({
        category: b.category,
        budget: b.amount,
        spent: spentOn(b.category),
      }))
      .sort((a, b) => b.budget - a.budget);
    const daysLeft =
      this.today >= t.from && this.today <= t.to
        ? daysBetween(this.today, t.to) + 1
        : 0;
    return {
      kind: "budget",
      month: t.month,
      from: t.from,
      to: t.to,
      lines,
      total: total
        ? { category: TOTAL_BUDGET, budget: total.amount, spent: t.spent }
        : null,
      spent: t.spent,
      daysLeft,
    };
  }

  categories(month: string): Extract<Card, { kind: "categories" }> {
    const t = this.totals(month);
    return {
      kind: "categories",
      month: t.month,
      from: t.from,
      to: t.to,
      spent: t.spent,
      lines: foldOther(t.byCategory),
    };
  }

  /** Spending per month for the last `months` months up to `month` (one category, or all spending). */
  trend(
    month: string,
    months: number,
    category: string,
  ): Extract<Card, { kind: "trend" }> {
    const points = Array.from({ length: months }, (_, i) => {
      const m = addMonths(month, i - months + 1);
      const t = this.totals(m);
      const amount = category
        ? (t.byCategory.find((c) => c.category === category)?.amount ?? 0)
        : t.spent;
      return { month: t.month, from: t.from, to: t.to, amount };
    });
    return { kind: "trend", category, points };
  }

  /** Spending by category, `month` against the month before it. */
  compare(month: string): Extract<Card, { kind: "compare" }> {
    const a = this.totals(month);
    const b = this.totals(addMonths(month, -1));
    const names = [
      ...new Set([...a.byCategory, ...b.byCategory].map((c) => c.category)),
    ];
    const of = (t: MonthTotals, c: string) =>
      t.byCategory.find((x) => x.category === c)?.amount ?? 0;
    const rows = names
      .map((c) => ({ category: c, a: of(a, c), b: of(b, c) }))
      .sort((x, y) => Math.max(y.a, y.b) - Math.max(x.a, x.b));
    const lines =
      rows.length > MAX_LINES
        ? [
            ...rows.slice(0, MAX_LINES - 1),
            rows
              .slice(MAX_LINES - 1)
              .reduce(
                (o, r) => ({
                  category: EVERYTHING_ELSE,
                  a: o.a + r.a,
                  b: o.b + r.b,
                }),
                { category: EVERYTHING_ELSE, a: 0, b: 0 },
              ),
          ]
        : rows;
    return {
      kind: "compare",
      a: { month: a.month, from: a.from, to: a.to },
      b: { month: b.month, from: b.from, to: b.to },
      lines: lines.map((l) => ({ ...l, a: round(l.a), b: round(l.b) })),
    };
  }

  /** A one-line budget summary for the AI's context. */
  describeBudgets(): string {
    const card = this.budget(this.currentMonth);
    if (!card.lines.length && !card.total) return "Budgets: none set.";
    const fmt = (l: BudgetLine) =>
      `${l.category} ฿${baht(l.spent)} of ฿${baht(l.budget)}`;
    return `Budgets this month (${card.daysLeft} days left): ${[...(card.total ? [fmt(card.total)] : []), ...card.lines.map(fmt)].join("; ")}.`;
  }

  /** Checks a month name ('' = this month). */
  monthOf(input: string): string | undefined {
    if (!input) return this.currentMonth;
    return /^\d{4}-(0[1-9]|1[0-2])$/.test(input) ? input : undefined;
  }

  /** For the AI: what a card shows, so it can comment without repeating the list. */
  static summary(card: Card): object {
    switch (card.kind) {
      case "budget":
        return {
          month: card.month,
          from: card.from,
          to: card.to,
          daysLeft: card.daysLeft,
          spent: card.spent,
          total: card.total,
          over: card.lines
            .filter((l) => l.spent > l.budget)
            .map((l) => l.category),
          lines: card.lines,
        };
      case "categories":
        return {
          month: card.month,
          from: card.from,
          to: card.to,
          spent: card.spent,
          top: card.lines.slice(0, 3),
        };
      case "trend":
        return {
          category: card.category || "all spending",
          points: card.points.map((p) => ({
            month: p.month,
            amount: p.amount,
          })),
        };
      case "compare":
        return { this: card.a, previous: card.b, lines: card.lines };
    }
  }

  /** Planned spending per day for the rest of the month, to stay within a budget. */
  static perDay(line: BudgetLine, daysLeft: number): number {
    return daysLeft > 0
      ? Math.max(0, Math.floor((line.budget - line.spent) / daysLeft))
      : 0;
  }
}

function foldOther(
  rows: { category: string; amount: number }[],
): { category: string; amount: number }[] {
  const sorted = [...rows]
    .sort((a, b) => b.amount - a.amount)
    .map((r) => ({ category: r.category, amount: round(r.amount) }));
  if (sorted.length <= MAX_LINES) return sorted;
  const rest = sorted.slice(MAX_LINES - 1).reduce((n, r) => n + r.amount, 0);
  return [
    ...sorted.slice(0, MAX_LINES - 1),
    { category: EVERYTHING_ELSE, amount: round(rest) },
  ];
}

const round = (n: number) => Math.round(n * 100) / 100;
export const baht = (n: number) =>
  n.toLocaleString("en-US", { maximumFractionDigits: 2 });
