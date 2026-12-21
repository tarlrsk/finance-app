import "server-only";
import { google, SHEETS } from "@/lib/server/sheets";

// The owner's permanent record of invites and top-ups: an "AI credit" tab in the owner's own sheet,
// written when the owner changes something on the People & AI credit page (only then is the owner's
// Google access at hand). Rows are only ever added. Upstash keeps the live numbers; this keeps them all.

export const CREDIT_TAB = "AI credit";
const HEADERS = [
  "Date",
  "Name",
  "Email",
  "What",
  "Amount ($)",
  "Credit after ($)",
];

export type CreditLogRow = {
  date: string;
  name: string;
  email: string;
  what: string;
  amount?: number; // dollars
  after?: number | null; // dollars, null = unlimited
};

const cells = (r: CreditLogRow) => [
  r.date,
  r.name,
  r.email,
  r.what,
  r.amount ?? "",
  r.after === null ? "Unlimited" : (r.after ?? ""),
];

/** Adds rows to the owner's "AI credit" tab, making the tab first if it isn't there. */
export async function logCredit(
  accessToken: string,
  spreadsheetId: string,
  rows: CreditLogRow[],
): Promise<void> {
  if (!rows.length) return;
  const base = `${SHEETS}/${spreadsheetId}`;
  const range = encodeURIComponent(`'${CREDIT_TAB}'!A:F`);
  const append = () =>
    google(
      accessToken,
      `${base}/values/${range}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
      { method: "POST", body: JSON.stringify({ values: rows.map(cells) }) },
    );
  try {
    await append();
  } catch (err) {
    // 400: the tab doesn't exist yet. Add it with its headers, then write.
    if (!(err instanceof Error && /Google API 400/.test(err.message)))
      throw err;
    await google(accessToken, `${base}:batchUpdate`, {
      method: "POST",
      body: JSON.stringify({
        requests: [
          {
            addSheet: {
              properties: {
                title: CREDIT_TAB,
                gridProperties: { frozenRowCount: 1 },
              },
            },
          },
        ],
      }),
    });
    await google(
      accessToken,
      `${base}/values/${encodeURIComponent(`'${CREDIT_TAB}'!A1:F1`)}?valueInputOption=RAW`,
      { method: "PUT", body: JSON.stringify({ values: [HEADERS] }) },
    );
    await append();
  }
}
