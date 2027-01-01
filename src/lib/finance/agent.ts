// Handles one chat message: a saved rule logs a quick note without AI; otherwise Claude replies
// (Haiku for quick notes, Sonnet for questions) using the tools. Changes are written after the reply.
import Anthropic from "@anthropic-ai/sdk";
import { noCreditText, toDollars, type CostKind } from "@/lib/credit";
import type { Attachments, ChatEvent } from "@/lib/chat-protocol";
import {
  NEAR_AHEAD,
  NEAR_BACK,
  readEvents,
  shownEvents,
  type CalendarContext,
  type CalendarReader,
} from "@/lib/finance/calendar";
import { addDays, shortDate, todayBangkok } from "@/lib/finance/dates";
import { DEFAULT_ACCOUNT_KEY, type WriteOp } from "@/lib/finance/model";
import {
  asksSomething,
  findExactRule,
  parseQuickNote,
  clearRoute,
  type Route,
} from "@/lib/finance/notes";
import { SYSTEM_PROMPT, buildContext, liveBlock } from "@/lib/finance/prompt";
import { summaryBlock } from "@/lib/finance/summary";
import { triage } from "@/lib/finance/triage";
import { Session } from "@/lib/finance/session";
import type { FinanceStore } from "@/lib/finance/store";
import {
  AUTO_RULES_KEY,
  DUPLICATE_MODE_KEY,
  INSTRUCTIONS_KEY,
  PROFILE_KEY,
  USE_CALENDAR_KEY,
  calendarOnOf,
} from "@/lib/finance/settings";
import {
  READ_CALENDAR,
  WEB_SEARCH_TOOL,
  buildTools,
  readCalendar,
  runTool,
} from "@/lib/finance/tools";
import { describeStep, webStep } from "@/lib/finance/steps";
import {
  addUsage,
  emptyUsage,
  usageSoFar,
  type Usage,
} from "@/lib/finance/usage";
import { numberLines } from "@/lib/finance/statement-rows";
import {
  FOR_NOW_KEY,
  WORK_LIST_KEY,
  forNowOf,
  savedListOf,
  statusOf,
  workListOf,
} from "@/lib/finance/worklist";

export const MODELS: Record<Route, string> = {
  haiku: "claude-haiku-5-5",
  sonnet: "claude-sonnet-5-5",
};

const MAX_TURNS = 8;

export type ChatInput = {
  messages: { role: "user" | "assistant"; content: string }[];
  attachments?: Attachments;
  summary?: string; // the older part of the chat, summarised (see summary.ts)
  stopList?: boolean; // the ✕ on the "Going through" bar
  store: FinanceStore;
  client: Anthropic;
  send: (e: ChatEvent) => void;
  signal?: AbortSignal; // the Stop button (not a dropped connection)
  today?: string;
  /** A prepaid person's AI credit (micro-dollars left, null = unlimited) and how to charge a reply to it. */
  credit?: {
    left: number | null;
    charge: (usd: number, kind: CostKind) => Promise<number | null>;
  };
  /** The user's Google Calendar, only when they connected it. */
  calendar?: CalendarReader;
};

const isThai = (s: string) => /[\u0E00-\u0E7F]/.test(s);

