import { afterEach, describe, expect, it, vi } from "vitest";
import { phoneErrorSchema } from "@/lib/chat-protocol";
import { linesSaved, savedAnywayText } from "@/lib/client/dropped";
import type { ImportRecord, WriteOp } from "@/lib/finance/model";
import { linesSavedSince } from "@/lib/finance/statements";

vi.mock("server-only", () => ({}));
const { SheetStore } = await import("@/lib/server/sheet-store");

// 2026-12-26, on the real app: a statement part was saved, but the connection dropped, the phone showed an
// error and the part was sent (and paid for) again.

const HASH = "a".repeat(64);
const record = (over: Partial<ImportRecord> = {}): ImportRecord => ({
  account: "Bank",
  month: "2026-12",
  fileName: "s.pdf",
  fileHash: HASH,
  rowsAdded: 9,
  rowsSkipped: 91,
  importedAt: "2026-12-26 21:13:20",
  ...over,
});
afterEach(() => vi.unstubAllGlobals());

describe("was the statement saved?", () => {
  it("counts only this file, from this reply on", () => {
    const imports = [
      record({ importedAt: "2026-12-26 21:12:25", rowsAdded: 50 }), // the part before
      record(),
      record({ month: "2027-01", rowsAdded: 2, rowsSkipped: 0 }), // same part, next month
      record({ fileHash: "b".repeat(64) }),
    ];
    expect(linesSavedSince(imports, HASH, "2026-12-26 21:12:26")).toBe(102);
    expect(linesSavedSince(imports, HASH, "2026-12-26 21:13:21")).toBeNull();
  });

  const now = async () => {};
  const answers = (...list: (number | null | "offline" | 401 | 502)[]) => {
    const f = vi.fn(async () => {
      const a = list.shift();
      if (a === "offline" || a === undefined)
        throw new TypeError("Load failed");
      if (a === 401 || a === 502) return new Response("{}", { status: a });
      return Response.json({ lines: a });
    });
    vi.stubGlobal("fetch", f);
    return f;
  };
  const ask = (signal = new AbortController().signal) =>
    linesSaved(HASH, "2026-12-26 21:12:26", signal, now);

  it("keeps looking while offline or while the server is still saving", async () => {
    const f = answers("offline", 502, null, 100);
    expect(await ask()).toBe(100);
    expect(f).toHaveBeenCalledTimes(4);
  });

  it("gives up when it never shows up, or when signed out", async () => {
    expect(await (answers(null, null, null, null, null), ask())).toBeNull();
    const f = answers(401, 100);
    expect(await ask()).toBeNull();
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("stops at once when the user taps Stop", async () => {
    const f = answers(100);
    const c = new AbortController();
    c.abort();
    expect(await ask(c.signal)).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it("says so, and mentions To review only at the end", () => {
    const first = savedAnywayText(100, { index: 1, count: 2 });
    expect(first).toContain("part 1 of 2 is saved in your sheet: 100 lines");
    expect(first).not.toContain("To review");
    expect(savedAnywayText(1)).toContain("the statement is saved");
    expect(savedAnywayText(17, { index: 2, count: 2 })).toContain("To review");
  });
});

describe("the Imported row", () => {
  const review = {
    id: "r_1",
    date: "2026-12-25",
    amount: 69,
    description: "x",
    account: "Bank",
    question: "?",
    status: "open",
    createdAt: "",
    resolvedAt: "",
    type: "expense",
    ref: "",
    source: "statement",
  } as const;
  const ops: WriteOp[] = [
    { kind: "add-import", record: record() },
    { kind: "add-review", item: { ...review } },
  ];
  const sheet = (failReview: boolean) => {
    const tabs: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      const tab = decodeURIComponent(String(url)).match(/'(.+)'!/)![1];
      if (tab === "To review") {
        await new Promise((r) => setTimeout(r, 10));
        if (failReview) return new Response("{}", { status: 400 });
      }
      tabs.push(tab);
      return Response.json({ updates: { updatedRange: `'${tab}'!A5:L5` } });
    });
    return tabs;
  };

  it("is written after everything else", async () => {
    const tabs = sheet(false);
    await new SheetStore("token", "sheet").commit(ops);
    expect(tabs).toEqual(["To review", "Imported"]);
  });

  it("is not written when something else couldn't be saved", async () => {
    const tabs = sheet(true);
    await expect(
      new SheetStore("token", "sheet").commit(ops),
    ).rejects.toThrow();
    expect(tabs).toEqual([]);
  });
});

it("an error report has no room for anything but the error", () => {
  const r = phoneErrorSchema.parse({
    kind: "chat",
    message: "Load failed",
    text: "กาแฟ 85",
  });
  expect(r).toEqual({ kind: "chat", message: "Load failed" });
});
