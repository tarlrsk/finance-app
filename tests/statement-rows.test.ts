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
      description: "08:15 ชำระเงิน K PLUS SHOPEE PAY",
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
      "12:01 โอนเงิน K PLUS โอนไป SCB X5678 นางสาว กีตาร์ ใจดี",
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

  it("rejects a row with a field too many (the fields would be shifted)", () => {
    const r = parseRows(
      "7|2026-10-03|777|income|||Jilmika|Jilmika||Who is this?",
      TEXT,
    );
    expect(r.lines).toEqual([]);
    expect(r.errors[0]).toMatch(/exactly 9 fields/);
  });

  it("cleans descriptions in other date formats", () => {
    expect(
      cleanDescription("2026-10-01 23:59:01 GRAB* RIDE -145.00 1,000.00"),
    ).toBe("23:59:01 GRAB* RIDE");
    expect(cleanDescription("01/10/2569 7-ELEVEN 85.00")).toBe("7-ELEVEN");
    expect(
      cleanDescription(
        "01/10/26   POS 7-ELEVEN SUKHUMVIT      85.00          49915.00",
      ),
    ).toBe("POS 7-ELEVEN SUKHUMVIT");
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
        rows: "3|2026-10-01|1200|expense|Shopping||Shopee||\n5-6|2026-10-02|500|expense|||||Who got this?\n7|2026-10-03|777|income||||| Who sent this?",
        lines: [],
      },
      "2026-12-20",
    );
    expect(r.isError).toBe(false);
    expect(JSON.parse(r.content)).toMatchObject({ added: 1 });
    expect(
      s.data.transactions.find((t) => t.amount === 1200)?.description,
    ).toBe("08:15 ชำระเงิน K PLUS SHOPEE PAY");
  });
});

describe("sending the same statement again", () => {
  it("skips lines already in the sheet or in To review, and doesn't swap two ฿60 payments on one day", async () => {
    const { Session } = await import("@/lib/finance/session");
    const { emptySnapshot } = await import("@/lib/finance/model");
    const { runTool } = await import("@/lib/finance/tools");
    const text = [
      "Statement Account xxx-x-x1234-x",
      "19-11-26  ชำระเงิน เพื่อชำระ Ref X5555 NTT DATA Digital Payment     60.00   1,000.00",
      "19-11-26  ชำระเงิน เพื่อชำระ Ref X4444 Yellow Line Park & Ride      60.00     940.00",
      "20-11-26  โอนเงิน โอนไป X6666 น.ส. สมศรี ใจดี+               100.00     840.00",
    ].join("\n");
    const rows = [
      "2|2026-11-19|60|expense||||X5555|NTT DATA 60 คืออะไร?",
      "3|2026-11-19|60|expense|Transport||Yellow Line|X4444|",
      "4|2026-11-20|100|expense|||||โอนให้ สมศรี 100 คืออะไร?",
    ].join("\n");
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
    s.statement = {
      fileName: "nov.pdf",
      fileHash: "d".repeat(64),
      text,
      part: { index: 1, count: 2 },
    };
    const first = JSON.parse(
      runTool(
        s,
        "import_statement",
        { account: "KBank", rows, lines: [] },
        "2026-12-20",
      ).content,
    );
    expect(first).toMatchObject({ added: 1 });
    expect(first.review).toHaveLength(2);

    // The same statement again (lines in the other order too): nothing new, nothing asked twice.
    const again = new Session(structuredClone(s.data));
    again.statement = s.statement;
    const swapped = rows.split("\n").reverse().join("\n");
    const second = JSON.parse(
      runTool(
        again,
        "import_statement",
        { account: "KBank", rows: swapped, lines: [] },
        "2026-12-20",
      ).content,
    );
    expect(second).toMatchObject({ added: 0, skipped: 1, inReview: 2 });
    expect(second.review).toHaveLength(0);
  });

  it("a biller's code repeated next month is not a duplicate", async () => {
    const { planImport } = await import("@/lib/finance/statements");
    const { Categories } = await import("@/lib/finance/categories");
    const { emptySnapshot } = await import("@/lib/finance/model");
    const data = {
      ...emptySnapshot(),
      transactions: [
        {
          id: "t_1",
          date: "2026-09-01",
          amount: 300,
          type: "expense",
          category: "Transport",
          merchant: "Expressway",
          note: "",
          account: "KBank",
          source: "statement",
          statementRef: "X2222",
          createdAt: "",
          updatedAt: "",
          status: "active",
          subcategory: "",
          description: "เพื่อชำระ Ref X2222 การทางพิเศษ",
        },
      ],
    } as never;
    const line = {
      date: "2026-10-01",
      amount: 300,
      type: "expense" as const,
      description: "เพื่อชำระ Ref X2222 การทางพิเศษ",
      ref: "X2222",
      category: "Transport",
      subcategory: "",
      merchant: "",
      question: "",
    };
    const [p] = planImport(data, "KBank", [line], new Categories([]));
    expect(p.action).not.toBe("skip");
  });
});

