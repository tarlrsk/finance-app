import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import type { Attachments } from "@/lib/chat-protocol";
import { runChat } from "@/lib/finance/agent";
import { FEW_REVIEWS, type ReviewItem } from "@/lib/finance/model";
import { Session } from "@/lib/finance/session";
import { describeStep } from "@/lib/finance/steps";
import { MemoryStore } from "@/lib/finance/store";
import { buildTools, runTool } from "@/lib/finance/tools";

// The open To review items cost tokens with every message: they are listed only when the message may be about them.

const TODAY = "2026-12-20";
const reviews = (n: number): ReviewItem[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `r_${i + 1}`,
    date: "2026-11-01",
    amount: 100 + i,
    type: "expense" as const,
    description: i === n - 1 ? "โอนให้ นาย สมชาย" : `SHOP ${i + 1}`,
    account: "KBank",
    question: "What was it for?",
    status: "open" as const,
    createdAt: "",
    resolvedAt: "",
    ref: "",
    source: "statement" as const,
  }));
type Msg = { role: "user" | "assistant"; content: string };

/** What the AI is told from the sheet after the newest message. */
async function told(n: number, messages: Msg[], attachments?: Attachments) {
  let live = "";
  const client = {
    beta: {
      messages: {
        stream: (body: { messages: { content: { text: string }[] }[] }) => {
          live = body.messages.at(-1)!.content.at(-1)!.text;
          return {
            on: () => {},
            finalMessage: async () => ({
              content: [{ type: "text", text: "ok" }],
              stop_reason: "end_turn",
              usage: { input_tokens: 1, output_tokens: 1 },
            }),
          };
        },
      },
    },
  } as unknown as Anthropic;
  const store = new MemoryStore({ reviews: reviews(n) });
  await runChat({ messages, attachments, store, client, send: () => {}, today: TODAY });
  return live;
}
const user = (content: string): Msg => ({ role: "user", content });
const app = (content: string): Msg => ({ role: "assistant", content });

describe("To review in what the AI is told", () => {
  it("a message about something else gets only how many are open", async () => {
    const live = await told(20, [user("กาแฟเย็น 60")]);
    expect(live).toContain("To review: 20 open");
    expect(live).toContain("read_reviews");
    expect(live).not.toContain("r_1:");
  });

  it("an answer to the app's question gets them all", async () => {
    const live = await told(20, [
      user("ไล่รายการที่ต้องตรวจ"),
      app("โอนให้ นาย สมชาย ฿119 เป็นค่าอะไรคะ?"),
      user("ค่าข้าว"),
    ]);
    expect(live).toContain("To review (20 open)");
    expect(live).toContain("r_20:");
  });

  it("a few are always listed: that costs less than looking them up", async () => {
    expect(await told(FEW_REVIEWS, [user("กาแฟเย็น 60")])).toContain("r_1:");
    expect(await told(FEW_REVIEWS + 1, [user("กาแฟเย็น 60")])).not.toContain("r_1:");
  });

  it("the last part of a statement gets them all, to ask about them; the parts before don't", async () => {
    const file = (index: number) => ({
      statement: {
        fileName: "a.pdf",
        fileHash: "a".repeat(64),
        pageCount: 2,
        text: "x",
        part: { index, count: 2 },
      },
    });
    expect(await told(20, [user("Statement part 1 of 2")], file(1))).not.toContain("r_1:");
    expect(await told(20, [user("Statement part 2 of 2")], file(2))).toContain("r_1:");
  });
});

describe("read_reviews", () => {
  const run = (s: Session, text: string) =>
    runTool(s, "read_reviews", { text }, TODAY);
  const session = (n: number) =>
    new Session({ ...new MemoryStore({}).data, reviews: reviews(n) });

  it("is offered, and lists the open items, or those with a text in them", () => {
    expect(buildTools({ calendar: false }).map((t) => t.name)).toContain("read_reviews");
    const s = session(60);
    const all = JSON.parse(run(s, "").content);
    expect(all.total).toBe(60);
    expect(all.items).toHaveLength(40);
    // Also one that is past the 40 the AI could see before.
    const one = JSON.parse(run(s, "สมชาย").content);
    expect(one).toMatchObject({ total: 1 });
    expect(one.items[0]).toContain("r_60:");
    expect(describeStep("read_reviews", { text: "" }, run(s, "")).text).toBe(
      "Read your To review list: 60 items",
    );
  });

  it("leaves out settled ones", () => {
    const s = session(8);
    runTool(
      s,
      "resolve_review",
      { id: "r_1", action: "skip", category: null, subcategory: null, merchant: null, note: null, same_as_id: null },
      TODAY,
    );
    const left = JSON.parse(run(s, "").content);
    expect(left.total).toBe(7);
    expect(left.items.join()).not.toContain("r_1:");
  });
});
