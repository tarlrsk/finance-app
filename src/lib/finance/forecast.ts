// Will the money last to the end of the month? The AI only says which events may cost money, and how much
// (low and high); everything else is added up here from the sheet, following the user's month start day.
//
//   spent so far + commitments still to come + everyday spending for the days left + events still to come
//
// compared with the "Total" budget, or with the average income when there is none.
import { Categories } from "@/lib/finance/categories";
import {
  activeIn,
  nameKey,
  summarize,
  type Commitment,
} from "@/lib/finance/commitments";
import { addDays, daysBetween } from "@/lib/finance/dates";
import {
  TOTAL_BUDGET,
  type Snapshot,
  type Transaction,
} from "@/lib/finance/model";
import {
  addMonths,
  periodContaining,
  periodOf,
  startDayOf,
  type Period,
} from "@/lib/finance/periods";
import { labelOf } from "@/lib/finance/habits";
import { monthTotals, spendingOf } from "@/lib/finance/queries";

export type ForecastEvent = {
  title: string;
  start: string; // YYYY-MM-DD
  end: string;
  low: number;
  high: number;
};
type Bill = { name: string; amount: number; date: string }; // date '' = day not known

export type Forecast = Period & {
  daysLeft: number; // today included
  spent: number;
  bills: Bill[]; // spending commitments still to come
  billsTotal: number;
  setAside: Bill[]; // savings and debt payments still to come (not spending)
  setAsideTotal: number; // those, plus the ones already paid this month
  notInSheet: Bill[]; // the due day has passed but no payment is in the sheet; not counted
  noMonth: string[]; // yearly ones without a month: can't be placed, not counted
  everyday: { perDay: number; total: number; months: string[] } | null; // null: no full month of data yet
  events: ForecastEvent[];
  eventsLow: number;
  eventsHigh: number;
  leftOut: { title: string; why: string }[];
  total: { low: number; high: number } | null; // null without everyday spending
  against: { kind: "budget" | "income"; amount: number } | null; // null: no Total budget and no income known
  left: { low: number; high: number } | null; // what stays, if events cost the most / the least
  notListed: string[]; // regular payments that aren't commitments: they sit in everyday spending
};

const HISTORY = 3; // full months looked at for everyday spending and income
const NEAR_DUE = 5; // days a payment may be away from its due day
const MIN_BY_AMOUNT = 300; // a smaller payment is matched by name only: ฿60 on the right day is probably lunch
const PAID = /จ่ายแล้ว|โอนแล้ว|\bpaid\b/i;
const NOT_PAID = /ยังไม่|\bnot (yet )?paid\b/i;

const sum = (xs: { amount: number }[]) => xs.reduce((s, x) => s + x.amount, 0);
const daysOf = (p: Period) => daysBetween(p.from, p.to) + 1;

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** The due date in a calendar month (day 31 in a short month = its last day). */
function dueOn(month: string, day: number): string {
  const last = addDays(`${addMonths(month, 1)}-01`, -1);
  return day >= Number(last.slice(8, 10))
    ? last
    : `${month}-${String(day).padStart(2, "0")}`;
}

/** The calendar months a period touches. */
const monthsIn = (p: Period) => [
  ...new Set([p.from.slice(0, 7), p.to.slice(0, 7)]),
];

/** When a commitment is due in this period ("" = some day in it). */
function dueDates(c: Commitment, p: Period): string[] {
  if (c.every === "year" && !c.dueMonth) return [];
  if (!c.dueDay) {
    const due = c.every === "month" || c.dueMonth === Number(p.month.slice(5));
    return due && activeIn(c, p.month) ? [""] : [];
  }
  return monthsIn(p)
    .filter(
      (m) =>
        activeIn(c, m) &&
        (c.every === "month" || c.dueMonth === Number(m.slice(5))),
    )
    .map((m) => dueOn(m, c.dueDay))
    .filter((d) => d >= p.from && d <= p.to);
}

function daysFromDue(c: Commitment, date: string): number {
  if (!c.dueDay) return Infinity;
  const month = date.slice(0, 7);
  return Math.min(
    ...[-1, 0, 1].map((n) =>
      Math.abs(daysBetween(dueOn(addMonths(month, n), c.dueDay), date)),
    ),
  );
}

