import { z } from "zod";
import type { WorkListStatus } from "@/lib/finance/worklist";
import type { Card } from "@/lib/finance/cards";
import type { Receipt } from "@/lib/finance/model";
import type { Step } from "@/lib/finance/steps";

// What the phone sends to /api/chat, and what streams back.
// History lives on the phone; only the last few messages are sent with each request.

export const MAX_HISTORY = 30; // ~15 back-and-forths; a list gone through one by one is kept in the sheet
// Old messages fall out this many at a time, not one by one: while the start stays the same, Claude reads the
// history from its cache.
export const HISTORY_STEP = 10;
export const MAX_MESSAGE_CHARS = 4000;

// Older messages are folded into a running summary, kept on the phone and sent with every message.
// It is written a little before messages fall out of the last MAX_HISTORY, so there is no gap.
export const MAX_SUMMARY_CHARS = 4000;
const SUMMARIZE_AT = MAX_HISTORY - 2; // this many messages not in the summary yet: time to write it
const SUMMARY_LEAVES = 8; // the newest messages, left for the next time
const MAX_SUMMARY_MESSAGES = 60; // in one request (a long chat from before this existed takes several)
const SUMMARY_MESSAGE_CHARS = 2000;

// Attachments ride on the newest message only and are never stored on the server.
// Vercel accepts request bodies up to 4.5 MB, so the phone shrinks photos and keeps the total under 4 MB.
export const MAX_BODY_BYTES = 4_000_000;
export const MAX_IMAGES = 8;
export const MAX_STATEMENTS = 10; // added at once; the phone sends them one request at a time
export const MAX_STATEMENT_PAGES = 30;
export const MAX_STATEMENT_TEXT = 150_000;

const imageSchema = z.object({
  mediaType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  data: z.string().min(1).max(MAX_BODY_BYTES), // base64
});

export const attachmentsSchema = z.object({
  images: z.array(imageSchema).max(MAX_IMAGES).optional(),
  statement: z
    .object({
      fileName: z.string().trim().min(1).max(120),
      fileHash: z.string().regex(/^[0-9a-f]{64}$/), // SHA-256 of the file, to spot the same file twice
      pageCount: z.number().int().min(1),
      text: z.string().max(MAX_STATEMENT_TEXT), // read on the phone (the PDF password never leaves it)
      pageImages: z.array(imageSchema).max(8).optional(), // when the text can't be read, pictures of the pages
      // A long statement is sent in parts, one request each (see statement-parts.ts).
      part: z
        .object({
          index: z.number().int().min(1),
          count: z.number().int().min(2).max(60),
        })
        .refine((p) => p.index <= p.count)
        .optional(),
    })
    .optional(),
});

export type Attachments = z.infer<typeof attachmentsSchema>;

/** Names a running reply, so the Stop button can end that one. */
const replyIdSchema = z.string().regex(/^[\w-]{8,64}$/);
export const stopRequestSchema = z.object({ replyId: replyIdSchema });

// Asked when the connection dropped: the reply the server finished meanwhile. `received`: the phone has the
// whole reply, so the server's copy can go.
export const replyRequestSchema = z.object({
  replyId: replyIdSchema,
  received: z.boolean().optional(),
});
export type ReplyCopy =
  | { state: "running" } // still being written
  | { state: "done"; events: ChatEvent[] }
  | { state: "none" }; // never reached the server, or gone again

export const chatRequestSchema = z.object({
  replyId: replyIdSchema.optional(), // made by the phone (missing: an app from before Stop reached the server)
  attachments: attachmentsSchema.optional(),
  summary: z.string().max(MAX_SUMMARY_CHARS).optional(), // of the messages before these
  stopList: z.boolean().optional(), // the ✕ on the "Going through" bar: ends the list without the AI
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().trim().min(1).max(MAX_MESSAGE_CHARS),
      }),
    )
    .min(1)
    .max(MAX_HISTORY)
    .refine((m) => m[0]?.role === "user", "First message must be from the user")
    .refine(
      (m) => m.at(-1)?.role === "user",
      "Last message must be from the user",
    ),
});

export type ChatRequest = z.infer<typeof chatRequestSchema>;

export const summaryRequestSchema = z.object({
  summary: z.string().max(MAX_SUMMARY_CHARS), // so far ("" = none yet)
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().trim().min(1).max(SUMMARY_MESSAGE_CHARS),
      }),
    )
    .min(1)
    .max(MAX_SUMMARY_MESSAGES),
});

export type SummaryRequest = z.infer<typeof summaryRequestSchema>;

// Asked by the phone when the connection drops while a statement is being read: was that part saved?
export const importStatusSchema = z.object({
  fileHash: z.string().regex(/^[0-9a-f]{64}$/),
  since: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/), // the "started" time of that reply
});

/** Statement lines saved since then, or null when nothing was. */
export type ImportStatus = { lines: number | null };

