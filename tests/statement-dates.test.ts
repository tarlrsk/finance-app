import { describe, expect, it } from "vitest";
import { contentForHistory, type ChatMessage } from "@/lib/client/chat-store";
import type { AccountType } from "@/lib/finance/accounts";
import { emptySnapshot, type Transaction } from "@/lib/finance/model";
import { Session } from "@/lib/finance/session";
import { parseRows, printedDate } from "@/lib/finance/statement-rows";

// A statement corrects the date of a note it confirms, but only with a date code can see printed.

const check = (text: string, given: string) => {
  const lines = text.split("\n");
  return printedDate(lines, lines.length, given);
};

describe("reading the printed date", () => {
  it.each([
    ["08/12/26  POS COFFEE  85.00"],
    ["08-12-2569 10:15 COFFEE 85.00"],
    ["08/12/69 COFFEE 85.00"],
    ["8/12 COFFEE 85.00"],
    ["2026-12-08 COFFEE 85.00"],
    ["8 Dec 26 COFFEE 85.00"],
    ["08DEC COFFEE 85.00"],
    ["8 ธ.ค. 2569 กาแฟ 85.00"],
  ])("reads %s", (text) => {
    expect(check(text, "2026-12-08")).toEqual({
      paid: "2026-12-08",
      both: false,
    });
  });

  it("doesn't confirm a date the AI read wrong (day, month and day swapped, or year)", () => {
    expect(check("08/12/26 COFFEE 85.00", "2026-12-09")).toBeUndefined();
    expect(check("08/12/26 COFFEE 85.00", "2026-08-12")).toBeUndefined();
    expect(check("08/12/26 COFFEE 85.00", "2025-12-08")).toBeUndefined();
    expect(check("COFFEE 85.00", "2026-12-08")).toBeUndefined();
    expect(check("31/02/26 COFFEE 85.00", "2026-03-03")).toBeUndefined();
  });

  it("uses the date above when a day's date is printed once", () => {
    const text = "08/12/26 LUNCH 60.00\n         COFFEE 85.00";
    expect(check(text, "2026-12-08")?.paid).toBe("2026-12-08");
    expect(check(text, "2026-12-07")).toBeUndefined();
  });

  it("takes the earlier of two printed dates as the purchase, whichever the AI gave, also over New Year", () => {
    const two = { paid: "2026-12-08", both: true };
    expect(check("08/12/26  10/12/26  SHOP 85.00", "2026-12-08")).toEqual(two);
    expect(check("08/12/26  10/12/26  SHOP 85.00", "2026-12-10")).toEqual(two);
    expect(check("10/12 08/12 SHOP 85.00", "2026-12-10")).toEqual(two);
    expect(check("31/12 02/01 SHOP 85.00", "2027-01-02")).toEqual({
      paid: "2026-12-31",
      both: true,
    });
  });
});

const note = (over: Partial<Transaction> = {}): Transaction => ({
  id: "t_0001",
  date: "2026-12-10",
  amount: 85,
  type: "expense",
  category: "Food",
  subcategory: "",
  merchant: "",
  note: "กาแฟ",
  description: "",
  account: "Test",
  source: "note",
  statementRef: "",
  createdAt: "",
  updatedAt: "",
  status: "active",
  row: 2,
  ...over,
});

const FILE = { fileName: "dec.pdf", fileHash: "a".repeat(64) };
const BANK = "08/12/26  POS COFFEE SHOP  85.00";
const CARD = "08/12/26  10/12/26  POS COFFEE SHOP  85.00";

function session(type: AccountType, transactions = [note()]) {
  const account = { name: "Test", type, last4: "", statementDay: 0, note: "" };
  const s = new Session({
    ...emptySnapshot(),
    transactions,
    accounts: [account],
  });
  s.statement = FILE;
  return s;
}

function importLine(s: Session, text: string, date = "2026-12-08") {
  const { lines, errors } = parseRows(
    `1|${date}|85|expense|Food||Coffee||`,
    text,
  );
  expect(errors).toEqual([]);
  return s.importStatement("Test", lines, FILE);
}