/** Is this the payment of that commitment? By name (amounts vary: electricity), or the same amount near its day. */
function pays(t: Transaction, c: Commitment): boolean {
  if (t.type !== "expense" || c.amount <= 0) return false;
  const name = nameKey(c.name);
  const named = [t.merchant, t.note, t.description].some((s) => {
    const label = nameKey(s);
    return (
      name.length >= 2 &&
      label.length >= 3 &&
      (label.includes(name) || name.includes(label))
    );
  });
  if (named) return t.amount >= c.amount * 0.5 && t.amount <= c.amount * 2;
  return (
    c.amount >= MIN_BY_AMOUNT &&
    Math.abs(t.amount - c.amount) <= c.amount * 0.01 &&
    daysFromDue(c, t.date) <= NEAR_DUE
  );
}

/** The payment of each commitment between two dates: at most one each, and one payment pays one commitment. */
function paymentsBetween(
  items: Commitment[],
  transactions: Transaction[],
  from: string,
  to: string,
): Map<Commitment, Transaction> {
  const rows = transactions.filter((t) => t.date >= from && t.date <= to);
  const pairs = items.flatMap((c) =>
    rows
      .filter((t) => pays(t, c))
      .map((t) => ({ c, t, off: Math.abs(t.amount - c.amount) / c.amount })),
  );
  const found = new Map<Commitment, Transaction>();
  const used = new Set<Transaction>();
  for (const { c, t } of pairs.sort((a, b) => a.off - b.off)) {
    if (found.has(c) || used.has(t)) continue;
    found.set(c, t);
    used.add(t);
  }
  return found;
}

/** Regular payments that aren't commitments yet but come about once a month (not a weekly shop). */
function regularNotListed(data: Snapshot, today: string): Commitment[] {
  return summarize(data, today)
    .notListed.filter((r) => {
      const same = data.transactions.filter(
        (t) => t.status !== "void" && labelOf(t) === r.label,
      );
      const months = new Set(same.map((t) => t.date.slice(0, 7))).size;
      return r.amount >= MIN_BY_AMOUNT && same.length <= months + 1;
    })
    .map((r) => ({
      name: r.label,
      kind: "bill",
      amount: r.amount,
      every: "month",
      dueDay: r.day,
      dueMonth: 0,
      account: "",
      lastPayment: "",
      owedTotal: 0,
      status: "active",
      note: "",
      updatedAt: "",
    }));
}

const MAX_BY_DAY = 31;

/**
 * What these entries add up to, for "why was last week expensive": spending without transfers, how much of it
 * is regular bills (rent on the 25th says nothing about the trip that week), and the rest per day.
 */
export function addUp(data: Snapshot, rows: Transaction[], today: string) {
  const cats = new Categories(data.categories);
  const spending = (t: Transaction) =>
    spendingOf(t, (c) => cats.kindOf(c));
  const live = rows.filter((t) => t.status !== "void");
  const active = data.transactions.filter((t) => t.status !== "void");
  const items = [
    ...(data.commitments ?? []).filter((c) => c.amount > 0),
    ...regularNotListed(data, today),
  ];
  const bills = new Set(
    [...new Set(live.map((t) => t.date.slice(0, 7)))].flatMap((m) => {
      const p = periodOf(m, 1);
      return [...paymentsBetween(items, active, p.from, p.to).values()];
    }),
  );
  const add = (xs: Transaction[]) =>
    Math.round(xs.reduce((s, t) => s + spending(t), 0) * 100) / 100;
  const others = live.filter((t) => !bills.has(t));
  const days = [...new Set(others.map((t) => t.date))].sort();
  return {
    spent: add(live),
    regular_bills: add(live.filter((t) => bills.has(t))),
    spent_besides_bills: add(others),
    ...(days.length && days.length <= MAX_BY_DAY
      ? {
          besides_bills_by_day: Object.fromEntries(
            days.map((d) => [d, add(others.filter((t) => t.date === d))]),
          ),
        }
      : {}),
  };
}

