// The user's habits, worked out by code from the sheet (never guessed by the AI): payments that come back
// every month (subscriptions, rent, bills) and things they buy often (when, how much). Used in the AI's
// context, and as clues when neither the AI nor the user recognises a line.
import { addDays, daysBetween, weekday } from "@/lib/finance/dates";
import type { Snapshot, Transaction } from "@/lib/finance/model";

export type Recurring = {
  label: string;
  category: string;
  amount: number;
  day: number;
  months: number;
  last: string;
};
export type Routine = {
  label: string;
  category: string;
  count: number;
  perWeek: number;
  amount: number;
  days: string;
  time: string;
};

const RECENT_MONTHS = 13;
const ROUTINE_DAYS = 90;

/** What a transaction is called: the merchant, else the note, else the printed text. */
export const labelOf = (t: Transaction) =>
  t.merchant || t.note || t.description || t.category;

/** Compares labels: case, spaces, digits and punctuation ignored ("NETFLIX.COM 1234" = "Netflix.com"). */
const keyOf = (s: string) =>
  s
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\d\s.,*#:/\\_-]+/g, "");

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const round = (n: number) => Math.round(n * 100) / 100;
const spending = (data: Snapshot) =>
  data.transactions.filter(
    (t) => t.status === "active" && t.type === "expense",
  );

function groups(txs: Transaction[]): Transaction[][] {
  const by = new Map<string, Transaction[]>();
  for (const t of txs) {
    const k = keyOf(labelOf(t));
    if (!k) continue;
    by.set(k, [...(by.get(k) ?? []), t]);
  }
  return [...by.values()];
}

/** Payments seen in 3+ months (or 2 months in a row) at about the same amount and day of the month. */
export function recurringPayments(data: Snapshot, today: string): Recurring[] {
  const since = addDays(today, -RECENT_MONTHS * 31);
  const out: Recurring[] = [];
  for (const g of groups(spending(data).filter((t) => t.date >= since))) {
    const byMonth = new Map<string, Transaction>();
    for (const t of g)
      if (!byMonth.has(t.date.slice(0, 7))) byMonth.set(t.date.slice(0, 7), t);
    const months = [...byMonth.keys()].sort();
    if (months.length < 2) continue;
    const one = [...byMonth.values()];
    const amount = median(one.map((t) => t.amount));
    if (
      !one.every(
        (t) => Math.abs(t.amount - amount) <= Math.max(20, amount * 0.1),
      )
    )
      continue;
    const days = one.map((t) => Number(t.date.slice(8, 10)));
    if (Math.max(...days) - Math.min(...days) > 5) continue;
    const monthIndex = (m: string) =>
      Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7));
    if (
      months.length === 2 &&
      monthIndex(months[1]) - monthIndex(months[0]) !== 1
    )
      continue;
    const last = one
      .map((t) => t.date)
      .sort()
      .at(-1)!;
    const latest = one.find((t) => t.date === last)!;
    out.push({
      label: labelOf(latest),
      category: latest.category,
      amount: round(amount),
      day: Math.round(median(days)),
      months: months.length,
      last,
    });
  }
  return out.sort((a, b) => b.months - a.months || b.amount - a.amount);
}

/** Things bought 4+ times in the last 90 days: how often, how much, which days, and what time (from notes). */
export function routines(data: Snapshot, today: string): Routine[] {
  const since = addDays(today, -ROUTINE_DAYS);
  const out: Routine[] = [];
  for (const g of groups(
    spending(data).filter((t) => t.date >= since && t.date <= today),
  )) {
    if (g.length < 4) continue;
    const names = g.map((t) => weekday(t.date));
    const weekend = names.filter(
      (d) => d === "Saturday" || d === "Sunday",
    ).length;
    const top = [...new Set(names)]
      .map((d) => [d, names.filter((x) => x === d).length] as const)
      .sort((a, b) => b[1] - a[1])[0];
    const days =
      weekend / g.length >= 0.75
        ? "weekends"
        : (g.length - weekend) / g.length >= 0.85
          ? "weekdays"
          : top[1] / g.length >= 0.5
            ? `mostly ${top[0]}s`
            : "any day";
    // Notes logged on the day they happened tell the time of day.
    const hours = g
      .filter((t) => t.source === "note" && t.createdAt.slice(0, 10) === t.date)
      .map((t) => Number(t.createdAt.slice(11, 13)))
      .filter((h) => Number.isFinite(h));
    const time = hours.length >= 3 ? partOfDay(median(hours)) : "";
    const latest = g.reduce((a, b) => (b.date > a.date ? b : a));
    const span = Math.max(
      daysBetween(g.reduce((a, b) => (b.date < a.date ? b : a)).date, today),
      14,
    );
    out.push({
      label: labelOf(latest),
      category: latest.category,
      count: g.length,
      perWeek: Math.round((g.length / span) * 7 * 10) / 10,
      amount: round(median(g.map((t) => t.amount))),
      days,
      time,
    });
  }
  return out.sort((a, b) => b.count - a.count);
}

