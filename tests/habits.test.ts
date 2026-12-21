import { describe, expect, it } from "vitest";
import { addDays } from "@/lib/finance/dates";
import {
  cluesFor,
  describeHabits,
  recurringPayments,
  routines,
} from "@/lib/finance/habits";
import {
  emptySnapshot,
  type Snapshot,
  type Transaction,
} from "@/lib/finance/model";
import {
  editDistance,
  foldName,
  knownNames,
  similarNames,
} from "@/lib/finance/names";
import type { Person } from "@/lib/finance/people";
import { buildContext } from "@/lib/finance/prompt";
import { Session } from "@/lib/finance/session";
import { MemoryStore } from "@/lib/finance/store";
import { runTool } from "@/lib/finance/tools";

const TODAY = "2026-12-20"; // a Sunday
let n = 0;
const tx = (over: Partial<Transaction> = {}): Transaction => ({
  id: `t_${++n}`,
  date: TODAY,
  amount: 100,
  type: "expense",
  category: "Food",
  subcategory: "",
  merchant: "",
  note: "",
  account: "KBank",
  description: "",
  source: "note",
  statementRef: "",
  createdAt: "",
  updatedAt: "",
  status: "active",
  ...over,
});
const person = (name: string, over: Partial<Person> = {}): Person => ({
  name,
  aliases: [],
  who: "friend",
  category: "",
  subcategory: "",
  note: "",
  updatedAt: "",
  ...over,
});
const snap = (over: Partial<Snapshot> = {}): Snapshot => ({
  ...emptySnapshot(),
  ...over,
});
const run = (s: Session, name: string, input: unknown) =>
  runTool(s, name, input, TODAY);

/** YouTube Premium on about the 5th, Aug–Dec, as a bank prints it. */
const youtube = [
  "2026-08-05",
  "2026-09-05",
  "2026-10-06",
  "2026-11-05",
  "2026-12-04",
].map((date) =>
  tx({
    date,
    amount: 179,
    merchant: "YouTube Premium",
    category: "Entertainment",
    source: "statement",
    description: "GOOGLE*YOUTUBEPREMIUM",
  }),
);
/** Coffee most weekday mornings in the last weeks, logged as notes at about 8am. */
const coffee = [1, 2, 3, 4, 7, 8, 9, 10].map((back) => {
  const date = addDays("2026-12-19", -back - 1); // weekdays before Sat 19 Dec
  return tx({
    date,
    amount: 65,
    note: "กาแฟ",
    createdAt: `${date} 08:1${back % 10}:00`,
  });
});

describe("habits from the sheet", () => {
  it("finds monthly payments at about the same amount and day", () => {
    const r = recurringPayments(
      snap({
        transactions: [
          ...youtube,
          tx({ date: "2026-10-20", amount: 500, merchant: "Shopee" }),
        ],
      }),
      TODAY,
    );
    expect(r).toEqual([
      {
        label: "YouTube Premium",
        category: "Entertainment",
        amount: 179,
        day: 5,
        months: 5,
        last: "2026-12-04",
      },
    ]);
  });

  it("needs two months in a row or three months", () => {
    const two = [
      tx({ date: "2026-08-05", amount: 179, merchant: "X" }),
      tx({ date: "2026-11-05", amount: 179, merchant: "X" }),
    ];
    expect(recurringPayments(snap({ transactions: two }), TODAY)).toEqual([]);
  });

  it("finds routines with days and time of day", () => {
    const days = coffee.map((t) => new Date(`${t.date}T00:00:00Z`).getUTCDay());
    expect(days.every((d) => d >= 1 && d <= 5)).toBe(true);
    const [r] = routines(snap({ transactions: coffee }), TODAY);
    expect(r).toMatchObject({
      label: "กาแฟ",
      count: 8,
      amount: 65,
      days: "weekdays",
      time: "morning (around 08:00)",
    });
  });

  it("describes them for the AI", () => {
    const text = describeHabits(
      snap({ transactions: [...youtube, ...coffee] }),
      TODAY,
    );
    expect(text).toContain(
      "- every month around day 5: YouTube Premium ฿179 (Entertainment; 5 months, last 2026-12-04)",
    );
    expect(text).toMatch(
      /- often: กาแฟ ~฿65, .*×\/week, weekdays, morning \(around 08:00\) \(Food\)/,
    );
    expect(describeHabits(snap(), TODAY)).toBe("");
  });
});

