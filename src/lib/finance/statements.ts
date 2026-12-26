// Statement import. The AI reads the PDF into lines; code then sorts each line, and the AI (or the
// user, in "ask" mode) decides only the uncertain matches. Code finds every possible match, so none
// is missed, and keeps the guarantees: an import never deletes rows and a note matches at most one line.
//
// For each statement line, in order:
//   1. certain duplicates, no AI (rows already in the sheet AND lines already waiting in To review):
//        same date + amount + account, and not printed differently (the bank's codes like X1111 differ
//        between two payments of the same amount on one day) → skip; a line waiting in To review → skip
//        same reference within a day (KBank repeats a biller's code every month, so not alone) → skip
//        same date + amount + account as a note/slip → link it (the statement confirms the note)
//      Lines that are surely the same row are paired first, then the rest by date and amount, so two
//      payments of ฿60 on one day are never swapped (one skipped, the other added twice).
//   2. possible matches: notes/slips not yet confirmed, same direction, within ±7 days and a close amount
//      (any account) → "match": the AI decides same / different / unsure (see Session.decideMatches)
//   3. a saved rule matches the description → add with the rule's category
//   4. a person from the People tab (by statement name): named as the user calls them; the user's own
//      name → Transfer; a person with a usual category → add with it
//   5. the shop is in the user's history (shops.ts) → add with its usual category and subcategory, so one
//      shop never lands in two places by chance; a shop that has been in several categories is added
//      under the usual one and listed as a guess (the bank line can't say what was bought)
//   6. the AI was sure of the category → add
//   7. otherwise → To review, with the AI's question
// After the lines: notes for this account in the statement's dates that no line touched are reported.
import type { AccountType } from "@/lib/finance/accounts";
import { daysBetween } from "@/lib/finance/dates";
import { TRANSFER, type Categories } from "@/lib/finance/categories";
import type {
  ImportRecord,
  ReviewItem,
  Rule,
  Snapshot,
  Transaction,
  TxType,
} from "@/lib/finance/model";
import { findMatchingRule } from "@/lib/finance/notes";
import { People, personQuestion } from "@/lib/finance/people";
import { shopHistory } from "@/lib/finance/shops";

/** Possible matches: up to this many days apart (cards can post a few days late). */
export const CANDIDATE_DAYS = 7;
const MAX_CANDIDATES = 3;
/** Subcategory of Transfer for money between the user's own accounts. */
const OWN_ACCOUNTS = "Own accounts";

/** The day a line was paid, as code read it on the statement itself (see printedDate). */
export type PrintedDate = {
  paid: string;
  both: boolean; // purchase and posting date are both printed, so `paid` is surely the purchase
};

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
  printed?: PrintedDate; // missing when code couldn't see the date on the statement (e.g. sent as pictures)
};

/**
 * The date to suggest for a note this line confirms, or null when it isn't sure: only a date code saw printed. On a
 * card (or an account of unknown kind) a single date may be the day the bank processed it, days after the
 * purchase, so there both dates must be printed.
 */
export function confirmedDate(
  line: Pick<StatementLine, "printed">,
  accountType: AccountType | undefined,
): string | null {
  if (!line.printed) return null;
  const oneIsEnough = ["bank", "wallet", "cash"].includes(accountType ?? "");
  return line.printed.both || oneIsEnough ? line.printed.paid : null;
}

export type Categorized =
  | {
      action: "add";
      line: StatementLine;
      category: string;
      subcategory: string;
      merchant: string;
      type: TxType;
      by: "rule" | "person" | "history" | "guess" | "ai";
      /** A guess: the other categories this shop has been in. */
      also?: string[];
    }
  | { action: "review"; line: StatementLine; question: string };

export type PlannedLine =
  | { action: "skip"; line: StatementLine; existing: Transaction }
  | { action: "inReview"; line: StatementLine; existing: ReviewItem } // already waiting in To review
  | { action: "link"; line: StatementLine; existing: Transaction }
  | {
      action: "match";
      line: StatementLine;
      candidates: Transaction[];
      otherwise: Categorized;
    }
  | Categorized;

const sameAmount = (a: number, b: number) => Math.abs(a - b) < 0.005;
export const sameAccount = (a: string, b: string) =>
  normAccount(a) === normAccount(b);
