// What the user has to pay regularly (Commitments tab): bills, subscriptions, installments, insurance, debts
// they are paying back, savings they set aside. Advice and budgets start from income minus these, so every
// number here is worked out by code: monthly totals (yearly ones spread over 12 months), what is due this
// month, what ends soon (money that comes free), and regular payments in the sheet not listed yet.
import { recurringPayments, type Recurring } from "@/lib/finance/habits";
import type { Snapshot } from "@/lib/finance/model";

export const COMMITMENT_KINDS = [
  "bill",
  "subscription",
  "membership",
  "installment",
  "insurance",
  "debt",
  "saving",
  "other",
] as const;
export type CommitmentKind = (typeof COMMITMENT_KINDS)[number];
export const COMMITMENT_EVERY = ["month", "year"] as const;
/** How a debt is charged: on what is still owed (cards, house, loans), flat (hire purchase), or not at all. */
export const INTEREST_TYPES = ["reducing", "flat", "none"] as const;
export type InterestType = (typeof INTEREST_TYPES)[number];
export type CommitmentEvery = (typeof COMMITMENT_EVERY)[number];

export type Commitment = {
  name: string; // unique (case ignored)
  kind: CommitmentKind;
  amount: number; // per payment; a debt without a plan can be 0
  every: CommitmentEvery;
  dueDay: number; // 1-31, 0 = unknown
  dueMonth: number; // yearly ones: 1-12, 0 = unknown
  account: string; // '' = not said
  lastPayment: string; // YYYY-MM of the last payment (installments, plans with an end), '' = ongoing
  owedTotal: number; // debts: still owed in total, 0 = n/a
  interestRate?: number; // debts: % a year (0 = no interest, e.g. a 0% installment); undefined = not known
  interestType?: InterestType; // undefined = not said (0% → none, else reducing)
  status: "active" | "ended";
  note: string;
  updatedAt: string;
  row?: number;
};

const monthIndex = (m: string) =>
  Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
const monthOf = (i: number) =>
  `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
export const nextMonth = (m: string, n = 1) => monthOf(monthIndex(m) + n);
const round = (n: number) => Math.round(n);
const baht = (n: number) => `฿${round(n).toLocaleString("en-US")}`;
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
export const monthName = (m: string) =>
  `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

/**
 * The month of the last payment when `left` payments remain. This month counts when its payment is still to
 * come (due day not passed yet, or unknown).
 */
export function lastPaymentFrom(
  left: number,
  dueDay: number,
  today: string,
): string {
  const paidThisMonth = dueDay > 0 && Number(today.slice(8, 10)) > dueDay;
  return nextMonth(today.slice(0, 7), (paidThisMonth ? 1 : 0) + left - 1);
}

/** Payments still to make (for one with a last payment), counted the same way. */
export function paymentsLeft(c: Commitment, today: string): number | undefined {
  if (!c.lastPayment) return undefined;
  const paidThisMonth = c.dueDay > 0 && Number(today.slice(8, 10)) > c.dueDay;
  const first = monthIndex(today.slice(0, 7)) + (paidThisMonth ? 1 : 0);
  return Math.max(0, monthIndex(c.lastPayment) - first + 1);
}

/** Still being paid in this month (YYYY-MM). */
export const activeIn = (c: Commitment, month: string) =>
  c.status === "active" && (!c.lastPayment || c.lastPayment >= month);

/** What it costs per month: yearly ones spread over 12 months. */
export const monthlyOf = (c: Commitment) =>
  c.every === "year" ? c.amount / 12 : c.amount;

/** Due in this month: every monthly one, and yearly ones due this month. */
const dueIn = (c: Commitment, month: string) =>
  activeIn(c, month) &&
  c.amount > 0 &&
  (c.every === "month" || c.dueMonth === Number(month.slice(5, 7)));

/** A name without spaces, digits and signs, to compare how it is written in different places. */
export const nameKey = (s: string) =>
  s
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\d\s.,*#:/\\_-]+/g, "");

/** A regular payment from the sheet that is (probably) already listed: same name, or same amount and day. */
function listed(r: Recurring, items: Commitment[]): boolean {
  return items.some(
    (c) =>
      (nameKey(c.name) &&
        (nameKey(r.label).includes(nameKey(c.name)) ||
          nameKey(c.name).includes(nameKey(r.label)))) ||
      (Math.abs(c.amount - r.amount) <= Math.max(20, r.amount * 0.1) &&
        (!c.dueDay || Math.abs(c.dueDay - r.day) <= 5)),
  );
}

