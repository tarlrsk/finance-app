// Credit card cycles: what each card has charged since its last closing day, and what is still to pay of
// the bill before. Added up by code from the sheet; a purchase still counts as spending on the day it was
// made, so paying the bill (a Transfer) never counts it twice.
//
// Closing day 21: "this cycle" on 26 Dec is 22 Dec – 21 Jan. Due day 5: that bill is due on 5 Feb.
// Day 31 is the last day of every month, also the short ones.
import { Accounts, type AccountRow } from "@/lib/finance/accounts";
import { Categories } from "@/lib/finance/categories";
import { addDays, daysBetween } from "@/lib/finance/dates";
import type { Snapshot, Transaction } from "@/lib/finance/model";
import { addMonths, dayIn } from "@/lib/finance/periods";

export type CycleDates = { from: string; to: string; due: string }; // due '' when the due day isn't known

export type CardCycle = {
  name: string;
  statementDay: number; // 0: not set, so there is no cycle to show
  dueDay: number; // 0: not set
  now: (CycleDates & { charged: number; daysLeft: number }) | null; // days until it closes, today included
  last: (CycleDates & { charged: number; paid: number; left: number }) | null; // null: nothing charged
};

const SAME_PAYMENT_DAYS = 5; // one payment seen on both the bank's and the card's statement

const round = (n: number) => Math.round(n * 100) / 100;

/** The cycle a date falls in: from the day after one closing day to the next. */
export function cycleContaining(
  date: string,
  statementDay: number,
  dueDay: number,
): CycleDates {
  const month = date.slice(0, 7);
  const closing =
    date <= dayIn(month, statementDay) ? month : addMonths(month, 1);
  const to = dayIn(closing, statementDay);
  let due = "";
  if (dueDay) {
    due = dayIn(closing, dueDay);
    if (due <= to) due = dayIn(addMonths(closing, 1), dueDay);
  }
  return {
    from: addDays(dayIn(addMonths(closing, -1), statementDay), 1),
    to,
    due,
  };
}

export function cardCycles(data: Snapshot, today: string): CardCycle[] {
  const cards = data.accounts.filter((a) => a.type === "card" && !a.closed);
  if (!cards.length) return [];
  const accounts = new Accounts(data.accounts);
  // Which account a text names; the same few texts come back on most rows.
  const known = new Map<string, string | undefined>();
  const accountOf = (text: string) => {
    if (!text.trim()) return undefined;
    if (!known.has(text)) known.set(text, accounts.find(text)?.name);
    return known.get(text);
  };
  const cats = new Categories(data.categories);
  const active = data.transactions.filter((t) => t.status !== "void");
  const isTransfer = (t: Transaction) =>
    t.category === "Transfer" || cats.kindOf(t.category) === "transfer";

  return cards.map((card): CardCycle => {
    const base = {
      name: card.name,
      statementDay: card.statementDay,
      dueDay: card.dueDay ?? 0,
    };
    if (!card.statementDay) return { ...base, now: null, last: null };

    const onCard = active.filter((t) => accountOf(t.account) === card.name);
    // Purchases, less refunds and cashback. Transfers are payments, not charges.
    const charged = (c: CycleDates) =>
      round(
        onCard
          .filter((t) => !isTransfer(t) && t.date >= c.from && t.date <= c.to)
          .reduce((s, t) => s + (t.type === "income" ? -t.amount : t.amount), 0),
      );

    const now = cycleContaining(today, base.statementDay, base.dueDay);
    const last = cycleContaining(
      addDays(now.from, -1),
      base.statementDay,
      base.dueDay,
    );
    const bill = charged(last);
    const paid = round(
      paymentsTo(card, active.filter(isTransfer), accountOf)
        .filter((t) => t.date > last.to && t.date <= today)
        .reduce((s, t) => s + t.amount, 0),
    );
    const left = bill - paid;
    return {
      ...base,
      now: {
        ...now,
        charged: charged(now),
        daysLeft: daysBetween(today, now.to) + 1,
      },
      last:
        bill > 0
          ? // Under a baht left is rounding, not a debt.
            { ...last, charged: bill, paid, left: left < 1 ? 0 : round(left) }
          : null,
    };
  });
}

/**
 * Payments of this card's bill: money in on the card, or money out of another account to the card's name.
 * The same payment on both sides (two statements imported) counts once.
 */
function paymentsTo(
  card: AccountRow,
  transfers: Transaction[],
  accountOf: (text: string) => string | undefined,
): Transaction[] {
  const isCard = (text: string) => accountOf(text) === card.name;
  const received = transfers.filter(
    (t) => t.type === "income" && isCard(t.account),
  );
  const unmatched = [...received];
  const sentOnly = transfers.filter((t) => {
    if (t.type !== "expense" || isCard(t.account)) return false;
    if (![t.merchant, t.note, t.description].some(isCard)) return false;
    const same = unmatched.findIndex(
      (r) =>
        Math.abs(r.amount - t.amount) < 0.01 &&
        Math.abs(daysBetween(r.date, t.date)) <= SAME_PAYMENT_DAYS,
    );
    if (same === -1) return true;
    unmatched.splice(same, 1);
    return false;
  });
  return [...received, ...sentOnly];
}

/** The cards' cycles for the AI's context, so it never works out dates or sums itself ('' = no cards). */
export function describeCardCycles(data: Snapshot, today: string): string {
  const cycles = cardCycles(data, today);
  if (!cycles.length) return "";
  const b = (n: number) => `฿${n.toLocaleString("en-US")}`;
  return `Credit card cycles (worked out by code from what is in the sheet; the bank's bill can differ):\n${cycles
    .map((c) => {
      if (!c.now) return `- ${c.name}: closing day not set, so no cycle.`;
      const due = (d: string) => (d ? `due ${d}` : "due day not set");
      const bits = [
        `this cycle ${c.now.from} to ${c.now.to}: ${b(c.now.charged)} so far, ${due(c.now.due)}`,
        c.last
          ? `last bill ${c.last.from} to ${c.last.to}: ${b(c.last.charged)}, ${
              c.last.left
                ? `${c.last.paid ? `${b(c.last.paid)} paid, ` : ""}${b(c.last.left)} with no payment in the sheet, ${due(c.last.due)}`
                : "paid"
            }`
          : "last bill: nothing charged in the sheet",
      ];
      return `- ${c.name}: ${bits.join("; ")}.`;
    })
    .join("\n")}`;
}
