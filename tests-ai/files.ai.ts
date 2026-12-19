// AI check (npm run ai-check): slip photos and statements, real Claude calls on an in-memory sheet.
// The fixtures are made up (fake bank, names and numbers).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { addDays } from "@/lib/finance/dates";
import { asksSomething } from "@/lib/finance/notes";
import { TODAY, chat, saved, withDefault } from "./helpers";

const slip = {
  images: [{ mediaType: "image/png" as const, data: readFileSync(new URL("./fixtures/slip.png", import.meta.url)).toString("base64") }],
};

describe("slip photos", () => {
  // The slip is dated 18 Dec 2026; run on another day it still is a past date.
  it("records the amount, date and payee from a transfer slip", async () => {
    const { tx, route } = await chat("Record this photo", withDefault(), slip);
    expect(route).toEqual({ type: "route", route: "sonnet" });
    expect(tx).toHaveLength(1);
    expect(tx[0]).toMatchObject({ amount: 250, date: "2026-12-18", source: "slip", type: "expense" });
    expect(tx[0].merchant.toLowerCase()).toContain("somchai");
  });

  it("asks instead of saving twice when the payment is already noted", async () => {
    const note = saved({ id: "t_coffee", date: "2026-12-18", amount: 250, note: "กาแฟ", category: "Food" });
    const { tx, reply } = await chat("Record this photo", { ...withDefault(), transactions: [note] }, slip);
    expect(tx).toHaveLength(1);
    expect(asksSomething(reply), reply).toBe(true);
  });
});

// What the phone sends for a statement: the PDF's text, laid out in columns.
const STATEMENT = `--- page 1 ---
TEST BANK Statement of account No. xxx-x-x1234-x   Period 01/11/2026 - 30/11/2026
Date            Description                                      Withdrawal        Deposit           Balance
01/11/26        Balance brought forward                                                              12,000.00
03/11/26        POS 7-ELEVEN SUKHUMVIT                           85.00                               11,915.00
05/11/26        TRANSFER TO KTC CARD PAYMENT                     5,000.00                            6,915.00
10/11/26        TRANSFER TO MR SOMCHAI J.                        500.00                              6,415.00
25/11/26        SALARY ACME CO LTD                                                 30,000.00         36,415.00`;

const statementFile = {
  statement: { fileName: "nov-2026.pdf", fileHash: "c".repeat(64), pageCount: 1, text: STATEMENT },
};

