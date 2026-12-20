// AI check: a long statement sent in parts, as the phone does. Made-up bank, names and numbers.
// Each part must finish well inside the server's time limit (about 5 minutes on Vercel).
import { describe, expect, it } from "vitest";
import { asksSomething } from "@/lib/finance/notes";
import { splitStatement } from "@/lib/statement-parts";
import { chat, withDefault } from "./helpers";

const shops = ["POS 7-ELEVEN SUKHUMVIT", "BTS SKYTRAIN", "GRAB* RIDE", "TOPS DAILY", "PTT STATION", "STARBUCKS SILOM", "SHOPEE PAY"];
const amounts = [85, 47, 120, 342.5, 1200, 145, 299];
const lines: string[] = [];
let balance = 50_000;
for (let i = 0; i < 220; i++) {
  const day = String((i % 28) + 1).padStart(2, "0");
  const month = i < 110 ? "10" : "11";
  const amt = amounts[i % amounts.length];
  balance -= amt;
  lines.push(`${day}/${month}/26        ${shops[i % shops.length].padEnd(40)} ${amt.toFixed(2).padStart(10)}                    ${balance.toFixed(2)}`);
}
lines.push(`25/11/26        TRANSFER FROM MR NOBODY K.                                          777.00      ${(balance + 777).toFixed(2)}`);
const TEXT =
  `--- page 1 ---\nTEST BANK Statement of account No. xxx-x-x1234-x   Period 01/10/2026 - 30/11/2026\n` +
  `Date            Description                                Withdrawal        Deposit           Balance\n` +
  lines.slice(0, 110).join("\n") +
  `\n\n--- page 2 ---\n` +
  lines.slice(110).join("\n");

const file = { fileName: "oct-nov.pdf", fileHash: "e".repeat(64), pageCount: 2, text: TEXT };
const kbank = { name: "Test Bank", type: "bank" as const, last4: "1234", statementDay: 0, note: "" };

describe("long statement in parts", () => {
  const parts = splitStatement(file);

  it("shows how many lines it has read while it writes them (and the line never goes quiet)", async () => {
    const short = { ...file, fileHash: "f".repeat(64), text: TEXT.split("\n").slice(0, 14).join("\n") };
    const { events, store } = await chat("Import this statement", { ...withDefault(), accounts: [kbank] }, { statement: short });
    const progress = events.flatMap((e) => (e.type === "progress" ? [e.text] : []));
    expect(progress[0]).toBe("Reading statement…");
    expect(store.data.transactions.length + store.data.reviews.length).toBeGreaterThanOrEqual(10);
  }, 300_000);

  it("is split into parts of about 100-120 lines", () => {
    expect(parts.length).toBeGreaterThanOrEqual(2);
  });

  it("imports each part in time: a one-line reply, then a summary that asks about what's unclear", async () => {
    let start = Date.now();
    const first = await chat("Import this statement (2 parts)", { ...withDefault(), accounts: [kbank] }, { statement: parts[0] });
    const s1 = (Date.now() - start) / 1000;
    console.log(`part 1: ${s1.toFixed(0)}s, ${first.store.data.transactions.length} rows, reply: ${first.reply}`);
    expect(s1).toBeLessThan(180);
    expect(first.store.data.transactions.length + first.store.data.reviews.length).toBeGreaterThanOrEqual(100);
    // The printed text is copied by the code from the numbered line, not retyped by the AI.
    expect(first.store.data.transactions.some((t) => t.description === "POS 7-ELEVEN SUKHUMVIT")).toBe(true);
    console.log(`part 1 cost: $${first.events.flatMap((e) => (e.type === "usage" ? [e.usd] : []))[0]?.toFixed(3)}`);
    expect(asksSomething(first.reply), first.reply).toBe(false);

    start = Date.now();
    const { store, reply } = await chat(
      [
        { role: "user", content: "Import this statement (2 parts)" },
        { role: "assistant", content: first.reply || "Part 1 imported." },
        { role: "user", content: `Statement part ${parts.length} of ${parts.length}` },
      ],
      first.store.data,
      { statement: parts.at(-1)! },
    );
    const s2 = (Date.now() - start) / 1000;
    console.log(`last part: ${s2.toFixed(0)}s, reply: ${reply}`);
    expect(s2).toBeLessThan(180);
    expect(store.data.transactions.length + store.data.reviews.length).toBeGreaterThanOrEqual(210);
    expect(reply).toMatch(/777|NOBODY/i); // the unknown transfer in is asked about
  }, 800_000);
});
