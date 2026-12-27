import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { runChat } from "@/lib/finance/agent";
import type { Snapshot } from "@/lib/finance/model";
import { MemoryStore } from "@/lib/finance/store";

// Claude reads the start of a request from its cache only while it is exactly the same as in an earlier one.
// These checks keep what changes with every message behind what doesn't.

type Block = { type: string; text?: string; cache_control?: unknown };
type Body = {
  tools: unknown[];
  system: Block[];
  messages: { role: string; content: string | Block[] }[];
  cache_control?: unknown;
};
type Msg = { role: "user" | "assistant"; content: string };
const TODAY = "2026-12-20";

/** Sends the messages to a pretend Claude (which first uses a tool, if asked to) and returns the requests. */
async function requests(store: MemoryStore, messages: Msg[], tool = false) {
  const bodies: Body[] = [];
  const client = {
    beta: {
      messages: {
        stream: (body: Body) => {
          bodies.push(structuredClone(body));
          const more = tool && bodies.length === 1;
          return {
            on: () => {},
            finalMessage: async () => ({
              content: more
                ? [
                    {
                      type: "tool_use",
                      id: "tu_1",
                      name: "add_transaction",
                      input: {
                        date: TODAY,
                        amount: 1234,
                        type: "expense",
                        category: "Food",
                        subcategory: "",
                        merchant: "",
                        note: "ข้าว",
                        account: "Cash",
                      },
                    },
                  ]
                : [{ type: "text", text: "ok" }],
              stop_reason: more ? "tool_use" : "end_turn",
              usage: { input_tokens: 1, output_tokens: 1 },
            }),
          };
        },
      },
    },
  } as unknown as Anthropic;
  await runChat({ messages, store, client, send: () => {}, today: TODAY });
  return bodies;
}

const sheet = (): Partial<Snapshot> => ({
  memory: [{ key: "default_account", value: "Cash", updatedAt: "" }],
});

/** The request as one list of blocks, in the order Claude reads it, without the cache marks. */
const blocks = (b: Body) => [
  JSON.stringify(b.tools),
  ...b.system.map((s) => s.text),
  ...b.messages.flatMap((m) =>
    typeof m.content === "string"
      ? [`${m.role}: ${m.content}`]
      : m.content.map((c) => `${m.role}: ${c.text ?? JSON.stringify(c)}`),
  ),
];

describe("the order of a request", () => {
  it("a saved transaction changes nothing before the live part of the next message", async () => {
    const store = new MemoryStore(sheet());
    const first: Msg[] = [{ role: "user", content: "ข้าวเย็น 1234" }];
    const before = blocks((await requests(store, first, true))[0]);
    expect(store.data.transactions).toHaveLength(1); // it was really saved
    const after = blocks(
      (
        await requests(store, [
          ...first,
          { role: "assistant", content: "บันทึกแล้ว" },
          { role: "user", content: "กาแฟเย็น 50" },
        ])
      )[0],
    );
    // All but the first request's own live part is the start of the second one.
    expect(before.at(-1)).toContain("<app_data>");
    expect(after.slice(0, before.length - 1)).toEqual(before.slice(0, -1));
    expect(before.at(-1)).not.toContain("1,234");
    expect(after.at(-1)).toContain("1,234");
  });

  it("marks each part, and never more than the 4 the API allows", async () => {
    const [body] = await requests(new MemoryStore(sheet()), [
      { role: "user", content: "How can I save more?" },
    ]);
    const newest = body.messages.at(-1)!.content as Block[];
    expect(body.system.map((s) => Boolean(s.cache_control))).toEqual([
      true,
      true,
    ]);
    expect(newest.map((c) => Boolean(c.cache_control))).toEqual([true, false]);
    expect(body.cache_control).toBeTruthy();
  });

  it("within one reply, only adds to the end", async () => {
    const [one, two] = await requests(
      new MemoryStore(sheet()),
      [{ role: "user", content: "ข้าวเย็น 1234" }],
      true,
    );
    expect(blocks(two).slice(0, blocks(one).length)).toEqual(blocks(one));
  });
});
