import "server-only";
import { DEFAULT_CATEGORIES } from "@/lib/finance/categories";
import {
  lookFixRequests,
  lookRequests,
  showFirstColumn,
} from "@/lib/sheet-look";
import {
  SHEET_LOCALE,
  SHEET_TIME_ZONE,
  SHEET_TITLE,
  SHEET_VERSION,
  TABS,
  TAB_NAMES,
  checkTabs,
  misplacedHeader,
  columnLetter,
  type TabCheck,
  type TabName,
} from "@/lib/sheet-schema";

export const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";
const DRIVE = "https://www.googleapis.com/drive/v3/files";
// Marks the sheet this app created, so it can be found again on any device.
const APP_PROPERTY = { key: "financeChat", value: SHEET_VERSION };

export class GoogleApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function google<T>(
  accessToken: string,
  url: string,
  init?: RequestInit,
): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      ...init?.headers,
    },
    cache: "no-store",
  });
  if (!res.ok) {
    const body = await res.text();
    throw new GoogleApiError(
      res.status,
      `Google API ${res.status}: ${body.slice(0, 300)}`,
    );
  }
  return (await res.json()) as T;
}

export type SheetInfo = {
  spreadsheetId: string;
  url: string;
  created: boolean;
  tabs: TabCheck[];
};

/** The user had a sheet, but it can't be found (trashed, deleted or access removed). */
export class SheetMissingError extends Error {
  constructor() {
    super("The finance sheet can't be found");
  }
}

/**
 * Finds the user's finance sheet (created by this app), then checks its tabs. A new sheet is created only
 * when `mayCreate`: for a first sign-in, or when the user chose to start a new one. Otherwise a sheet that
 * has gone missing is reported (SheetMissingError), so data is never quietly split across two sheets.
 */
export async function ensureSheet(
  accessToken: string,
  knownId?: string,
  opts: { mayCreate?: boolean } = {},
): Promise<SheetInfo> {
  if (knownId) {
    try {
      return await ensureSheetById(accessToken, knownId, false);
    } catch (err) {
      // The remembered sheet is gone (trashed or access removed): look for another one this app made.
      if (
        !(err instanceof GoogleApiError) ||
        (err.status !== 404 && err.status !== 403)
      )
        throw err;
    }
  }
  return ensureSheetById(accessToken, undefined, opts.mayCreate ?? false);
}

async function ensureSheetById(
  accessToken: string,
  knownId: string | undefined,
  mayCreate: boolean,
): Promise<SheetInfo> {
  let spreadsheetId = knownId ?? (await findSheet(accessToken));
  let created = false;
  if (!spreadsheetId) {
    if (!mayCreate) throw new SheetMissingError();
    spreadsheetId = await createSheet(accessToken);
    created = true;
  }
  const tabs = await repairTabs(accessToken, spreadsheetId);
  return {
    spreadsheetId,
    url: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
    created,
    tabs,
  };
}

async function findSheet(accessToken: string): Promise<string | undefined> {
  const q = [
    `appProperties has { key='${APP_PROPERTY.key}' and value='${APP_PROPERTY.value}' }`,
    "mimeType='application/vnd.google-apps.spreadsheet'",
    "trashed=false",
  ].join(" and ");
  const params = new URLSearchParams({
    q,
    spaces: "drive",
    fields: "files(id,createdTime)",
    orderBy: "createdTime",
    pageSize: "10",
  });
  const data = await google<{ files?: { id: string }[] }>(
    accessToken,
    `${DRIVE}?${params}`,
  );
  return data.files?.[0]?.id; // oldest first, if somehow there are two
}

/** The default categories written into a new Categories tab (text cells, so nothing becomes a formula). */
function defaultCategoryValues(): string[][] {
  return DEFAULT_CATEGORIES.map((c) => [
    c.category,
    c.subcategory,
    c.kind,
    c.note,
  ]);
}

function headerRow(tab: TabName) {
  return {
    values: TABS[tab].map((h) => ({
      userEnteredValue: { stringValue: h },
      userEnteredFormat: { textFormat: { bold: true } },
    })),
  };
}

