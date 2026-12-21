import { describe, expect, it } from "vitest";
import { addThinking } from "@/lib/client/chat-store";
import { describeStep, webStep } from "@/lib/finance/steps";

const ok = (v: unknown) => ({ content: JSON.stringify(v), isError: false });
const err = (m: string) => ({ content: m, isError: true });

describe("step lines", () => {
  it("say what a tool really did, from its result", () => {
    expect(
      describeStep(
        "add_transaction",
        { note: "ข้าว", merchant: "" },
        ok({
          saved: true,
          id: "t_1",
          amount: 60,
          category: "Food",
          account: "Cash",
        }),
      ),
    ).toEqual({
      kind: "tool",
      text: "Recorded ข้าว ฿60 (Food, Cash)",
      ok: true,
    });
    expect(
      describeStep(
        "search_transactions",
        { text: "grab" },
        ok({ count: 3, transactions: [] }),
      ).text,
    ).toBe("Searched your sheet for “grab”: 3 found");
    expect(
      describeStep(
        "read_month_totals",
        { month: "2026-12" },
        ok({ spent: 12500, income: 30000 }),
      ).text,
    ).toBe("Added up 2026-12: spent ฿12,500, income ฿30,000");
    expect(
      describeStep(
        "import_statement",
        {},
        ok({
          account: "KBank",
          added: 40,
          skipped: 2,
          review: [{}, {}],
          toDecide: [{}],
        }),
      ).text,
    ).toBe(
      "Read statement KBank: 40 added, 2 already in sheet, 2 to review, 1 possible duplicates",
    );
    expect(
      describeStep(
        "edit_category",
        {},
        ok({ done: "added Pets (expense); it can be used now" }),
      ).text,
    ).toBe("Added Pets (expense); it can be used now");
    expect(webStep("Zvorbleck Bangkok").text).toBe(
      "Searched the web for “Zvorbleck Bangkok”",
    );
  });

  it("a failed tool shows the first sentence of why", () => {
    const s = describeStep(
      "add_transaction",
      {},
      err(
        "Unknown category 'Pets'. Use one from the user's list: Food. If the user wants…",
      ),
    );
    expect(s).toEqual({
      kind: "tool",
      text: "Record: tried another way (Unknown category 'Pets')",
      ok: false,
    });
  });

  it("a delete waiting for the user's yes is not shown as a failure", () => {
    expect(
      describeStep(
        "delete_rows",
        {},
        err("Not deleted yet: the user must confirm first. Ask them…"),
      ),
    ).toEqual({
      kind: "tool",
      text: "Waiting for your yes before deleting",
      ok: true,
    });
  });
});

describe("streamed thinking", () => {
  it("joins pieces into one step until a tool step comes between", () => {
    let steps = addThinking(undefined, "  The user wants");
    steps = addThinking(steps, " to log lunch.");
    expect(steps).toEqual([
      { kind: "thinking", text: "The user wants to log lunch." },
    ]);
    steps = [...steps, { kind: "tool", text: "Recorded", ok: true }];
    steps = addThinking(steps, "Done, reply briefly.");
    expect(steps.map((s) => s.kind)).toEqual(["thinking", "tool", "thinking"]);
  });

  it("keeps at most 4000 characters per step", () => {
    expect(
      (
        addThinking(
          [{ kind: "thinking", text: "x".repeat(3990) }],
          "y".repeat(50),
        )[0] as { text: string }
      ).text,
    ).toHaveLength(4000);
  });
});
