import { describe, expect, it } from "vitest";
import { contentForHistory, type ChatMessage } from "@/lib/client/chat-store";
import type { AccountType } from "@/lib/finance/accounts";
import { emptySnapshot, type Transaction } from "@/lib/finance/model";
import { Session } from "@/lib/finance/session";
import { runTool } from "@/lib/finance/tools";
import { parseRows, printedDate } from "@/lib/finance/statement-rows";

// A statement with another date than the note it confirms: the date is suggested, never changed by itself,
// and only a date code can see printed is suggested.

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

/** The statement's date suggested for the note, if any. */
const suggested = (m: { s: Session }) => m.s.dateSuggestions[0]?.statement_date;

const setDate = (s: Session, date: string) =>
  runTool(
    s,
    "update_transaction",
    {
      id: "t_0001",
      date,
      amount: null,
      type: null,
      category: null,
      subcategory: null,
      merchant: null,
      note: null,
      account: null,
      status: null,
    },
    "2026-12-26",
  );

describe("a note confirmed by a statement", () => {
  it("bank account: the statement's date is suggested, the user's stays", () => {
    const m = match("bank", BANK);
    expect(m.s.data.transactions).toHaveLength(1);
    expect(m.tx).toMatchObject({ date: "2026-12-10", statementRef: "dec.pdf" });
    expect(m.summary.matched[0].date).toEqual({
      note: "2026-12-10",
      statement: "2026-12-08",
      suggest: true,
    });
    expect(m.s.dateSuggestions).toEqual([
      {
        id: "t_0001",
        label: "กาแฟ",
        your_date: "2026-12-10",
        statement_date: "2026-12-08",
      },
    ]);
    // The AI sees the suggestion in later messages, so "yes, change it" works.
    const reply = { role: "assistant", content: "", receipts: m.s.receipts };
    expect(contentForHistory(reply as unknown as ChatMessage)).toContain(
      "the statement says 2026-12-08: date not changed",
    );
  });

  it("the AI can't change it in the same reply, only after the user answered", () => {
    const { s } = match("bank", BANK);
    expect(setDate(s, "2026-12-08").isError).toBe(true);
    expect(s.data.transactions[0].date).toBe("2026-12-10");

    const next = new Session(s.data); // the user's next message
    expect(setDate(next, "2026-12-08").isError).toBeFalsy();
    expect(next.data.transactions[0].date).toBe("2026-12-08");
  });

  it("card with one printed date: not suggested, but said", () => {
    const m = match("card", BANK);
    expect(m.tx).toMatchObject({ date: "2026-12-10", statementRef: "dec.pdf" });
    expect(m.summary.matched[0].date?.suggest).toBe(false);
    expect(suggested(m)).toBeUndefined();
  });

  it("card with both dates printed: suggests the purchase date, even when the AI gave the posting date", () => {
    const wrong = note({ date: "2026-12-11" });
    expect(suggested(match("card", CARD, "2026-12-08", wrong))).toBe("2026-12-08");
    expect(suggested(match("card", CARD, "2026-12-10", wrong))).toBe("2026-12-08");
  });

  it("suggests nothing when the AI's date isn't the printed one, or the kind of account is unknown", () => {
    expect(suggested(match("bank", BANK, "2026-12-09"))).toBeUndefined();
    expect(suggested(match("other", BANK))).toBeUndefined();
  });

  it("says nothing about the date when it was right", () => {
    const m = match("bank", BANK, undefined, note({ date: "2026-12-08" }));
    expect(m.summary.linked).toBe(1);
    expect(m.summary.matched[0].date).toBeUndefined();
    expect(suggested(m)).toBeUndefined();
  });

  it("after the user agreed, the same lines sent again add nothing, also when dated by posting", () => {
    for (const [type, text, date] of [
      ["bank", BANK, "2026-12-08"],
      ["card", CARD, "2026-12-10"],
    ] as const) {
      const first = match(type, text, date, note({ date: "2026-12-11" }));
      const rows = first.s.data.transactions.map((t) => ({
        ...t,
        date: suggested(first)!,
      }));
      expect(importLine(session(type, rows), text, date)).toMatchObject({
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
    expect(s.data.transactions[0].date).toBe("2026-12-10"); // never changed by itself
    return { s };
  };

  it("bank account: the date is suggested", () => {
    const m = settle("bank");
    expect(suggested(m)).toBe("2026-12-08");
    expect(m.s.notes.join()).toContain("your date 10 Dec, the statement says 8 Dec");
  });

  it("card: said, not suggested; a row another statement confirmed: nothing", () => {
    const card = settle("card");
    expect(suggested(card)).toBeUndefined();
    expect(card.s.notes.join()).toContain("may not be the day you paid");
    const done = settle("bank", note({ statementRef: "nov.pdf" }));
    expect(suggested(done)).toBeUndefined();
    expect(done.s.notes).toEqual([]);
  });
});
