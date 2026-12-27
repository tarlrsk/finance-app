import { describe, expect, it } from "vitest";
import {
  MAX_HISTORY,
  chatRequestSchema,
  historyStart,
  historyToSend,
} from "@/lib/chat-protocol";

const msg = (role: "user" | "assistant", content: string) => ({
  role,
  content,
});

describe("chat history sent to the server", () => {
  it("sends at most the last messages, starting with a user message", () => {
    const all = Array.from({ length: 75 }, (_, i) =>
      msg(i % 2 ? "assistant" : "user", `m${i}`),
    );
    const sent = historyToSend(all);
    expect(sent.length).toBeLessThanOrEqual(MAX_HISTORY);
    expect(sent[0].role).toBe("user");
    expect(sent.at(-1)?.content).toBe("m74");
  });

  it("skips empty messages (e.g. a reply that failed)", () => {
    expect(
      historyToSend([msg("user", "a"), msg("assistant", ""), msg("user", "b")]),
    ).toEqual([msg("user", "a"), msg("user", "b")]);
  });

  it("says where the sent history starts (the chat's divider goes there)", () => {
    const all = Array.from({ length: 75 }, (_, i) =>
      msg(i % 2 ? "assistant" : "user", `m${i}`),
    );
    const start = historyStart(all);
    expect(all.slice(start)).toEqual(historyToSend(all));
    expect(start).toBe(50); // 45 are over the limit; they fall out 10 at a time
    expect(historyStart(all.slice(0, 4))).toBe(0); // everything is sent: no divider
    // Empty messages don't use up the limit.
    const withEmpty = [
      msg("user", "a"),
      ...Array.from({ length: 6 }, () => msg("assistant", "")),
      msg("assistant", "b"),
      msg("user", "c"),
    ];
    expect(historyStart(withEmpty)).toBe(0);
  });

  it("keeps the same start for several messages in a row, so Claude can read the history from its cache", () => {
    const starts = [];
    for (let n = 29; n <= 61; n += 2)
      starts.push(
        historyStart(
          Array.from({ length: n }, (_, i) =>
            msg(i % 2 ? "assistant" : "user", `m${i}`),
          ),
        ),
      );
    expect(starts).toEqual([
      0, 10, 10, 10, 10, 10, 20, 20, 20, 20, 20, 30, 30, 30, 30, 30, 40,
    ]);
  });

  it("rejects requests that don't end with the user", () => {
    expect(
      chatRequestSchema.safeParse({ messages: [msg("user", "hi")] }).success,
    ).toBe(true);
    expect(
      chatRequestSchema.safeParse({
        messages: [msg("user", "hi"), msg("assistant", "yo")],
      }).success,
    ).toBe(false);
    expect(chatRequestSchema.safeParse({ messages: [] }).success).toBe(false);
  });
});

describe("a statement sent in parts in the history", () => {
  const later = (content: string) => ({
    role: "user" as const,
    content,
    laterPart: true,
  });
  const chat = [
    msg("user", "Guitar is my girlfriend"),
    msg("assistant", "Noted."),
    msg("user", "Import this statement (4 parts)"),
    msg("assistant", "Part 1 of 4: 100 added"),
    later("Statement part 2 of 4"),
    msg("assistant", "Part 2 of 4: 98 added, 2 to review"),
    later("Statement part 3 of 4"),
    msg("assistant", "Part 3 of 4: 101 added"),
    later("Statement part 4 of 4"),
    msg("assistant", "All done: 380 added. 1) What was ฿500 to K. Somchai?"),
  ];

  it("takes two places however many parts: the replies are joined", () => {
    const sent = historyToSend([...chat, msg("user", "เพื่อน")]);
    expect(sent).toHaveLength(5);
    expect(sent[0].content).toBe("Guitar is my girlfriend"); // still in: the parts didn't push it out
    expect(sent[3].content).toBe(
      "Part 1 of 4: 100 added\n\nPart 2 of 4: 98 added, 2 to review\n\nPart 3 of 4: 101 added\n\nAll done: 380 added. 1) What was ฿500 to K. Somchai?",
    );
  });

  it("keeps the part being sent now as the newest message", () => {
    const sent = historyToSend(chat.slice(0, 7)); // part 3 is being sent
    expect(sent.at(-1)).toEqual({
      role: "user",
      content: "Statement part 3 of 4",
    });
    expect(sent.at(-2)?.content).toBe(
      "Part 1 of 4: 100 added\n\nPart 2 of 4: 98 added, 2 to review",
    );
  });

  it("the divider counts the same way", () => {
    const filler = Array.from({ length: MAX_HISTORY - 6 }, (_, i) =>
      msg(i % 2 ? "assistant" : "user", `m${i}`),
    );
    const all = [...filler, ...chat, msg("user", "next")];
    // After folding: the filler + 4 (two messages, the statement's two places) + "next" = MAX_HISTORY - 1, so
    // everything is sent. Unfolded it would be over the limit, and the first messages would fall out.
    expect(filler.length + chat.length + 1).toBeGreaterThan(MAX_HISTORY);
    expect(historyStart(all)).toBe(0);
  });
});
