// Debts and how to pay them off, worked out by code so advice never guesses at interest. The debts come from
// the Commitments tab: debts with what is still owed, and installments (owed = payments left × amount).
// Each is charged one of three ways (from the user's contract, never from rules the code assumes):
// - "reducing" (ลดต้นลดดอก): interest on what is still owed: credit cards, house, personal loans. The default.
// - "flat": hire purchase (car, motorbike): the interest is fixed for the whole contract and already inside the
//   installments, so what is left is payments left × installment, and paying extra early only helps through the
//   contract's payoff discount (unknown here): it never gets extra money in the plan.
// - "none": 0% installments, family: finishes on schedule.
// The plan is "highest interest first" (avalanche): every debt gets its usual payment, and any extra money,
// plus the payment of each debt once it is paid off, goes to the "reducing" debt with the highest rate, then
// to interest-free ones. That costs the least interest. Amounts are monthly; yearly payments spread over 12.
import {
  activeIn,
  monthlyOf,
  nextMonth,
  paymentsLeft,
  type InterestType,
} from "@/lib/finance/commitments";
import type { Snapshot } from "@/lib/finance/model";

export type Debt = {
  name: string;
  owed: number;
  rate?: number; // % a year (flat: the flat rate); undefined = not known yet
  type: InterestType;
  payment: number; // per month
};

export type DebtResult = {
  name: string;
  rate?: number;
  type: InterestType;
  owed: number;
  payment: number;
  paidOff: string | null; // YYYY-MM of the last payment; null = not within 50 years at this pace
  months: number | null;
  interest: number; // interest still to pay ("reducing" only: a flat one's is inside its installments)
  stuck: boolean; // the payment doesn't cover the interest: it never goes down
};

export type DebtPlan = {
  debts: DebtResult[]; // the order extra money goes in; flat ones last
  debtFree: string | null; // the month the last one is paid off
  months: number | null;
  interest: number;
};

const MAX_MONTHS = 600;

/** How a commitment is charged: what the user said, else 0% → none, else interest on what is owed. */
export const interestTypeOf = (c: {
  interestType?: InterestType;
  interestRate?: number;
}): InterestType =>
  c.interestType ?? (c.interestRate === 0 ? "none" : "reducing");

export function debtsOf(data: Snapshot, today: string): Debt[] {
  const month = today.slice(0, 7);
  const out: Debt[] = [];
  for (const c of data.commitments ?? []) {
    if (!activeIn(c, month)) continue;
    if (c.kind !== "debt" && c.kind !== "installment" && !c.owedTotal) continue;
    const type = interestTypeOf(c);
    const left = paymentsLeft(c, today);
    // A flat or interest-free one with a known end: what is left is the installments still to pay.
    const owed =
      left && type !== "reducing"
        ? c.amount * left
        : c.owedTotal > 0
          ? c.owedTotal
          : c.kind === "installment" && left
            ? c.amount * left
            : 0;
    if (owed <= 0) continue;
    out.push({
      name: c.name,
      owed,
      rate: type === "none" ? 0 : c.interestRate,
      type,
      payment: monthlyOf(c),
    });
  }
  return out;
}

/** Where extra money goes first: "reducing" by rate (unknown rates after known), then interest-free, then flat. */
const rank = (d: Debt) =>
  d.type === "reducing"
    ? d.rate === undefined
      ? 1
      : 0
    : d.type === "none"
      ? 2
      : 3;
const byOrder = (a: Debt, b: Debt) =>
  rank(a) - rank(b) || (b.rate ?? 0) - (a.rate ?? 0) || a.owed - b.owed;

/**
 * Month by month: interest is added ("reducing" only), each debt gets its own payment, then the extra (and the
 * payments of debts already paid off, when `rollover`) goes down the order, never to a flat one. A "reducing"
 * debt with an unknown rate is counted without interest.
 */