export async function runChat(input: ChatInput) {
  const {
    messages,
    attachments,
    stopList,
    store,
    send,
    signal,
    today = todayBangkok(),
  } = input;
  const session = new Session(await store.load());
  const last = messages[messages.length - 1].content;
  session.userText = last;
  const previous =
    messages.length > 1 ? messages[messages.length - 2] : undefined;
  // What the previous reply saved: "delete that" right after is an undo, done without asking.
  if (previous?.role === "assistant")
    for (const m of previous.content.matchAll(/\[saved (t_[a-z0-9]+)/g))
      session.justSaved.add(m[1]);
  // Rows the chat still names, also deleted ones: their ids aren't used again.
  for (const m of messages)
    if (m.role === "assistant")
      for (const line of m.content.matchAll(
        /\[(?:saved|voided|deleted) t_\d+:/g,
      ))
        session.noteIds(line[0]);
  const hasFiles = Boolean(
    attachments?.images?.length || attachments?.statement,
  );
  const usage: Usage = emptyUsage(); // added up over every AI call of this reply
  let route: Route | undefined; // the model used, once the AI is called
  if (attachments?.images?.length) session.source = "slip";
  if (attachments?.statement) session.statement = attachments.statement;

  const calendarBefore = calendarOnOf(session.data);
  // Started now, waited for only just before the AI is called (a note on a saved rule never waits).
  const calendar =
    input.calendar && !attachments?.statement && !stopList
      ? readNearby(input.calendar, session, today)
      : undefined;

  try {
    // 0. The ✕ on the bar: end the list and the "for now" notes, no AI call.
    if (stopList) {
      const open = workListOf(session.data, today);
      const notes = forNowOf(session.data, today);
      if (open) session.saveMemory(WORK_LIST_KEY, "");
      if (notes.length) session.saveMemory(FOR_NOW_KEY, "");
      const thai = isThai(last);
      const skipped = open?.skipped.length ?? 0;
      send({
        type: "text",
        text: thai
          ? [
              open &&
                `หยุดไล่ "${open.title}" แล้ว (ทำไป ${open.done.length} จาก ${open.ids.length}${skipped ? `, ข้ามไว้ ${skipped} รายการ` : ""})`,
              notes.length &&
                `ยกเลิกที่สั่งไว้ชั่วคราว: ${notes.map((n) => n.text).join(", ")}`,
            ]
              .filter(Boolean)
              .join("\n") || "ไม่มีรายการที่กำลังไล่อยู่"
          : [
              open &&
                `Stopped "${open.title}" (${open.done.length} of ${open.ids.length} done${skipped ? `, ${skipped} skipped` : ""}).`,
              notes.length &&
                `Dropped the "for now" notes: ${notes.map((n) => n.text).join(", ")}.`,
            ]
              .filter(Boolean)
              .join("\n") || "No list is open.",
      });
      send({ type: "route", route: "rule" });
      return;
    }

    // 1. Quick note matching a saved rule: no AI call.
    const note = hasFiles ? null : parseQuickNote(last, today);
    const rule = note && findExactRule(note.label, session.data.rules);
    // (Skipped when the rule's category was removed from the Categories tab: then the AI asks.)
    if (
      note &&
      rule &&
      session.defaultAccount &&
      session.categories.fits(rule.type, rule.category)
    ) {
      session.addTransaction({
        date: note.date,
        amount: note.amount,
        type: rule.type,
        category: rule.category,
        subcategory: rule.subcategory,
        merchant: rule.merchant,
        note: note.label,
        account: session.defaultAccount,
      });
      send({ type: "text", text: isThai(last) ? "บันทึกแล้ว ✓" : "Saved ✓" });
      send({ type: "route", route: "rule" });
      return;
    }

    // 2. The same statement file sent again: the sheet already has it, so say so without paying the AI to
    // read it all again (a long file costs ~$0.30). A file in parts is checked line by line instead, since
    // a part may be sent again after a failure.
    const file = attachments?.statement;
    const before =
      file && !file.part ? session.importedBefore(file.fileHash) : undefined;
    if (before) {
      const when = before.importedAt.slice(0, 10);
      send({
        type: "text",
        text: isThai(last)
          ? `ไฟล์นี้นำเข้าไปแล้วเมื่อ ${when} (${before.account}): เพิ่ม ${before.rowsAdded} รายการ ไม่ได้เพิ่มอะไรซ้ำค่ะ`
          : `This file was already imported on ${when} (${before.account}): ${before.rowsAdded} added. Nothing was added again.`,
      });
      send({ type: "route", route: "rule" });
      return;
    }

    // 3. No AI credit left (a prepaid friend): say so instead of calling the AI, so nothing is spent.
    const credit = input.credit?.left;
    if (credit !== undefined && credit !== null && credit <= 0) {
      send({
        type: "text",
        text: noCreditText(toDollars(credit), isThai(last)),
      });
      send({ type: "credit", left: toDollars(credit) });
      send({ type: "route", route: "rule" });
      return;
    }

    // 4. Claude with tools. Photos and statements always go to Sonnet (amounts must be read exactly).
    const lastReply =
      previous?.role === "assistant" ? previous.content : undefined;
    route = hasFiles ? "sonnet" : clearRoute(last, lastReply);
    if (!route) {
      const asked = await triage(input.client, last, lastReply, signal);
      route = asked.route;
      Object.assign(usage, asked.usage); // part of what this reply cost
    }
    send({ type: "route", route });
    await runModel(route, { ...input, today }, session, usage, await calendar);
  } catch (err) {
    if (!signal?.aborted) {
      console.error("chat failed:", err instanceof Error ? err.message : err);
      send({ type: "error", message: friendlyError(err) });
    }
  } finally {
    // 5. Write everything from this message to the sheet, even if the reply was cut short.
    session.settleUndecided(); // possible matches nobody decided become questions, never guesses
    // A list whose last items were settled some other way is over: empty it in the sheet too.
    if (savedListOf(session.data, today) && !workListOf(session.data, today))
      session.endWorkList(today);
    // Always sent: the phone may still show a list that ended elsewhere.
    send({ type: "work_list", list: statusOf(session.data, today) });
    if (usage.calls) {
      send({ type: "usage", usd: usage.usd });
      // One line per reply in the server log (no message text: just sizes and cost).
      const kind = attachments?.statement
        ? "statement"
        : attachments?.images?.length
          ? "photo"
          : "chat";
      console.log(
        "ai-usage " +
          JSON.stringify({ kind, ...usage, usd: Number(usage.usd.toFixed(5)) }),
      );
      // Take the cost off the person's AI credit (a reply that was cut short still cost what it used).
      if (input.credit) {
        try {
          const left = await input.credit.charge(
            usage.usd,
            kind !== "chat" ? kind : route === "haiku" ? "simple" : "question",
          );
          if (left !== null) send({ type: "credit", left: toDollars(left) });
        } catch (err) {
          console.error(
            "credit charge failed:",
            err instanceof Error ? err.message : err,
          );
        }
      }
    }
    const calendarNow = calendarOnOf(session.data);
    await commit(
      session,
      store,
      send,
      calendarNow !== calendarBefore ? calendarNow : undefined,
    );
  }
}

/** Events near today. Never throws and never takes long: a calendar problem must not stop the reply. */
async function readNearby(
  calendar: CalendarReader,
  session: Session,
  today: string,
): Promise<CalendarContext> {
  if (!calendarOnOf(session.data)) return { state: "off" };
  const from = addDays(today, -NEAR_BACK);
  const to = addDays(today, NEAR_AHEAD);
  try {
    const events = await readEvents(calendar, from, to);
    for (const e of shownEvents(events, today))
      session.shownEvents.set(e.id, e);
    return { state: "read", from, to, events };
  } catch {
    return { state: "failed" }; // already logged (status only) where it was read
  }
}

async function runModel(
  route: Route,
  input: Omit<ChatInput, "store">,
  session: Session,
  usage: Usage,
  calendar?: CalendarContext,
) {
  const { client, send, signal, today = todayBangkok() } = input;
  const hasFiles = Boolean(
    input.attachments?.statement || input.attachments?.images?.length,
  );
  let wroteText = false;
  let cardsSent = 0;
  // Built once and kept identical for every turn of this reply: thinking blocks are tied to the exact
  // conversation (system prompt included), so it must not change mid-reply. Tool results carry the updates.
  // The open review items are listed only when the message is likely about them: the app just asked something, or
  // the last part of a statement is summed up. Else their number, and the AI reads them when it needs to.
  const before = input.messages.at(-2);
  const part = input.attachments?.statement?.part;
  const allReviews =
    (before?.role === "assistant" && asksSomething(before.content)) ||
    (part !== undefined && part.index === part.count);
  const { lasting, live } = buildContext(
    session.data,
    today,
    calendar,
    allReviews,
  );
  // Ordered by how often it changes, so the next message reads as much as possible from the cache: tools and
  // fixed instructions, the lasting part of the sheet, the chat, and the live part last (it isn't sent again
  // with the next message). A text block and not a "system" message: the fallback model may refuse those.
  const conversation: Anthropic.Beta.BetaMessageParam[] = input.messages.map(
    (m, i) => ({
      role: m.role,
      content:
        i === input.messages.length - 1
          ? [
              ...withAttachments(m.content, input.attachments ?? {}),
              { type: "text", text: liveBlock(live) },
            ]
          : m.content,
    }),
  );
  // Also fixed for the whole reply. read_calendar only when the calendar is connected and on.
  const reader =
    calendar && calendar.state !== "off" ? input.calendar : undefined;
  const tools = [...buildTools({ calendar: Boolean(reader) }), WEB_SEARCH_TOOL];

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    if (signal?.aborted) return; // stopped while a tool ran: don't start another call
    const stream = client.beta.messages.stream(
      {
        model: MODELS[route],
        // A statement, a long receipt or a screenshot of a bank list can have many lines (only what is used is billed).
        max_tokens: hasFiles ? 32000 : 8000,
        output_config: { effort: route === "haiku" ? "low" : "medium" },
        // A readable summary of the thinking, shown live under the reply (billed the same as hidden thinking).
        thinking: { type: "adaptive", display: "summarized" },
        system: [
          {
            type: "text",
            text: SYSTEM_PROMPT,
            cache_control: { type: "ephemeral" },
          },
          {
            type: "text",
            text: lasting,
            cache_control: { type: "ephemeral" },
          },
          ...(input.summary?.trim()
            ? [{ type: "text" as const, text: summaryBlock(input.summary) }]
            : []),
        ],
        tools,
        messages: conversation,
        // Also cache the whole request up to its last block (the 4th and last cache point allowed): each tool
        // step of this reply then reads the context, statement and earlier steps from cache (a tenth of the price) instead of paying again.
        cache_control: { type: "ephemeral" },
        // Sonnet 5.5: if a safety check declines by mistake, the API retries on a fallback model.
        ...(route === "sonnet"
          ? {
              betas: ["server-side-fallback-2026-07-01"],
              fallbacks: "default" as const,
            }
          : {}),
      },
      { signal },
    );

    let newBlock = true;
    // A statement's lines are written into one long tool call: count them as they come, so the user sees
    // it moving (and the connection is never quiet for long).
    let toolInput = "";
    let toolName = "";
    let lastProgress = 0;
    let arrived = ""; // everything written so far, to price a call that is cut short
    stream.on("streamEvent", (event) => {
      if (event.type === "content_block_delta") {
        const d = event.delta;
        if (d.type === "text_delta") arrived += d.text;
        else if (d.type === "thinking_delta") arrived += d.thinking;
        else if (d.type === "input_json_delta") arrived += d.partial_json;
      }
      if (event.type === "content_block_start") {
        newBlock = true;
        if (event.content_block.type === "server_tool_use")
          send({ type: "status", text: "web" });
        toolName =
          event.content_block.type === "tool_use"
            ? event.content_block.name
            : "";
        toolInput = "";
        if (toolName === "import_statement")
          send({ type: "progress", text: "Reading statement…" });
      } else if (
        event.type === "content_block_delta" &&
        event.delta.type === "input_json_delta" &&
        toolName === "import_statement"
      ) {
        toolInput += event.delta.partial_json;
        if (Date.now() - lastProgress > 2000) {
          lastProgress = Date.now();
          const lines = toolInput.match(/\d{4}-\d{2}-\d{2}/g)?.length ?? 0; // one date per row
          send({
            type: "progress",
            text: `Reading statement… ${lines} line${lines === 1 ? "" : "s"}`,
          });
        }
      }
    });
    stream.on("thinking", (text) => {
      if (text) send({ type: "thinking", text });
    });
    stream.on("text", (text) => {
      if (newBlock && wroteText) text = "\n\n" + text.trimStart();
      newBlock = false;
      wroteText = true;
      send({ type: "text", text });
    });

    let message;
    try {
      message = await stream.finalMessage();
    } catch (err) {
      // Stopped or cut off halfway: Claude still bills what it read and wrote, so it counts here too.
      const begun = stream.currentMessage;
      if (begun)
        Object.assign(
          usage,
          addUsage(usage, route, usageSoFar(begun.usage, arrived)),
        );
      throw err;
    }
    Object.assign(usage, addUsage(usage, route, message.usage));
    conversation.push({ role: "assistant", content: message.content });
    for (const block of message.content) {
      if (block.type === "server_tool_use" && block.name === "web_search") {
        send({
          type: "step",
          step: webStep(
            String((block.input as { query?: unknown })?.query ?? ""),
          ),
        });
      }
    }

    if (message.stop_reason === "tool_use") {
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const block of message.content) {
        if (block.type !== "tool_use") continue;
        send({ type: "status", text: block.name });
        const r =
          block.name === READ_CALENDAR && reader
            ? await readCalendar(session, reader, block.input, today)
            : runTool(session, block.name, block.input, today);
        send({ type: "step", step: describeStep(block.name, block.input, r) });
        while (cardsSent < session.cards.length)
          send({ type: "card", card: session.cards[cardsSent++] });
        results.push({
          type: "tool_result",
          tool_use_id: block.id,
          content: r.content,
          is_error: r.isError,
        });
      }
      conversation.push({ role: "user", content: results });
      continue;
    }
    if (message.stop_reason === "pause_turn") continue; // web search still working
    if (message.stop_reason === "refusal") {
      send({ type: "error", message: "The AI declined to answer this one." });
    } else if (message.stop_reason === "max_tokens") {
      send({
        type: "error",
        message:
          "The reply was too long and got cut off; the part it was still writing wasn't saved. Try fewer photos or lines at a time.",
      });
    }
    return;
  }
  send({
    type: "error",
    message: "That took too many steps. Try asking in a simpler way.",
  });
}

