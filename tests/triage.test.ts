import Anthropic from "@anthropic-ai/sdk";
import { afterEach, expect, it, vi } from "vitest";
import { clearRoute } from "@/lib/finance/notes";
import { TRIAGE_MS, triage } from "@/lib/finance/triage";

const answers = (reply: () => Response | Promise<Response>) => {
  const bodies: Record<string, unknown>[] = [];
  const client = new Anthropic({
    apiKey: "test",
    fetch: async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return Promise.race([
        reply(),
        new Promise<never>((_, no) =>
          init?.signal?.addEventListener("abort", () =>
            no(new DOMException("Aborted", "AbortError")),
          ),
        ),
      ]);
    },
  });
  return { client, bodies };
};
const says = (text: string) => () =>
  Response.json({
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude",
    content: [{ type: "text", text }],
    stop_reason: "end_turn",
    usage: { input_tokens: 400, output_tokens: 2 },
  });

afterEach(() => vi.restoreAllMocks());

it.each([
  ["simple", "haiku"],
  ["Simple.", "haiku"],
  ["hard", "sonnet"],
  ["simple or hard", "sonnet"],
  ["", "sonnet"],
])("%j → %s", async (word, route) => {
  const { client } = answers(says(word));
  const r = await triage(client, "เดือนนี้ใช้ไปเท่าไร่");
  expect(r.route).toBe(route);
  expect(r.usage.usd).toBeCloseTo((400 * 0.1 + 2 * 0.5) / 1e6, 9);
});

it("sends only the message and the end of the last reply", async () => {
  const { client, bodies } = answers(says("simple"));
  await triage(client, "อันแรก", "x".repeat(600) + "เอาอันไหน");
  const sent = JSON.stringify(bodies[0].messages);
  expect(sent).toContain("อันแรก");
  expect(sent).toContain("เอาอันไหน");
  expect(sent).not.toContain("x".repeat(500));
});

it("an error means Sonnet, without trying again", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { client, bodies } = answers(() => new Response("{}", { status: 529 }));
  expect((await triage(client, "?")).route).toBe("sonnet");
  expect(bodies).toHaveLength(1);
});

it("a slow check is given up", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { client, bodies } = answers(() => new Promise<Response>(() => {}));
  const began = Date.now();
  expect((await triage(client, "?")).route).toBe("sonnet");
  expect(Date.now() - began).toBeLessThan(TRIAGE_MS + 1000);
  expect(bodies).toHaveLength(1);
});

it.each(["อยากเก็บเงิน 50000 ทำไงดี", "ซื้อมือถือ 30000 ดีมั๊ย", "เดือน 12 ช้ายไปเท่าไร่"])(
  "%s has an amount but isn't taken for a note",
  (t) => expect(clearRoute(t)).toBeUndefined(),
);
it.each(["ไหว้พระ 100", "กาแฟ 60", "ของดีไซน์ 300"])("%s is a note", (t) =>
  expect(clearRoute(t)).toBe("haiku"),
);
