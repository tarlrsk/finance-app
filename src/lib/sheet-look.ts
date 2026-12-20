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

const letter = (i: number) => String.fromCharCode(65 + i); // tabs have fewer than 26 columns

/** The formatting requests for one tab (spreadsheets.batchUpdate), given its numeric sheet id. */
export function lookRequests(tab: TabName, sheetId: number): Request[] {
  const headers: readonly string[] = TABS[tab];
  const n = headers.length;
  const col = (name: string) => headers.indexOf(name);
  const cols = (start: number, end = start + 1) => ({
    sheetId,
    startRowIndex: 1,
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
    {
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: 0,
          endRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: n,
        },
        cell: { userEnteredFormat: { textFormat: { bold: true } } },
        fields: "userEnteredFormat.textFormat.bold",
      },
    },
    // White header text as a rule on row 1 only: a cell format could be copied to rows the app adds
    // below it (the first entry of a new sheet would be white on white).
    {
      addConditionalFormatRule: {
        index: 0,
        rule: {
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
              values: [{ userEnteredValue: "=TRUE" }],
            },
            format: text(WHITE, { bold: true }),
          },
        },
      },
    },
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
    if (HIDDEN.has(h) || WIDE.has(h)) {
      requests.push({
        updateDimensionProperties: {
          range: {
            sheetId,
            dimension: "COLUMNS",
            startIndex: i,
            endIndex: i + 1,
          },
          properties: HIDDEN.has(h)
            ? { hiddenByUser: true }
            : { pixelSize: 320 },
          fields: HIDDEN.has(h) ? "hiddenByUser" : "pixelSize",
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
        `=$${letter(type)}2="income"`,
        amount,
        amount + 1,
        text(GREEN, { bold: true }),
      ),
      rule(`=$${letter(type)}2="expense"`, amount, amount + 1, text(RED)),
      rule(`=$${letter(category)}2="Transfer"`, 0, n, text(GREY)),
      rule(
        `=$${letter(status)}2="void"`,
        0,
        n,
        text(GREY, { strikethrough: true }),
      ),
    );
  }
  if (tab === "To review") {
    const status = col("Status");
    requests.push(rule(`=$${letter(status)}2="resolved"`, 0, n, text(GREY)));
  }
  if (tab === "Commitments") {
    const status = col("Status");
    requests.push(rule(`=$${letter(status)}2="ended"`, 0, n, text(GREY)));
  }
  if (tab === "Shared") {
    const status = col("Status");
    requests.push(rule(`=$${letter(status)}2="settled"`, 0, n, text(GREY)));
  }
  if (tab === "Accounts" || tab === "Rules" || tab === "Categories") {
    const status = col("Status");
    const off =
      tab === "Accounts" ? "closed" : tab === "Rules" ? "off" : "hidden";
    requests.push(rule(`=$${letter(status)}2="${off}"`, 0, n, text(GREY)));
  }
  return requests;
}