/** The newest user message with its photos or statement as content blocks. The chat up to here is cached. */
function withAttachments(
  text: string,
  a: Attachments,
): Anthropic.Beta.BetaContentBlockParam[] {
  const image = (img: {
    mediaType: "image/jpeg" | "image/png" | "image/webp";
    data: string;
  }) => ({
    type: "image" as const,
    source: {
      type: "base64" as const,
      media_type: img.mediaType,
      data: img.data,
    },
  });
  const blocks: Anthropic.Beta.BetaContentBlockParam[] = (a.images ?? []).map(
    image,
  );
  if (a.statement) {
    const st = a.statement;
    const part = st.part;
    blocks.push({
      type: "text",
      text:
        `Statement file "${st.fileName}" (${st.pageCount} pages).` +
        (part
          ? ` It is long, so the app sends it in ${part.count} parts, one message each; this is part ${part.index} of ${part.count}.` +
            " Import every transaction line in this part with import_statement (the account is in the header)." +
            (part.index < part.count
              ? ` More parts follow automatically: after importing (and decide_matches if needed), reply in one short line like "Part ${part.index} of ${part.count}: 52 added, 3 to review" and ask nothing yet.`
              : " This is the last part: summarise the whole statement in one or two lines (earlier parts' replies are above), then ask about the review items from all parts (they are in To review in the context).")
          : "") +
        (st.text.trim()
          ? ` Text read from the PDF on the phone, with line numbers (columns may be spaced out):\n<statement>\n${numberLines(st.text)}\n</statement>`
          : " The text could not be read; pictures of the pages follow."),
    });
    blocks.push(...(st.pageImages ?? []).map(image));
  }
  blocks.push({ type: "text", text, cache_control: { type: "ephemeral" } });
  return blocks;
}

