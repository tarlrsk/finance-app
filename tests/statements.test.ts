import { describe, expect, it } from "vitest";
import { linesFromPieces, textLooksReadable } from "@/lib/client/pdf-text";
import {
  emptySnapshot,
  type Snapshot,
  type Transaction,
} from "@/lib/finance/model";
import { Session } from "@/lib/finance/session";
import { Categories } from "@/lib/finance/categories";
import {
  closeAmount,
  planImport,
  unmatchedNotes,
  type StatementLine,
} from "@/lib/finance/statements";
import { runTool } from "@/lib/finance/tools";

const tx = (over: Partial<Transaction>): Transaction => ({
  id: "t_1",
  date: "2026-11-03",
  amount: 85,
  type: "expense",
  category: "Food",
  merchant: "",
  note: "7-11",
  account: "KBank",
  source: "note",
  statementRef: "",
  createdAt: "",
  updatedAt: "",
  status: "active",
  subcategory: "",
  description: "",
  row: 5,
  ...over,
});

const line = (over: Partial<StatementLine>): StatementLine => ({
  date: "2026-11-03",
  amount: 85,
  type: "expense",
  description: "POS 7-ELEVEN SUKHUMVIT",
  ref: "",
  category: null,
  subcategory: "",
  merchant: "",
  question: "What was this?",
  ...over,
});

const CATS = new Categories([]);
const acct = (name: string) => ({
  name,
  type: "other" as const,
  last4: "",
  statementDay: 0,
  note: "",
});
const data = (over: Partial<Snapshot> = {}): Snapshot => ({
  ...emptySnapshot(),
  ...over,
});

