import { beforeEach, describe, expect, it } from "vitest";
import {
  historyStart,
  messagesToSummarize,
  summaryRequestSchema,
} from "@/lib/chat-protocol";
import {
  clearMessages,
  loadSummary,
  saveSummary,
} from "@/lib/client/chat-store";

const chat = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    role: i % 2 ? ("assistant" as const) : ("user" as const),
    content: `m${i}`,
    at: i + 1,
  }));

describe("messages to summarise", () => {
  it("waits until enough have gathered", () => {
    expect(messagesToSummarize(chat(26), 0)).toBeNull();
    expect(messagesToSummarize(chat(28), 0)?.messages).toHaveLength(20);
  });
  it("never leaves a gap between the summary and what is sent in full", () => {
    let upTo = 0;
    for (let n = 2; n <= 400; n += 2) {
      const all = chat(n);
      const start = historyStart([...all, { role: "user", content: "next" }]);
      for (const m of all.slice(0, start))
        expect(m.at).toBeLessThanOrEqual(upTo);
      upTo = messagesToSummarize(all, upTo)?.upTo ?? upTo;
    }
  });
  it("takes a long chat from before in valid batches that end with a reply", () => {
    const all = chat(300).map((m) => ({ ...m, content: "ก".repeat(5000) }));
    let upTo = 0;
    let rounds = 0;
    for (let b; (b = messagesToSummarize(all, upTo)); upTo = b.upTo) {
      rounds++;
      expect(b.messages.at(-1)?.role).toBe("assistant");
      expect(
        summaryRequestSchema.safeParse({ summary: "", messages: b.messages })
          .success,
      ).toBe(true);
    }
    expect(rounds).toBe(5);
  });
  it("skips empty (failed) replies", () => {
    const all = chat(40).map((m, i) => (i < 20 ? { ...m, content: " " } : m));
    expect(messagesToSummarize(all, 0)).toBeNull();
  });
});

describe("the summary on the phone", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    globalThis.localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    } as Storage;
  });
  it("is kept per person and cleared with the chat", () => {
    saveSummary("a@example.com", { text: "Trip to Japan", upTo: 5 });
    expect(loadSummary("A@example.com").text).toBe("Trip to Japan");
    expect(loadSummary("b@example.com").upTo).toBe(0);
    clearMessages("a@example.com");
    expect(loadSummary("a@example.com")).toEqual({ text: "", upTo: 0 });
  });
});