async function commit(
  session: Session,
  store: FinanceStore,
  send: (e: ChatEvent) => void,
  calendarOn?: boolean, // set when this message turned the calendar on or off
) {
  if (session.ops.length === 0) {
    send({ type: "done" });
    return;
  }
  try {
    await store.commit(session.ops);
    send({
      type: "saved",
      receipts: session.receipts,
      notes: [
        ...describeImports(session),
        ...describeOtherWrites(session.ops),
        ...session.notes,
      ],
    });
    if (calendarOn !== undefined) send({ type: "calendar", on: calendarOn });
  } catch (err) {
    console.error("sheet write failed", err);
    send({
      type: "save_failed",
      message:
        "Couldn't save to your Google Sheet. Check the sheet, then send it again if it's missing.",
    });
  }
  send({ type: "done" });
}

function describeImports(session: Session): string[] {
  return session.imports.flatMap((s) => {
    const parts = [`${s.added} added`];
    if (s.linked) parts.push(`${s.linked} matched your notes`);
    if (s.skipped) parts.push(`${s.skipped} already in sheet`);
    if (s.inReview) parts.push(`${s.inReview} already in To review`);
    if (s.review.length) parts.push(`${s.review.length} to review`);
    if (s.notOnStatement.length)
      parts.push(`${s.notOnStatement.length} of your notes not on it`);
    return [
      `Statement ${s.account} ${s.months.join(", ")}: ${parts.join(", ")}`,
      ...s.matched.map(
        (m) =>
          `Matched: ${m.line} ฿${m.amount.toLocaleString("en-US")} = your note ${m.note} ฿${m.noteAmount.toLocaleString("en-US")}` +
          (Math.abs(m.amount - m.noteAmount) >= 0.005
            ? " (amount updated)"
            : "") +
          (m.date
            ? ` (your date ${shortDate(m.date.note)}, the statement says ${shortDate(m.date.statement)}` +
              (m.date.suggest ? "" : ", but that may not be the day you paid") +
              ": not changed)"
            : ""),
      ),
    ];
  });
}