describe("statement duplicate checks (planImport)", () => {
  it("skips a line already imported from a statement (same date + amount + account, printed the same)", () => {
    const d = data({
      transactions: [
        tx({
          source: "statement",
          statementRef: "x",
          description: "POS 7-ELEVEN X1111",
        }),
      ],
    });
    expect(
      planImport(
        d,
        "kbank",
        [line({ description: "POS 7-ELEVEN X1111" })],
        CATS,
      )[0].action,
    ).toBe("skip");
  });

  it("asks (a possible match) when a statement row can't be told apart from the line", () => {
    const d = data({
      transactions: [tx({ source: "statement", statementRef: "x" })],
    }); // no printed text saved
    expect(
      planImport(d, "kbank", [line({ description: "POS 7-ELEVEN" })], CATS)[0],
    ).toMatchObject({
      action: "match",
      candidates: [{ id: "t_1" }],
    });
  });

  it("adds a line printed apart from a statement row (other code or other time), without asking", () => {
    const d = data({
      transactions: [
        tx({
          source: "statement",
          statementRef: "x",
          description: "08:01 Ref X1111 Park",
        }),
      ],
    });
    expect(
      planImport(
        d,
        "kbank",
        [line({ description: "18:30 Ref X1111 Park" })],
        CATS,
      )[0].action,
    ).not.toMatch(/skip|match/);
    expect(
      planImport(
        d,
        "kbank",
        [line({ description: "08:01 Ref X2222 Park" })],
        CATS,
      )[0].action,
    ).not.toMatch(/skip|match/);
  });

  it("links a note on the same day instead of adding it twice", () => {
    const d = data({ transactions: [tx({})] });
    expect(planImport(d, "KBank", [line({})], CATS)[0]).toMatchObject({
      action: "link",
      existing: { id: "t_1" },
    });
  });

  it("finds possible matches up to 7 days apart and a close amount, in any account, best first", () => {
    const d = data({
      transactions: [
        tx({ id: "cash", account: "Cash", date: "2026-11-04" }),
        tx({ id: "later", date: "2026-11-09", amount: 90 }), // 6 days, ฿5 off
        tx({ id: "near", date: "2026-11-04" }),
        tx({ id: "too-far", date: "2026-11-11" }), // 8 days
        tx({ id: "too-big", date: "2026-11-03", amount: 120 }), // ฿35 off (> ฿25.50)
        tx({ id: "confirmed", date: "2026-11-04", statementRef: "R1" }),
        tx({ id: "voided", date: "2026-11-04", status: "void" }),
      ],
    });
    const p = planImport(d, "KBank", [line({ category: "Food" })], CATS)[0];
    expect(p.action).toBe("match");
    if (p.action !== "match") return;
    // Same account first, then closest amount, then closest date.
    expect(p.candidates.map((c) => c.id)).toEqual(["near", "later", "cash"]);
    // What happens if the AI says "different": categorized like any line.
    expect(p.otherwise).toMatchObject({ action: "add", category: "Food" });
  });

  it("skips a line with the same reference as one already imported within a day (not a code reused weeks later)", () => {
    const d = data({
      transactions: [
        tx({ date: "2026-11-02", source: "statement", statementRef: "REF123" }),
      ],
    });
    expect(
      planImport(d, "KBank", [line({ ref: "REF123" })], CATS)[0].action,
    ).toBe("skip");
    const later = data({
      transactions: [
        tx({ date: "2026-10-20", source: "statement", statementRef: "REF123" }),
      ],
    });
    expect(
      planImport(later, "KBank", [line({ ref: "REF123" })], CATS)[0].action,
    ).not.toBe("skip");
  });

  it("close means within ฿20, or 30% for bigger amounts", () => {
    expect(closeAmount(60)).toBe(20);
    expect(closeAmount(5000)).toBe(1500);
  });

  it("lists notes for the account in the statement's dates that no line matched", () => {
    const d = data({
      transactions: [
        tx({ id: "matched" }), // 85 on 11-03: linked
        tx({ id: "lost", date: "2026-11-05", amount: 120 }), // not on the statement
        tx({ id: "cash", date: "2026-11-05", amount: 40, account: "Cash" }), // another account
        tx({ id: "later", date: "2026-11-30", amount: 50 }), // after the statement's last line
        tx({
          id: "confirmed",
          date: "2026-11-05",
          amount: 70,
          statementRef: "R9",
        }), // confirmed earlier
        tx({ id: "voided", date: "2026-11-05", amount: 90, status: "void" }),
      ],
    });
    const plan = planImport(
      d,
      "KBank",
      [
        line({}),
        line({
          date: "2026-11-25",
          amount: 30000,
          type: "income",
          category: "Salary",
        }),
      ],
      CATS,
    );
    expect(unmatchedNotes(d, "KBank", plan).map((t) => t.id)).toEqual(["lost"]);
  });

  it("matches each existing row only once (two identical coffees, one note)", () => {
    const d = data({ transactions: [tx({})] });
    const plan = planImport(
      d,
      "KBank",
      [line({ category: "Food" }), line({ category: "Food" })],
      CATS,
    );
    expect(plan.map((p) => p.action)).toEqual(["link", "add"]); // the note is taken by the certain match
  });

  it("uses saved rules before the AI's guess, and asks when nobody knows", () => {
    const d = data({
      rules: [
        {
          pattern: "SHOPEE",
          match: "contains",
          category: "Shopping",
          merchant: "Shopee",
          type: "expense",
          createdAt: "",
          note: "",
          subcategory: "",
        },
      ],
    });
    const plan = planImport(
      d,
      "KBank",
      [
        line({ description: "SHOPEEPAY*ORDER 123", category: "Other" }),
        line({ description: "TRANSFER TO MR SOMCHAI", amount: 500 }),
      ],
      CATS,
    );
    expect(plan[0]).toMatchObject({
      action: "add",
      by: "rule",
      category: "Shopping",
      merchant: "Shopee",
    });
    expect(plan[1]).toMatchObject({
      action: "review",
      question: "What was this?",
    });
  });

  it("never counts money coming in as spending: refunds go to review", () => {
    const plan = planImport(
      data(),
      "KTC card",
      [
        line({
          type: "income",
          description: "PAYMENT THANK YOU",
          category: "Transfer",
        }),
        line({
          type: "income",
          description: "REFUND LAZADA",
          category: "Shopping",
        }),
      ],
      CATS,
    );
    expect(plan.map((p) => p.action)).toEqual(["add", "review"]);
  });
});