describe("several identical payments on one day", () => {
  it("are all kept, never added twice when sent again, and a third one later is added", async () => {
    const { Session } = await import("@/lib/finance/session");
    const { emptySnapshot } = await import("@/lib/finance/model");
    const { runTool } = await import("@/lib/finance/tools");
    const text = [
      "Statement Account xxx-x-x1234-x",
      "05-11-26  08:01  ชำระเงิน เพื่อชำระ Ref X1111 Park & Ride     60.00   1,000.00",
      "05-11-26  18:30  ชำระเงิน เพื่อชำระ Ref X1111 Park & Ride     60.00     940.00",
      "05-11-26  21:10  ชำระเงิน เพื่อชำระ Ref X1111 Park & Ride     60.00     880.00",
    ].join("\n");
    const row = (n: number) =>
      `${n}|2026-11-05|60|expense|Transport||Park & Ride|X1111|`;
    const accounts = [
      {
        name: "KBank",
        type: "bank" as const,
        last4: "1234",
        statementDay: 0,
        note: "",
      },
    ];
    const run = (s: InstanceType<typeof Session>, rows: string) =>
      JSON.parse(
        runTool(
          s,
          "import_statement",
          { account: "KBank", rows, lines: [] },
          "2026-12-20",
        ).content,
      );

    const s = new Session({ ...emptySnapshot(), accounts });
    s.statement = {
      fileName: "nov.pdf",
      fileHash: "e".repeat(64),
      text: text.split("\n").slice(0, 3).join("\n"), // the third isn't printed yet
      part: { index: 1, count: 2 },
    };
    expect(run(s, [row(2), row(3)].join("\n"))).toMatchObject({ added: 2 }); // two on one day: both kept

    const again = new Session(structuredClone(s.data));
    again.statement = s.statement;
    expect(run(again, [row(2), row(3)].join("\n"))).toMatchObject({
      added: 0,
      skipped: 2,
    }); // sent again: nothing new

    const more = new Session(structuredClone(s.data));
    more.statement = { ...s.statement!, text };
    expect(run(more, [row(2), row(3), row(4)].join("\n"))).toMatchObject({
      added: 1,
      skipped: 2,
    }); // a third one: added
  });
});

describe("identical payments on either side of a part break", () => {
  it("are both kept (their printed times differ); the same statement sent again adds neither", async () => {
    const { Session } = await import("@/lib/finance/session");
    const { emptySnapshot } = await import("@/lib/finance/model");
    const { runTool } = await import("@/lib/finance/tools");
    const accounts = [
      {
        name: "KBank",
        type: "bank" as const,
        last4: "1234",
        statementDay: 0,
        note: "",
      },
    ];
    const part1 =
      "Statement Account xxx-x-x1234-x\n05-11-26  08:01  ชำระเงิน เพื่อชำระ Ref X1111 Park & Ride     60.00   1,000.00";
    const part2 =
      "Statement Account xxx-x-x1234-x\n05-11-26  18:30  ชำระเงิน เพื่อชำระ Ref X1111 Park & Ride     60.00     940.00";
    const row = "2|2026-11-05|60|expense|Transport||Park & Ride|X1111|";
    const send = (data: object, text: string, index: number) => {
      const s = new Session(structuredClone(data) as never);
      s.statement = {
        fileName: "nov.pdf",
        fileHash: "f".repeat(64),
        text,
        part: { index, count: 2 },
      };
      const r = JSON.parse(
        runTool(
          s,
          "import_statement",
          { account: "KBank", rows: row, lines: [] },
          "2026-12-20",
        ).content,
      );
      return { r, data: s.data };
    };
    const a = send({ ...emptySnapshot(), accounts }, part1, 1);
    const b = send(a.data, part2, 2);
    expect(b.r).toMatchObject({ added: 1 }); // the 18:30 payment is not a copy of the 08:01 one
    const again1 = send(b.data, part1, 1);
    const again2 = send(again1.data, part2, 2);
    expect([again1.r.added, again2.r.added]).toEqual([0, 0]);
  });
});

describe("deciding a possible match with a statement row", () => {
  it("'same' adds nothing; 'unsure' asks the user in To review", async () => {
    const { Session } = await import("@/lib/finance/session");
    const { emptySnapshot } = await import("@/lib/finance/model");
    const { runTool } = await import("@/lib/finance/tools");
    const accounts = [
      {
        name: "KBank",
        type: "bank" as const,
        last4: "1234",
        statementDay: 0,
        note: "",
      },
    ];
    const old = {
      id: "t_old",
      date: "2026-11-05",
      amount: 60,
      type: "expense",
      category: "Transport",
      subcategory: "",
      merchant: "",
      note: "",
      account: "KBank",
      source: "statement",
      statementRef: "old.pdf",
      description: "",
      createdAt: "",
      updatedAt: "",
      status: "active",
    };
    const text =
      "Statement Account xxx-x-x1234-x\n05-11-26  08:01  ชำระเงิน Park & Ride     60.00   1,000.00";
    const start = () => {
      const s = new Session({
        ...emptySnapshot(),
        accounts,
        transactions: [old],
      } as never);
      s.statement = { fileName: "nov.pdf", fileHash: "g".repeat(64), text };
      const r = JSON.parse(
        runTool(
          s,
          "import_statement",
          {
            account: "KBank",
            rows: "2|2026-11-05|60|expense|Transport||Park & Ride||",
            lines: [],
          },
          "2026-12-20",
        ).content,
      );
      return { s, r };
    };
    const a = start();
    expect(a.r.toDecide).toHaveLength(1);
    expect(a.r.toDecide[0].candidates[0].label).toMatch(
      /already imported from a statement/,
    );
    runTool(
      a.s,
      "decide_matches",
      {
        decisions: [
          {
            match_id: a.r.toDecide[0].match_id,
            decision: "same",
            same_as_id: "t_old",
            reason: "same parking",
          },
        ],
      },
      "2026-12-20",
    );
    expect(a.s.data.transactions).toHaveLength(1);

    const b = start();
    runTool(
      b.s,
      "decide_matches",
      {
        decisions: [
          {
            match_id: b.r.toDecide[0].match_id,
            decision: "unsure",
            same_as_id: "",
            reason: "can't tell",
          },
        ],
      },
      "2026-12-20",
    );
    expect(b.s.data.transactions).toHaveLength(1);
    expect(b.s.data.reviews.filter((r) => r.status === "open")).toHaveLength(1);
  });
});
