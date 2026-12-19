// Handles one chat message: a saved rule logs a quick note without AI; otherwise Claude replies
// (Haiku for quick notes, Sonnet for questions) using the tools. Changes are written after the reply.
import Anthropic from "@anthropic-ai/sdk";
import type { ChatEvent } from "@/lib/chat-protocol";
import { todayBangkok } from "@/lib/finance/dates";
import { DEFAULT_ACCOUNT_KEY, type WriteOp } from "@/lib/finance/model";
import { findExactRule, parseQuickNote, routeMessage, type Route } from "@/lib/finance/notes";
import { SYSTEM_PROMPT, buildContext } from "@/lib/finance/prompt";
import { Session } from "@/lib/finance/session";
import type { FinanceStore } from "@/lib/finance/store";
import { TOOLS, WEB_SEARCH_TOOL, runTool } from "@/lib/finance/tools";

export const MODELS: Record<Route, string> = {
  haiku: "claude-haiku-5-5",
  sonnet: "claude-sonnet-5-5",
};

const MAX_TURNS = 8;

export type ChatInput = {
  messages: { role: "user" | "assistant"; content: string }[];
  store: FinanceStore;
  client: Anthropic;
  send: (e: ChatEvent) => void;
  signal?: AbortSignal;
  today?: string;
};

const isThai = (s: string) => /[\u0E00-\u0E7F]/.test(s);

export async function runChat({ messages, store, client, send, signal, today = todayBangkok() }: ChatInput) {
  const session = new Session(await store.load());
  const last = messages[messages.length - 1].content;
  const previous = messages.length > 1 ? messages[messages.length - 2] : undefined;

  try {
    // 1. Quick note matching a saved rule: no AI call.
    const note = parseQuickNote(last, today);
    const rule = note && findExactRule(note.label, session.data.rules);
    if (note && rule && session.defaultAccount) {
      session.addTransaction({
        date: note.date,
        amount: note.amount,
        type: rule.type,
        category: rule.category,
        merchant: rule.merchant,
        note: note.label,
        account: session.defaultAccount,
      });
      send({ type: "text", text: isThai(last) ? "บันทึกแล้ว ✓" : "Saved ✓" });
      send({ type: "route", route: "rule" });
      return;
    }

    // 2. Claude with tools.
    const route = routeMessage(last, previous?.role === "assistant" ? previous.content : undefined);
    send({ type: "route", route });
    await runModel(route, { messages, client, send, signal, today }, session);
  } catch (err) {
    if (!signal?.aborted) {
      console.error("chat failed:", err instanceof Error ? err.message : err);
      send({ type: "error", message: friendlyError(err) });
    }
  } finally {
    // 3. Write everything from this message to the sheet, even if the reply was cut short.
    await commit(session, store, send);
  }
}

async function runModel(route: Route, input: Omit<ChatInput, "store">, session: Session) {
  const { client, send, signal, today = todayBangkok() } = input;
  const conversation: Anthropic.Beta.BetaMessageParam[] = input.messages.map((m) => ({
    role: m.role,
    content: m.content,
  }));
  let wroteText = false;
  // Built once and kept identical for every turn of this reply: thinking blocks are tied to the exact
  // conversation (system prompt included), so it must not change mid-reply. Tool results carry the updates.
  const context = buildContext(session.data, today);

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const stream = client.beta.messages.stream(
      {
        model: MODELS[route],
        max_tokens: 8000,
        output_config: { effort: route === "haiku" ? "low" : "medium" },
        system: [
          { type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } },
          { type: "text", text: context },
        ],
        tools: [...TOOLS, WEB_SEARCH_TOOL],
        messages: conversation,
        // Sonnet 5.5: if a safety check declines by mistake, the API retries on a fallback model.
        ...(route === "sonnet" ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      },
      { signal },
    );

    let newBlock = true;
    stream.on("streamEvent", (event) => {
      if (event.type === "content_block_start") {
        newBlock = true;
        if (event.content_block.type === "server_tool_use") send({ type: "status", text: "web" });
      }
    });
    stream.on("text", (text) => {
      if (newBlock && wroteText) text = "\n\n" + text.trimStart();
      newBlock = false;
      wroteText = true;
      send({ type: "text", text });
    });

    const message = await stream.finalMessage();
    conversation.push({ role: "assistant", content: message.content });

    if (message.stop_reason === "tool_use") {
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const block of message.content) {
        if (block.type !== "tool_use") continue;
        send({ type: "status", text: block.name });
        const r = runTool(session, block.name, block.input, today);
        results.push({ type: "tool_result", tool_use_id: block.id, content: r.content, is_error: r.isError });
      }
      conversation.push({ role: "user", content: results });
      continue;
    }
    if (message.stop_reason === "pause_turn") continue; // web search still working
    if (message.stop_reason === "refusal") {
      send({ type: "error", message: "The AI declined to answer this one." });
    } else if (message.stop_reason === "max_tokens") {
      send({ type: "error", message: "The reply was cut off." });
    }
    return;
  }
  send({ type: "error", message: "That took too many steps. Try asking in a simpler way." });
}

async function commit(session: Session, store: FinanceStore, send: (e: ChatEvent) => void) {
  if (session.ops.length === 0) {
    send({ type: "done" });
    return;
  }
  try {
    await store.commit(session.ops);
    send({ type: "saved", receipts: session.receipts, notes: describeOtherWrites(session.ops) });
  } catch (err) {
    console.error("sheet write failed", err);
    send({
      type: "save_failed",
      message: "Couldn't save to your Google Sheet. Check the sheet, then send it again if it's missing.",
    });
  }
  send({ type: "done" });
}

function describeOtherWrites(ops: WriteOp[]): string[] {
  return ops.flatMap((o) => {
    if (o.kind === "add-rule" || o.kind === "update-rule")
      return [`Rule: “${o.rule.pattern}” → ${o.rule.category}`];
    if (o.kind === "add-memory" || o.kind === "update-memory")
      return [
        o.entry.key === DEFAULT_ACCOUNT_KEY
          ? `Default account: ${o.entry.value}`
          : `Remembered: ${o.entry.key}`,
      ];
    return [];
  });
}

export function friendlyError(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return "The AI key is not set up correctly.";
  if (err instanceof Anthropic.RateLimitError) return "Too many requests right now. Try again in a minute.";
  if (err instanceof Anthropic.APIError && err.status === 529) return "The AI is busy. Try again in a moment.";
  if (err instanceof Anthropic.APIError) return `The AI request failed (${err.status ?? "network"}).`;
  return "Something went wrong.";
}