describe("importing through the tool", () => {
  const lines = [
    { ...line({}), category: null },
    {
      ...line({
        date: "2026-11-25",
        amount: 30000,
        type: "income",
        description: "SALARY ACME",
        category: "Salary",
      }),
    },
    {
      ...line({
        date: "2026-11-10",
        amount: 500,
        description: "TRANSFER TO MR SOMCHAI",
        question: "โอนให้ใคร?",
      }),
    },
  ];
  const input = { account: "KBank", lines };

  it("adds, links, reviews and records the import; the same file twice adds nothing", () => {
    const s = new Session(data({ transactions: [tx({})] }));
    s.statement = { fileName: "nov.pdf", fileHash: "a".repeat(64) };
    const r = runTool(s, "import_statement", input, "2026-12-19");
    expect(r.isError).toBe(false);
    expect(JSON.parse(r.content)).toMatchObject({
      added: 1,
      linked: 1,
      skipped: 0,
      months: ["2026-11"],
      notOnStatement: [],
    });
    expect(s.data.transactions.find((t) => t.id === "t_1")?.statementRef).toBe(
      "nov.pdf",
    );
    expect(s.data.reviews).toHaveLength(1);
    expect(s.ops.filter((o) => o.kind === "add-import")).toHaveLength(1);
    expect(s.ops.some((o) => (o.kind as string).startsWith("delete"))).toBe(
      false,
    );

    const again = new Session(structuredClone(s.data));
    again.statement = { fileName: "nov (1).pdf", fileHash: "a".repeat(64) };
    expect(
      runTool(again, "import_statement", input, "2026-12-19").isError,
    ).toBe(true);
    expect(again.ops).toHaveLength(0);

    // Another file for the same month (e.g. downloaded again): every line is caught by the checks.
    const other = new Session(structuredClone(s.data));
    other.statement = { fileName: "nov-copy.pdf", fileHash: "b".repeat(64) };
    const r2 = JSON.parse(
      runTool(other, "import_statement", input, "2026-12-19").content,
    );
    expect(r2).toMatchObject({ added: 0, monthsSeenBefore: ["2026-11"] });
  });

  it("refuses without an attached file", () => {
    expect(
      runTool(new Session(data()), "import_statement", input, "2026-12-19")
        .isError,
    ).toBe(true);
  });

  it("settles review items by adding, linking or skipping, and marks them resolved", () => {
    const s = new Session(
      data({
        transactions: [
          tx({
            id: "t_cash",
            account: "Cash",
            date: "2026-11-09",
            amount: 480,
          }),
        ],
      }),
    );
    const a = s.addReview({
      date: "2026-11-10",
      amount: 500,
      type: "expense",
      description: "TRANSFER TO MR SOMCHAI",
      account: "KBank",
      question: "?",
      ref: "R1",
      source: "statement",
    });
    const b = s.addReview({
      date: "2026-11-11",
      amount: 99,
      type: "expense",
      description: "XYZ",
      account: "KBank",
      question: "?",
      ref: "R2",
      source: "statement",
    });
    const c = s.addReview({
      date: "2026-11-12",
      amount: 10,
      type: "income",
      description: "REFUND",
      account: "KBank",
      question: "?",
      ref: "R3",
      source: "statement",
    });
    const none = {
      category: null,
      merchant: null,
      note: null,
      same_as_id: null,
    };

    // The reply's context still lists every item as open, so each result says what is really left.
    const first = runTool(
      s,
      "resolve_review",
      { ...none, id: a.id, action: "same_as", same_as_id: "t_cash" },
      "2026-12-19",
    );
    expect(first.isError).toBe(false);
    const left = JSON.parse(first.content);
    expect(left.still_open).toBe(2);
    expect(left.next).toHaveLength(2);
    expect(left.next[0]).toContain(b.id);
    expect(left.next.join()).not.toContain(a.id);
    expect(s.data.transactions[0]).toMatchObject({
      id: "t_cash",
      account: "KBank",
      amount: 500,
      statementRef: "R1",
    });

    expect(
      runTool(
        s,
        "resolve_review",
        { ...none, id: b.id, action: "add", category: "Shopping" },
        "2026-12-19",
      ).isError,
    ).toBe(false);
    expect(s.data.transactions.at(-1)).toMatchObject({
      amount: 99,
      category: "Shopping",
      account: "KBank",
      source: "statement",
    });

    // A refund is money in under the spending category it came from: it lowers Shopping.
    const last = runTool(
      s,
      "resolve_review",
      { ...none, id: c.id, action: "add", category: "Shopping" },
      "2026-12-19",
    );
    expect(last.isError).toBe(false);
    expect(JSON.parse(last.content)).toMatchObject({ still_open: 0, next: [] });
    expect(JSON.parse(last.content).note).toBeUndefined();
    expect(s.data.transactions.at(-1)).toMatchObject({
      amount: 10,
      type: "income",
      category: "Shopping",
    });
    expect(
      runTool(
        s,
        "resolve_review",
        { ...none, id: c.id, action: "skip" },
        "2026-12-19",
      ).isError,
    ).toBe(true); // already settled

    expect(s.data.reviews.map((r) => r.status)).toEqual([
      "resolved",
      "resolved",
      "resolved",
    ]);
    // Added and resolved in the same reply: still one row each, written once.
    expect(s.ops.filter((o) => o.kind === "add-review")).toHaveLength(3);
    expect(s.ops.filter((o) => o.kind === "update-review")).toHaveLength(0);
  });
});

