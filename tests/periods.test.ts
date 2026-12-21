import { describe, expect, it } from "vitest";
import { emptySnapshot, type Transaction } from "@/lib/finance/model";
import {
  parseStartDay,
  periodContaining,
  periodOf,
} from "@/lib/finance/periods";
import { monthTotals } from "@/lib/finance/queries";
import { Session } from "@/lib/finance/session";
import { runTool } from "@/lib/finance/tools";

describe("month start day", () => {
  it.each([
    [1, "2027-01", "2027-01-01", "2027-01-31"],
    [5, "2027-01", "2027-01-05", "2027-02-04"],
    [25, "2027-01", "2026-12-25", "2027-01-24"],
    ["last", "2027-01", "2026-12-31", "2027-01-30"],
    ["last", "2027-03", "2027-02-28", "2027-03-30"],
    [30, "2027-03", "2027-02-28", "2027-03-29"], // no 30 Feb: the last day instead
    [1, "2028-02", "2028-02-01", "2028-02-29"],
  ] as const)("start %s: %s is %s to %s", (day, month, from, to) => {
    expect(periodOf(month, day)).toEqual({ month, from, to });
  });

  it("finds the period a date is in, so periods never overlap or leave gaps", () => {
    for (const day of [1, 5, 16, 25, 31, "last"] as const) {
      let p = periodContaining("2026-11-15", day);
      for (let i = 0; i < 14; i++) {
        const next = periodContaining(
          new Date(Date.parse(`${p.to}T00:00:00Z`) + 86_400_000)
            .toISOString()
            .slice(0, 10),
          day,
        );
        expect(next.from > p.to).toBe(true);
        expect(Date.parse(next.from) - Date.parse(p.to)).toBe(86_400_000);
        p = next;
      }
    }
    expect(periodContaining("2026-12-31", "last").month).toBe("2027-01");
    expect(periodContaining("2026-12-30", "last").month).toBe("2026-12");
  });

  it("reads the setting leniently; unclear means the 1st", () => {
    expect(parseStartDay("25")).toBe(25);
    expect(parseStartDay("last")).toBe("last");
    expect(parseStartDay("")).toBe(1);
    expect(parseStartDay("banana")).toBe(1);
    expect(parseStartDay("40")).toBe(1);
  });

  const tx = (
    date: string,
    amount: number,
    over: Partial<Transaction> = {},
  ): Transaction => ({
    id: date + amount,
    date,
    amount,
    type: "expense",
    category: "Food",
    merchant: "",
    note: "",
    account: "KBank",
    source: "note",
    statementRef: "",
    createdAt: "",
    updatedAt: "",
    status: "active",
    subcategory: "",
    description: "",
    ...over,
  });

  it("a salary on the last day counts for the next month", () => {
    const rows = [
      tx("2026-12-31", 40000, { type: "income", category: "Income" }),
      tx("2027-01-10", 35000),
      tx("2026-12-20", 100),
    ];
    expect(monthTotals(rows, "2027-01", "last")).toMatchObject({
      income: 40000,
      spent: 35000,
      from: "2026-12-31",
    });
    expect(monthTotals(rows, "2027-01")).toMatchObject({
      income: 0,
      spent: 35000,
    });
  });

  it("money in marked Transfer (a card payment received) is not income", () => {
    const rows = [
      tx("2027-01-05", 5000, { type: "income", category: "Transfer" }),
    ];
    expect(monthTotals(rows, "2027-01")).toMatchObject({
      income: 0,
      transfers: 5000,
    });
  });

  it("only accepts a day 1-31 or 'last' for the setting", () => {
    const s = new Session(emptySnapshot());
    expect(
      runTool(
        s,
        "save_memory",
        { key: "month_start_day", value: "next Friday" },
        "2026-12-19",
      ).isError,
    ).toBe(true);
    expect(
      runTool(
        s,
        "save_memory",
        { key: "month_start_day", value: "last" },
        "2026-12-19",
      ).isError,
    ).toBe(false);
    const r = JSON.parse(
      runTool(s, "read_month_totals", { month: "2027-01" }, "2026-12-19")
        .content,
    );
    expect(r).toMatchObject({ from: "2026-12-31", to: "2027-01-30" });
  });
});
