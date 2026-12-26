// Each user's "month" can start on their payday (Memory key month_start_day: 1-31 or "last").
// Default 1 = calendar months.
//
// A period is named after the month that holds most of its days:
//   start day 1     → "2027-01" = 1 Jan – 31 Jan
//   start day 5     → "2027-01" = 5 Jan – 4 Feb      (start day 2-15: starts in the named month)
//   start day 25    → "2027-01" = 25 Dec – 24 Jan    (start day 16-31: starts the month before)
//   start day last  → "2027-01" = 31 Dec – 30 Jan    (salary on the last day pays for the next month)
// A start day past the end of a short month moves to its last day (30 in February → 28/29 Feb).
import { addDays } from "@/lib/finance/dates";
import { memoryValue, type Snapshot } from "@/lib/finance/model";

export const MONTH_START_KEY = "month_start_day";

export type StartDay = number | "last"; // 1-31

export type Period = { month: string; from: string; to: string }; // YYYY-MM, inclusive YYYY-MM-DD dates

/** Reads month_start_day from a memory value; anything unclear means the 1st. */
export function parseStartDay(value: string | undefined): StartDay {
  const v = (value ?? "").trim().toLowerCase();
  if (/^(last|สิ้นเดือน|end)/.test(v)) return "last";
  const n = Number.parseInt(v, 10);
  return Number.isInteger(n) && n >= 1 && n <= 31 ? n : 1;
}

export function startDayOf(data: Snapshot): StartDay {
  return parseStartDay(memoryValue(data, MONTH_START_KEY));
}

function daysIn(month: string): number {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** A day of the month as a date; past the end of a short month it is the last day. */
export function dayIn(month: string, day: StartDay): string {
  const last = daysIn(month);
  const d = day === "last" ? last : Math.min(day, last);
  return `${month}-${String(d).padStart(2, "0")}`;
}

const startsMonthBefore = (day: StartDay) => day === "last" || day > 15;

/** The period named `month` (YYYY-MM) for this start day. */
export function periodOf(month: string, day: StartDay): Period {
  if (day === 1)
    return {
      month,
      from: `${month}-01`,
      to: `${month}-${String(daysIn(month)).padStart(2, "0")}`,
    };
  const first = startsMonthBefore(day) ? addMonths(month, -1) : month;
  return {
    month,
    from: dayIn(first, day),
    to: addDays(dayIn(addMonths(first, 1), day), -1),
  };
}

/** The period a date falls in. */
export function periodContaining(date: string, day: StartDay): Period {
  const month = date.slice(0, 7);
  for (const candidate of [month, addMonths(month, 1), addMonths(month, -1)]) {
    const p = periodOf(candidate, day);
    if (p.from <= date && date <= p.to) return p;
  }
  return periodOf(month, day); // not reached
}

export function describeStartDay(day: StartDay): string {
  if (day === 1) return "calendar months";
  if (day === "last") return "from the last day of each month";
  return `from day ${day} of each month`;
}
