// A statement's text goes to the AI with numbered lines; the AI answers with one short row per transaction
// ("12|2026-10-01|85|expense|Food||7-Eleven||") and the code copies the bank's text from line 12 itself.
// The AI writes ~5x less, so a statement imports faster and cheaper, and the printed text is never retyped.

import { daysBetween, isIsoDate } from "@/lib/finance/dates";
import type { PrintedDate } from "@/lib/finance/statements";

export type ImportLine = {
  date: string;
  amount: number;
  type: "expense" | "income";
  description: string;
  ref: string;
  category: string | null;
  subcategory: string;
  merchant: string;
  question: string;
  printed?: PrintedDate;
  at?: number[]; // the numbered lines it was read from
};

export const ROW_FORMAT =
  "line|date|amount|type|category|subcategory|merchant|ref|question";

/** The statement text with a number in front of each line, as the AI sees it ("12| …"). Blank lines are left out. */
export function numberLines(text: string): string {
  return text
    .split("\n")
    .flatMap((line, i) => (line.trim() ? [`${i + 1}| ${line.trimEnd()}`] : []))
    .join("\n");
}

const DATE = /\b\d{1,4}[/.-]\d{1,2}[/.-]\d{2,4}\b/g;
const MONEY = /(?<![\w.])[-+]?(\d{1,3}(,\d{3})+|\d+)\.\d{2}(?![\w.])/g; // "1,200.00" or "49915.00"

/**
 * The bank's own words from a statement line, without dates and amounts (those have their own columns). The
 * time stays ("08:01 ชำระเงิน …"): two identical payments on one day differ only by it, and a statement sent
 * again has the same times (see samePrinted).
 */