function describeOtherWrites(ops: WriteOp[]): string[] {
  const settled = ops.filter(
    (o) =>
      (o.kind === "update-review" && !o.quiet) ||
      (o.kind === "add-review" && o.item.status === "resolved"),
  ).length;
  return [
    ...(settled
      ? [`${settled} review item${settled > 1 ? "s" : ""} settled`]
      : []),
    ...ops.flatMap((o) => {
      if (o.kind === "add-rule" || o.kind === "update-rule")
        return o.kind === "update-rule" && o.quiet
          ? []
          : [`Rule: “${o.rule.pattern}” → ${o.rule.category}`]; // else in session.notes
      if (o.kind === "add-memory" || o.kind === "update-memory") {
        const key = o.entry.key.toLowerCase();
        if (key === DEFAULT_ACCOUNT_KEY)
          return [`Default account: ${o.entry.value}`];
        if (key === INSTRUCTIONS_KEY) return ["Your instructions updated"];
        if (key === PROFILE_KEY) return ["Updated what I know about you"];
        if (key === AUTO_RULES_KEY)
          return [`Auto-save rules: ${o.entry.value}`];
        if (key === USE_CALENDAR_KEY)
          return [`Google Calendar: ${o.entry.value}`];
        if (key === DUPLICATE_MODE_KEY)
          return [
            `Duplicates: ${o.entry.value === "ask" ? "you decide" : "AI decides"}`,
          ];
        return [`Remembered: ${o.entry.key}`];
      }
      if (o.kind === "add-shared")
        return [
          o.item.direction === "they_owe"
            ? `${o.item.person} owes you ฿${o.item.amount.toLocaleString("en-US")}`
            : `You owe ${o.item.person} ฿${o.item.amount.toLocaleString("en-US")}`,
        ];
      if (o.kind === "update-shared" && !o.quiet)
        return [
          o.item.status === "settled"
            ? `Settled with ${o.item.person}`
            : `Still owed with ${o.item.person}: ฿${o.item.amount.toLocaleString("en-US")}`,
        ];
      if (o.kind === "add-budget" || o.kind === "update-budget")
        return [
          o.budget.amount > 0
            ? `Budget: ${o.budget.category} ฿${o.budget.amount.toLocaleString("en-US")}/month`
            : `Budget removed: ${o.budget.category}`,
        ];
      if (o.kind === "add-account") return [`Account added: ${o.account.name}`];
      if (o.kind === "add-person")
        return [
          `Remembered: ${o.person.name}${o.person.who === "me" ? " (you)" : ` (${o.person.who})`}`,
        ];
      if (o.kind === "update-person") return [`Updated: ${o.person.name}`];
      if (o.kind === "update-account")
        return o.quiet ? [] : [`Account updated: ${o.account.name}`];
      return [];
    }),
  ];
}

export function friendlyError(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError)
    return "The AI key is not set up correctly.";
  if (err instanceof Anthropic.RateLimitError)
    return "Too many requests right now. Try again in a minute.";
  if (err instanceof Anthropic.APIError && err.status === 529)
    return "The AI is busy. Try again in a moment.";
  if (err instanceof Anthropic.APIError && /usage limit/i.test(err.message))
    return "The app's monthly AI spending limit is reached. Raise it in the Anthropic Console (Settings → Limits).";
  if (
    err instanceof Anthropic.APIError &&
    /credit balance is too low/i.test(err.message)
  )
    return "The app's AI credit has run out. The owner can add more in the Anthropic Console (Plans & Billing).";
  if (err instanceof Anthropic.APIError)
    return `The AI request failed (${err.status ?? "network"}).`;
  return "Something went wrong.";
}