export type CommitmentSummary = {
  month: string;
  monthly: number; // all active ones, per month
  byKind: { kind: CommitmentKind; amount: number }[];
  dueThisMonth: { name: string; amount: number; day: number }[];
  ending: { name: string; amount: number; lastPayment: string; left: number }[]; // within 3 months
  owed: { name: string; total: number }[];
  notListed: Recurring[]; // regular payments in the sheet that aren't commitments yet
};

export function summarize(data: Snapshot, today: string): CommitmentSummary {
  const month = today.slice(0, 7);
  const items = (data.commitments ?? []).filter((c) => activeIn(c, month));
  const kinds = new Map<CommitmentKind, number>();
  for (const c of items)
    kinds.set(c.kind, (kinds.get(c.kind) ?? 0) + monthlyOf(c));
  return {
    month,
    monthly: items.reduce((s, c) => s + monthlyOf(c), 0),
    byKind: [...kinds]
      .map(([kind, amount]) => ({ kind, amount }))
      .sort((a, b) => b.amount - a.amount),
    dueThisMonth: items
      .filter((c) => dueIn(c, month))
      .map((c) => ({ name: c.name, amount: c.amount, day: c.dueDay }))
      .sort((a, b) => (a.day || 99) - (b.day || 99)),
    ending: items
      .filter(
        (c) =>
          c.lastPayment && monthIndex(c.lastPayment) - monthIndex(month) <= 2,
      )
      .map((c) => ({
        name: c.name,
        amount: monthlyOf(c),
        lastPayment: c.lastPayment,
        left: paymentsLeft(c, today) ?? 0,
      })),
    owed: items
      .filter((c) => c.owedTotal > 0)
      .map((c) => ({ name: c.name, total: c.owedTotal })),
    notListed: recurringPayments(data, today)
      .filter((r) => !listed(r, data.commitments ?? []))
      .slice(0, 8),
  };
}

/** For the AI's context: the list with what code worked out. */
export function describeCommitments(
  data: Snapshot,
  today: string,
  income?: number,
): string {
  const all = data.commitments ?? [];
  const s = summarize(data, today);
  const lines: string[] = [];
  if (!all.length) lines.push("Commitments: none saved yet.");
  else {
    lines.push(
      `Commitments (regular payments, worked out by code; yearly ones spread over 12 months):`,
    );
    for (const c of all) {
      const left = paymentsLeft(c, today);
      const when =
        c.every === "year"
          ? `yearly${c.dueMonth ? ` in ${MONTHS[c.dueMonth - 1]}` : ""}`
          : `monthly${c.dueDay ? ` on day ${c.dueDay}` : ""}`;
      lines.push(
        `- ${c.name} (${c.kind}${c.status === "ended" ? ", ended" : ""}): ${baht(c.amount)} ${when}` +
          (c.account ? `, ${c.account}` : "") +
          (c.lastPayment
            ? `, last payment ${monthName(c.lastPayment)}${left !== undefined ? ` (${left} left)` : ""}`
            : "") +
          (c.owedTotal ? `, still owed ${baht(c.owedTotal)}` : "") +
          (c.interestRate !== undefined
            ? `, interest ${c.interestRate}%${c.interestType === "flat" ? " flat" : " a year"}`
            : "") +
          (c.interestType
            ? ` (${c.interestType === "reducing" ? "on what is owed" : c.interestType === "flat" ? "flat rate, hire purchase" : "no interest"})`
            : "") +
          (c.note ? ` — ${c.note}` : ""),
      );
    }
    lines.push(
      `Total per month: ${baht(s.monthly)}` +
        (s.byKind.length
          ? ` (${s.byKind.map((k) => `${k.kind} ${baht(k.amount)}`).join(", ")})`
          : "") +
        (income
          ? `. Income (average of the last 3 months) ${baht(income)} → about ${baht(income - s.monthly)} left per month after commitments`
          : "") +
        ".",
    );
    if (s.dueThisMonth.length)
      lines.push(
        `Due this month: ${s.dueThisMonth.map((d) => `${d.name} ${baht(d.amount)}${d.day ? ` (day ${d.day})` : ""}`).join(", ")}.`,
      );
    for (const e of s.ending)
      lines.push(
        `Ending: ${e.name}, last payment ${monthName(e.lastPayment)} → ${baht(e.amount)}/month free from ${monthName(nextMonth(e.lastPayment))}.`,
      );
    if (s.owed.length)
      lines.push(
        `Debts still owed: ${s.owed.map((o) => `${o.name} ${baht(o.total)}`).join(", ")}.`,
      );
  }
  if (s.notListed.length)
    lines.push(
      `Regular payments in the sheet that aren't commitments yet: ${s.notListed.map((r) => `${r.label} ${baht(r.amount)} around day ${r.day} (${r.months} months)`).join("; ")}.`,
    );
  return lines.join("\n");
}
