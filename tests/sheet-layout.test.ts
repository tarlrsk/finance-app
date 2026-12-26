import { afterEach, describe, expect, it, vi } from "vitest";
import type { Transaction, WriteOp } from "@/lib/finance/model";
import { TABS, TAB_NAMES, misplacedHeader } from "@/lib/sheet-schema";

vi.mock("server-only", () => ({}));
const { ensureSheet } = await import("@/lib/server/sheets");
const { SheetStore } = await import("@/lib/server/sheet-store");

// While column A is hidden, Google's append sees an empty tab and puts new rows above the header
// (2026-12-26, on a real sheet: the row in row 1 was then never read).

type Tab = { rows: unknown[][]; hiddenA: boolean; frozen: number };
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A small Google Sheets that behaves like the real one here: rows really move, and are really deleted. */
function fakeSheets(
  over: Partial<Record<string, Partial<Tab>>>,
  opts: { failMeta?: boolean } = {},
) {
  const tabs = new Map<string, Tab>(
    TAB_NAMES.map((t) => [
      t,
      { rows: [[...TABS[t]]], hiddenA: false, frozen: 1, ...over[t] },
    ]),
  );
  const names = [...tabs.keys()];
  const batches: R[][] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = new URL(String(url));
      const path = decodeURIComponent(u.pathname);
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      const json = (b: unknown, status = 200) =>
        new Response(JSON.stringify(b), { status });
      if (path.endsWith("values:batchGet"))
        return json({
          valueRanges: u.searchParams.getAll("ranges").map((r) => {
            const [, tab, a1] = r.match(/^'(.+)'!(.+)$/)!;
            const rows = tabs.get(tab)!.rows;
            const nums = a1.match(/\d+/g)?.map(Number);
            return {
              // As Google does: cells come back as text unless asked otherwise.
              values: (nums
                ? rows.slice(nums[0] - 1, nums[1] ?? undefined)
                : rows
              ).map((r) => r.map(String)),
            };
          }),
        });
      if (path.endsWith(":append")) {
        const tab = path.match(/'(.+)'!/)![1];
        const t = tabs.get(tab)!;
        const at = t.hiddenA ? 0 : t.rows.length;
        t.rows.splice(at, 0, ...body.values);
        if (at < t.frozen) t.frozen += body.values.length;
        return json({
          updates: {
            updatedRange: `${tab}!A${at + 1}:O${at + body.values.length}`,
          },
        });
      }
      if (path.endsWith("values:batchUpdate")) return json({});
      if (path.endsWith(":batchUpdate")) {
        batches.push(body.requests);
        for (const r of body.requests as R[]) {
          const of = (id: number) => tabs.get(names[id])!;
          if (r.deleteDimension) {
            const { sheetId, startIndex } = r.deleteDimension.range;
            of(sheetId).rows.splice(startIndex, 1);
          } else if (r.moveDimension) {
            const { sheetId, startIndex } = r.moveDimension.source;
            const t = of(sheetId);
            const [row] = t.rows.splice(startIndex, 1);
            t.rows.splice(r.moveDimension.destinationIndex, 0, row);
            if (startIndex >= t.frozen) t.frozen++; // as Google does (tested)
          } else if (
            r.updateDimensionProperties?.properties.hiddenByUser === false
          )
            of(r.updateDimensionProperties.range.sheetId).hiddenA = false;
          else if (r.updateSheetProperties)
            of(r.updateSheetProperties.properties.sheetId).frozen =
              r.updateSheetProperties.properties.gridProperties.frozenRowCount;
        }
        return json({});
      }
      if (opts.failMeta) return json({ error: "busy" }, 503);
      return json({
        sheets: names.map((title, sheetId) => ({
          properties: {
            title,
            sheetId,
            gridProperties: { frozenRowCount: tabs.get(title)!.frozen },
          },
          bandedRanges: [{ bandedRangeId: 1 }],
          data: [
            { columnMetadata: [{ hiddenByUser: tabs.get(title)!.hiddenA }] },
          ],
        })),
      });
    }),
  );
  const ids = (tab: string) =>
    tabs.get(tab)!.rows.map((r) => String(r[0]).replace(/^'/, ""));
  return { tabs, ids, batches };
}

const HEADER = [...TABS.Transactions];
const row = (id: string) => [id, "2026-12-05", 60];
const tx = (id: string): Transaction => ({
  id,
  date: "2026-12-05",
  amount: 60,
  type: "expense",
  category: "Food",
  subcategory: "",
  merchant: "",
  note: "",
  account: "Cash",
  description: "",
  source: "note",
  statementRef: "",
  createdAt: "",
  updatedAt: "",
  status: "active",
});
const del = (id: string, at: number): WriteOp => ({
  kind: "delete",
  tab: "Transactions",
  row: at,
  key: [id],
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("finding a header that was pushed down", () => {
  it("finds the app's own header, not one in row 1 or one the user changed", () => {
    const find = (rows: unknown[][]) => misplacedHeader("Transactions", rows);
    expect(find([row("t_3"), row("t_2"), HEADER, row("t_1")])).toBe(2);
    expect(find([HEADER, row("t_1")])).toBe(-1);
    expect(find([row("t_2"), ["My ID", ...HEADER.slice(1)]])).toBe(-1);
    expect(find([])).toBe(-1);
  });
});

describe("opening the app", () => {
  it("moves the header back to row 1, shows column A and unfreezes the rows, keeping every row", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const g = fakeSheets({
      Transactions: {
        rows: [row("t_3"), row("t_4"), row("t_1"), row("t_2"), HEADER, row("t_0")],
        hiddenA: true,
        frozen: 5,
      },
      Shared: { hiddenA: true },
    });
    const { tabs } = await ensureSheet("token", "sheet");
    expect(tabs.every((t) => t.state === "ok")).toBe(true);
    expect(g.ids("Transactions")).toEqual(["ID", "t_3", "t_4", "t_1", "t_2", "t_0"]);
    expect(g.tabs.get("Transactions")).toMatchObject({ hiddenA: false, frozen: 1 });
    expect(g.tabs.get("Shared")!.hiddenA).toBe(false);
  });

  it("changes nothing in a sheet that is right, and reports a header the user changed", async () => {
    const changed = [["My ID", ...HEADER.slice(1)], row("t_1")];
    const g = fakeSheets({ Transactions: { rows: changed } });
    const { tabs } = await ensureSheet("token", "sheet");
    expect(tabs.find((t) => t.tab === "Transactions")?.state).toBe(
      "header-mismatch",
    );
    expect(g.batches).toEqual([]);
  });
});

describe("saving while column A is hidden", () => {
  const rows = () => [HEADER, row("t_1"), row("t_2"), row("t_3")];
  const add: WriteOp[] = ["t_4", "t_5"].map((id) => ({
    kind: "add-transaction",
    tx: tx(id),
  }));

  it("deletes the right rows and puts the header back at once", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const g = fakeSheets({ Transactions: { rows: rows(), hiddenA: true } });
    const store = new SheetStore("token", "sheet");
    await store.commit([...add, del("t_1", 2), del("t_3", 4)]);
    expect(g.ids("Transactions")).toEqual(["ID", "t_4", "t_5", "t_2"]);
    // The next save goes under the last row again.
    await store.commit([{ kind: "add-transaction", tx: tx("t_6") }]);
    expect(g.ids("Transactions")).toEqual(["ID", "t_4", "t_5", "t_2", "t_6"]);
  });

  it("a repair that fails doesn't make the save fail", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const g = fakeSheets(
      { Transactions: { rows: rows(), hiddenA: true } },
      { failMeta: true },
    );
    await new SheetStore("token", "sheet").commit(add);
    expect(g.ids("Transactions")).toContain("t_4");
  });

  it("a normal save is unchanged: rows at the end, deletes by their own row, no repair", async () => {
    const g = fakeSheets({ Transactions: { rows: rows() } });
    await new SheetStore("token", "sheet").commit([...add, del("t_2", 3)]);
    expect(g.ids("Transactions")).toEqual(["ID", "t_1", "t_3", "t_4", "t_5"]);
    expect(g.batches).toHaveLength(1);
  });
});