const normAccount = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/** The bank's codes on a line: masked account numbers and references ("X1111", "X2222"). */
const codesOf = (s: string) =>
  new Set(s.toUpperCase().match(/\bX[0-9A-Z]{4}\b/g) ?? []);

/** Whether two printed texts are the same payment: true / false, or null when it can't be told (no text). */
export function samePrinted(a: string, b: string): boolean | null {
  // Printed times differ: two payments (e.g. ฿60 parking at 08:01 and at 18:30, on either side of a part break).
  const time = (s: string) => s.match(/\b\d{1,2}:\d{2}\b/)?.[0];
  if (time(a) && time(b) && time(a) !== time(b)) return false;
  const ca = codesOf(a);
  const cb = codesOf(b);
  if (ca.size && cb.size) return [...ca].some((c) => cb.has(c));
  const words = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((w) => w.length >= 3),
    );
  const wa = words(a);
  const wb = words(b);
  if (!wa.size || !wb.size) return null;
  const shared = [...wa].filter((w) => wb.has(w)).length;
  return shared / Math.min(wa.size, wb.size) >= 0.5;
}

/** Printed so that they can't be one payment: other times, or other bank codes. */
export function printedApart(a: string, b: string): boolean {
  const time = (s: string) => s.match(/\b\d{1,2}:\d{2}\b/)?.[0];
  if (time(a) && time(b) && time(a) !== time(b)) return true;
  const ca = codesOf(a);
  const cb = codesOf(b);
  return ca.size > 0 && cb.size > 0 && ![...ca].some((c) => cb.has(c));
}

type Seen =
  { kind: "tx"; item: Transaction } | { kind: "review"; item: ReviewItem };

/** Sorts each line of one statement for one account. Pure: changes nothing. */
export function planImport(
  data: Snapshot,
  account: string,
  lines: StatementLine[],
  categories: Categories,
): PlannedLine[] {
  const active = data.transactions.filter((t) => t.status === "active");
  const used = new Set<string>(); // rows taken by a certain match
  const unconfirmed = (t: Transaction) =>
    t.source !== "statement" && !t.statementRef;

  // 1. Certain duplicates: rows in the sheet and lines already in To review (an import sent again).
  const seen: Seen[] = [
    ...active.map((t) => ({ kind: "tx" as const, item: t })),
    ...(data.reviews ?? []).map((r) => ({ kind: "review" as const, item: r })),
  ];
  const textOf = (s: Seen) =>
    s.kind === "tx"
      ? s.item.description || s.item.merchant
      : s.item.description;
  const fits = (s: Seen, line: StatementLine) =>
    !used.has(s.item.id) &&
    s.item.type === line.type &&
    sameAmount(s.item.amount, line.amount) &&
    sameAccount(s.item.account, account);
  const surely = (s: Seen, line: StatementLine) => {
    const ref = line.ref.trim();
    const refOf = s.kind === "tx" ? s.item.statementRef : s.item.ref;
    if (
      ref &&
      refOf === ref &&
      Math.abs(daysBetween(s.item.date, line.date)) <= 1 &&
      samePrinted(textOf(s), line.description) !== false // not at another printed time
    )
      return true;
    // A note this line confirmed before may have been given the purchase date, when the line is dated by posting.
    return (
      (s.item.date === line.date || s.item.date === line.printed?.paid) &&
      samePrinted(textOf(s), line.description) === true
    );
  };
  // Same date and amount but not surely the same. A note or a To review line: taken as the same (as before).
  // A row already imported from a statement, unless printed apart: not decided here; the AI (or the user, in
  // "ask" mode) decides it as a possible match, and an unsure one becomes a question in To review.
  const maybe = (s: Seen, line: StatementLine) =>
    s.item.date === line.date &&
    (s.kind === "tx" && !unconfirmed(s.item)
      ? !printedApart(textOf(s), line.description)
      : samePrinted(textOf(s), line.description) !== false);
  const found = new Map<number, Seen>();
  const unsure = new Set<number>();
  for (const test of [surely, maybe]) {
    lines.forEach((line, i) => {
      if (found.has(i)) return;
      const s = seen.find((x) => fits(x, line) && test(x, line));
      if (s) {
        used.add(s.item.id);
        found.set(i, s);
        if (test === maybe && s.kind === "tx" && !unconfirmed(s.item))
          unsure.add(i);
      }
    });
  }

  return lines.map((line, i): PlannedLine => {
    const free = (t: Transaction) => !used.has(t.id) && t.type === line.type;
    const dup = found.get(i);
    if (dup?.kind === "review")
      return { action: "inReview", line, existing: dup.item };
    if (dup && unsure.has(i))
      return {
        action: "match",
        line,
        candidates: [dup.item],
        otherwise: categorize(data, line, categories),
      };
    if (dup)
      return unconfirmed(dup.item)
        ? { action: "link", line, existing: dup.item }
        : { action: "skip", line, existing: dup.item };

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
          Number(!sameAccount(a.account, account)) -
            Number(!sameAccount(b.account, account)) ||
          Math.abs(a.amount - line.amount) - Math.abs(b.amount - line.amount) ||
          days(a) - days(b),
      )
      .slice(0, MAX_CANDIDATES);
    const otherwise = categorize(data, line, categories);
    if (candidates.length)
      return { action: "match", line, candidates, otherwise };
    return otherwise;
  });
}

