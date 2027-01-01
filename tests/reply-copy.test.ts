import Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatEvent, ReplyCopy } from "@/lib/chat-protocol";
import { missedReply } from "@/lib/client/dropped";
import { CreditStore, type Kv } from "@/lib/credit-store";
import { friendlyError } from "@/lib/finance/agent";

// 2027-01-01, on the real app: the user switched apps, the phone dropped the connection, and the reply the
// server finished 9 seconds later was never seen.
vi.mock("server-only", () => ({}));
const { deleteCopy, eventsToKeep, readCopy, startCopy } =
  await import("@/lib/server/reply-copy");

const REPLY = "reply-0001";
const EVENTS: ChatEvent[] = [
  { type: "started", at: "2027-01-01 15:11:13" },
  { type: "text", text: "กาแฟ " },
  { type: "ping" },
  { type: "text", text: "85" },
  { type: "done" },
];
const KEPT = [{ type: "text", text: "กาแฟ 85" }, { type: "done" }];

function setUp(person = "p1") {
  const data = new Map<string, string>();
  const lives: number[] = [];
  let failing = false;
  const kv = {
    get: async (k: string) => data.get(k) ?? null,
    set: async (k: string, v: string, o: { ex: number }) => {
      if (failing) throw new Error("unreachable");
      data.set(k, v);
      lives.push(o.ex);
    },
    del: async (k: string) => data.delete(k),
  } as unknown as Kv;
  const store = new CreditStore({ kv, secret: "s", admins: [] });
  const owner = {
    kv,
    person,
    lock: (t: string) => store.lock(t),
    unlock: (t: unknown) => store.unlock(t),
  };
  return { owner, data, lives, fail: () => (failing = true) };
}
beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the server's copy of a reply", () => {
  it("is running, then there for the phone, then gone", async () => {
    const { owner, data, lives } = setUp();
    const copy = await startCopy(owner, REPLY);
    expect(await readCopy(owner, REPLY)).toEqual({ state: "running" });
    await copy.keep(EVENTS);
    expect(await readCopy(owner, REPLY)).toEqual({
      state: "done",
      events: KEPT,
    });
    expect([...data.values()].join()).not.toContain("85"); // locked
    expect(lives).toEqual([6 * 60, 15 * 60]); // always deletes itself
    await deleteCopy(owner, REPLY);
    expect(await readCopy(owner, REPLY)).toEqual({ state: "none" });
  });

  it("is only for the person who asked", async () => {
    const { owner } = setUp();
    await (await startCopy(owner, REPLY)).keep(EVENTS);
    expect(await readCopy({ ...owner, person: "p2" }, REPLY)).toEqual({
      state: "none",
    });
  });

  it("never breaks the reply, and leaves no 'running' behind when it fails", async () => {
    const { owner, fail } = setUp();
    const copy = await startCopy(owner, REPLY);
    fail();
    await copy.keep(EVENTS);
    expect(await readCopy(owner, REPLY)).toEqual({ state: "none" });
  });

  it("works without Upstash (local development)", async () => {
    const owner = { ...setUp().owner, kv: null };
    await (await startCopy(owner, REPLY)).keep(EVENTS);
    expect((await readCopy(owner, REPLY)).state).toBe("done");
    await deleteCopy(owner, REPLY);
    expect((await readCopy(owner, REPLY)).state).toBe("none");
  });

  it("keeps the order of what isn't text", () => {
    const step = { type: "route", route: "haiku" } as const;
    const text = { type: "text", text: "a" } as const;
    expect(eventsToKeep([text, step, text])).toEqual([text, step, text]);
  });
});

describe("the phone is back", () => {
  const answers = (...list: (ReplyCopy | "offline" | 401)[]) => {
    const f = vi.fn(async () => {
      const a = list.shift() ?? "offline";
      if (a === "offline") throw new TypeError("Load failed");
      return a === 401 ? new Response("{}", { status: 401 }) : Response.json(a);
    });
    vi.stubGlobal("fetch", f);
    return f;
  };
  let hidden: boolean;
  let back: () => void;
  beforeEach(() => {
    hidden = false;
    vi.stubGlobal("document", {
      get hidden() {
        return hidden;
      },
      addEventListener: (_: string, f: () => void) =>
        (back = () => {
          hidden = false;
          f();
        }),
      removeEventListener: () => {},
    });
  });
  const ask = (signal = new AbortController().signal) =>
    missedReply(REPLY, signal, async () => {});
  const done: ReplyCopy = { state: "done", events: EVENTS };
  const running: ReplyCopy = { state: "running" };

  it("waits for a reply still being written, also through a bad connection", async () => {
    answers("offline", running, "offline", running, done);
    expect(await ask()).toEqual(done);
  });

  it("asks nothing while the app is in the background", async () => {
    hidden = true;
    const f = answers(done);
    const asked = ask();
    await new Promise((r) => setTimeout(r, 5));
    expect(f).not.toHaveBeenCalled();
    back();
    expect(await asked).toEqual(done);
  });

  it("looks twice before saying the message never got there", async () => {
    answers({ state: "none" }, running, done);
    expect(await ask()).toEqual(done);
    answers({ state: "none" }, { state: "none" });
    expect(await ask()).toEqual({ state: "none" });
  });

  it("can't tell when offline, signed out or stopped", async () => {
    answers();
    expect(await ask()).toEqual({ state: "unknown" });
    answers(401, done);
    expect(await ask()).toEqual({ state: "unknown" });
    answers(done);
    expect(await ask(AbortSignal.abort())).toEqual({ state: "unknown" });
  });
});

it("says in words that the AI credit ran out", () => {
  const err = new Anthropic.BadRequestError(
    400,
    undefined,
    "Your credit balance is too low to access the Anthropic API.",
    new Headers(),
  );
  expect(friendlyError(err)).toContain("AI credit has run out");
});