export function cleanDescription(text: string): string {
  return text
    .replace(DATE, " ")
    .replace(MONEY, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

const MONTHS = [
  ["jan", "ม.ค."],
  ["feb", "ก.พ."],
  ["mar", "มี.ค."],
  ["apr", "เม.ย."],
  ["may", "พ.ค."],
  ["jun", "มิ.ย."],
  ["jul", "ก.ค."],
  ["aug", "ส.ค."],
  ["sep", "ก.ย."],
  ["oct", "ต.ค."],
  ["nov", "พ.ย."],
  ["dec", "ธ.ค."],
];
const MONTH_NAME = MONTHS.flat()
  .map((m) => m.replace(/\./g, "\\."))
  .join("|");
// "2026-12-08", "08/12/26", "08/12", "8 Dec 26" or "8 ธ.ค. 2569" at the start of a text.
const FIRST_DATE = new RegExp(
  `^(?:(\\d{4})-(\\d{2})-(\\d{2})|(\\d{1,2})[/.-](\\d{1,2})(?:[/.-](\\d{4}|\\d{2}))?|(\\d{1,2})[ -]?(${MONTH_NAME})(?:[ -]?(\\d{4}|\\d{2}))?)(?![\\d/.,:-])`,
  "i",
);

/** The date a text starts with (day before month, as Thai banks print it), with the year closest to `near`. */
function firstDate(
  text: string,
  near: string,
): { date: string; rest: string } | undefined {
  const m = text.match(FIRST_DATE);
  if (!m) return undefined;
  const day = Number(m[3] ?? m[4] ?? m[7]);
  const month = m[8]
    ? MONTHS.findIndex((names) => names.includes(m[8].toLowerCase())) + 1
    : Number(m[2] ?? m[5]);
  const y = Number(near.slice(0, 4));
  const pad = (n: number) => String(n).padStart(2, "0");
  const date = [y - 1, y, y + 1]
    .map((year) => `${year}-${pad(month)}-${pad(day)}`)
    .filter(isIsoDate)
    .sort(
      (a, b) => Math.abs(daysBetween(a, near)) - Math.abs(daysBetween(b, near)),
    )[0];
  if (!date) return undefined;
  // A printed year must be that year: 2026, 26, or Buddhist 2569, 69.
  const printed = m[1] ?? m[6] ?? m[9];
  const year = Number(date.slice(0, 4));
  if (printed && ![year, year + 543].some((n) => String(n).endsWith(printed)))
    return undefined;
  return { date, rest: text.slice(m[0].length) };
}

/**
 * Checks the date the AI gave for a line against the date the bank printed at the start of it (or of the
 * nearest dated line above, when a day's date is printed once). Undefined when it can't be seen there: the
 * date is then not trusted enough to change a date the user typed. A card statement prints two dates, the
 * purchase and the posting date: the purchase is the earlier one.
 */
export function printedDate(
  source: string[],
  lineNo: number,
  given: string,
): PrintedDate | undefined {
  for (let i = lineNo - 1; i >= 0; i--) {
    const first = firstDate(source[i].trim(), given);
    if (!first) continue;
    const afterTime = first.rest.replace(/^\s+\d{1,2}:\d{2}(:\d{2})?/, "");
    const second = /^\s/.test(afterTime)
      ? firstDate(afterTime.trim(), given)
      : undefined;
    const dates = [first.date, ...(second ? [second.date] : [])].sort();
    if (!dates.includes(given)) return undefined;
    if (second && daysBetween(dates[0], dates[1]) > 31) return undefined;
    return { paid: dates[0], both: Boolean(second) };
  }
  return undefined;
}

/** Every number printed on the lines, as values ("1,200.00" → 1200). */
function numbersIn(text: string): number[] {
  return [...text.matchAll(/\d[\d,]*(\.\d+)?/g)]
    .map((m) => Number(m[0].replace(/,/g, "")))
    .filter(Number.isFinite);
}

/** "12", "12-13" or "12+14" → [12] / [12, 13] / [12, 14]. */
function lineNumbers(ref: string): number[] | null {
  const range = ref.match(/^(\d+)\s*-\s*(\d+)$/);
  if (range) {
    const [a, b] = [Number(range[1]), Number(range[2])];
    return b >= a && b - a < 6
      ? Array.from({ length: b - a + 1 }, (_, i) => a + i)
      : null;
  }
  const list = ref.split("+").map((s) => s.trim());
  return list.every((s) => /^\d+$/.test(s)) ? list.map(Number) : null;
}

/**
 * Reads the AI's rows against the statement text it was given. Any mistake (a bad field, a line number that
 * doesn't exist, an amount that isn't printed on that line) is reported and nothing is imported, so the AI
 * sends the rows again.
 */
export function parseRows(
  rows: string,
  statementText: string,
): { lines: ImportLine[]; errors: string[] } {
  const source = statementText.split("\n");
  const lines: ImportLine[] = [];
  const errors: string[] = [];
  const bad = (row: string, why: string) =>
    errors.push(`"${row.slice(0, 60)}": ${why}`);
  for (const raw of rows.split("\n")) {
    const row = raw.trim();
    if (!row) continue;
    const f = row.split("|").map((s) => s.trim());
    // Exactly 9: a row with one field too many has its fields shifted (a name in ref, the question in the
    // wrong place), and nothing tells which one is extra. No "|" inside a field.
    if (f.length !== 9) {
      bad(
        row,
        `needs exactly 9 fields (${ROW_FORMAT}), has ${f.length}; no "|" inside a field`,
      );
      continue;
    }
    const [
      lineRef,
      date,
      amountText,
      type,
      category,
      subcategory,
      merchant,
      ref,
      question,
    ] = f;
    const nums = lineNumbers(lineRef);
    if (
      !nums ||
      nums.some((n) => n < 1 || n > source.length || !source[n - 1].trim())
    ) {
      bad(row, `line "${lineRef}" is not a numbered line of the statement`);
      continue;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      bad(row, "date must be YYYY-MM-DD");
      continue;
    }
    const amount = Number(amountText.replace(/,/g, ""));
    if (!(amount > 0)) {
      bad(row, "amount must be a positive number");
      continue;
    }
    if (type !== "expense" && type !== "income") {
      bad(row, "type must be expense or income");
      continue;
    }
    const text = nums.map((n) => source[n - 1]).join(" ");
    if (!numbersIn(text).some((x) => Math.abs(x - amount) < 0.005)) {
      bad(
        row,
        `${amountText} is not printed on line ${lineRef}: check the line number`,
      );
      continue;
    }
    lines.push({
      date,
      amount,
      type,
      description: cleanDescription(text),
      ref: ref.slice(0, 100),
      category: category || null,
      subcategory,
      merchant: merchant.slice(0, 100),
      question: question.slice(0, 300),
      printed: printedDate(source, nums[0], date),
      at: nums,
    });
  }
  return { lines, errors };
}
