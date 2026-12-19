import { describe, expect, it } from "vitest";
import { MAX_HISTORY, chatRequestSchema, historyToSend } from "@/lib/chat-protocol";

const msg = (role: "user" | "assistant", content: string) => ({ role, content });

describe("chat history sent to the server", () => {
  it("sends at most the last messages, starting with a user message", () => {
    const all = Array.from({ length: 25 }, (_, i) => msg(i % 2 ? "assistant" : "user", `m${i}`));
    const sent = historyToSend(all);
    expect(sent.length).toBeLessThanOrEqual(MAX_HISTORY);
    expect(sent[0].role).toBe("user");
    expect(sent.at(-1)?.content).toBe("m24");
  });

  it("skips empty messages (e.g. a reply that failed)", () => {
    expect(historyToSend([msg("user", "a"), msg("assistant", ""), msg("user", "b")])).toEqual([
      msg("user", "a"),
      msg("user", "b"),
    ]);
  });

  it("rejects requests that don't end with the user", () => {
    expect(chatRequestSchema.safeParse({ messages: [msg("user", "hi")] }).success).toBe(true);
    expect(chatRequestSchema.safeParse({ messages: [msg("user", "hi"), msg("assistant", "yo")] }).success).toBe(false);
    expect(chatRequestSchema.safeParse({ messages: [] }).success).toBe(false);
  });
});
