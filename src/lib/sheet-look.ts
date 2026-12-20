// How the app's sheet looks when the user opens it in Google Sheets (like their own tracker): a coloured
// header, banded rows, no gridlines, readable dates and amounts, colours by type, technical columns hidden.
// Only formatting: the app reads raw values by column position, so none of this changes what it reads.
// Applied once per tab (a tab with banding is left as the user may have changed it). No dashboard here:
// totals and charts are in the app.
import { TABS, type TabName } from "@/lib/sheet-schema";

type Request = Record<string, unknown>;
type Rgb = { red: number; green: number; blue: number };

const HEADER: Rgb = { red: 0.267, green: 0.329, blue: 0.42 }; // slate
const WHITE: Rgb = { red: 1, green: 1, blue: 1 };
const BAND: Rgb = { red: 0.957, green: 0.969, blue: 0.976 };
const GREY: Rgb = { red: 0.55, green: 0.55, blue: 0.55 };
const GREEN: Rgb = { red: 0.1, green: 0.5, blue: 0.2 };
const RED: Rgb = { red: 0.8, green: 0.15, blue: 0.15 };

/** Columns only the app needs. */
const HIDDEN = new Set([
  "ID",
  "Statement ref",
  "Created at",
  "Updated at",
  "Resolved at",
  "Ref",
  "File hash",
]);
const DATES = new Set(["Date"]);
const AMOUNTS = new Set(["Amount", "Monthly budget", "Owed total"]);
const WIDE = new Set([
  "Description",
  "Question",
  "Note",
  "Names on statements",
]);

/** Width of a first column only the app needs (it can't be hidden, see below). */
export const NARROW = 70;

/** Shows column A again in a tab styled when it was hidden (rows were then added above the header). */
export function showFirstColumn(sheetId: number): Request {
  return {
    updateDimensionProperties: {
      range: { sheetId, dimension: "COLUMNS", startIndex: 0, endIndex: 1 },
      properties: { hiddenByUser: false, pixelSize: NARROW },
      fields: "hiddenByUser,pixelSize",
    },
  };
}

export const HEADER_FORMULA = "=ROW()=1";

function headerRule(sheetId: number, n: number): Request {
  return {
    ranges: [
      {
        sheetId,
        startRowIndex: 0,
        endRowIndex: 1,
        startColumnIndex: 0,
        endColumnIndex: n,
      },
    ],
    booleanRule: {
      condition: {
        type: "CUSTOM_FORMULA",
        values: [{ userEnteredValue: HEADER_FORMULA }],
      },
      format: {
        textFormat: { foregroundColorStyle: { rgbColor: WHITE }, bold: true },
      },
    },
  };
}

type Rule = {
  booleanRule?: { condition?: { values?: { userEnteredValue?: string }[] } };
};

/**
 * Repairs a tab styled by the first version of the look. Its header rule ("=TRUE", header cells bold)
 * spread over the rows inserted under the header of a new sheet (white, bold entries), and its colour
 * rules started at row 2, so those rows got pushed out of them. Its rules (row-2 formulas and "=TRUE")
 * are replaced by this version's, the stray bold is taken off the rows, and the column formats are put on
 * the header too. Nothing to do once repaired (no "=TRUE" rule left), so this runs once per tab.
 */
export function lookFixRequests(
  tab: TabName,
  sheetId: number,
  rules: Rule[] = [],
): Request[] {
  const formula = (r: Rule) =>
    r.booleanRule?.condition?.values?.[0]?.userEnteredValue ?? "";
  if (!rules.some((r) => formula(r) === "=TRUE")) return [];
  const n = TABS[tab].length;
  const fresh = lookRequests(tab, sheetId);
  // Rules this app added: "=TRUE", and this version's formulas as they were written for row 2.
  const ours = new Set([
    "=TRUE",
    ...fresh.flatMap((r) => {
      const f = formula(
        ((r as { addConditionalFormatRule?: { rule: Rule } })
          .addConditionalFormatRule?.rule ?? {}) as Rule,
      );
      return f && f !== HEADER_FORMULA
        ? [f.replace(/\$([A-Z])1\b/g, "$$$12")]
        : [];
    }),
  ]);
  return [
    ...rules
      .map((r, index) => ({ r, index }))
      .filter(({ r }) => ours.has(formula(r)))
      .reverse() // highest index first, so the others keep theirs
      .map(({ index }) => ({
        deleteConditionalFormatRule: { sheetId, index },
      })),
    {
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: n,
        },
        cell: { userEnteredFormat: { textFormat: { bold: false } } },
        fields: "userEnteredFormat.textFormat.bold",
      },
    },
    ...fresh.filter(
      (r) =>
        (r as { repeatCell?: unknown }).repeatCell ||
        (r as { addConditionalFormatRule?: unknown }).addConditionalFormatRule,
    ),
  ];
}

const letter = (i: number) => String.fromCharCode(65 + i); // tabs have fewer than 26 columns

