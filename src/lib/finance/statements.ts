// Statement import. The AI reads the PDF into lines; code then sorts each line, and the AI (or the
// user, in "ask" mode) decides only the uncertain matches. Code finds every possible match, so none
// is missed, and keeps the guarantees: an import never deletes rows and a note matches at most one line.
//
// For each statement line, in order:
//   1. certain duplicates, no AI:
//        same reference as a row already imported, or same date + amount + account from a statement → skip
//        same date + amount + account as a note/slip → link it (the statement confirms the note)
//   2. possible matches: notes/slips not yet confirmed, same direction, within ±7 days and a close amount
//      (any account) → "match": the AI decides same / different / unsure (see Session.decideMatches)
//   3. a saved rule matches the description → add with the rule's category
//   4. a person from the People tab (by statement name): named as the user calls them; the user's own
//      name → Transfer; a person with a usual category → add with it
//   5. the AI was sure of the category → add
//   6. otherwise → To review, with the AI's question
// After the lines: notes for this account in the statement's dates that no line touched are reported.
import { daysBetween } from "@/lib/finance/dates";
import { TRANSFER, type Categories } from "@/lib/finance/categories";
import type { Rule, Snapshot, Transaction, TxType } from "@/lib/finance/model";
import { findMatchingRule } from "@/lib/finance/notes";
import { People, personQuestion } from "@/lib/finance/people";

/** Possible matches: up to this many days apart (cards can post a few days late). */
export const CANDIDATE_DAYS = 7;
const MAX_CANDIDATES = 3;
/** Subcategory of Transfer for money between the user's own accounts. */
const OWN_ACCOUNTS = "Own accounts";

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

export type Categorized =
  | { action: "add"; line: StatementLine; category: string; subcategory: string; merchant: string; type: TxType; by: "rule" | "person" | "ai" }
  | { action: "review"; line: StatementLine; question: string };

export type PlannedLine =
  | { action: "skip"; line: StatementLine; existing: Transaction }
  | { action: "link"; line: StatementLine; existing: Transaction }
  | { action: "match"; line: StatementLine; candidates: Transaction[]; otherwise: Categorized }
  | Categorized;

const sameAmount = (a: number, b: number) => Math.abs(a - b) < 0.005;
export const sameAccount = (a: string, b: string) => normAccount(a) === normAccount(b);
const normAccount = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/** Sorts each line of one statement for one account. Pure: changes nothing. */
export function planImport(data: Snapshot, account: string, lines: StatementLine[], categories: Categories): PlannedLine[] {
  const active = data.transactions.filter((t) => t.status === "active");
  const used = new Set<string>(); // rows taken by a certain match
  const unconfirmed = (t: Transaction) => t.source !== "statement" && !t.statementRef;

  return lines.map((line): PlannedLine => {
    const free = (t: Transaction) => !used.has(t.id) && t.type === line.type;

    // 1. Certain duplicates.
    const ref = line.ref.trim();
    const sameRef = ref ? active.find((t) => free(t) && t.statementRef === ref && sameAmount(t.amount, line.amount)) : undefined;
    const exact =
      sameRef ??
      active.find((t) => free(t) && sameAmount(t.amount, line.amount) && t.date === line.date && sameAccount(t.account, account));
    if (exact) {
      used.add(exact.id);
      return unconfirmed(exact) ? { action: "link", line, existing: exact } : { action: "skip", line, existing: exact };
    }

    // 2. Possible matches, best first: same account, closest amount, closest date.
    const days = (t: Transaction) => Math.abs(daysBetween(t.date, line.date));
    const candidates = active
      .filter(
        (t) =>
          free(t) &&
          unconfirmed(t) &&
          days(t) <= CANDIDATE_DAYS &&
          Math.abs(t.amount - line.amount) <= closeAmount(line.amount),
      )
      .sort(
        (a, b) =>
          Number(!sameAccount(a.account, account)) - Number(!sameAccount(b.account, account)) ||
          Math.abs(a.amount - line.amount) - Math.abs(b.amount - line.amount) ||
          days(a) - days(b),
      )
      .slice(0, MAX_CANDIDATES);
    const otherwise = categorize(data, line, categories);
    if (candidates.length) return { action: "match", line, candidates, otherwise };
    return otherwise;
  });
}

/** Rules first (the user confirmed them), then the AI's category when sure, else ask the user. */
export function categorize(data: Snapshot, line: StatementLine, categories: Categories): Categorized {
  const rule: Rule | undefined =
    findMatchingRule(line.description, data.rules) ??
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
  const person = new People(data.people ?? []).onLine(line.description, line.merchant);
  const merchant = person?.name ?? line.merchant;
  if (person?.who === "me") {
    return { action: "add", line, category: TRANSFER, subcategory: categories.findSub(TRANSFER, OWN_ACCOUNTS) ?? "", merchant, type: line.type, by: "person" };
  }
  const usual = person?.category ? categories.find(person.category) : undefined;
  if (usual && categories.fits(line.type, usual) && !categories.isHidden(usual)) {
    return { action: "add", line, category: usual, subcategory: categories.findSub(usual, person!.subcategory) ?? "", merchant, type: line.type, by: "person" };
  }
  // Money coming in must use an income or transfer category (refunds are asked about).
  const sure = line.category ? categories.find(line.category) : undefined;
  if (sure && categories.fits(line.type, sure)) {
    return {
      action: "add",
      line,
      category: sure,
      subcategory: categories.findSub(sure, line.subcategory) ?? "",
      merchant,
      type: line.type,
      by: "ai",
    };
  }
  const question = line.question.trim() || (person ? personQuestion(person, line.type) : "What was this?");
  return { action: "review", line, question: person && !question.includes(person.name) ? `${person.name}: ${question}` : question };
}

/** How far apart two amounts may be and still be a possible match (typos, tips, fees, exchange rates). */
export function closeAmount(amount: number): number {
  return Math.max(20, amount * 0.3);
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
    plan.flatMap((p) => ("existing" in p ? [p.existing.id] : p.action === "match" ? p.candidates.map((c) => c.id) : [])),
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