describe("deciding possible matches", () => {
  const file = { fileName: "nov.pdf", fileHash: "a".repeat(64) };
  const setup = (mode?: "ask") => {
    const s = new Session(
      data({
        transactions: [
          tx({
            id: "t_711",
            date: "2026-11-02",
            amount: 80,
            note: "7-11",
            account: "Cash",
          }),
          tx({
            id: "t_gift",
            date: "2026-11-10",
            amount: 480,
            note: "ของขวัญ",
            category: "Shopping",
          }),
        ],
        memory: mode
          ? [{ key: "duplicate_mode", value: mode, updatedAt: "" }]
          : [],
      }),
    );
    s.statement = file;
    const summary = s.importStatement(
      "KBank",
      [
        line({ amount: 85, description: "TMN* BANGKOK", category: "Food" }),
        line({
          date: "2026-11-11",
          amount: 500,
          description: "SHOP ABC",
          category: "Shopping",
        }),
      ],
      file,
    );
    return { s, summary };
  };

  it("lists the possible matches for the AI instead of guessing", () => {
    const { s, summary } = setup();
    expect(
      summary.toDecide.map((m) => [m.match_id, m.candidates.map((c) => c.id)]),
    ).toEqual([
      ["m1", ["t_711"]],
      ["m2", ["t_gift"]],
    ]);
    expect(s.data.transactions).toHaveLength(2); // nothing added yet
  });

  it("auto: 'same' links the note (amount and account from the statement), 'different' adds the line", () => {
    const { s, summary } = setup();
    const r = s.decideMatches([
      { match_id: "m1", decision: "same", same_as_id: "t_711", reason: "" },
      { match_id: "m2", decision: "different", same_as_id: "", reason: "" },
    ]);
    expect(r.errors).toEqual([]);
    expect(s.data.transactions.find((t) => t.id === "t_711")).toMatchObject({
      amount: 85,
      account: "KBank",
      statementRef: "nov.pdf",
      category: "Food",
    });
    expect(s.data.transactions.filter((t) => t.amount === 500)).toHaveLength(1);
    expect(summary.matched).toEqual([
      {
        line: "TMN* BANGKOK",
        amount: 85,
        noteId: "t_711",
        note: "7-11",
        noteAmount: 80,
        date: { note: "2026-11-02", statement: "2026-11-03", suggest: false }, // not read from a printed line
      },
    ]);
  });

  it("auto: 'unsure' asks the user, naming the candidate so the answer can link it", () => {
    const { s } = setup();
    s.decideMatches([
      {
        match_id: "m1",
        decision: "unsure",
        same_as_id: "t_711",
        reason: "ต่างกัน 5 บาท",
      },
    ]);
    expect(s.data.reviews[0].question).toContain("t_711");
    expect(s.data.reviews[0].question).toContain("ต่างกัน 5 บาท");
    expect(
      s.data.transactions.find((t) => t.id === "t_711")?.statementRef,
    ).toBe("");
  });

  it("ask mode: nothing is matched; every possible match waits for the user with the AI's suggestion", () => {
    const { s } = setup("ask");
    s.decideMatches([
      {
        match_id: "m1",
        decision: "same",
        same_as_id: "t_711",
        reason: "TrueMoney ที่ 7-11",
      },
      { match_id: "m2", decision: "different", same_as_id: "", reason: "" },
    ]);
    expect(s.data.reviews).toHaveLength(2);
    expect(s.data.reviews[0].question).toMatch(
      /^Probably the same as your note t_711/,
    );
    expect(s.data.transactions.every((t) => !t.statementRef)).toBe(true);
  });

  it("code guards the AI: only its own candidates, never one note for two lines", () => {
    const { s } = setup();
    const r = s.decideMatches([
      { match_id: "m1", decision: "same", same_as_id: "t_gift", reason: "" }, // not m1's candidate
      { match_id: "m9", decision: "same", same_as_id: "t_711", reason: "" }, // no such match
    ]);
    expect(r.errors).toHaveLength(2);
    expect(s.data.reviews).toHaveLength(1);
    expect(
      s.data.transactions.find((t) => t.id === "t_gift")?.statementRef,
    ).toBe("");
  });

  it("matches nobody decided become questions at the end of the reply", () => {
    const { s } = setup();
    s.settleUndecided();
    expect(s.data.reviews).toHaveLength(2);
    expect(s.data.transactions).toHaveLength(2);
  });

  it("the setting only takes auto or ask", () => {
    const s = new Session(data());
    expect(
      runTool(
        s,
        "save_memory",
        { key: "duplicate_mode", value: "sometimes" },
        "2026-12-19",
      ).isError,
    ).toBe(true);
    expect(
      runTool(
        s,
        "save_memory",
        { key: "duplicate_mode", value: "ask" },
        "2026-12-19",
      ).isError,
    ).toBe(false);
    expect(s.duplicateMode).toBe("ask");
  });
});