/** The formatting requests for one tab (spreadsheets.batchUpdate), given its numeric sheet id. */
export function lookRequests(tab: TabName, sheetId: number): Request[] {
  const headers: readonly string[] = TABS[tab];
  const n = headers.length;
  const col = (name: string) => headers.indexOf(name);
  // From row 1 (the header) down: rows the app inserts right under the header of a new sheet are then
  // inside every rule and format. The header never matches a rule (its cells hold column names).
  const cols = (start: number, end = start + 1) => ({
    sheetId,
    startRowIndex: 0,
    startColumnIndex: start,
    endColumnIndex: end,
  });
  const rule = (
    formula: string,
    start: number,
    end: number,
    format: Request,
  ): Request => ({
    addConditionalFormatRule: {
      index: 0,
      rule: {
        ranges: [cols(start, end)],
        booleanRule: {
          condition: {
            type: "CUSTOM_FORMULA",
            values: [{ userEnteredValue: formula }],
          },
          format,
        },
      },
    },
  });
  const text = (color: Rgb, extra: Request = {}) => ({
    textFormat: { foregroundColorStyle: { rgbColor: color }, ...extra },
  });

  const requests: Request[] = [
    {
      updateSheetProperties: {
        properties: {
          sheetId,
          gridProperties: { hideGridlines: true, frozenRowCount: 1 },
        },
        fields: "gridProperties.hideGridlines,gridProperties.frozenRowCount",
      },
    },
    {
      addBanding: {
        bandedRange: {
          range: {
            sheetId,
            startRowIndex: 0,
            startColumnIndex: 0,
            endColumnIndex: n,
          },
          rowProperties: {
            headerColorStyle: { rgbColor: HEADER },
            firstBandColorStyle: { rgbColor: WHITE },
            secondBandColorStyle: { rgbColor: BAND },
          },
        },
      },
    },
    // White bold header text as a rule, not a cell format: rows the app adds to a new sheet are inserted
    // right under the header and copy its formats (and Google stretches its rules over them), so the
    // rule itself says "row 1 only".
    { addConditionalFormatRule: { index: 0, rule: headerRule(sheetId, n) } },
  ];

  headers.forEach((h, i) => {
    const pattern = DATES.has(h)
      ? { type: "DATE", pattern: "d mmm yy" }
      : AMOUNTS.has(h)
        ? { type: "NUMBER", pattern: "#,##0.00" }
        : undefined;
    if (pattern) {
      requests.push({
        repeatCell: {
          range: cols(i),
          cell: { userEnteredFormat: { numberFormat: pattern } },
          fields: "userEnteredFormat.numberFormat",
        },
      });
    }
    // Never hide the first column: Google then thinks the tab is empty and adds new rows at the top,
    // above the header (tested). A first column only the app needs is made narrow instead.
    const hide = HIDDEN.has(h) && i > 0;
    if (HIDDEN.has(h) || WIDE.has(h)) {
      requests.push({
        updateDimensionProperties: {
          range: {
            sheetId,
            dimension: "COLUMNS",
            startIndex: i,
            endIndex: i + 1,
          },
          properties: hide
            ? { hiddenByUser: true }
            : { pixelSize: HIDDEN.has(h) ? NARROW : 320 },
          fields: hide ? "hiddenByUser" : "pixelSize",
        },
      });
    }
  });

  if (tab === "Transactions") {
    const [type, category, status, amount] = [
      col("Type"),
      col("Category"),
      col("Status"),
      col("Amount"),
    ];
    // Added in reverse order of priority (each goes first): a void row wins over the others.
    requests.push(
      rule(
        `=$${letter(type)}1="income"`,
        amount,
        amount + 1,
        text(GREEN, { bold: true }),
      ),
      rule(`=$${letter(type)}1="expense"`, amount, amount + 1, text(RED)),
      rule(`=$${letter(category)}1="Transfer"`, 0, n, text(GREY)),
      rule(
        `=$${letter(status)}1="void"`,
        0,
        n,
        text(GREY, { strikethrough: true }),
      ),
    );
  }
  if (tab === "To review") {
    const status = col("Status");
    requests.push(rule(`=$${letter(status)}1="resolved"`, 0, n, text(GREY)));
  }
  if (tab === "Commitments") {
    const status = col("Status");
    requests.push(rule(`=$${letter(status)}1="ended"`, 0, n, text(GREY)));
  }
  if (tab === "Shared") {
    const status = col("Status");
    requests.push(rule(`=$${letter(status)}1="settled"`, 0, n, text(GREY)));
  }
  if (tab === "Accounts" || tab === "Rules" || tab === "Categories") {
    const status = col("Status");
    const off =
      tab === "Accounts" ? "closed" : tab === "Rules" ? "off" : "hidden";
    requests.push(rule(`=$${letter(status)}1="${off}"`, 0, n, text(GREY)));
  }
  return requests;
}
