// The dashboard: one month at a glance, computed from the sheet by code (no AI), with the same numbers as
// the cards in the chat. Months follow the user's month start day.
import { cardCycles, type CardCycle } from "@/lib/finance/card-cycles";
import { CardMaker, type Card } from "@/lib/finance/cards";
import { Categories } from "@/lib/finance/categories";
import {
  categoryDetails,
  type CategoryDetail,
} from "@/lib/finance/category-detail";
import { summarize } from "@/lib/finance/commitments";
import { addDays, daysBetween } from "@/lib/finance/dates";
import type { Snapshot } from "@/lib/finance/model";
import { addMonths, periodOf, startDayOf } from "@/lib/finance/periods";
import { statusOf, type WorkListStatus } from "@/lib/finance/worklist";

export const TREND_MONTHS = 6;

type Range = { month: string; from: string; to: string };
type Owed = { person: string; amount: number };

export type Dashboard = Range & {
  today: string;
  current: boolean; // the month today is in
  spent: number;
  income: number;
  daysLeft: number; // including today; 0 for a past month
  days: number; // days in the month
  /** Spending in the month before, over the same number of days (only for the month today is in). */
  sameTimeLastMonth: number | null;
  months: (Range & { spent: number })[]; // the last TREND_MONTHS months up to the current one, oldest first
  budget: Extract<Card, { kind: "budget" }> | null; // null: no budgets set
  categories: Extract<Card, { kind: "categories" }>;
  /** What is behind each category (missing in the copy kept on the phone: it holds only totals). */
  details?: CategoryDetail[];
  commitments: {
    monthly: number;
    due: { name: string; amount: number; day: number }[];
  } | null;
  /** Credit cards with their cycle around today (only for the month today is in; missing in an old copy). */
  cards?: CardCycle[];
  waiting: {
    reviews: number;
    theyOwe: Owed[];
    iOwe: Owed[];
    list: WorkListStatus | null;
  };
};

const owedBy = (data: Snapshot, direction: "they_owe" | "i_owe"): Owed[] => {
  const sums = new Map<string, number>();
  for (const s of data.shared)
    if (s.status === "open" && s.direction === direction)
      sums.set(s.person, (sums.get(s.person) ?? 0) + s.amount);
  return [...sums]
    .map(([person, amount]) => ({
      person,
      amount: Math.round(amount * 100) / 100,
    }))
    .sort((a, b) => b.amount - a.amount);
};

/** month: a period name (YYYY-MM); default the month today is in. */
export function buildDashboard(
  data: Snapshot,
  today: string,
  month?: string,
): Dashboard {
  const maker = new CardMaker(data, today);
  const currentMonth = maker.currentMonth;
  const shown = month ?? currentMonth;
  const t = maker.totals(shown);
  const current = shown === currentMonth;

  const startDay = startDayOf(data);
  const before = periodOf(addMonths(shown, -1), startDay);
  // What to compare with: the whole month before, or as many days of it as this month has had.
  let compareTo = before.to;
  let sameTimeLastMonth: number | null = null;
  if (current) {
    const cutoff = addDays(before.from, daysBetween(t.from, today));
    if (cutoff < compareTo) compareTo = cutoff;
    sameTimeLastMonth = new CardMaker(
      {
        ...data,
        transactions: data.transactions.filter((x) => x.date <= cutoff),
      },
      today,
    ).totals(before.month).spent;
  }

  const budget = maker.budgets().length ? maker.budget(shown) : null;
  // The chart in a category ends at this month like the main one, unless the month shown is older than that.
  const last =
    shown < addMonths(currentMonth, 1 - TREND_MONTHS) ? shown : currentMonth;
  const cats = new Categories(data.categories);
  const c = current ? summarize(data, today) : null;

  return {
    month: t.month,
    from: t.from,
    to: t.to,
    today,
    current,
    spent: t.spent,
    income: t.income,
    daysLeft:
      today >= t.from && today <= t.to ? daysBetween(today, t.to) + 1 : 0,
    days: daysBetween(t.from, t.to) + 1,
    sameTimeLastMonth,
    months: maker.trend(currentMonth, TREND_MONTHS, "").points.map((p) => ({
      month: p.month,
      from: p.from,
      to: p.to,
      spent: p.amount,
    })),
    budget,
    categories: maker.categories(shown),
    details: categoryDetails(
      data.transactions,
      (name) => cats.kindOf(name),
      { month: t.month, from: t.from, to: t.to },
      { from: before.from, to: compareTo },
      Array.from({ length: TREND_MONTHS }, (_, i) =>
        periodOf(addMonths(last, i - TREND_MONTHS + 1), startDay),
      ),
      budget?.lines.map((l) => l.category),
    ),
    commitments:
      c && (c.monthly > 0 || c.dueThisMonth.length)
        ? { monthly: Math.round(c.monthly), due: c.dueThisMonth }
        : null,
    cards: current ? cardCycles(data, today) : [],
    waiting: {
      reviews: data.reviews.filter((r) => r.status === "open").length,
      theyOwe: owedBy(data, "they_owe"),
      iOwe: owedBy(data, "i_owe"),
      list: statusOf(data, today),
    },
  };
}