async function createSheet(accessToken: string): Promise<string> {
  const sheet = await google<{ spreadsheetId: string }>(accessToken, SHEETS, {
    method: "POST",
    body: JSON.stringify({
      properties: {
        title: SHEET_TITLE,
        locale: SHEET_LOCALE,
        timeZone: SHEET_TIME_ZONE,
      },
      sheets: TAB_NAMES.map((tab) => ({
        properties: { title: tab, gridProperties: { frozenRowCount: 1 } },
        data: [
          {
            startRow: 0,
            startColumn: 0,
            rowData: [
              headerRow(tab),
              ...(tab === "Categories"
                ? defaultCategoryValues().map((r) => ({
                    values: r.map((v) => ({
                      userEnteredValue: { stringValue: v },
                    })),
                  }))
                : []),
            ],
          },
        ],
      })),
    }),
  });
  await google(accessToken, `${DRIVE}/${sheet.spreadsheetId}?fields=id`, {
    method: "PATCH",
    body: JSON.stringify({
      appProperties: { [APP_PROPERTY.key]: APP_PROPERTY.value },
    }),
  });
  return sheet.spreadsheetId;
}

/**
 * Checks every tab and header row. Adds missing tabs and fills empty header rows.
 * Never deletes or overwrites anything: a header that differs is reported, not changed.
 */
async function repairTabs(
  accessToken: string,
  spreadsheetId: string,
): Promise<TabCheck[]> {
  const meta = await sheetMeta(accessToken, spreadsheetId);
  const existing = new Set(meta.sheets.map((s) => s.properties.title));
  const present = TAB_NAMES.filter((t) => existing.has(t));

  const found = new Map<string, string[] | undefined>();
  if (present.length > 0) {
    const ranges = present
      .map((t) => `ranges=${encodeURIComponent(`'${t}'!1:1`)}`)
      .join("&");
    const values = await google<{ valueRanges: { values?: string[][] }[] }>(
      accessToken,
      `${SHEETS}/${spreadsheetId}/values:batchGet?${ranges}`,
    );
    present.forEach((t, i) =>
      found.set(t, values.valueRanges[i]?.values?.[0] ?? []),
    );
  }

  // A header pushed down by rows added above it (while column A was hidden) goes back to row 1.
  const movedBack = await moveHeadersBack(
    accessToken,
    spreadsheetId,
    meta,
    checkTabs(found)
      .filter((c) => c.state === "header-mismatch")
      .map((c) => c.tab),
  );
  for (const tab of movedBack) found.set(tab, [...TABS[tab]]);
  const checks = checkTabs(found);
  const missing = checks.filter((c) => c.state === "missing").map((c) => c.tab);
  const emptyHeader = checks
    .filter((c) => c.state === "empty-header")
    .map((c) => c.tab);
  const shortHeader = checks.filter((c) => c.state === "missing-columns");

  if (missing.length > 0) {
    await google(accessToken, `${SHEETS}/${spreadsheetId}:batchUpdate`, {
      method: "POST",
      body: JSON.stringify({
        requests: missing.map((tab) => ({
          addSheet: {
            properties: { title: tab, gridProperties: { frozenRowCount: 1 } },
          },
        })),
      }),
    });
  }
  const toWrite = [...missing, ...emptyHeader];
  const data = [
    // A Categories tab added to an existing sheet starts with the default list.
    ...(missing.includes("Categories")
      ? [
          {
            range: `'Categories'!A2:D${DEFAULT_CATEGORIES.length + 1}`,
            values: defaultCategoryValues(),
          },
        ]
      : []),
    ...toWrite.map((tab) => ({
      range: `'${tab}'!A1:${columnLetter(TABS[tab].length)}1`,
      values: [[...TABS[tab]]],
    })),
    // New columns added to the layout later: write only the missing header cells at the end.
    ...shortHeader.map((c) => ({
      range: `'${c.tab}'!${columnLetter(c.from + 1)}1:${columnLetter(TABS[c.tab].length)}1`,
      values: [TABS[c.tab].slice(c.from)],
    })),
  ];
  if (data.length > 0) {
    await google(accessToken, `${SHEETS}/${spreadsheetId}/values:batchUpdate`, {
      method: "POST",
      body: JSON.stringify({ valueInputOption: "RAW", data }),
    });
  }
  await styleTabs(
    accessToken,
    spreadsheetId,
    missing.length ? await sheetMeta(accessToken, spreadsheetId) : meta,
  );
  // Report what is there now: repaired tabs count as ok.
  const repaired = new Set<string>([
    ...toWrite,
    ...shortHeader.map((c) => c.tab),
  ]);
  return checks.map((c) =>
    repaired.has(c.tab) ? { tab: c.tab, state: "ok" } : c,
  );
}

