import { describe, expect, it } from "vitest";
import { linesFromPieces, textLooksReadable } from "@/lib/client/pdf-text";
import { emptySnapshot, type Snapshot, type Transaction } from "@/lib/finance/model";
import { Session } from "@/lib/finance/session";
import { Categories } from "@/lib/finance/categories";
import { closeAmount, planImport, unmatchedNotes, type StatementLine } from "@/lib/finance/statements";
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
const data = (over: Partial<Snapshot> = {}): Snapshot => ({ ...emptySnapshot(), ...over });

describe("statement duplicate checks (planImport)", () => {
  it("skips a line already imported from a statement (same date + amount + account)", () => {
    const d = data({ transactions: [tx({ source: "statement", statementRef: "x" })] });
    expect(planImport(d, "kbank", [line({})], CATS)[0].action).toBe("skip");
  });

  it("links a note on the same day instead of adding it twice", () => {
    const d = data({ transactions: [tx({})] });
    expect(planImport(d, "KBank", [line({})], CATS)[0]).toMatchObject({ action: "link", existing: { id: "t_1" } });
  });

  it("links a note up to 2 days apart, the closest one first", () => {
    const d = data({
      transactions: [tx({ id: "far", date: "2026-11-01" }), tx({ id: "near", date: "2026-11-04" })],
    });
    const plan = planImport(d, "KBank", [line({})], CATS);
    expect(plan[0]).toMatchObject({ action: "link", existing: { id: "near" } });
  });

  it("does not link a note 3 days apart, a very different amount, or a voided row", () => {
    const d = data({
      transactions: [tx({ date: "2026-11-06" }), tx({ id: "t_2", amount: 300 }), tx({ id: "t_3", status: "void" })],
      rules: [{ pattern: "7-ELEVEN", match: "contains", category: "Food", merchant: "7-Eleven", type: "expense", createdAt: "", note: "", subcategory: "" }],
    });
    expect(planImport(d, "KBank", [line({})], CATS)[0]).toMatchObject({ action: "add", by: "rule", category: "Food" });
  });

  it("asks when a matching note was logged under another account", () => {
    const d = data({ transactions: [tx({ account: "Cash" })] });
    const p = planImport(d, "KBank", [line({})], CATS)[0];
    expect(p).toMatchObject({ action: "review", possibleMatch: { id: "t_1" } });
  });

  it("asks when a note's amount is close (typo, service charge) instead of counting it twice", () => {
    const d = data({ transactions: [tx({ id: "t_60", amount: 60 }), tx({ id: "t_far", amount: 64, account: "Cash" })] });
    const p = planImport(d, "KBank", [line({ amount: 65, category: "Food" })], CATS)[0];
    // Same account first, even though the cash note is closer in amount.
    expect(p).toMatchObject({ action: "review", possibleMatch: { id: "t_60" } });
    expect(p.action === "review" && p.question).toContain("฿65");
  });

  it("close means within ฿20, or 10% for bigger amounts", () => {
    expect(closeAmount(60)).toBe(20);
    expect(closeAmount(5000)).toBe(500);
    const d = data({ transactions: [tx({ amount: 60 })] });
    expect(planImport(d, "KBank", [line({ amount: 81, category: "Food" })], CATS)[0].action).toBe("add");
  });

  it("lists notes for the account in the statement's dates that no line matched", () => {
    const d = data({
      transactions: [
        tx({ id: "matched" }), // 85 on 11-03: linked
        tx({ id: "lost", date: "2026-11-05", amount: 120 }), // not on the statement
        tx({ id: "cash", date: "2026-11-05", amount: 40, account: "Cash" }), // another account
        tx({ id: "later", date: "2026-11-30", amount: 50 }), // after the statement's last line
        tx({ id: "confirmed", date: "2026-11-05", amount: 70, statementRef: "R9" }), // confirmed earlier
        tx({ id: "voided", date: "2026-11-05", amount: 90, status: "void" }),
      ],
    });
    const plan = planImport(d, "KBank", [line({}), line({ date: "2026-11-25", amount: 30000, type: "income", category: "Salary" })], CATS);
    expect(unmatchedNotes(d, "KBank", plan).map((t) => t.id)).toEqual(["lost"]);
  });

  it("matches each existing row only once (two identical coffees, one note)", () => {
    const d = data({ transactions: [tx({})] });
    const plan = planImport(d, "KBank", [line({ category: "Food" }), line({ category: "Food" })], CATS);
    expect(plan.map((p) => p.action)).toEqual(["link", "add"]);
  });

  it("uses saved rules before the AI's guess, and asks when nobody knows", () => {
    const d = data({
      rules: [{ pattern: "SHOPEE", match: "contains", category: "Shopping", merchant: "Shopee", type: "expense", createdAt: "", note: "", subcategory: "" }],
    });
    const plan = planImport(d, "KBank", [
      line({ description: "SHOPEEPAY*ORDER 123", category: "Other" }),
      line({ description: "TRANSFER TO MR SOMCHAI", amount: 500 }),
    ], CATS);
    expect(plan[0]).toMatchObject({ action: "add", by: "rule", category: "Shopping", merchant: "Shopee" });
    expect(plan[1]).toMatchObject({ action: "review", question: "What was this?" });
  });

  it("never counts money coming in as spending: refunds go to review", () => {
    const plan = planImport(data(), "KTC card", [
      line({ type: "income", description: "PAYMENT THANK YOU", category: "Transfer" }),
      line({ type: "income", description: "REFUND LAZADA", category: "Shopping" }),
    ], CATS);
    expect(plan.map((p) => p.action)).toEqual(["add", "review"]);
  });
});