describe("statements", () => {
  it("imports new lines, matches notes, asks about a close amount and mentions a note not on it", async () => {
    const note = saved({ id: "t_711", date: "2026-11-03", amount: 85, note: "7-11", account: "KBank" });
    // Logged as ฿480 but the statement says ฿500: asked about, not counted twice.
    const close = saved({ id: "t_gift", date: "2026-11-10", amount: 480, note: "ของขวัญ", category: "Shopping", account: "KBank" });
    // Logged for KBank but not on the statement: reported.
    const lost = saved({ id: "t_lost", date: "2026-11-15", amount: 120, note: "ร้านหมูกระทะ", account: "KBank" });
    const { store, reply } = await chat(
      "Import this statement",
      { ...withDefault(), transactions: [note, close, lost] },
      statementFile,
    );
    const tx = store.data.transactions;
    // The note is matched, not doubled.
    expect(tx.filter((t) => t.amount === 85)).toHaveLength(1);
    expect(tx.find((t) => t.id === "t_711")?.statementRef).not.toBe("");
    expect(tx.find((t) => t.amount === 30000)).toMatchObject({ category: "Salary", type: "income", account: "KBank" });
    expect(tx.find((t) => t.amount === 5000)).toMatchObject({ category: "Transfer", account: "KBank" });
    expect(tx.some((t) => t.amount === 12000)).toBe(false); // the opening balance is not a transaction
    expect(store.data.reviews.map((r) => r.amount)).toContain(500);
    expect(tx.filter((t) => t.amount === 500)).toHaveLength(0); // waits for the answer
    expect(reply).toMatch(/120|หมูกระทะ/); // the note that isn't on the statement is mentioned
    expect(store.data.imports).toMatchObject([{ account: "KBank", month: "2026-11", fileHash: "c".repeat(64) }]);
    expect(asksSomething(reply), reply).toBe(true);
  });

  const CARD = `--- page 1 ---
TEST CARD  Credit card statement  Card no. xxxx-xxxx-xxxx-1111   Statement date 21/11/2026
Trans date   Posting date   Description                         Amount (THB)
14/11/26     16/11/26       TMN* BANGKOK                         142.25
15/11/26     15/11/26       GRAB* A-8XYZ BANGKOK                 189.00`;
  const cardFile = { statement: { fileName: "card-nov.pdf", fileHash: "d".repeat(64), pageCount: 1, text: CARD } };
  const notes = [
    saved({ id: "t_711", date: "2026-11-14", amount: 142, note: "7-11", account: "Cash" }),
    saved({ id: "t_lunch", date: "2026-11-12", amount: 150, note: "ข้าวเที่ยง", account: "Cash" }),
  ];

  // What the user taught earlier (the app saves it when they explain a statement name).
  const taught = { key: "name_tmn_bangkok", value: "TrueMoney wallet, usually paying at 7-11", updatedAt: "" };

  it("judges a possible match with what the user taught: 'TMN* BANGKOK' 142.25 is the 7-11 note of 142", async () => {
    const { store, events } = await chat(
      "Import this statement",
      { ...withDefault(), transactions: notes, memory: [...(withDefault().memory ?? []), taught] },
      cardFile,
    );
    const t711 = store.data.transactions.find((t) => t.id === "t_711");
    expect(t711).toMatchObject({ amount: 142.25, category: "Food" });
    expect(t711?.account).not.toBe("Cash"); // moved to the card the statement is for
    expect(t711?.statementRef).not.toBe("");
    expect(store.data.transactions.filter((t) => Math.round(t.amount) === 142)).toHaveLength(1);
    // The lunch note is not the Grab ride.
    expect(store.data.transactions.find((t) => t.id === "t_lunch")?.statementRef).toBe("");
    const saved_ = events.find((e) => e.type === "saved");
    expect(JSON.stringify(saved_)).toContain("Matched:");
  });

  it("ask mode: suggests, but matches nothing without the user", async () => {
    const { store } = await chat(
      "Import this statement",
      {
        ...withDefault(),
        transactions: notes,
        memory: [...(withDefault().memory ?? []), taught, { key: "duplicate_mode", value: "ask", updatedAt: "" }],
      },
      cardFile,
    );
    expect(store.data.transactions.find((t) => t.id === "t_711")?.statementRef).toBe("");
    expect(store.data.reviews.some((r) => r.amount === 142.25 && r.question.includes("t_711"))).toBe(true);
  });

  it("settles a review item from the user's answer", async () => {
    const review = {
      id: "r_abc123",
      date: "2026-11-10",
      amount: 500,
      type: "expense" as const,
      description: "TRANSFER TO MR SOMCHAI J.",
      account: "KBank",
      question: "โอนให้ MR SOMCHAI J. 500 บาท คืออะไร?",
      status: "open" as const,
      createdAt: `${addDays(TODAY, -1)} 10:00:00`,
      resolvedAt: "",
      ref: "",
      source: "statement" as const,
      row: 2,
    };
    const { store } = await chat(
      [
        { role: "user", content: "Import this statement" },
        { role: "assistant", content: "นำเข้าแล้ว 3 รายการ มี 1 รายการให้เช็ก:\n1. 10 พ.ย. โอนให้ MR SOMCHAI J. ฿500 คืออะไร?" },
        { role: "user", content: "อันนั้นคืนเงินที่ยืมเพื่อนมา ไม่ต้องนับ" },
      ],
      { ...withDefault(), reviews: [review] },
    );
    expect(store.data.reviews[0].status).toBe("resolved");
    // Paying back a loan is not new spending: either skipped or recorded as Transfer.
    const added = store.data.transactions.filter((t) => t.amount === 500);
    expect(added.every((t) => t.category === "Transfer")).toBe(true);
  });
});
