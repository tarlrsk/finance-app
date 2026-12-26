import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import type { ChatEvent } from "@/lib/chat-protocol";
import type { Kv } from "@/lib/credit-store";
import { runChat } from "@/lib/finance/agent";
import { MemoryStore } from "@/lib/finance/store";
import { usageSoFar } from "@/lib/finance/usage";

vi.mock("server-only", () => ({}));
const { requestStop, watchStop } = await import("@/lib/server/stop");

const REPLY = "reply-0001";

/** Just what Stop uses of Upstash. */
function fakeKv() {
  const data = new Map<string, number>();
  const expires: number[] = [];
  let down = false;
  const kv = {
    get: async (k: string) => {
      if (down) throw new Error("unreachable");
      return data.get(k) ?? null;
    },
    incrby: async (k: string, n: number) => {
      data.set(k, (data.get(k) ?? 0) + n);
      return data.get(k)!;
    },
    expire: async (_: string, s: number) => expires.push(s),
  } as unknown as Kv;
  return { kv, data, expires, setDown: (v: boolean) => (down = v) };
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("the Stop button reaches the server", () => {
  it("stops a reply on the same server at once", async () => {
    const owner = { kv: null, person: null };
    const w = watchStop(owner, REPLY);
    await requestStop(owner, REPLY);
    expect(w.signal.aborted).toBe(true);
    w.end();
  });

  it("stops a reply on another server through Upstash, also after a hiccup there", async () => {
    const { kv, data, expires, setDown } = fakeKv();
    setDown(true);
    // The phone's request landed elsewhere: only the note in Upstash is there.
    const w = watchStop({ kv, person: "p1" }, REPLY, 5);
    await wait(15);
    setDown(false);
    data.set(`fc:stop:p1:${REPLY}`, 1);
    await vi.waitFor(() => expect(w.signal.aborted).toBe(true));
    w.end();
    // And what leaves that note, which goes away by itself.
    await requestStop({ kv, person: "p2" }, REPLY);
    expect(data.get(`fc:stop:p2:${REPLY}`)).toBe(1);
    expect(expires).toEqual([15 * 60]);
  });

  it("never stops another person's reply, or another reply", async () => {
    const { kv } = fakeKv();
    const w = watchStop({ kv, person: "p1" }, REPLY, 5);
    await requestStop({ kv, person: "p2" }, REPLY);
    await requestStop({ kv, person: "p1" }, "reply-0002");
    await wait(20);
    expect(w.signal.aborted).toBe(false);
    w.end();
  });

  it("stops looking once the reply is finished", async () => {
    const { kv } = fakeKv();
    const get = vi.spyOn(kv, "get");
    watchStop({ kv, person: "p1" }, REPLY, 5).end();
    await wait(20);
    expect(get).not.toHaveBeenCalled();
  });
});

describe("a stopped reply", () => {
  /** The real SDK, reading a reply that has begun and never ends. */
  function halfReply(onRequest: () => void) {
    const events = [
      {
        type: "message_start",
        message: {
          id: "msg_1",
          type: "message",
          role: "assistant",
          model: "claude-sonnet-5-5",
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 100_000, output_tokens: 1 },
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
        delta: { type: "text_delta", text: "x".repeat(35_000) },
      },
    ];
    return new Anthropic({
      apiKey: "test",
      maxRetries: 0,
      fetch: async (_url, init) => {
        onRequest();
        const body = new ReadableStream<Uint8Array>({
          start(c) {
            for (const e of events)
              c.enqueue(
                new TextEncoder().encode(
                  `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`,
                ),
              );
            init?.signal?.addEventListener("abort", () =>
              c.error(new DOMException("Aborted", "AbortError")),
            );
          },
        });
        return new Response(body, {
          headers: { "content-type": "text/event-stream" },
        });
      },
    });
  }

  it("ends the AI call, is charged for what was used, and shows no error", async () => {
    const stop = new AbortController();
    const events: ChatEvent[] = [];
    const charge = vi.fn(async () => 500_000);
    let requests = 0;
    vi.spyOn(console, "log").mockImplementation(() => {});
    await runChat({
      messages: [{ role: "user", content: "How can I save more each month?" }],
      attachments: {
        images: [{ mediaType: "image/png", data: "aGk=" }], // a photo always goes to Sonnet
      },
      store: new MemoryStore({}),
      client: halfReply(() => requests++),
      send: (e) => {
        events.push(e);
        if (e.type === "text") setTimeout(() => stop.abort(), 5);
      },
      signal: stop.signal,
      credit: { left: 1_000_000, charge },
    });
    expect(requests).toBe(1);
    // 100,000 tokens read at $2 a million + about 10,000 written at $10 a million.
    expect(charge).toHaveBeenCalledTimes(1);
    expect((charge.mock.calls as unknown[][])[0][0]).toBeCloseTo(0.3, 5);
    expect(events.filter((e) => e.type === "error")).toEqual([]);
    expect(events.at(-1)).toEqual({ type: "done" });
    vi.restoreAllMocks();
  });

  it("estimates Thai as more tokens a letter, and never less than Claude said", () => {
    const start = { input_tokens: 10, output_tokens: 3 };
    expect(usageSoFar(start, "").output_tokens).toBe(3);
    expect(usageSoFar(start, "a".repeat(35)).output_tokens).toBe(10);
    expect(usageSoFar(start, "ก".repeat(30)).output_tokens).toBe(20);
  });
});