describe("clues for an unknown line", () => {
  it("finds the same printed name, the same amount, a monthly payment it fits and that day's spending", () => {
    const lunch = tx({ date: "2026-12-04", amount: 120, merchant: "MK" });
    const other = tx({ date: "2026-07-01", amount: 179, merchant: "Cinema" });
    const data = snap({ transactions: [...youtube.slice(0, 4), lunch, other] });
    const c = cluesFor(
      data,
      { date: "2026-12-04", amount: 179, description: "GOOGLE*YOUTUBEPREMIUM" },
      TODAY,
    );
    expect(c.sameName?.map((s) => s.date)).toEqual([
      "2026-11-05",
      "2026-10-06",
      "2026-09-05",
      "2026-08-05",
    ]);
    expect(c.sameAmount?.map((s) => s.label)).toEqual(["Cinema"]);
    expect(c.monthly?.[0]).toMatchObject({ label: "YouTube Premium", day: 5 });
    expect(c.sameDay?.map((s) => s.label)).toEqual(["MK"]);
  });

  it("are attached to review items after an import", async () => {
    const store = new MemoryStore({
      transactions: youtube.slice(0, 4),
      accounts: [
        { name: "KBank", type: "bank", last4: "", statementDay: 0, note: "" },
      ],
    });
    const s = new Session(await store.load());
    s.statement = { fileName: "dec.pdf", fileHash: "f".repeat(64) };
    const line = {
      date: "2026-12-04",
      amount: 179,
      type: "expense",
      description: "GOOGLE*YTPREMIUM 4412",
      ref: "",
      category: null,
      subcategory: "",
      merchant: "",
      question: "What was this?",
    };
    const r = JSON.parse(
      run(s, "import_statement", { account: "KBank", lines: [line] }).content,
    );
    expect(r.review).toHaveLength(1);
    expect(r.review[0].clues.monthly[0]).toMatchObject({
      label: "YouTube Premium",
    });
  });

  it("look_into explains one record", () => {
    const s = new Session(
      snap({
        transactions: [
          ...youtube.slice(0, 4),
          tx({
            id: "t_odd",
            date: "2026-12-04",
            amount: 179,
            category: "Other",
            source: "statement",
            description: "GOOGLE*YOUTUBEPREMIUM",
          }),
        ],
      }),
    );
    const r = JSON.parse(run(s, "look_into", { id: "t_odd" }).content);
    expect(r.record).toMatchObject({
      id: "t_odd",
      printed: "GOOGLE*YOUTUBEPREMIUM",
    });
    expect(r.weekday).toBe("Friday");
    expect(r.clues.sameName).toHaveLength(4);
    expect(run(s, "look_into", { id: "t_nope" }).isError).toBe(true);
  });
});