/** The forecast for this month or a later one (`month` = the period's name). */
export function forecast(
  data: Snapshot,
  today: string,
  month: string,
  events: ForecastEvent[],
): Forecast {
  const startDay = startDayOf(data);
  const cats = new Categories(data.categories);
  const kindOf = (c: string) => cats.kindOf(c);
  const isTransfer = (t: Transaction) =>
    t.category === "Transfer" || kindOf(t.category) === "transfer";
  const active = data.transactions.filter((t) => t.status !== "void");
  const totals = (m: string, rows = active) =>
    monthTotals(rows, m, startDay, kindOf);

  const p = periodOf(month, startDay);
  const now = periodContaining(today, startDay);
  const current = p.month === now.month;
  const commitments = (data.commitments ?? []).filter((c) => c.amount > 0);

  // Full months before this one, with entries from (about) their first day on.
  const first = active.reduce((d, t) => (t.date < d ? t.date : d), "9999");
  const past = Array.from({ length: HISTORY }, (_, i) =>
    periodOf(addMonths(now.month, -i - 1), startDay),
  ).filter((x) => first <= addDays(x.from, 3) && totals(x.month).count > 0);
  const pastPayments = past.map((x) =>
    paymentsBetween(commitments, active, x.from, x.to),
  );

  // This month's payments, also ones made a few days before the month began (due on its first days).
  const paid = current
    ? paymentsBetween(commitments, active, p.from, p.to)
    : new Map<Commitment, Transaction>();
  const paidEarly = paymentsBetween(
    commitments.filter(
      (c) =>
        !paid.has(c) &&
        dueDates(c, p).some((d) => d && daysBetween(p.from, d) < NEAR_DUE),
    ),
    active,
    addDays(p.from, -NEAR_DUE),
    addDays(p.from, -1),
  );

  /** Spending, or money set aside (savings, debts)? How it was recorded before decides, else its kind. */
  const isSpending = (c: Commitment) => {
    const t = paid.get(c) ?? pastPayments.find((m) => m.has(c))?.get(c);
    return t ? !isTransfer(t) : c.kind !== "saving" && c.kind !== "debt";
  };

  const bills: Bill[] = [];
  const setAside: Bill[] = [];
  const notInSheet: Bill[] = [];
  for (const c of commitments) {
    if (paid.has(c) || paidEarly.has(c)) continue;
    for (const date of dueDates(c, p)) {
      const bill = { name: c.name, amount: c.amount, date };
      if (date && date < today) notInSheet.push(bill);
      else (isSpending(c) ? bills : setAside).push(bill);
    }
  }
  const byDate = (a: Bill, b: Bill) =>
    (a.date || "9999").localeCompare(b.date || "9999");
  const setAsidePaid = [...paid]
    .filter(([c, t]) => !isSpending(c) && isTransfer(t))
    .map(([, t]) => t);

  // Everyday spending: what is spent per day apart from commitments, the middle one of the last months.
  const daysLeft = current ? daysBetween(today, p.to) + 1 : daysOf(p);
  let everyday: Forecast["everyday"] = null;
  if (past.length) {
    const perDay = median(
      past.map((x, i) => {
        const fixed = [...pastPayments[i].values()].filter(
          (t) => !isTransfer(t),
        );
        return Math.max(0, totals(x.month).spent - sum(fixed)) / daysOf(x);
      }),
    );
    // Today: only what is usually still to come after what was already spent today.
    const paidNow = new Set(paid.values());
    const spentToday = current
      ? totals(
          p.month,
          active.filter((t) => t.date === today && !paidNow.has(t)),
        ).spent
      : 0;
    everyday = {
      perDay,
      total: current
        ? perDay * (daysLeft - 1) + Math.max(0, perDay - spentToday)
        : perDay * daysLeft,
      months: past.map((x) => x.month),
    };
  }

  const counted: ForecastEvent[] = [];
  const leftOut: Forecast["leftOut"] = [];
  for (const e of events) {
    // A trip that has already begun counts from today.
    const from = current && e.start < today ? today : e.start;
    const why =
      PAID.test(e.title) && !NOT_PAID.test(e.title)
        ? "already paid"
        : e.end < today
          ? "already over (what it cost is in the sheet)"
          : from < p.from || from > p.to
            ? "not in this month"
            : "";
    if (why) leftOut.push({ title: e.title, why });
    else counted.push(e);
  }
  const eventsLow = counted.reduce((s, e) => s + e.low, 0);
  const eventsHigh = counted.reduce((s, e) => s + e.high, 0);

  const spent = current ? totals(p.month).spent : 0;
  const billsTotal = sum(bills);
  const setAsideTotal = sum(setAside) + sum(setAsidePaid);
  const base = everyday ? spent + billsTotal + everyday.total : null;
  const total =
    base === null ? null : { low: base + eventsLow, high: base + eventsHigh };

  const budget = data.budgets.find(
    (b) =>
      b.amount > 0 &&
      b.category.trim().toLowerCase() === TOTAL_BUDGET.toLowerCase(),
  );
  const incomes = Array.from(
    { length: HISTORY },
    (_, i) => totals(addMonths(now.month, -i - 1)).income,
  ).filter((x) => x > 0);
  const against: Forecast["against"] = budget
    ? { kind: "budget", amount: budget.amount }
    : incomes.length
      ? {
          kind: "income",
          amount: incomes.reduce((a, b) => a + b, 0) / incomes.length,
        }
      : null;
  // Savings and debt payments come out of the income, but aren't part of a spending budget.
  const available =
    against && against.amount - (against.kind === "income" ? setAsideTotal : 0);

  return {
    ...p,
    daysLeft,
    spent,
    bills: bills.sort(byDate),
    billsTotal,
    setAside: setAside.sort(byDate),
    setAsideTotal,
    notInSheet: notInSheet.sort(byDate),
    noMonth: commitments
      .filter(
        (c) => c.every === "year" && !c.dueMonth && activeIn(c, p.month),
      )
      .map((c) => c.name),
    everyday,
    events: counted,
    eventsLow,
    eventsHigh,
    leftOut,
    total,
    against,
    left:
      total && available !== null
        ? { low: available - total.high, high: available - total.low }
        : null,
    notListed: summarize(data, today).notListed.map((r) => r.label),
  };
}