describe("photos", () => {
  const add = {
    date: "2026-12-18",
    amount: 250,
    type: "expense",
    category: "Food",
    merchant: "Somchai Coffee",
    note: "",
    account: "KBank",
    allow_duplicate: null,
  };

  it("asks before saving a photo of a payment that is already noted", () => {
    const s = new Session(
      data({
        transactions: [
          tx({ date: "2026-12-18", amount: 250, account: "Cash" }),
        ],
        accounts: [acct("KBank"), acct("Cash")],
      }),
    );
    s.source = "slip";
    expect(runTool(s, "add_transaction", add, "2026-12-19").isError).toBe(true);
    expect(
      runTool(
        s,
        "add_transaction",
        { ...add, allow_duplicate: true },
        "2026-12-19",
      ).isError,
    ).toBe(false);
    expect(s.data.transactions.at(-1)?.source).toBe("slip");
  });

  it("typed notes are not checked (two coffees a day are normal)", () => {
    const s = new Session(
      data({ transactions: [tx({ date: "2026-12-18", amount: 250 })] }),
    );
    expect(runTool(s, "add_transaction", add, "2026-12-19").isError).toBe(
      false,
    );
  });
});

describe("reading PDF text", () => {
  const piece = (str: string, x: number, y: number) => ({
    str,
    x,
    y,
    width: str.length * 5,
    height: 9,
  });

  it("rebuilds lines top to bottom and keeps columns apart", () => {
    const lines = linesFromPieces([
      piece("Balance", 300, 700),
      piece("Date", 40, 700),
      piece("85.00", 200, 686),
      piece("03/11/26", 40, 686),
      piece("11,915.00", 300, 685.5), // slightly off baseline: same line
    ]);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^Date\s{3,}Balance$/);
    expect(lines[1]).toMatch(/^03\/11\/26\s+85\.00\s+11,915\.00$/);
    // The amount stays under the same column as on the page.
    expect(lines[1].indexOf("11,915.00")).toBe(lines[0].indexOf("Balance"));
  });

  it("spots text that came out unreadable", () => {
    expect(
      textLooksReadable(
        "03/11/26 POS 7-ELEVEN 85.00 11,915.00 05/11/26 TRANSFER 5,000.00 6,915.00",
      ),
    ).toBe(true);
    expect(
      textLooksReadable(
        "\uE001\uE002\uE003 ".repeat(30) + "12 34 56 78 90 abcdefghij",
      ),
    ).toBe(false);
    expect(textLooksReadable("")).toBe(false);
  });
});
