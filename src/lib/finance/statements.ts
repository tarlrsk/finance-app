// Statement import, in code (not AI): the AI only reads the PDF into lines; this decides what is
// new, what is already in the sheet, which notes it confirms, and what the user must look at.
//
// For each statement line, in order:
//   1. same date + amount + account already in the sheet:
//        from a statement → skip;  a note or slip → link it (it is the same payment)
//   2. a note/slip with the same amount and account within ±2 days → link it
//   3. a note/slip with the same amount within ±2 days but another account → To review ("same one?")
//   3b. a note/slip with a close amount (within ฿20 or 10%) within ±2 days → To review ("same one?")
//   4. a saved rule matches the description → add with the rule's category
//   5. the AI was sure of the category → add
//   6. otherwise → To review, with the AI's question
// After the lines: notes for this account in the statement's dates that no line matched are reported
// (wrong account, cancelled, or paid another way), so the user can fix them.
import { daysBetween } from "@/lib/finance/dates";
import type { Categories } from "@/lib/finance/categories";
import type { Rule, Snapshot, Transaction, TxType } from "@/lib/finance/model";
import { findMatchingRule } from "@/lib/finance/notes";

export const MATCH_DAYS = 2;

export type StatementLine = {
  date: string;
  amount: number;
  type: TxType;
  description: string; // as printed on the statement
  ref: string; // reference number on the statement, or ''
  category: string | null; // the AI's category when it is sure, else null
  subcategory: string; // '' when none
  merchant: string; // clean merchant name, or ''
  question: string; // what to ask the user when category is null
};

export type PlannedLine =
  | { action: "skip"; line: StatementLine; existing: Transaction }
  | { action: "link"; line: StatementLine; existing: Transaction }
  | {
      action: "add";
      line: StatementLine;
      category: string;
      subcategory: string;
      merchant: string;
      type: TxType;
      by: "rule" | "ai";
    }
  | { action: "review"; line: StatementLine; question: string; possibleMatch?: Transaction };

const sameAmount = (a: number, b: number) => Math.abs(a - b) < 0.005;
export const sameAccount = (a: string, b: string) => normAccount(a) === normAccount(b);
const normAccount = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/** Decides what to do with each line of one statement for one account. Pure: changes nothing. */
export function planImport(data: Snapshot, account: string, lines: StatementLine[], categories: Categories): PlannedLine[] {
  const candidates = data.transactions.filter((t) => t.status === "active");
  const used = new Set<string>(); // each existing row matches at most one line
  const free = (t: Transaction) => !used.has(t.id);
  const unconfirmed = (t: Transaction) => t.source !== "statement" && !t.statementRef;

  return lines.map((line): PlannedLine => {
    const like = (t: Transaction) => free(t) && t.type === line.type && sameAmount(t.amount, line.amount);

    // 1. Same date + amount + account.
    const exact = candidates.find((t) => like(t) && t.date === line.date && sameAccount(t.account, account));
    if (exact) {
      used.add(exact.id);
      return unconfirmed(exact) ? { action: "link", line, existing: exact } : { action: "skip", line, existing: exact };
    }

    // 2. A note or slip for the same account, a day or two apart (closest first).
    const near = (t: Transaction) => like(t) && unconfirmed(t) && Math.abs(daysBetween(t.date, line.date)) <= MATCH_DAYS;
    const byCloseness = (a: Transaction, b: Transaction) =>
      Math.abs(daysBetween(a.date, line.date)) - Math.abs(daysBetween(b.date, line.date));
    const note = candidates.filter((t) => near(t) && sameAccount(t.account, account)).sort(byCloseness)[0];
    if (note) {
      used.add(note.id);
      return { action: "link", line, existing: note };
    }

    // 3. Looks like a note logged under another account: ask, don't guess.
    const other = candidates.filter(near).sort(byCloseness)[0];
    if (other) {
      used.add(other.id);
      const label = other.merchant || other.note || other.category;
      return {
        action: "review",
        line,
        possibleMatch: other,
        question: `Same as your note "${label}" ฿${other.amount} on ${other.date} (${other.account})?`,
      };
    }

    // 3b. Close amount (typo, service charge, tip): ask instead of counting it twice.
    const close = candidates
      .filter(
        (t) =>
          free(t) &&
          unconfirmed(t) &&
          t.type === line.type &&
          Math.abs(daysBetween(t.date, line.date)) <= MATCH_DAYS &&
          Math.abs(t.amount - line.amount) <= closeAmount(line.amount),
      )
      .sort(
        (a, b) =>
          Number(!sameAccount(a.account, account)) - Number(!sameAccount(b.account, account)) ||
          Math.abs(a.amount - line.amount) - Math.abs(b.amount - line.amount) ||
          byCloseness(a, b),
      )[0];
    if (close) {
      used.add(close.id);
      const label = close.merchant || close.note || close.category;
      return {
        action: "review",
        line,
        possibleMatch: close,
        question: `Same as your note "${label}" ฿${close.amount} on ${close.date} (${close.account})? The statement says ฿${line.amount}.`,
      };
    }

    // 4. Saved rules come first: the user confirmed them.
    const rule: Rule | undefined = findMatchingRule(line.description, data.rules) ??
      (line.merchant ? findMatchingRule(line.merchant, data.rules) : undefined);
    if (rule && rule.type === line.type && categories.fits(line.type, rule.category)) {
      const category = categories.find(rule.category)!;
      return {
        action: "add",
        line,
        category,
        subcategory: categories.findSub(category, rule.subcategory) ?? "",
        merchant: rule.merchant || line.merchant,
        type: line.type,
        by: "rule",
      };
    }

    // 5. The AI was sure. Money coming in must use an income or transfer category (refunds are asked about).
    const sure = line.category ? categories.find(line.category) : undefined;
    if (sure && categories.fits(line.type, sure)) {
      return {
        action: "add",
        line,
        category: sure,
        subcategory: categories.findSub(sure, line.subcategory) ?? "",
        merchant: line.merchant,
        type: line.type,
        by: "ai",
      };
    }

    // 6. Ask the user.
    return { action: "review", line, question: line.question.trim() || "What was this?" };
  });
}

/** How far apart two amounts may be and still be asked about as the same payment. */
export function closeAmount(amount: number): number {
  return Math.max(20, amount * 0.1);
}

/**
 * Notes and slips for this account, dated within the statement's first and last line, that no line
 * matched and that aren't confirmed by an earlier statement: maybe the wrong account, cancelled, or paid
 * another way.
 */
export function unmatchedNotes(data: Snapshot, account: string, plan: PlannedLine[]): Transaction[] {
  if (!plan.length) return [];
  const dates = plan.map((p) => p.line.date).sort();
  const [from, to] = [dates[0], dates[dates.length - 1]];
  const touched = new Set(
    plan.flatMap((p) => ("existing" in p ? [p.existing.id] : "possibleMatch" in p && p.possibleMatch ? [p.possibleMatch.id] : [])),
  );
  return data.transactions.filter(
    (t) =>
      t.status === "active" &&
      t.source !== "statement" &&
      !t.statementRef &&
      sameAccount(t.account, account) &&
      t.date >= from &&
      t.date <= to &&
      !touched.has(t.id),
  );
}

/** The months (YYYY-MM) a statement's lines fall in, oldest first. */
export function monthsOf(lines: StatementLine[]): string[] {
  return [...new Set(lines.map((l) => l.date.slice(0, 7)))].sort();
}
