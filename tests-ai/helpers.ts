import { appendFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { expect } from "vitest";
import type { Attachments, ChatEvent } from "@/lib/chat-protocol";
import { runChat } from "@/lib/finance/agent";
import type { CalendarEvent } from "@/lib/finance/calendar";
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

export async function chat(text: string | Msg[], data: Partial<Snapshot> = withDefault(), attachments?: Attachments, summary?: string, calendar?: CalendarEvent[]) {
  const store = new MemoryStore(data);
  const events: ChatEvent[] = [];
  const messages = typeof text === "string" ? [{ role: "user" as const, content: text }] : text;
  const started = Date.now();
  // Like the app: only the events that touch the days asked for.
  const reader = calendar && { list: async (from: string, to: string) => calendar.filter((e) => e.start <= to && e.end >= from) };
  await runChat({ messages, attachments, summary, store, client, send: (e) => events.push(e), today: TODAY, calendar: reader });
  // What this reply cost, one line per reply (vitest hides console output of passing tests).
  const usd = events.flatMap((e) => (e.type === "usage" ? [e.usd] : [])).reduce((a, b) => a + b, 0);
  appendFileSync(
    "tests-ai/.usage.log",
    [
      new Date().toISOString(),
      events.find((e) => e.type === "route")?.route ?? "",
      attachments?.statement ? `statement ${attachments.statement.part ? `part ${attachments.statement.part.index}/${attachments.statement.part.count}` : ""}` : attachments?.images ? "photo" : "chat",
      (typeof text === "string" ? text : text.at(-1)!.content).slice(0, 40),
      `$${usd.toFixed(4)}`,
      `${((Date.now() - started) / 1000).toFixed(0)}s`,
    ].join("\t") + "\n",
  );
  const reply = events.flatMap((e) => (e.type === "text" ? [e.text] : [])).join("");
  const route = events.find((e) => e.type === "route");
  const errors = events.filter((e) => e.type === "error" || e.type === "save_failed");
  expect(errors, `errors: ${JSON.stringify(errors)}`).toEqual([]);
  return { store, tx: store.data.transactions.filter((t) => t.status === "active"), reply, route, events };
}
