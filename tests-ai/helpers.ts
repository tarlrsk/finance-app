import Anthropic from "@anthropic-ai/sdk";
import { expect } from "vitest";
import type { Attachments, ChatEvent } from "@/lib/chat-protocol";
import { runChat } from "@/lib/finance/agent";
import { addDays, todayBangkok } from "@/lib/finance/dates";
import type { Snapshot, Transaction } from "@/lib/finance/model";
import { MemoryStore } from "@/lib/finance/store";

// Shared by the AI checks: real Claude calls on an in-memory sheet.

const client = new Anthropic();
export const TODAY = todayBangkok();
export const YESTERDAY = addDays(TODAY, -1);

export const withDefault = (): Partial<Snapshot> => ({
  memory: [{ key: "default_account", value: "Cash", updatedAt: "" }],
});

export const saved = (over: Partial<Transaction>): Transaction => ({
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
  subcategory: "",
  description: "",
  row: 2,
  ...over,
});

type Msg = { role: "user" | "assistant"; content: string };

export async function chat(text: string | Msg[], data: Partial<Snapshot> = withDefault(), attachments?: Attachments) {
  const store = new MemoryStore(data);
  const events: ChatEvent[] = [];
  const messages = typeof text === "string" ? [{ role: "user" as const, content: text }] : text;
  await runChat({ messages, attachments, store, client, send: (e) => events.push(e), today: TODAY });
  const reply = events.flatMap((e) => (e.type === "text" ? [e.text] : [])).join("");
  const route = events.find((e) => e.type === "route");
  const errors = events.filter((e) => e.type === "error" || e.type === "save_failed");
  expect(errors, `errors: ${JSON.stringify(errors)}`).toEqual([]);
  return { store, tx: store.data.transactions.filter((t) => t.status === "active"), reply, route, events };
}
