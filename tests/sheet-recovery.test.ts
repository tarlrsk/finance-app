import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { SheetMissingError, ensureSheet } = await import("@/lib/server/sheets");
const { TABS, TAB_NAMES } = await import("@/lib/sheet-schema");

/** A fake Google API: which sheets exist and which this app's Drive search finds. */
function fakeGoogle(opts: { existing: string[]; found: string[] }) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      calls.push(`${init?.method ?? "GET"} ${u.replace(/\?.*/, "")}`);
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), { status });
      if (u.includes("drive/v3/files?"))
        return json({ files: opts.found.map((id) => ({ id })) });
      if (u.endsWith("/v4/spreadsheets") && init?.method === "POST")
        return json({ spreadsheetId: "new-sheet" });
      if (u.includes("drive/v3/files/")) return json({ id: "new-sheet" });
      const id = u.match(/spreadsheets\/([^/?:]+)/)?.[1] ?? "";
      if (!opts.existing.includes(id) && id !== "new-sheet")
        return json({ error: "not found" }, 404);
      if (u.includes("fields=sheets.properties.title"))
        return json({
          sheets: TAB_NAMES.map((title) => ({ properties: { title } })),
        });
      if (u.includes("values:batchGet"))
        return json({
          valueRanges: TAB_NAMES.map((t) => ({ values: [[...TABS[t]]] })),
        });
      return json({});
    }),
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("finding the user's sheet", () => {
  it("a missing remembered sheet is reported, not replaced by a new one", async () => {
    const calls = fakeGoogle({ existing: [], found: [] });
    await expect(ensureSheet("token", "old-sheet")).rejects.toBeInstanceOf(
      SheetMissingError,
    );
    expect(
      calls.some(
        (c) => c === "POST https://sheets.googleapis.com/v4/spreadsheets",
      ),
    ).toBe(false);
  });

  it("finds another sheet this app made (e.g. restored from the trash)", async () => {
    fakeGoogle({ existing: ["restored"], found: ["restored"] });
    expect((await ensureSheet("token", "old-sheet")).spreadsheetId).toBe(
      "restored",
    );
  });

  it("creates a sheet for a first sign-in, or when the user asks", async () => {
    fakeGoogle({ existing: [], found: [] });
    await expect(ensureSheet("token")).rejects.toBeInstanceOf(
      SheetMissingError,
    );
    expect(
      await ensureSheet("token", undefined, { mayCreate: true }),
    ).toMatchObject({ spreadsheetId: "new-sheet", created: true });
  });
});
