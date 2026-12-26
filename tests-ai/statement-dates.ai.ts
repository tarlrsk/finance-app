// AI check: a statement with another date than the note it confirms: asked first, changed after a yes.
// Made-up bank, names and numbers.
import { describe, expect, it } from "vitest";
import { contentForHistory, type ChatMessage } from "@/lib/client/chat-store";
import { asksSomething } from "@/lib/finance/notes";
import { chat, saved, withDefault } from "./helpers";

const account = (name: string, type: "bank" | "card") => ({ name, type, last4: "1234", statementDay: 0, note: "" });
const statement = (fileName: string, text: string) => ({
  statement: { fileName, fileHash: "9".repeat(64), pageCount: 1, text },
});

const BANK = statement(
  "nov-2026.pdf",
  `--- page 1 ---
TEST BANK Statement of account No. xxx-x-x1234-x   Period 01/11/2026 - 30/11/2026
Date            Description                                      Withdrawal        Deposit           Balance
01/11/26        Balance brought forward                                                              12,000.00
08/11/26        POS CAFE AMAZON SILOM                            85.00                               11,915.00
20/11/26        POS TOPS DAILY                                   342.50                              11,572.50`,
);
const CARD = statement(
  "card-nov.pdf",
  `--- page 1 ---
TEST CARD  Credit card statement  Card no. xxxx-xxxx-xxxx-1234   Statement date 21/11/2026
Trans date   Posting date   Description                         Amount (THB)
08/11/26     10/11/26       CAFE AMAZON SILOM                    85.00
15/11/26     16/11/26       TOPS DAILY                           342.50`,
);

const coffee = (name: string) =>
  saved({ id: "t_0001", date: "2026-11-11", amount: 85, note: "กาแฟ amazon", merchant: "Cafe Amazon", account: name });

describe("a note with the wrong date", () => {
  it("bank: asks before changing the date, isn't doubled, and changes it after a yes", async () => {
    const data = { ...withDefault(), accounts: [account("Test Bank", "bank")], transactions: [coffee("Test Bank")] };
    const first = await chat("Import this statement", data, BANK);
    expect(first.tx.filter((t) => t.amount === 85)).toHaveLength(1);
    const note = first.tx.find((t) => t.id === "t_0001");
    expect(note?.date).toBe("2026-11-11");
    // Not linked: show whether the AI was unsure (a question in To review) or something else went wrong.
    const why = JSON.stringify({ reviews: first.store.data.reviews, steps: first.events.filter((e) => e.type === "step"), reply: first.reply }, null, 1);
    expect(note?.statementRef, why).not.toBe("");
    expect(asksSomething(first.reply), first.reply).toBe(true);
    expect(first.reply).toMatch(/\b0?8\b/); // names the statement's date
    const event = first.events.find((e) => e.type === "saved");
    if (event?.type !== "saved") throw new Error("nothing saved");

    const shown = { role: "assistant", content: first.reply, receipts: event.receipts } as ChatMessage;
    const yes = await chat(
      [
        { role: "user", content: "Import this statement" },
        { role: "assistant", content: contentForHistory(shown) },
        { role: "user", content: "yes, change the coffee date" },
      ],
      first.store.data,
    );
    expect(yes.tx.find((t) => t.id === "t_0001")?.date, yes.reply).toBe("2026-11-08");
  }, 240_000);

  it("card with both dates printed: asks about the purchase date", async () => {
    const data = { ...withDefault(), accounts: [account("Test Card", "card")], transactions: [coffee("Test Card")] };
    const { tx, reply } = await chat("Import this statement", data, CARD);
    expect(tx.filter((t) => t.amount === 85)).toHaveLength(1);
    expect(tx.find((t) => t.id === "t_0001")?.date).toBe("2026-11-11");
    expect(asksSomething(reply), reply).toBe(true);
    expect(reply).toMatch(/\b0?8\b/);
  }, 180_000);
});