export function planDebts(
  debts: Debt[],
  today: string,
  extra = 0,
  rollover = true,
): DebtPlan {
  const order = [...debts].sort(byOrder);
  const rateOf = (d: Debt) => (d.type === "reducing" ? (d.rate ?? 0) : 0);
  const bal = order.map((d) => d.owed);
  const interest = order.map(() => 0);
  const done: (number | null)[] = order.map(() => null);
  const stuck = order.map(
    (d, i) => d.payment > 0 && d.payment <= (bal[i] * rateOf(d)) / 1200,
  );
  for (let m = 0; m < MAX_MONTHS && bal.some((b) => b > 0.005); m++) {
    let pool = extra;
    order.forEach((d, i) => {
      if (bal[i] <= 0.005) {
        if (rollover) pool += d.payment;
        return;
      }
      const add = (bal[i] * rateOf(d)) / 1200;
      bal[i] += add;
      interest[i] += add;
      const pay = Math.min(d.payment, bal[i]);
      bal[i] -= pay;
      if (rollover) pool += d.payment - pay;
    });
    for (let i = 0; i < order.length && pool > 0.005; i++) {
      if (bal[i] <= 0.005 || order[i].type === "flat") continue;
      const pay = Math.min(pool, bal[i]);
      bal[i] -= pay;
      pool -= pay;
    }
    order.forEach((_, i) => {
      if (done[i] === null && bal[i] <= 0.005) done[i] = m + 1;
    });
  }
  const month = today.slice(0, 7);
  const results = order.map((d, i) => ({
    name: d.name,
    rate: d.rate,
    type: d.type,
    owed: Math.round(d.owed),
    payment: Math.round(d.payment),
    months: done[i],
    paidOff: done[i] === null ? null : nextMonth(month, done[i]! - 1),
    interest: Math.round(interest[i]),
    stuck: stuck[i] && done[i] === null,
  }));
  const all = done.every((x) => x !== null);
  const months = all ? Math.max(0, ...(done as number[])) : null;
  return {
    debts: results,
    months,
    debtFree: months ? nextMonth(month, months - 1) : null,
    interest: results.reduce((s, r) => s + r.interest, 0),
  };
}

const baht = (n: number) => `฿${Math.round(n).toLocaleString("en-US")}`;

const how = (d: DebtResult) =>
  d.type === "none"
    ? "no interest"
    : d.type === "flat"
      ? `flat rate${d.rate !== undefined ? ` ${d.rate}%` : ""} (hire purchase: interest already in the installments)`
      : d.rate === undefined
        ? "interest on what is owed, rate not known"
        : `${d.rate}% a year on what is owed`;

/** For the AI's context: each debt at today's payments, in the order to pay extra into. */
export function describeDebts(data: Snapshot, today: string): string {
  const debts = debtsOf(data, today);
  if (!debts.length) return "";
  const plan = planDebts(debts, today, 0, false);
  const lines = plan.debts.map(
    (d) =>
      `- ${d.name}: ${d.type === "reducing" ? "owed" : "left to pay"} ${baht(d.owed)}, ${how(d)}, ${baht(d.payment)}/month` +
      (d.stuck
        ? " → the payment doesn't cover the interest: it never goes down"
        : d.months === null
          ? " → not paid off within 50 years at this pace"
          : ` → paid off ${d.paidOff} (${d.months} months)` +
            (d.type === "reducing"
              ? `, ${baht(d.interest)} interest still to pay`
              : "")),
  );
  const unknown = plan.debts.filter(
    (d) => d.type === "reducing" && d.rate === undefined,
  ).length;
  const flat = plan.debts.some((d) => d.type === "flat");
  return [
    "Debts at today's payments (worked out by code from the user's numbers; extra money goes to the first one: highest interest first):",
    ...lines,
    ...(unknown
      ? [
          `${unknown} debt${unknown > 1 ? "s have" : " has"} no interest rate yet: counted as 0%, so the order and the interest may be off.`,
        ]
      : []),
    ...(flat
      ? [
          "Flat-rate (hire purchase) debts never get extra money here: paying one off early saves only what the contract's payoff discount gives; the lender says the payoff amount.",
        ]
      : []),
  ].join("\n");
}
