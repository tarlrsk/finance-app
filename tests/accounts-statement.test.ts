import { describe, expect, it } from "vitest";
import { statementAccount } from "@/lib/finance/accounts";
import { emptySnapshot } from "@/lib/finance/model";
import { Session } from "@/lib/finance/session";
import { statementAccountFor } from "@/lib/finance/tools";
import { lookRequests } from "@/lib/sheet-look";

const KBANK_HEADER = [
  "--- page 1 ---",
  "   ชื่อบัญชี นาย สมชาย ใจดี                         เลขที่อ้างอิง   26122015299700000000",
  "           1/1 ถ.สุขุมวิท กรุงเทพฯ 10110          เลขที่บัญชีเงินฝาก 123-4-56789-0",
  "    01-09-26           ยอดยกมา                       57,205.35",
].join("\n");

describe("the account number printed on a statement", () => {
  it("reads full, masked and card numbers from the header", () => {
    expect(statementAccount(KBANK_HEADER)).toEqual({
      digits: "1234567890",
      last4: "7890",
    });
    expect(statementAccount("Statement Account xxx-x-x1234-x")?.last4).toBe(
      "1234",
    );
    expect(statementAccount("KTC Card No. 5555-XXXX-XXXX-4321")?.last4).toBe(
      "4321",
    );
  });

  it("finds none in a header without one (a reference number is not an account)", () => {
    expect(
      statementAccount("ชื่อบัญชี นาย สมชาย   เลขที่อ้างอิง 2612201529970000"),
    ).toBeUndefined();
  });

  const session = (accounts: { name: string; last4: string }[]) =>
    new Session({
      ...emptySnapshot(),
      accounts: accounts.map((a) => ({
        ...a,
        type: "bank" as const,
        statementDay: 0,
        note: "",
      })),
    });

  it("uses the account with those digits, whatever name the AI gave (a channel is not an account)", () => {
    const s = session([
      { name: "KBank · Savings · 7890", last4: "7890" },
      { name: "KBank · Savings · 5555", last4: "5555" },
    ]);
    expect(statementAccountFor(s, "MAKE by KBank", KBANK_HEADER)).toEqual({
      name: "KBank · Savings · 7890",
    });
  });

  it("gives the digits to a named account that has none, and refuses one with other digits", () => {
    const s = session([{ name: "KBank", last4: "" }]);
    expect(statementAccountFor(s, "KBank", KBANK_HEADER)).toEqual({
      name: "KBank",
    });
    expect(s.data.accounts[0].last4).toBe("7890");

    const other = session([{ name: "KBank · Savings · 5555", last4: "5555" }]);
    expect(
      statementAccountFor(other, "KBank · Savings · 5555", KBANK_HEADER),
    ).toMatchObject({ error: expect.stringMatching(/ending 7890/) });
  });
});

describe("the sheet's look", () => {
  const reqs = lookRequests("Transactions", 7);
  const hidden = reqs.flatMap((r) => {
    const u = r.updateDimensionProperties as
      | {
          range: { startIndex: number };
          properties: { hiddenByUser?: boolean };
        }
      | undefined;
    return u?.properties.hiddenByUser ? [u.range.startIndex] : [];
  });

  it("hides only the app's columns (Statement ref, Created at, Updated at; ID can't be hidden, it's first)", () => {
    expect(hidden).toEqual([9, 10, 11]);
  });

  it("formats dates and amounts, and colours by type, category and status columns", () => {
    const json = JSON.stringify(reqs);
    expect(json).toContain(
      '"startColumnIndex":1,"endColumnIndex":2},"cell":{"userEnteredFormat":{"numberFormat":{"type":"DATE"',
    );
    expect(json).toContain('=$D1=\\"income\\"');
    expect(json).toContain('=$E1=\\"Transfer\\"');
    expect(json).toContain('=$M1=\\"void\\"');
    expect(reqs.filter((r) => "addBanding" in r)).toHaveLength(1);
  });
});