/** The forecast as the AI gets it: whole baht, and in words what is missing. */
export function forecastResult(f: Forecast) {
  const r = Math.round;
  const list = (xs: Bill[]) =>
    xs.map((b) => ({
      name: b.name,
      amount: r(b.amount),
      date: b.date || "day not known",
    }));
  return {
    month: f.month,
    from: f.from,
    to: f.to,
    days_left: f.daysLeft,
    spent_so_far: r(f.spent),
    bills_to_come: { total: r(f.billsTotal), items: list(f.bills) },
    everyday: f.everyday
      ? {
          per_day: r(f.everyday.perDay),
          total: r(f.everyday.total),
          based_on: f.everyday.months,
        }
      : null,
    events: {
      low: r(f.eventsLow),
      high: r(f.eventsHigh),
      items: f.events.map((e) => ({
        title: e.title,
        date: e.start,
        low: r(e.low),
        high: r(e.high),
      })),
    },
    ...(f.leftOut.length ? { events_left_out: f.leftOut } : {}),
    ...(f.setAsideTotal
      ? {
          savings_and_debts: {
            total: r(f.setAsideTotal),
            to_come: list(f.setAside),
            counted: f.against?.kind === "income",
          },
        }
      : {}),
    ...(f.total
      ? { total_low: r(f.total.low), total_high: r(f.total.high) }
      : {}),
    compared_with: f.against
      ? {
          what:
            f.against.kind === "budget"
              ? "the Total budget"
              : "average income of the last 3 months",
          amount: r(f.against.amount),
        }
      : null,
    ...(f.left
      ? {
          left_if_events_cost_most: r(f.left.low),
          left_if_events_cost_least: r(f.left.high),
          enough: f.left.low >= 0 ? "yes" : f.left.high < 0 ? "no" : "depends",
        }
      : {}),
    notes: [
      ...(f.everyday
        ? []
        : [
            "There is no full month of data yet, so everyday spending and the total can't be worked out. Say so; don't estimate them.",
          ]),
      ...(f.against
        ? []
        : [
            "No Total budget and no income in the sheet, so there is nothing to compare with: ask for one of them.",
          ]),
      ...(f.notInSheet.length
        ? [
            `Due earlier this month but not found in the sheet, so not counted: ${f.notInSheet.map((b) => `${b.name} ฿${r(b.amount).toLocaleString("en-US")} (${b.date})`).join(", ")}. If they were paid, less is left than shown; mention it.`,
          ]
        : []),
      ...(f.noMonth.length
        ? [
            `Yearly, but the month isn't known, so not counted: ${f.noMonth.join(", ")}.`,
          ]
        : []),
      ...(f.notListed.length
        ? [
            `Regular payments not in Commitments are only counted as part of everyday spending: ${f.notListed.join(", ")}. Adding them makes the forecast better.`,
          ]
        : []),
    ],
  };
}