describe("importing through the tool", () => {
  const lines = [
    { ...line({}), category: null },
    { ...line({ date: "2026-11-25", amount: 30000, type: "income", description: "SALARY ACME", category: "Salary" }) },
    { ...line({ date: "2026-11-10", amount: 500, description: "TRANSFER TO MR SOMCHAI", question: "โอนให้ใคร?" }) },
  ];
  const input = { account: "KBank", lines };

  it("adds, links, reviews and records the import; the same file twice adds nothing", () => {
    const s = new Session(data({ transactions: [tx({})] }));
    s.statement = { fileName: "nov.pdf", fileHash: "a".repeat(64) };
    const r = runTool(s, "import_statement", input, "2026-12-19");
    expect(r.isError).toBe(false);
    expect(JSON.parse(r.content)).toMatchObject({ added: 1, linked: 1, skipped: 0, months: ["2026-11"], notOnStatement: [] });
    expect(s.data.transactions.find((t) => t.id === "t_1")?.statementRef).toBe("nov.pdf");
    expect(s.data.reviews).toHaveLength(1);
    expect(s.ops.filter((o) => o.kind === "add-import")).toHaveLength(1);
    expect(s.ops.some((o) => (o.kind as string).startsWith("delete"))).toBe(false);

    const again = new Session(structuredClone(s.data));
    again.statement = { fileName: "nov (1).pdf", fileHash: "a".repeat(64) };
    expect(runTool(again, "import_statement", input, "2026-12-19").isError).toBe(true);
    expect(again.ops).toHaveLength(0);

    // Another file for the same month (e.g. downloaded again): every line is caught by the checks.
    const other = new Session(structuredClone(s.data));
    other.statement = { fileName: "nov-copy.pdf", fileHash: "b".repeat(64) };
    const r2 = JSON.parse(runTool(other, "import_statement", input, "2026-12-19").content);
    expect(r2).toMatchObject({ added: 0, monthsSeenBefore: ["2026-11"] });
  });

  it("refuses without an attached file", () => {
    expect(runTool(new Session(data()), "import_statement", input, "2026-12-19").isError).toBe(true);
  });

  it("settles review items by adding, linking or skipping, and marks them resolved", () => {
    const s = new Session(data({ transactions: [tx({ id: "t_cash", account: "Cash", date: "2026-11-09", amount: 480 })] }));
    const a = s.addReview({ date: "2026-11-10", amount: 500, type: "expense", description: "TRANSFER TO MR SOMCHAI", account: "KBank", question: "?", ref: "R1", source: "statement" });
    const b = s.addReview({ date: "2026-11-11", amount: 99, type: "expense", description: "XYZ", account: "KBank", question: "?", ref: "R2", source: "statement" });
    const c = s.addReview({ date: "2026-11-12", amount: 10, type: "income", description: "REFUND", account: "KBank", question: "?", ref: "R3", source: "statement" });
    const none = { category: null, merchant: null, note: null, same_as_id: null };

    expect(runTool(s, "resolve_review", { ...none, id: a.id, action: "same_as", same_as_id: "t_cash" }, "2026-12-19").isError).toBe(false);
    expect(s.data.transactions[0]).toMatchObject({ id: "t_cash", account: "KBank", amount: 500, statementRef: "R1" });

    expect(runTool(s, "resolve_review", { ...none, id: b.id, action: "add", category: "Shopping" }, "2026-12-19").isError).toBe(false);
    expect(s.data.transactions.at(-1)).toMatchObject({ amount: 99, category: "Shopping", account: "KBank", source: "statement" });

    expect(runTool(s, "resolve_review", { ...none, id: c.id, action: "add", category: "Shopping" }, "2026-12-19").isError).toBe(true);
    expect(runTool(s, "resolve_review", { ...none, id: c.id, action: "skip" }, "2026-12-19").isError).toBe(false);

    expect(s.data.reviews.map((r) => r.status)).toEqual(["resolved", "resolved", "resolved"]);
    // Added and resolved in the same reply: still one row each, written once.
    expect(s.ops.filter((o) => o.kind === "add-review")).toHaveLength(3);
    expect(s.ops.filter((o) => o.kind === "update-review")).toHaveLength(0);
  });
});

describe("photos", () => {
  const add = { date: "2026-12-18", amount: 250, type: "expense", category: "Food", merchant: "Somchai Coffee", note: "", account: "KBank", allow_duplicate: null };

  it("asks before saving a photo of a payment that is already noted", () => {
    const s = new Session(data({ transactions: [tx({ date: "2026-12-18", amount: 250, account: "Cash" })] }));
    s.source = "slip";
    expect(runTool(s, "add_transaction", add, "2026-12-19").isError).toBe(true);
    expect(runTool(s, "add_transaction", { ...add, allow_duplicate: true }, "2026-12-19").isError).toBe(false);
    expect(s.data.transactions.at(-1)?.source).toBe("slip");
  });

  it("typed notes are not checked (two coffees a day are normal)", () => {
    const s = new Session(data({ transactions: [tx({ date: "2026-12-18", amount: 250 })] }));
    expect(runTool(s, "add_transaction", add, "2026-12-19").isError).toBe(false);
  });
});

describe("reading PDF text", () => {
  const piece = (str: string, x: number, y: number) => ({ str, x, y, width: str.length * 5, height: 9 });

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
    expect(textLooksReadable("03/11/26 POS 7-ELEVEN 85.00 11,915.00 05/11/26 TRANSFER 5,000.00 6,915.00")).toBe(true);
    expect(textLooksReadable("\uE001\uE002\uE003 ".repeat(30) + "12 34 56 78 90 abcdefghij")).toBe(false);
    expect(textLooksReadable("")).toBe(false);
  });
});
