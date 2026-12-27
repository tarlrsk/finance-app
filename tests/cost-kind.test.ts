import Anthropic from "@anthropic-ai/sdk";
import { afterEach, expect, it, vi } from "vitest";
import type { Attachments } from "@/lib/chat-protocol";
import { runChat } from "@/lib/finance/agent";
import { MemoryStore } from "@/lib/finance/store";

/** The real SDK, with a short finished reply. */
const client = () =>
  new Anthropic({
    apiKey: "test",
    maxRetries: 0,
    fetch: async () => {
      const events = [
        {
          type: "message_start",
          message: {
            id: "msg_1",
            type: "message",
            role: "assistant",
            model: "claude",
            content: [],
            stop_reason: null,
            stop_sequence: null,
            usage: { input_tokens: 1000, output_tokens: 1 },
          },
        },
        {
          type: "content_block_start",
          index: 0,
          content_block: { type: "text", text: "" },
        },
        {
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: "ok" },
        },
        { type: "content_block_stop", index: 0 },
        {
          type: "message_delta",
          delta: { stop_reason: "end_turn", stop_sequence: null },
          usage: { output_tokens: 5 },
        },
        { type: "message_stop" },
      ];
      return new Response(
        events
          .map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
          .join(""),
        { headers: { "content-type": "text/event-stream" } },
      );
    },
  });

afterEach(() => vi.restoreAllMocks());

const images: Attachments["images"] = [
  { mediaType: "image/png", data: "aGk=" },
];
const statement = {
  fileName: "a.pdf",
  fileHash: "a".repeat(64),
  text: "01/12/2026 Shop 60.00",
} as Attachments["statement"];

it.each<[string, Attachments | undefined, string]>([
  ["ขอบคุณ", undefined, "simple"],
  ["How can I save more each month?", undefined, "question"],
  ["ข้าว 60", { images }, "photo"],
  ["ข้าว 60", { statement }, "statement"],
])("%s is charged as its kind", async (text, attachments, kind) => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  const charge = vi.fn(async (usd: number, k: string) => (void [usd, k], null));
  await runChat({
    messages: [{ role: "user", content: text }],
    attachments,
    store: new MemoryStore({}),
    client: client(),
    send: () => {},
    credit: { left: null, charge },
  });
  expect(charge).toHaveBeenCalledTimes(1);
  expect(charge.mock.calls[0][0]).toBeGreaterThan(0);
  expect(charge.mock.calls[0][1]).toBe(kind);
});
