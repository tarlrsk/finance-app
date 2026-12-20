import { APP_NAME } from "@/lib/app-name";

// The layout of each user's Google Sheet. The sheet is the only place money data lives.
// Rows are deleted only when the user asks (delete_rows); otherwise corrections update a row.
// Changing a header here only affects new sheets; existing sheets are checked, never rewritten.

export const SHEET_VERSION = "v1";
export const SHEET_TITLE = APP_NAME;
export const SHEET_LOCALE = "en_GB"; // dd/mm/yyyy, plain Gregorian years (th_TH would show Buddhist years)
export const SHEET_TIME_ZONE = "Asia/Bangkok";

export const TABS = {
  Transactions: [
    "ID",
    "Date",
    "Amount",
    "Type", // expense | income
    "Category",
    "Merchant",
    "Note",
    "Account",
    "Source", // note | slip | statement
    "Statement ref",
    "Created at",
    "Updated at",
    "Status", // active | void (void rows stay but don't count)
    "Subcategory",
    "Description", // raw statement/slip text
  ],
  Rules: [
    "Pattern",
    "Match",
    "Category",
    "Merchant",
    "Type",
    "Created at",
    "Note",
    "Subcategory",
    "Status",
  ], // status: on | off
  Categories: ["Category", "Subcategory", "Kind", "Note", "Status"], // kind: expense | income | transfer; status: active | hidden
  Accounts: ["Name", "Type", "Last 4", "Statement day", "Note", "Status"], // type: bank | card | wallet | cash | other; status: open | closed
  "To review": [
    "ID",
    "Date",
    "Amount",
    "Description",
    "Account",
    "Question",
    "Status", // open | resolved
    "Created at",
    "Resolved at",
    "Type",
    "Ref",
    "Source",
  ],
  Budgets: ["Category", "Monthly budget", "Note"], // category "Total" = all spending
  // Regular payments. Every: month | year. Last payment: YYYY-MM ('' = ongoing). Status: active | ended.
  Commitments: [
    "Name",
    "Kind",
    "Amount",
    "Every",
    "Due day",
    "Due month",
    "Account",
    "Last payment",
    "Owed total",
    "Status",
    "Note",
    "Updated at",
  ],
  Shared: [
    "ID",
    "Date",
    "Person",
    "Description",
    "Amount",
    "Direction", // they_owe | i_owe
    "Status", // open | settled
    "Settled at",
    "Transaction",
    "Created at",
  ],
  Memory: ["Key", "Value", "Updated at"],
  // Names on statements: as banks print them, separated by ";". Who: me | partner | family | friend | other.
  People: [
    "Name",
    "Names on statements",
    "Who",
    "Category",
    "Subcategory",
    "Note",
    "Updated at",
  ],
  Imported: [
    "Account",
    "Month",
    "File name",
    "File hash",
    "Rows added",
    "Rows skipped",
    "Imported at",
  ],
} as const satisfies Record<string, readonly string[]>;

export type TabName = keyof typeof TABS;
export const TAB_NAMES = Object.keys(TABS) as TabName[];

export type TabCheck =
  | { tab: TabName; state: "ok" }
  | { tab: TabName; state: "missing" }
  | { tab: TabName; state: "empty-header" }
  | { tab: TabName; state: "missing-columns"; from: number } // header is right but ends early
  | {
      tab: TabName;
      state: "header-mismatch";
      expected: readonly string[];
      found: string[];
    };

/** Compares the tabs and header rows found in a sheet with the expected layout. */
export function checkTabs(
  found: Map<string, string[] | undefined>,
): TabCheck[] {
  return TAB_NAMES.map((tab): TabCheck => {
    if (!found.has(tab)) return { tab, state: "missing" };
    const header = (found.get(tab) ?? []).map((h) => h.trim());
    if (header.every((h) => h === "")) return { tab, state: "empty-header" };
    const expected = TABS[tab];
    let used = header.length;
    while (used > 0 && header[used - 1] === "") used--;
    if (
      used < expected.length &&
      header.slice(0, used).every((h, i) => h === expected[i])
    ) {
      return { tab, state: "missing-columns", from: used };
    }
    const same =
      header.length >= expected.length &&
      expected.every((h, i) => header[i] === h);
    return same
      ? { tab, state: "ok" }
      : { tab, state: "header-mismatch", expected, found: header };
  });
}

/** Column letter for a 1-based column number (1 → A, 27 → AA). */
export function columnLetter(n: number): string {
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/**
 * Where the app's own header row is when it isn't row 1 (0-based index into the tab's rows), else -1.
 * Rows added while column A was hidden went above the header, pushing it down; it is moved back.
 * Only an exact copy of the app's header counts, so a header the user changed is never moved.
 */
export function misplacedHeader(tab: TabName, rows: unknown[][]): number {
  const expected = TABS[tab];
  const same = (row: unknown[]) =>
    expected.every((h, i) => String(row[i] ?? "").trim() === h);
  if (rows.length && same(rows[0])) return -1;
  return rows.findIndex((row, i) => i > 0 && same(row));
}