function match(type: AccountType, text: string, date?: string, n = note()) {
  const s = session(type, [n]);
  const summary = importLine(s, text, date);
  s.decideMatches(
    summary.toDecide.map((m) => ({
      match_id: m.match_id,
      decision: "same" as const,
      same_as_id: n.id,
      reason: "",
    })),
  );
  return { s, summary, tx: s.data.transactions[0] };
}

describe("a note confirmed by a statement", () => {
  it("bank account: gets the statement's date, and shows and remembers the old one", () => {
    const { s, summary, tx } = match("bank", BANK);
    expect(s.data.transactions).toHaveLength(1);
    expect(tx).toMatchObject({ date: "2026-12-08", statementRef: "dec.pdf" });
    expect(summary.matched[0].date).toEqual({
      note: "2026-12-10",
      statement: "2026-12-08",
      fixed: true,
    });
    expect(s.receipts[0]).toMatchObject({
      action: "linked",
      date: "2026-12-08",
      dateWas: "2026-12-10",
    });
    // The AI sees the old date in later messages, so "that wasn't the same one" can be undone.
    const m = { role: "assistant", content: "", receipts: s.receipts };
    expect(contentForHistory(m as unknown as ChatMessage)).toContain(
      "date was 2026-12-10",
    );
  });

  it("card with one printed date: keeps the user's date and says so", () => {
    const { s, summary, tx } = match("card", BANK);
    expect(tx).toMatchObject({ date: "2026-12-10", statementRef: "dec.pdf" });
    expect(summary.matched[0].date?.fixed).toBe(false);
    expect(s.receipts[0].dateWas).toBeUndefined();
  });

  it("card with both dates printed: gets the purchase date, even when the AI gave the posting date", () => {
    const wrong = note({ date: "2026-12-11" });
    expect(match("card", CARD, "2026-12-08", wrong).tx.date).toBe("2026-12-08");
    expect(match("card", CARD, "2026-12-10", wrong).tx.date).toBe("2026-12-08");
  });

  it("keeps the user's date when the AI's date isn't the printed one, or the kind of account is unknown", () => {
    expect(match("bank", BANK, "2026-12-09").tx.date).toBe("2026-12-10");
    expect(match("other", BANK).tx.date).toBe("2026-12-10");
  });

  it("says nothing about the date when it was right", () => {
    const { summary, s } = match("bank", BANK, undefined, note({ date: "2026-12-08" }));
    expect(summary.linked).toBe(1);
    expect(summary.matched[0].date).toBeUndefined();
    expect(s.receipts[0].dateWas).toBeUndefined();
  });

  it("the same lines sent again add nothing, also when the line is dated by posting", () => {
    for (const [type, text, date] of [
      ["bank", BANK, "2026-12-08"],
      ["card", CARD, "2026-12-10"],
    ] as const) {
      const first = match(type, text, date, note({ date: "2026-12-11" }));
      const again = session(type, first.s.data.transactions);
      expect(importLine(again, text, date)).toMatchObject({
        added: 0,
        skipped: 1,
        toDecide: [],
      });
    }
  });
});

describe("a To review line the user says is the same payment", () => {
  const settle = (type: AccountType, n = note()) => {
    const s = session(type, [n]);
    const item = s.addReview({
      date: "2026-12-08",
      amount: 85,
      type: "expense",
      description: "POS COFFEE SHOP",
      account: "Test",
      question: "Same?",
      ref: "dec.pdf",
      source: "statement",
    });
    s.confirmNote(s.data.transactions[0], item);
    return { s, tx: s.data.transactions[0] };
  };

  it("bank account: the date is corrected and shown", () => {
    const { s, tx } = settle("bank");
    expect(tx.date).toBe("2026-12-08");
    expect(s.notes.join()).toContain("date 10 Dec → 8 Dec");
    expect(s.receipts[0].dateWas).toBe("2026-12-10");
  });

  it("card, or a row another statement confirmed: the date stays", () => {
    expect(settle("card").tx.date).toBe("2026-12-10");
    expect(settle("card").s.notes.join()).toContain("kept your date 10 Dec");
    const { s, tx } = settle("bank", note({ statementRef: "nov.pdf" }));
    expect(tx.date).toBe("2026-12-10");
    expect(s.notes).toEqual([]);
  });
});