function partOfDay(hour: number): string {
  const h = Math.round(hour);
  const when =
    h < 11
      ? "morning"
      : h < 14
        ? "lunchtime"
        : h < 18
          ? "afternoon"
          : h < 22
            ? "evening"
            : "late night";
  return `${when} (around ${String(h).padStart(2, "0")}:00)`;
}

const baht = (n: number) => `฿${n.toLocaleString("en-US")}`;

/** Lines for the AI's context, or '' when there is too little data. */
export function describeHabits(data: Snapshot, today: string): string {
  const rec = recurringPayments(data, today).slice(0, 10);
  const rou = routines(data, today).slice(0, 10);
  const lines = [
    ...rec.map(
      (r) =>
        `- every month around day ${r.day}: ${r.label} ${baht(r.amount)} (${r.category}; ${r.months} months, last ${r.last})`,
    ),
    ...rou.map(
      (r) =>
        `- often: ${r.label} ~${baht(r.amount)}, ${r.perWeek}×/week, ${r.days}${r.time ? `, ${r.time}` : ""} (${r.category})`,
    ),
  ];
  return lines.join("\n");
}

type Seen = {
  id: string;
  date: string;
  amount: number;
  label: string;
  category: string;
  account: string;
};
const seen = (t: Transaction): Seen => ({
  id: t.id,
  date: t.date,
  amount: t.amount,
  label: labelOf(t),
  category: t.category,
  account: t.account,
});

export type Clues = {
  sameName?: Seen[]; // earlier records with the same name or printed text
  sameAmount?: Seen[]; // records with (nearly) the same amount in the last year
  monthly?: Recurring[]; // monthly payments of about this amount, around this day
  sameDay?: Seen[]; // other spending that day
};

/**
 * What the sheet says that could explain a line: the same name before, the same amount, a monthly payment
 * it fits, and what else happened that day. Facts only; the AI turns them into a guess.
 */
export function cluesFor(
  data: Snapshot,
  line: {
    id?: string;
    date: string;
    amount: number;
    description: string;
    merchant?: string;
  },
  today: string,
): Clues {
  const others = data.transactions.filter(
    (t) => t.status === "active" && t.id !== line.id,
  );
  const names = [line.description, line.merchant ?? ""]
    .map(keyOf)
    .filter((k) => k.length >= 3);
  const sameName = others
    .filter((t) =>
      names.some((k) => keyOf(labelOf(t)) === k || keyOf(t.description) === k),
    )
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 4)
    .map(seen);
  const yearAgo = addDays(today, -366);
  const sameAmount = others
    .filter(
      (t) =>
        t.date >= yearAgo &&
        Math.abs(t.amount - line.amount) <= Math.max(1, line.amount * 0.01) &&
        !sameName.some((s) => s.id === t.id),
    )
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 4)
    .map(seen);
  const day = Number(line.date.slice(8, 10));
  const monthly = recurringPayments(data, today)
    .filter(
      (r) =>
        Math.abs(r.amount - line.amount) <= Math.max(20, r.amount * 0.1) &&
        Math.abs(r.day - day) <= 4,
    )
    .slice(0, 3);
  const sameDay = others
    .filter((t) => t.date === line.date && t.type === "expense")
    .slice(0, 5)
    .map(seen);
  const clues: Clues = {};
  if (sameName.length) clues.sameName = sameName;
  if (sameAmount.length) clues.sameAmount = sameAmount;
  if (monthly.length) clues.monthly = monthly;
  if (sameDay.length) clues.sameDay = sameDay;
  return clues;
}
