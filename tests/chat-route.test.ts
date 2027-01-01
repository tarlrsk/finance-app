import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatEvent } from "@/lib/chat-protocol";

// The chat route with everything around it faked: what it streams, and what it writes to the log.
type Run = (input: { send: (e: ChatEvent) => void }) => Promise<void>;
const fake = vi.hoisted(() => ({ run: undefined as unknown }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/finance/agent", () => ({
  runChat: (input: Parameters<Run>[0]) => (fake.run as Run)(input),
}));
vi.mock("@/lib/server/user", () => ({
  AuthError: class extends Error {},
  authErrorResponse: () => new Response(null, { status: 401 }),
  requireUser: async () => ({
    accessToken: "token",
    spreadsheetId: "sheet",
    calendar: false,
    access: { allowed: true, credit: null },
  }),
}));
vi.mock("@/lib/server/credit", () => ({
  creditStore: () => ({
    lock: (t: string) => `locked:${t}`,
    unlock: (t: unknown) => String(t).slice("locked:".length),
  }),
  thisMonth: () => "2026-12",
}));
vi.mock("@/lib/server/calendar", () => ({ calendarOf: () => undefined }));
vi.mock("@/lib/server/sheet-store", () => ({
  SheetStore: class {
    async load() {
      return {};
    }
    async commit() {}
  },
}));
const { POST } = await import("@/app/api/chat/route");

const { readCopy } = await import("@/lib/server/reply-copy");

const post = (replyId?: string) =>
  POST(
    new Request("http://localhost/api/chat", {
      method: "POST",
      body: JSON.stringify({
        replyId,
        messages: [{ role: "user", content: "secret coffee 85" }],
      }),
    }),
  );
let log: string[];
beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "test");
  log = [];
  vi.spyOn(console, "error").mockImplementation((...a) => {
    log.push(a.join(" "));
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("chat route", () => {
  it("starts with the server's time and logs nothing when all goes well", async () => {
    fake.run = async ({ send }: Parameters<Run>[0]) => send({ type: "done" });
    const events = (await (await post()).text())
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as ChatEvent);
    expect(events[0]).toEqual({
      type: "started",
      at: expect.stringMatching(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/),
    });
    expect(events.at(-1)).toEqual({ type: "done" });
    expect(log).toEqual([]);
  });

  it("logs an error shown on the phone, without the message", async () => {
    fake.run = async ({ send }: Parameters<Run>[0]) => {
      send({ type: "error", message: "The AI declined to answer this one." });
      send({ type: "done" });
    };
    await (await post()).text();
    expect(log).toEqual([
      "shown on the phone: chat: The AI declined to answer this one.",
    ]);
  });

  it("logs a dropped connection once, and still finishes the work", async () => {
    let go = () => {};
    let finished = false;
    const wait = new Promise<void>((r) => (go = r));
    fake.run = async ({ send }: Parameters<Run>[0]) => {
      await wait;
      send({ type: "text", text: "a" });
      send({ type: "done" });
      finished = true;
    };
    const reader = (await post()).body!.getReader();
    await reader.read();
    await reader.cancel();
    go();
    await vi.waitFor(() => expect(finished).toBe(true));
    expect(log).toEqual(["phone disconnected or stopped: chat, after 0 s"]);
  });

  it("keeps the whole reply for a phone that left halfway", async () => {
    let go = () => {};
    const wait = new Promise<void>((r) => (go = r));
    fake.run = async ({ send }: Parameters<Run>[0]) => {
      send({ type: "text", text: "Saved " });
      await wait;
      send({ type: "text", text: "coffee" });
      send({ type: "done" });
    };
    const look = () =>
      readCopy(
        {
          kv: null,
          person: null,
          lock: (t) => t,
          unlock: (t) => String(t).slice("locked:".length),
        },
        "reply-left-1",
      );
    const reader = (await post("reply-left-1")).body!.getReader();
    await reader.read();
    await reader.cancel();
    expect(await look()).toEqual({ state: "running" });
    go();
    await vi.waitFor(async () =>
      expect(await look()).toEqual({
        state: "done",
        events: [{ type: "text", text: "Saved coffee" }, { type: "done" }],
      }),
    );
  });
});
