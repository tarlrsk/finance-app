import { describe, expect, it } from "vitest";
import { chatRequestSchema } from "@/lib/chat-protocol";
import { emptySnapshot } from "@/lib/finance/model";
import { Session } from "@/lib/finance/session";
import { runTool } from "@/lib/finance/tools";
import { splitStatement } from "@/lib/statement-parts";

const HEADER =
  "TEST BANK Statement of account No. xxx-x-x1234-x\nPeriod 01/09/2026 - 30/11/2026";
const page = (n: number, lines: number) =>
  `--- page ${n} ---\n${n === 1 ? `${HEADER}\n` : ""}` +
  Array.from(
    { length: lines },
    (_, i) =>
      `0${(i % 9) + 1}/09/26   TRANSFER TO SOMEONE ${n}-${i}   ${100 + i}.00   5,000.00`,
  ).join("\n");
const statement = (text: string) => ({
  fileName: "long.pdf",
  fileHash: "a".repeat(64),
  pageCount: 3,
  text,
});

describe("long statements in parts", () => {
  it("leaves a short statement whole", () => {
    const st = statement(page(1, 10));
    expect(splitStatement(st)).toEqual([st]);
  });

  it("splits at page breaks, numbers the parts and repeats the header", () => {
    const text = [page(1, 40), page(2, 40), page(3, 40)].join("\n\n");
    const parts = splitStatement(statement(text), 4000);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.map((p) => p.part)).toEqual(
      parts.map((_, i) => ({ index: i + 1, count: parts.length })),
    );
    expect(parts[0].text.startsWith("--- page 1 ---")).toBe(true);
    for (const p of parts.slice(1))
      expect(p.text).toContain(
        `[Statement header, repeated from page 1]\n${HEADER}\n[Lines of this part]`,
      );
    // Every transaction line is in exactly one part.
    const lines = text.split("\n").filter((l) => l.includes("TRANSFER TO"));
    for (const l of lines)
      expect(parts.filter((p) => p.text.includes(l)).length).toBe(1);
    expect(parts.every((p) => p.text.length < 4000 + 400)).toBe(true);
  });

  it("splits one very long page between lines", () => {
    const parts = splitStatement(statement(page(1, 200)), 4000);
    expect(parts.length).toBeGreaterThanOrEqual(3);
    const lines = page(1, 200)
      .split("\n")
      .filter((l) => l.includes("TRANSFER TO"));
    for (const l of lines)
      expect(parts.filter((p) => p.text.includes(l)).length).toBe(1);
  });

  it("is accepted by the server with its part number", () => {
    const [, second] = splitStatement(
      statement([page(1, 40), page(2, 40)].join("\n\n")),
      4000,
    );
    const req = {
      messages: [{ role: "user", content: "Statement part 2 of 2" }],
      attachments: { statement: second },
    };
    expect(chatRequestSchema.safeParse(req).success).toBe(true);
  });

  it("a later part of a file already partly imported is still imported (lines are checked one by one)", () => {
    const s = new Session({
      ...emptySnapshot(),
      accounts: [
        {
          name: "KBank",
          type: "bank",
          last4: "1234",
          statementDay: 0,
          note: "",
        },
      ],
      imports: [
        {
          account: "KBank",
          month: "2026-09",
          fileName: "long.pdf",
          fileHash: "a".repeat(64),
          rowsAdded: 50,
          rowsSkipped: 0,
          importedAt: "2026-12-20 15:00:00",
        },
      ],
    });
    const line = {
      date: "2026-09-20",
      amount: 300,
      type: "expense",
      description: "SHOP",
      ref: "",
      category: "Food",
      subcategory: "",
      merchant: "",
      question: "",
    };
    s.statement = {
      fileName: "long.pdf",
      fileHash: "a".repeat(64),
      part: { index: 2, count: 3 },
    };
    const r = runTool(
      s,
      "import_statement",
      { account: "KBank", lines: [line] },
      "2026-12-20",
    );
    expect(r.isError).toBe(false);
    expect(JSON.parse(r.content)).toMatchObject({
      added: 1,
      monthsSeenBefore: [],
    }); // its own earlier part doesn't count

    const whole = new Session({ ...s.data, transactions: [] });
    whole.statement = { fileName: "long.pdf", fileHash: "a".repeat(64) };
    expect(
      runTool(
        whole,
        "import_statement",
        { account: "KBank", lines: [line] },
        "2026-12-20",
      ).content,
    ).toMatch(/already imported/);
  });
});

describe("part size", () => {
  it("doesn't count the spaces that line up columns, and caps the transactions per part", async () => {
    const { PART_ROWS } = await import("@/lib/statement-parts");
    const wide = (n: number, from = 0) =>
      Array.from(
        { length: n },
        (_, i) =>
          `${String((i % 28) + 1).padStart(2, "0")}-10-26${" ".repeat(60)}ชำระเงิน K PLUS${" ".repeat(80)}${(100 + from + i).toFixed(2)}${" ".repeat(40)}50,000.00`,
      ).join("\n");
    // 100 wide lines (~22,000 characters with spaces) are still one part.
    expect(
      splitStatement({
        fileName: "a.pdf",
        fileHash: "c".repeat(64),
        pageCount: 2,
        text: wide(100),
      }),
    ).toHaveLength(1);
    // 360 lines on 12 pages of 30 (like a 3-month KBank statement): 3 parts of 4 pages, none over the cap.
    const text = Array.from(
      { length: 12 },
      (_, p) => `--- page ${p + 1} ---\n${wide(30, p * 30)}`,
    ).join("\n");
    const parts = splitStatement({
      fileName: "a.pdf",
      fileHash: "c".repeat(64),
      pageCount: 12,
      text,
    });
    expect(parts).toHaveLength(3);
    for (const part of parts)
      expect(
        part.text.split("\n").filter((l) => /^\d\d-10-26/.test(l)).length,
      ).toBeLessThanOrEqual(PART_ROWS);
  });
});