/** Rules first (the user confirmed them), then the AI's category when sure, else ask the user. */
export function categorize(
  data: Snapshot,
  line: StatementLine,
  categories: Categories,
): Categorized {
  const rule: Rule | undefined =
    findMatchingRule(line.description, data.rules) ??
    (line.merchant ? findMatchingRule(line.merchant, data.rules) : undefined);
  if (
    rule &&
    rule.type === line.type &&
    categories.fits(line.type, rule.category)
  ) {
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
  const person = new People(data.people ?? []).onLine(
    line.description,
    line.merchant,
  );
  const merchant = person?.name ?? line.merchant;
  if (person?.who === "me") {
    return {
      action: "add",
      line,
      category: TRANSFER,
      subcategory: categories.findSub(TRANSFER, OWN_ACCOUNTS) ?? "",
      merchant,
      type: line.type,
      by: "person",
    };
  }
  const usual = person?.category ? categories.find(person.category) : undefined;
  if (
    usual &&
    categories.fits(line.type, usual) &&
    !categories.isHidden(usual)
  ) {
    return {
      action: "add",
      line,
      category: usual,
      subcategory: categories.findSub(usual, person!.subcategory) ?? "",
      merchant,
      type: line.type,
      by: "person",
    };
  }
  const shop = merchant
    ? shopHistory(data.transactions, merchant, line.type)
    : undefined;
  const usualHere = shop?.cats.find(
    (c) =>
      categories.fits(line.type, c.category) &&
      !categories.isHidden(c.category),
  );
  if (shop && usualHere) {
    const category = categories.find(usualHere.category)!;
    return {
      action: "add",
      line,
      category,
      subcategory: categories.findSub(category, usualHere.subcategory) ?? "",
      merchant: shop.name,
      type: line.type,
      by: shop.mixed ? "guess" : "history",
      ...(shop.mixed
        ? {
            also: shop.cats
              .filter((c) => c !== usualHere)
              .map((c) => c.category),
          }
        : {}),
    };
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
  const question =
    line.question.trim() ||
    (person ? personQuestion(person, line.type) : "What was this?");
  return {
    action: "review",
    line,
    question:
      person && !question.includes(person.name)
        ? `${person.name}: ${question}`
        : question,
  };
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
export function unmatchedNotes(
  data: Snapshot,
  account: string,
  plan: PlannedLine[],
): Transaction[] {
  if (!plan.length) return [];
  const dates = plan.map((p) => p.line.date).sort();
  const [from, to] = [dates[0], dates[dates.length - 1]];
  const touched = new Set(
    plan.flatMap((p) =>
      "existing" in p
        ? [p.existing.id]
        : p.action === "match"
          ? p.candidates.map((c) => c.id)
          : [],
    ),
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

/** Lines of this file saved at or after `since` (sheet time), or null when none of it was. */
export function linesSavedSince(
  imports: ImportRecord[],
  fileHash: string,
  since: string,
): number | null {
  const rows = imports.filter(
    (r) => r.fileHash === fileHash && r.importedAt >= since,
  );
  return rows.length
    ? rows.reduce((n, r) => n + r.rowsAdded + r.rowsSkipped, 0)
    : null;
}

/** The months (YYYY-MM) a statement's lines fall in, oldest first. */
export function monthsOf(lines: StatementLine[]): string[] {
  return [...new Set(lines.map((l) => l.date.slice(0, 7)))].sort();
}
