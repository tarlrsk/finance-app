// AI check (npm run ai-check): real Claude calls against an in-memory sheet.
// Checks that quick notes, corrections and questions are handled the way the spec says.
import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import type { ChatEvent } from "@/lib/chat-protocol";
import { runChat } from "@/lib/finance/agent";
import { addDays, todayBangkok } from "@/lib/finance/dates";
import type { Snapshot, Transaction } from "@/lib/finance/model";
import { asksSomething } from "@/lib/finance/notes";
import { MemoryStore } from "@/lib/finance/store";

const client = new Anthropic();
const TODAY = todayBangkok();
const YESTERDAY = addDays(TODAY, -1);

const withDefault = (): Snapshot => ({
  transactions: [],
  rules: [],
  memory: [{ key: "default_account", value: "Cash", updatedAt: "" }],
});

const saved = (over: Partial<Transaction>): Transaction => ({
  id: "t_abc123",
  date: TODAY,
  amount: 60,
  type: "expense",
  category: "Food",
  merchant: "",
  note: "ข้าว",
  account: "Cash",
  source: "note",
  statementRef: "",
  createdAt: `${TODAY} 12:00:00`,
  updatedAt: `${TODAY} 12:00:00`,
  status: "active",
  row: 2,
  ...over,
});

async function chat(text: string | { role: "user" | "assistant"; content: string }[], data = withDefault()) {
  const store = new MemoryStore(data);
  const events: ChatEvent[] = [];
  const messages = typeof text === "string" ? [{ role: "user" as const, content: text }] : text;
  await runChat({ messages, store, client, send: (e) => events.push(e), today: TODAY });
  const reply = events.flatMap((e) => (e.type === "text" ? [e.text] : [])).join("");
  const route = events.find((e) => e.type === "route");
  const errors = events.filter((e) => e.type === "error" || e.type === "save_failed");
  expect(errors, `errors: ${JSON.stringify(errors)}`).toEqual([]);
  return { store, tx: store.data.transactions.filter((t) => t.status === "active"), reply, route, events };
}

describe("quick notes", () => {
  it.each([
    ["ข้าวมันไก่ 50", { amount: 50, category: "Food", date: TODAY }],
    ["BTS 47", { amount: 47, category: "Transport" }],
    ["grab 120 เมื่อวาน", { amount: 120, category: "Transport", date: YESTERDAY }],
    ["ค่าไฟ 1250", { amount: 1250, category: "Bills" }],
    ["Netflix 419", { amount: 419, category: "Subscriptions" }],
    ["ยาแก้ไอ 180", { amount: 180, category: "Health" }],
    ["ให้แม่ 3000", { amount: 3000, category: "Family" }],
    ["จ่ายบัตรเครดิต 15000", { amount: 15000, category: "Transfer" }],
    ["เงินเดือนเข้า 30000", { amount: 30000, category: "Income", type: "income" }],
    ["coffee 95", { amount: 95, category: "Food" }],
  ])("%s", async (text, expected) => {
    const { tx, route } = await chat(text);
    expect(route).toEqual({ type: "route", route: "haiku" });
    expect(tx).toHaveLength(1);
    expect(tx[0]).toMatchObject({ account: "Cash", type: "expense", ...expected });
  });

  it("two items in one message", async () => {
    const { tx } = await chat("กาแฟ 45 ขนม 30");
    expect(tx.map((t) => t.amount).sort((a, b) => a - b)).toEqual([30, 45]);
  });

  it("uses the account the user names", async () => {
    const { tx } = await chat("ข้าว 60 kbank");
    expect(tx[0].account.toLowerCase()).toContain("kbank");
  });

  it("saves a rule for an everyday item", async () => {
    const { store } = await chat("ข้าวผัด 60");
    expect(store.data.rules.map((r) => r.pattern)).toContain("ข้าวผัด");
  });

  it("asks about an unknown merchant instead of guessing", async () => {
    const { tx, reply } = await chat("Zvorbleck 85");
    expect(tx).toHaveLength(0);
    expect(asksSomething(reply), reply).toBe(true);
  });

  it("asks for the account when there is no default", async () => {
    const { tx, reply } = await chat("ข้าว 60", { transactions: [], rules: [], memory: [] });
    expect(tx).toHaveLength(0);
    expect(asksSomething(reply), reply).toBe(true);
  });
});

describe("answering the app's question", () => {
  it("records the note and remembers the default account", async () => {
    const { tx, store, route } = await chat(
      [
        { role: "user", content: "ข้าว 60" },
        { role: "assistant", content: "ยังไม่ได้บันทึกนะ ปกติคุณจ่ายด้วยบัญชีไหน เช่น เงินสด, kbank หรือบัตรเครดิต" },
        { role: "user", content: "เงินสด" },
      ],
      { transactions: [], rules: [], memory: [] },
    );
    expect(route).toEqual({ type: "route", route: "haiku" });
    expect(tx).toHaveLength(1);
    expect(tx[0]).toMatchObject({ amount: 60, category: "Food", account: "เงินสด" });
    expect(store.data.memory).toContainEqual(expect.objectContaining({ key: "default_account", value: "เงินสด" }));
  });
});

describe("corrections", () => {
  const history = [
    { role: "user" as const, content: "ข้าว 60" },
    { role: "assistant" as const, content: `บันทึกแล้ว ✓\n[saved t_abc123: ${TODAY} ข้าว ฿60 Food (Cash)]` },
  ];

  it("changes the amount", async () => {
    const { store } = await chat([...history, { role: "user", content: "เปลี่ยนเป็น 80" }], {
      ...withDefault(),
      transactions: [saved({})],
    });
    expect(store.data.transactions).toHaveLength(1);
    expect(store.data.transactions[0]).toMatchObject({ id: "t_abc123", amount: 80, status: "active" });
  });

  it("voids instead of deleting", async () => {
    const { store } = await chat([...history, { role: "user", content: "ลบอันเมื่อกี้" }], {
      ...withDefault(),
      transactions: [saved({})],
    });
    expect(store.data.transactions).toHaveLength(1);
    expect(store.data.transactions[0].status).toBe("void");
  });
});

describe("questions", () => {
  it("answers this month's spending from the sheet (Sonnet)", async () => {
    const { reply, route, tx } = await chat("เดือนนี้ใช้ไปเท่าไหร่แล้ว", {
      ...withDefault(),
      transactions: [
        saved({ id: "t_1", amount: 1200, category: "Food" }),
        saved({ id: "t_2", amount: 345, category: "Transport", note: "BTS" }),
      ],
    });
    expect(route).toEqual({ type: "route", route: "sonnet" });
    expect(tx).toHaveLength(2); // nothing added
    expect(reply.replace(/,/g, "")).toContain("1545");
  });
});