/**
 * Moves the app's own header row back to row 1 in tabs where rows were added above it. Only an exact
 * copy of the header is moved, and only rows move: nothing is deleted or overwritten. Returns the tabs fixed.
 */
async function moveHeadersBack(
  accessToken: string,
  spreadsheetId: string,
  meta: SheetMeta,
  tabs: TabName[],
): Promise<TabName[]> {
  if (!tabs.length) return [];
  const ranges = tabs
    .map(
      (t) =>
        `ranges=${encodeURIComponent(`'${t}'!A:${columnLetter(TABS[t].length)}`)}`,
    )
    .join("&");
  const values = await google<{ valueRanges: { values?: unknown[][] }[] }>(
    accessToken,
    `${SHEETS}/${spreadsheetId}/values:batchGet?${ranges}`,
  );
  const fixed: TabName[] = [];
  const requests = tabs.flatMap((tab, i) => {
    const at = misplacedHeader(tab, values.valueRanges[i]?.values ?? []);
    const sheetId = meta.sheets.find((s) => s.properties.title === tab)
      ?.properties.sheetId;
    if (at < 1 || sheetId === undefined) return [];
    fixed.push(tab);
    return [
      {
        moveDimension: {
          source: {
            sheetId,
            dimension: "ROWS",
            startIndex: at,
            endIndex: at + 1,
          },
          destinationIndex: 0,
        },
      },
    ];
  });
  if (!requests.length) return [];
  await google(accessToken, `${SHEETS}/${spreadsheetId}:batchUpdate`, {
    method: "POST",
    body: JSON.stringify({ requests }),
  });
  console.error(`header moved back to row 1: ${fixed.join(", ")}`);
  return fixed;
}

/** More frozen rows than this in an app tab is the bug above, not the user's choice: back to 1. */
const MAX_FROZEN = 3;

type SheetMeta = {
  sheets: {
    properties: {
      title: string;
      sheetId: number;
      gridProperties?: { frozenRowCount?: number };
    };
    bandedRanges?: unknown[];
    data?: { columnMetadata?: { hiddenByUser?: boolean }[] }[];
    conditionalFormats?: Parameters<typeof lookFixRequests>[2];
  }[];
};

function sheetMeta(
  accessToken: string,
  spreadsheetId: string,
): Promise<SheetMeta> {
  const fields =
    "sheets.properties.title,sheets.properties.sheetId,sheets.properties.gridProperties.frozenRowCount,sheets.bandedRanges.bandedRangeId,sheets.conditionalFormats,sheets.data.columnMetadata.hiddenByUser";
  return google<SheetMeta>(
    accessToken,
    `${SHEETS}/${spreadsheetId}?fields=${encodeURIComponent(fields)}`,
  );
}

/**
 * Gives the app's tabs their look (sheet-look.ts) once: a tab without banding hasn't had it yet. Only
 * formatting, so a failure is logged and the app still opens.
 */
async function styleTabs(
  accessToken: string,
  spreadsheetId: string,
  meta: SheetMeta,
): Promise<void> {
  const requests = meta.sheets
    .filter((s) => (TAB_NAMES as string[]).includes(s.properties.title))
    .flatMap((s) => {
      const tab = s.properties.title as TabName;
      // Not styled yet: the whole look. Styled by the first version: its repair (usually nothing).
      if (!s.bandedRanges?.length)
        return lookRequests(tab, s.properties.sheetId);
      return [
        ...lookFixRequests(tab, s.properties.sheetId, s.conditionalFormats),
        // Column A hidden by the first version: show it (new rows went above the header).
        ...(s.data?.[0]?.columnMetadata?.[0]?.hiddenByUser
          ? [showFirstColumn(s.properties.sheetId)]
          : []),
        // Rows added above the header joined the frozen rows: the tab can't scroll ("window too small").
        ...((s.properties.gridProperties?.frozenRowCount ?? 0) > MAX_FROZEN
          ? [
              {
                updateSheetProperties: {
                  properties: {
                    sheetId: s.properties.sheetId,
                    gridProperties: { frozenRowCount: 1 },
                  },
                  fields: "gridProperties.frozenRowCount",
                },
              },
            ]
          : []),
      ];
    });
  if (!requests.length) return;
  try {
    await google(accessToken, `${SHEETS}/${spreadsheetId}:batchUpdate`, {
      method: "POST",
      body: JSON.stringify({ requests }),
    });
  } catch (err) {
    console.error(
      "sheet look not applied",
      err instanceof Error ? err.message : err,
    );
  }
}
