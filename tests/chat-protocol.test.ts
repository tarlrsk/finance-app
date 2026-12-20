import { describe, expect, it } from "vitest";
import { MAX_HISTORY, chatRequestSchema, historyStart, historyToSend } from "@/lib/chat-protocol";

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

  it("says where the sent history starts (the chat's divider goes there)", () => {
    const all = Array.from({ length: 25 }, (_, i) => msg(i % 2 ? "assistant" : "user", `m${i}`));
    const start = historyStart(all);
    expect(all.slice(start)).toEqual(historyToSend(all));
    expect(start).toBe(16); // m15 (assistant) is in the last 10 but the history starts at a user message
    expect(historyStart(all.slice(0, 4))).toBe(0); // everything is sent: no divider
    // Empty messages don't use up the 10.
    const withEmpty = [msg("user", "a"), ...Array.from({ length: 6 }, () => msg("assistant", "")), msg("assistant", "b"), msg("user", "c")];
    expect(historyStart(withEmpty)).toBe(0);
  });

  it("rejects requests that don't end with the user", () => {
    expect(chatRequestSchema.safeParse({ messages: [msg("user", "hi")] }).success).toBe(true);
    expect(chatRequestSchema.safeParse({ messages: [msg("user", "hi"), msg("assistant", "yo")] }).success).toBe(false);
    expect(chatRequestSchema.safeParse({ messages: [] }).success).toBe(false);
  });
});
