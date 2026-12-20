import { describe, expect, it } from "vitest";
import {
  cleanDescription,
  numberLines,
  parseRows,
} from "@/lib/finance/statement-rows";

const TEXT = [
  "KBANK Statement  Account xxx-x-x1234-x",
  "Date      Time   Description            Withdrawal   Deposit   Balance",
  "01-10-26  08:15  ชำระเงิน K PLUS SHOPEE PAY      1,200.00             48,800.00",
  "",
  "02-10-26  12:01  โอนเงิน K PLUS โอนไป SCB X5678      500.00             48,300.00",
  "                 นางสาว กีตาร์ ใจดี",
  "03-10-26  09:00  รับโอนเงิน PromptPay                          777.00   49,077.00",
].join("\n");

describe("statement rows", () => {
  it("numbers the lines the AI sees, leaving out blank ones", () => {
    const n = numberLines(TEXT).split("\n");
    expect(n[2]).toMatch(/^3\| 01-10-26/);
    expect(n[3]).toMatch(/^5\| 02-10-26/);
    expect(n).toHaveLength(6);
  });

  it("copies the printed text from the line, without dates, times and amounts", () => {
    const { lines, errors } = parseRows(
      "3|2026-10-01|1200|expense|Shopping||Shopee||",
      TEXT,
    );
    expect(errors).toEqual([]);
    expect(lines[0]).toMatchObject({
      date: "2026-10-01",
      amount: 1200,
      type: "expense",
      category: "Shopping",
      merchant: "Shopee",
      description: "ชำระเงิน K PLUS SHOPEE PAY",
    });
  });

  it("joins a transaction printed over two lines; an empty category becomes a question", () => {
    const { lines } = parseRows(
      "5-6|2026-10-02|500|expense||||REF9|โอนให้ กีตาร์ 500 คืออะไร?",
      TEXT,
    );
    expect(lines[0]).toMatchObject({
      category: null,
      ref: "REF9",
      question: "โอนให้ กีตาร์ 500 คืออะไร?",
    });
    expect(lines[0].description).toBe(
      "โอนเงิน K PLUS โอนไป SCB X5678 นางสาว กีตาร์ ใจดี",
    );
  });

  it("catches a wrong line number by the amount, and bad fields", () => {
    const { lines, errors } = parseRows(
      [
        "3|2026-10-01|500|expense|Food||||",
        "99|2026-10-01|85|expense|Food||||",
        "7|1/10/26|777|income|Salary||||",
        "7|2026-10-03|777|in|Salary||||",
        "7|2026-10-03|777",
      ].join("\n"),
      TEXT,
    );
    expect(lines).toEqual([]);
    expect(errors).toHaveLength(5);
    expect(errors[0]).toMatch(/not printed on line 3/);
    expect(errors[1]).toMatch(/not a numbered line/);
  });

  it("keeps a '|' inside the question", () => {
    expect(
      parseRows("7|2026-10-03|777|income||||| A | B?", TEXT).lines[0].question,
    ).toBe("A | B?");
  });

  it("cleans descriptions in other date formats", () => {
    expect(
      cleanDescription("2026-10-01 23:59:01 GRAB* RIDE -145.00 1,000.00"),
    ).toBe("GRAB* RIDE");
    expect(cleanDescription("01/10/2569 7-ELEVEN 85.00")).toBe("7-ELEVEN");
    expect(cleanDescription("01/10/26   POS 7-ELEVEN SUKHUMVIT      85.00          49915.00")).toBe("POS 7-ELEVEN SUKHUMVIT");
  });
});

describe("import_statement with rows", () => {
  it("imports rows against the attached statement's numbered lines and reports rows to fix", async () => {
    const { Session } = await import("@/lib/finance/session");
    const { emptySnapshot } = await import("@/lib/finance/model");
    const { runTool } = await import("@/lib/finance/tools");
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
    });
    s.statement = { fileName: "oct.pdf", fileHash: "b".repeat(64), text: TEXT };
    const wrong = runTool(
      s,
      "import_statement",
      {
        account: "KBank",
        rows: "3|2026-10-01|85|expense|Shopping||||",
        lines: [],
      },
      "2026-12-20",
    );
    expect(wrong.isError).toBe(true);
    expect(wrong.content).toMatch(
      /Nothing was imported.*not printed on line 3/,
    );
    const r = runTool(
      s,
      "import_statement",
      {
        account: "KBank",
        rows: "3|2026-10-01|1200|expense|Shopping||Shopee||\n7|2026-10-03|777|income||||| Who sent this?",
        lines: [],
      },
      "2026-12-20",
    );
    expect(r.isError).toBe(false);
    expect(JSON.parse(r.content)).toMatchObject({ added: 1 });
    expect(
      s.data.transactions.find((t) => t.amount === 1200)?.description,
    ).toBe("ชำระเงิน K PLUS SHOPEE PAY");
  });
});
