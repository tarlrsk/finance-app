// Did the AI read every line of a statement? Most bank statements print the money left after each line, so the
// code can tell by itself which lines are transactions: old balance ± amount = new balance. Those lines are then
// looked for in the AI's rows. No AI, and it never guesses: a line that doesn't add up is simply not checked
// (a card statement without balances, for example).
import type { ImportLine } from "@/lib/finance/statement-rows";

/** A line of the statement text that the balances prove is a transaction. */
export type ProvenLine = {
  line: number; // as numbered for the AI, from 1
  amount: number;
  /** null: the first line, with no older balance above it to tell money in from money out. */
  type: "expense" | "income" | null;
  /** Lines whose balances follow on from each other. A file with two accounts has at least two of these. */
  run: number;
};

export type LineProblem = ProvenLine & { problem: "missing" | "wrong" };

const MONEY = /(?<![\w.])[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}(?![\w.])/g;
const DATED =
  /^\s*(\d{4}-\d{2}-\d{2}|\d{1,2}[/.-]\d{1,2}([/.-]\d{2,4})?|\d{1,2}[ -]?[A-Za-z\u0E00-\u0E7F][A-Za-z\u0E00-\u0E7F.]{1,6}([ -]?\d{2,4})?)(?=\s)/;
const TOTALS = /total|balance|opening|closing|forward|รวม|ยอด|ยกมา|ยกไป/i;
/** Balances are looked for on this many money lines back, for when a header or total stands in between. */
const LOOK_BACK = 3;

const cents = (s: string) => Math.round(Number(s.replace(/[,+]/g, "")) * 100);

type MoneyLine = { line: number; nums: number[]; dated: boolean; text: string };

/** A dated line with just an amount and this balance, that isn't an opening balance. */
function firstLine(
  l: MoneyLine,
  balance: number,
  run: number,
): ProvenLine | undefined {
  if (!l.dated || l.nums.length !== 2 || TOTALS.test(l.text)) return undefined;
  const amount = Math.abs(l.nums[l.nums[0] === balance ? 1 : 0]);
  return amount
    ? { line: l.line, amount: amount / 100, type: null, run }
    : undefined;
}

/** Follows the balances down the lines. `after`: the balance is printed after the amount (nearly always). */
function follow(lines: MoneyLine[], after: boolean): ProvenLine[] {
  const proven: ProvenLine[] = [];
  const recent: { from: MoneyLine; balances: number[] }[] = [];
  let balance: number | undefined;
  let run = 0;
  for (const l of lines) {
    const pairs = l.nums.flatMap((y, j) =>
      l.nums
        .filter((_, i) => (after ? i < j : i > j))
        .map((x) => ({ x: Math.abs(x), y })),
    );
    const from = (b: number) =>
      pairs.find((p) => p.x > 0 && Math.abs(p.y - b) === p.x);
    let old = balance;
    let hit = old === undefined ? undefined : from(old);
    // A total under the lines can add up by chance, so a line without a date must follow on directly.
    if (!l.dated && TOTALS.test(l.text)) hit = undefined;
    else if (!hit && l.dated)
      for (const r of recent) {
        old = r.balances.find((b) => from(b));
        if (old === undefined) continue;
        hit = from(old);
        run++;
        // It followed on from a line that is itself a transaction: the first one of the file (or part).
        const first = firstLine(r.from, old, run);
        if (first && !proven.some((p) => p.line === first.line))
          proven.push(first);
        break;
      }
    if (hit) {
      proven.push({
        line: l.line,
        amount: hit.x / 100,
        type: hit.y > old! ? "income" : "expense",
        run,
      });
      balance = hit.y;
    }
    recent.unshift({
      from: l,
      balances:
        l.nums.length === 1
          ? l.nums
          : after
            ? l.nums.slice(1)
            : l.nums.slice(0, -1),
    });
    recent.length = Math.min(recent.length, LOOK_BACK);
  }
  return proven;
}

/** The lines the balances prove are transactions; none when the statement doesn't print balances. */
export function provenLines(text: string): ProvenLine[] {
  const lines = text.split("\n").flatMap((t, i): MoneyLine[] => {
    const nums = (t.match(MONEY) ?? []).map(cents);
    return nums.length
      ? [{ line: i + 1, nums, dated: DATED.test(t), text: t }]
      : [];
  });
  const newestFirst = [...lines].reverse();
  const best = [
    follow(lines, true),
    follow(newestFirst, true),
    follow(lines, false),
    follow(newestFirst, false),
  ].reduce((a, b) => (b.length > a.length ? b : a));
  // Balances add up on most lines, or these are two numbers of another kind (a price in dollars and in baht).
  const could = lines.filter((l) => l.dated && l.nums.length > 1).length;
  if (best.length < 2 || best.length * 2 < could) return [];
  return best.sort((a, b) => a.line - b.line);
}

/**
 * Compares the AI's rows (of one account) with the proven lines. `otherLines`: proven lines in a part of the
 * file these rows don't touch at all, probably another account.
 */
export function checkRows(
  proven: ProvenLine[],
  rows: Pick<ImportLine, "at" | "amount" | "type">[],
): { problems: LineProblem[]; otherLines: ProvenLine[] } {
  const covers = (p: ProvenLine) => rows.filter((r) => r.at?.includes(p.line));
  const runs = new Set(
    proven.filter((p) => covers(p).length).map((p) => p.run),
  );
  const used = new Set<object>();
  const problems: LineProblem[] = [];
  for (const p of proven) {
    if (!runs.has(p.run)) continue;
    const here = covers(p);
    const right = here
      .filter(
        (r) =>
          !used.has(r) &&
          (!p.type || r.type === p.type) &&
          Math.abs(r.amount - p.amount) < 0.005,
      )
      // A row that starts on this line before one that only runs on into it.
      .sort(
        (a, b) => Number(b.at![0] === p.line) - Number(a.at![0] === p.line),
      );
    if (right.length) {
      used.add(right[0]);
      continue;
    }
    const own = here.some((r) => r.at![0] === p.line);
    problems.push({ ...p, problem: own ? "wrong" : "missing" });
  }
  return { problems, otherLines: proven.filter((p) => !runs.has(p.run)) };
}
