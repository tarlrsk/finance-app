import { z } from "zod";
import type { Receipt } from "@/lib/finance/model";

// What the phone sends to /api/chat, and what streams back.
// History lives on the phone; only the last few messages are sent with each request.

export const MAX_HISTORY = 10;
export const MAX_MESSAGE_CHARS = 4000;

export const chatRequestSchema = z.object({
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
    .refine((m) => m.at(-1)?.role === "user", "Last message must be from the user"),
});

export type ChatRequest = z.infer<typeof chatRequestSchema>;

/** One line of the streamed reply (newline-delimited JSON). Later steps add cards and charts. */
export type ChatEvent =
  | { type: "text"; text: string }
  | { type: "route"; route: "rule" | "haiku" | "sonnet" } // who answered: a saved rule (no AI) or a model
  | { type: "status"; text: string } // a tool is running (tool name, or "web")
  | { type: "saved"; receipts: Receipt[]; notes: string[] } // written to the sheet
  | { type: "save_failed"; message: string }
  | { type: "error"; message: string }
  | { type: "done" };

/** Takes the last messages to send, starting with a user message. */
export function historyToSend<T extends { role: "user" | "assistant"; content: string }>(
  messages: T[],
): { role: "user" | "assistant"; content: string }[] {
  const recent = messages
    .filter((m) => m.content.trim().length > 0)
    .slice(-MAX_HISTORY)
    .map(({ role, content }) => ({ role, content: content.slice(0, MAX_MESSAGE_CHARS) }));
  const firstUser = recent.findIndex((m) => m.role === "user");
  return firstUser === -1 ? [] : recent.slice(firstUser);
}