// An error the server can't see (a dropped connection, a PDF that won't open), sent for the server log only.
// Only the error itself: never message text, file names or money data.
export const phoneErrorSchema = z.object({
  kind: z.enum(["chat", "photo", "statement", "attach"]),
  message: z.string().max(200),
  seconds: z.number().min(0).max(100_000).optional(), // since the message was sent
  left: z.boolean().optional(), // the app was in the background, or the phone locked, meanwhile
  online: z.boolean().optional(),
  part: z.string().max(10).optional(), // "1/2"
  saved: z.boolean().optional(), // the sheet had it after all
  found: z.boolean().optional(), // the server still had the finished reply
});

export type PhoneError = z.infer<typeof phoneErrorSchema>;

/** The next messages to fold into the summary (those after `upTo`), or null while there are too few. */
export function messagesToSummarize(
  messages: { role: "user" | "assistant"; content: string; at: number }[],
  upTo: number,
): { messages: SummaryRequest["messages"]; upTo: number } | null {
  const waiting = messages.filter((m) => m.at > upTo && m.content.trim());
  if (waiting.length < SUMMARIZE_AT) return null;
  const next = waiting.slice(
    0,
    Math.min(MAX_SUMMARY_MESSAGES, waiting.length - SUMMARY_LEAVES),
  );
  // Stop after a reply, so a question and its answer stay together.
  const end = next.findLastIndex((m) => m.role === "assistant");
  const batch = end > 0 ? next.slice(0, end + 1) : next;
  return {
    messages: batch.map(({ role, content }) => ({
      role,
      content: content.trim().slice(0, SUMMARY_MESSAGE_CHARS).trim(),
    })),
    upTo: batch[batch.length - 1].at,
  };
}

/** One line of the streamed reply (newline-delimited JSON). Later steps add cards and charts. */
export type ChatEvent =
  | { type: "started"; at: string } // server time (Bangkok) the reply began, to ask later what it saved
  | { type: "text"; text: string }
  | { type: "route"; route: "rule" | "haiku" | "sonnet" } // who answered: a saved rule (no AI) or a model
  | { type: "status"; text: string } // a tool is running (tool name, or "web")
  | { type: "progress"; text: string } // how far a long step is ("Reading statement… 120 lines")
  | { type: "ping" } // nothing new: keeps the connection open (iPhone drops one that is silent for ~60s)
  | { type: "thinking"; text: string } // more of the summary of Claude's thinking (appended to the last thinking step)
  | { type: "step"; step: Step } // a tool finished: one line saying what it did
  | { type: "saved"; receipts: Receipt[]; notes: string[] } // written to the sheet
  | { type: "card"; card: Card } // a budget card or chart, computed from the sheet
  | { type: "save_failed"; message: string }
  | { type: "work_list"; list: WorkListStatus | null } // the list being gone through one by one (null: none)
  | { type: "calendar"; on: boolean } // reading the calendar was turned on or off by chat (for the menu)
  | { type: "usage"; usd: number } // what the AI part of this reply cost (US dollars, list prices)
  | { type: "credit"; left: number } // a prepaid person's AI credit left after this reply (US dollars)
  | { type: "error"; message: string }
  | { type: "done" };

/** laterPart: "Statement part 2 of 4" (any part after the first) of a statement sent in parts. */
type HistoryMessage = {
  role: "user" | "assistant";
  content: string;
  laterPart?: boolean;
};
type Folded = { role: "user" | "assistant"; content: string; from: number };

/**
 * A statement sent in parts takes two places in the history, however many parts: each later part's message
 * is left out and its reply ("Part 2 of 4: 52 added") is added to the first part's reply. A later part that is
 * the newest message (being sent now) stays. `from` is the index of the message each one starts at.
 */
function foldParts(messages: HistoryMessage[]): Folded[] {
  const out: Folded[] = [];
  let joinNext = false;
  messages.forEach((m, i) => {
    if (m.role === "user" && m.laterPart && i < messages.length - 1) {
      joinNext = true;
      return;
    }
    const last = out[out.length - 1];
    if (m.role === "assistant" && joinNext && last?.role === "assistant") {
      last.content = [last.content.trim(), m.content.trim()]
        .filter(Boolean)
        .join("\n\n");
    } else {
      out.push({ role: m.role, content: m.content, from: i });
    }
    if (m.role === "assistant") joinNext = false;
  });
  return out;
}

/**
 * Where the history sent to the AI starts (an index into `messages`): the last MAX_HISTORY messages with
 * text or up to HISTORY_STEP fewer, from the first user message among them. messages.length when nothing is
 * sent. The chat's "older messages" divider uses this too, so the two never disagree.
 */
export function historyStart(messages: HistoryMessage[]): number {
  const all = foldParts(messages).filter((m) => m.content.trim().length > 0);
  const over = Math.max(0, all.length - MAX_HISTORY);
  const recent = all.slice(Math.ceil(over / HISTORY_STEP) * HISTORY_STEP);
  return recent.find((m) => m.role === "user")?.from ?? messages.length;
}

/** Takes the last messages to send, starting with a user message. */
export function historyToSend(
  messages: HistoryMessage[],
): { role: "user" | "assistant"; content: string }[] {
  const start = historyStart(messages);
  return foldParts(messages)
    .filter((m) => m.from >= start && m.content.trim().length > 0)
    .map(({ role, content }) => ({
      role,
      content: content.slice(0, MAX_MESSAGE_CHARS),
    }));
}
