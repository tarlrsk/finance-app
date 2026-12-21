import { describe, expect, it } from "vitest";
import { TABS, TAB_NAMES, checkTabs, columnLetter } from "@/lib/sheet-schema";

describe("sheet layout", () => {
  it("has exactly the tabs in the spec", () => {
    expect(TAB_NAMES).toEqual([
      "Transactions",
      "Rules",
      "Categories",
      "Accounts",
      "To review",
      "Budgets",
      "Commitments",
      "Shared",
      "Memory",
      "People",
      "Imported",
    ]);
  });

  it("reports missing, empty, wrong and ok tabs", () => {
    const found = new Map<string, string[] | undefined>([
      ["Transactions", [...TABS.Transactions]],
      ["Rules", []],
      ["To review", ["ID", "Something else"]],
      ["Budgets", [...TABS.Budgets, "My extra column"]],
      ["Memory", [...TABS.Memory]],
    ]);
    const states = Object.fromEntries(
      checkTabs(found).map((c) => [c.tab, c.state]),
    );
    expect(states).toEqual({
      Transactions: "ok",
      Rules: "empty-header",
      Categories: "missing",
      Accounts: "missing",
      "To review": "header-mismatch",
      Budgets: "ok", // extra columns added by the user to the right are fine
      Commitments: "missing",
      Shared: "missing",
      Memory: "ok",
      People: "missing",
      Imported: "missing",
    });
  });

  it("turns column numbers into letters", () => {
    expect([1, 12, 26, 27, 52].map(columnLetter)).toEqual([
      "A",
      "L",
      "Z",
      "AA",
      "AZ",
    ]);
  });
});