describe("typos in names", () => {
  it("folds case, spaces, titles and Thai tone marks", () => {
    expect(foldName("นาย กีต้าร์")).toBe(foldName("กีตาร"));
    expect(foldName("Star Bucks")).toBe("starbucks");
    expect(editDistance("starbuck", "starbucks")).toBe(1);
  });

  it("finds close spellings in the same script only", () => {
    const known = knownNames(
      snap({
        people: [person("กีต้าร์"), person("Ice")],
        transactions: [
          tx({ merchant: "Starbucks" }),
          tx({ merchant: "Starbucks" }),
        ],
      }),
    );
    expect(similarNames("Starbuck", known).map((k) => k.name)).toEqual([
      "Starbucks",
    ]);
    expect(similarNames("กีตา", known).map((k) => k.name)).toEqual(["กีต้าร์"]);
    expect(similarNames("Ize", known).map((k) => k.name)).toEqual(["Ice"]);
    expect(similarNames("Starbucks", known)).toEqual([]); // known as is
    expect(similarNames("Guitar", known)).toEqual([]); // other script: left to the AI
    expect(similarNames("Lazada", known)).toEqual([]);
  });

  it("add_transaction points out a close spelling", () => {
    const s = new Session(
      snap({
        transactions: [tx({ merchant: "Starbucks" })],
        memory: [{ key: "default_account", value: "KBank", updatedAt: "" }],
        accounts: [
          { name: "KBank", type: "bank", last4: "", statementDay: 0, note: "" },
        ],
      }),
    );
    const add = (merchant: string) =>
      JSON.parse(
        run(s, "add_transaction", {
          date: TODAY,
          amount: 150,
          type: "expense",
          category: "Food",
          subcategory: "",
          merchant,
          note: "",
          account: "",
          allow_duplicate: null,
        }).content,
      );
    expect(add("Starbuck").check_name).toMatch(/'Starbucks' \(merchant, 1×\)/);
    expect(add("Starbucks").check_name).toBeUndefined();
  });

  it("save_person asks before adding someone spelled like a saved person", () => {
    const s = new Session(
      snap({ people: [person("กีต้าร์", { who: "partner" })] }),
    );
    const input = {
      name: "กีตา",
      new_name: "",
      add_names: [],
      remove_names: [],
      who: null,
      category: null,
      subcategory: null,
      note: null,
    };
    expect(run(s, "save_person", input).content).toMatch(/'กีต้าร์'/);
    expect(run(s, "save_person", { ...input, is_new: true }).isError).toBe(
      false,
    );
  });

  it("rename_merchant asks first when several records change", async () => {
    const store = new MemoryStore({
      transactions: [
        { ...tx({ id: "t_a", merchant: "Starbuck" }), row: 2 },
        { ...tx({ id: "t_b", merchant: "starbuck" }), row: 3 },
      ],
    });
    const s = new Session(await store.load());
    s.userText = "แก้ชื่อ Starbuck ให้ถูก";
    expect(
      run(s, "rename_merchant", { from: "Starbuck", to: "Starbucks" }).content,
    ).toMatch(/Not changed yet: 2 transactions/);
    s.userText = "ใช่";
    expect(
      run(s, "rename_merchant", { from: "Starbuck", to: "Starbucks" }).isError,
    ).toBe(false);
    await store.commit(s.ops);
    expect(store.data.transactions.map((t) => t.merchant)).toEqual([
      "Starbucks",
      "Starbucks",
    ]);
  });
});

describe("what the AI knows about the user", () => {
  it("shows the note, habits and common names in the context", () => {
    const ctx = buildContext(
      snap({
        memory: [
          {
            key: "about_user",
            value: "Works near Silom, takes BTS.",
            updatedAt: "",
          },
        ],
        transactions: [...youtube, ...coffee, tx({ merchant: "Starbucks" })],
      }),
      TODAY,
    );
    expect(ctx).toContain(
      "About the user (about_user, your note):\nWorks near Silom, takes BTS.",
    );
    expect(ctx).not.toContain("- about_user:"); // not repeated under other memory
    expect(ctx).toContain("Habits (worked out by code from the sheet):");
    expect(ctx).toMatch(
      /Names used most in the last 6 months \(use these spellings\): YouTube Premium \(5\), Starbucks \(1\)/,
    );
    expect(buildContext(snap(), TODAY)).toContain(
      "About the user (about_user): nothing noted yet.",
    );
  });

  it("keeps the note short", () => {
    const s = new Session(snap());
    expect(
      run(s, "save_memory", { key: "about_user", value: "x".repeat(1600) })
        .content,
    ).toMatch(/keep it under 1500/);
    expect(
      run(s, "save_memory", {
        key: "about_user",
        value: "Coffee most weekday mornings.",
      }).isError,
    ).toBe(false);
  });
});
