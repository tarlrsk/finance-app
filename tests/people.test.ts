import { describe, expect, it } from "vitest";
import { Categories } from "@/lib/finance/categories";
import {
  emptySnapshot,
  type Snapshot,
  type Transaction,
} from "@/lib/finance/model";
import { People, normalizeName, type Person } from "@/lib/finance/people";
import { buildContext } from "@/lib/finance/prompt";
import { searchTransactions } from "@/lib/finance/queries";
import { Session } from "@/lib/finance/session";
import { categorize, type StatementLine } from "@/lib/finance/statements";
import { MemoryStore } from "@/lib/finance/store";
import { runTool } from "@/lib/finance/tools";

const TODAY = "2026-12-20";
const CATS = new Categories([]);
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
const line = (over: Partial<StatementLine> = {}): StatementLine => ({
  date: "2026-12-10",
  amount: 500,
  type: "expense",
  description: "TRANSFER TO NATTHAPAT K",
  ref: "",
  category: null,
  subcategory: "",
  merchant: "",
  question: "",
  ...over,
});
const tx = (id: string, over: Partial<Transaction> = {}): Transaction => ({
  id,
  date: "2026-12-05",
  amount: 500,
  type: "expense",
  category: "Other",
  subcategory: "",
  merchant: "",
  note: "",
  account: "KBank",
  description: "",
  source: "statement",
  statementRef: "",
  createdAt: "",
  updatedAt: "",
  status: "active",
  ...over,
});
const snap = (over: Partial<Snapshot> = {}): Snapshot => ({
  ...emptySnapshot(),
  ...over,
});
const run = (s: Session, name: string, input: unknown) =>
  runTool(s, name, input, TODAY);
const save = (over: Record<string, unknown>) => ({
  name: "",
  new_name: "",
  add_names: [],
  remove_names: [],
  who: null,
  category: null,
  subcategory: null,
  note: null,
  ...over,
});

describe("people: names", () => {
  it("ignores titles, dots, spaces and case", () => {
    expect(normalizeName("นาย ธนกร ส.")).toBe(normalizeName("ธนกร ส"));
    expect(normalizeName("MR. Natthapat  K")).toBe(
      normalizeName("natthapat k"),
    );
    expect(normalizeName("นางสาว ณัฐ")).toBe("ณัฐ");
  });

  it("finds a person by name or printed name, and on a statement line", () => {
    const people = new People([
      person("Guitar", { aliases: ["NATTHAPAT K"], who: "partner" }),
      person("ไอซ์", { aliases: ["นาย ธนกร ส"] }),
    ]);
    expect(people.find("guitar")?.name).toBe("Guitar");
    expect(people.find("Natthapat K.")?.name).toBe("Guitar");
    expect(people.onLine("TRANSFER TO NATTHAPAT K", "")?.name).toBe("Guitar");
    expect(people.onLine("โอนเงิน ธนกร ส. PromptPay", "")?.name).toBe("ไอซ์");
    expect(people.onLine("Payment", "ไอซ์")?.name).toBe("ไอซ์");
    expect(people.onLine("7-ELEVEN", "")).toBeUndefined();
  });

  it("doesn't look for very short printed names inside descriptions", () => {
    const people = new People([person("Bo", { aliases: ["BO"] })]);
    expect(people.onLine("BOOTS SIAM", "")).toBeUndefined();
  });
});

describe("people: statement lines", () => {
  it("names the person, and the user's own name is a transfer", () => {
    const d = snap({
      people: [person("Me", { who: "me", aliases: ["THANATUCH S"] })],
    });
    const c = categorize(
      d,
      line({ description: "TRANSFER TO THANATUCH S" }),
      CATS,
    );
    expect(c).toMatchObject({
      action: "add",
      category: "Transfer",
      subcategory: "Own accounts",
      merchant: "Me",
      by: "person",
    });
  });

  it("uses a person's usual category", () => {
    const d = snap({
      people: [
        person("Guitar", {
          aliases: ["NATTHAPAT K"],
          who: "partner",
          category: "Family & partner",
          subcategory: "Partner",
        }),
      ],
    });
    expect(categorize(d, line(), CATS)).toMatchObject({
      action: "add",
      category: "Family & partner",
      subcategory: "Partner",
      merchant: "Guitar",
    });
  });

  it("asks what money to a person was for, naming them", () => {
    const d = snap({ people: [person("Ize", { aliases: ["NATTHAPAT K"] })] });
    const c = categorize(
      d,
      line({ question: "โอนให้ NATTHAPAT K 500 คืออะไร?" }),
      CATS,
    );
    expect(c.action).toBe("review");
    expect(c.action === "review" && c.question).toBe(
      "Ize: โอนให้ NATTHAPAT K 500 คืออะไร?",
    );
    const plain = categorize(d, line(), CATS);
    expect(plain.action === "review" && plain.question).toBe(
      "Money to Ize: what was it for?",
    );
  });

  it("a saved rule still comes first", () => {
    const d = snap({
      people: [person("Ize", { aliases: ["NATTHAPAT K"], category: "Gifts" })],
      rules: [
        {
          pattern: "NATTHAPAT",
          match: "contains",
          category: "Food",
          subcategory: "",
          merchant: "",
          type: "expense",
          createdAt: "",
          note: "",
        },
      ],
    });
    expect(categorize(d, line(), CATS)).toMatchObject({
      action: "add",
      category: "Food",
      by: "rule",
    });
  });
});

describe("people: saving by chat", () => {
  it("adds a person with printed names, then adds more", async () => {
    const store = new MemoryStore();
    const s = new Session(await store.load());
    expect(
      run(
        s,
        "save_person",
        save({
          name: "Guitar",
          add_names: ["NATTHAPAT K"],
          who: "partner",
          category: "Family & partner",
          subcategory: "Partner",
        }),
      ).isError,
    ).toBe(false);
    expect(
      run(
        s,
        "save_person",
        save({ name: "natthapat k", add_names: ["ณัฐภัทร ก"] }),
      ).isError,
    ).toBe(false);
    await store.commit(s.ops);
    expect(store.data.people).toEqual([
      expect.objectContaining({
        name: "Guitar",
        aliases: ["NATTHAPAT K", "ณัฐภัทร ก"],
        who: "partner",
        category: "Family & partner",
        subcategory: "Partner",
      }),
    ]);
    expect(store.committed.map((o) => o.kind)).toEqual(["add-person"]); // the add was updated in place
  });

  it("refuses a printed name that belongs to someone else, and a second 'me'", () => {
    const s = new Session(
      snap({
        people: [
          person("Ize", { aliases: ["THANAKORN S"] }),
          person("Me", { who: "me" }),
        ],
      }),
    );
    expect(
      run(
        s,
        "save_person",
        save({ name: "Guitar", add_names: ["Thanakorn S."] }),
      ).content,
    ).toMatch(/already a statement name of Ize/);
    expect(
      run(s, "save_person", save({ name: "Tar", who: "me" })).content,
    ).toMatch(/already the user/);
    expect(s.ops).toEqual([]);
  });

  it("checks the usual category against the user's list", () => {
    const s = new Session(snap());
    expect(
      run(
        s,
        "save_person",
        save({ name: "Guitar", category: "Girlfriend stuff" }),
      ).content,
    ).toMatch(/Unknown category/);
  });

  it("renames a person and the transactions that name them", async () => {
    const store = new MemoryStore({
      people: [{ ...person("Ice"), row: 2 }],
      transactions: [{ ...tx("t_1", { merchant: "Ice" }), row: 2 }],
    });
    const s = new Session(await store.load());
    expect(
      run(s, "save_person", save({ name: "Ice", new_name: "ไอซ์" })).isError,
    ).toBe(false);
    await store.commit(s.ops);
    expect(store.data.people[0].name).toBe("ไอซ์");
    expect(store.data.transactions[0].merchant).toBe("ไอซ์");
    expect(s.notes).toContain("Renamed Ice → ไอซ์ on 1 transaction");
  });

  it("follows a category rename", async () => {
    const store = new MemoryStore({
      people: [
        {
          ...person("Guitar", {
            category: "Family & partner",
            subcategory: "Partner",
          }),
          row: 2,
        },
      ],
    });
    const s = new Session(await store.load());
    run(s, "edit_category", {
      action: "rename",
      category: "Family & partner",
      subcategory: "",
      new_name: "Family",
      kind: "",
    });
    await store.commit(s.ops);
    expect(store.data.people[0].category).toBe("Family");
  });

  it("deletes a person only after the user's yes", async () => {
    const store = new MemoryStore({ people: [{ ...person("Ize"), row: 2 }] });
    const s = new Session(await store.load());
    s.userText = "ลบไอซ์ออก";
    const input = {
      what: "person",
      items: ["Ize"],
      move_to: "",
      with_transactions: false,
    };
    expect(run(s, "delete_rows", input).content).toMatch(/must confirm/);
    s.userText = "ใช่";
    expect(run(s, "delete_rows", input).isError).toBe(false);
    expect(s.ops).toEqual([
      { kind: "delete", tab: "People", row: 2, key: ["Ize"] },
    ]);
  });
});

describe("people: two people the bank prints the same way", () => {
  const twins = () => [
    person("ต้นกล้า", { aliases: ["นาย ต้น ส"], category: "Food" }),
    person("ต้นข้าว", { aliases: ["นาย ต้น ส"] }),
  ];

  it("a shared printed name points to neither: the line is asked about, never given to one of them", () => {
    const people = new People(twins());
    expect(people.find("นาย ต้น ส.")).toBeUndefined();
    expect(people.find("ต้นกล้า")?.name).toBe("ต้นกล้า"); // the name the user calls them still works
    expect(people.onLine("โอนให้ นาย ต้น ส.", "")).toBeUndefined();
    expect(people.onLine("โอนเงิน", "นาย ต้น ส")).toBeUndefined(); // also when the AI writes it as the merchant
    const c = categorize(
      snap({ people: twins() }),
      line({ description: "โอนให้ นาย ต้น ส.", question: "คืออะไร?" }),
      CATS,
    );
    expect(c.action).toBe("review"); // not ต้นกล้า's usual Food
  });

  it("keeps a printed name on both only when the user says it's a different person", () => {
    const s = new Session(
      snap({ people: [person("ต้นกล้า", { aliases: ["นาย ต้น ส"] })] }),
    );
    const refused = run(
      s,
      "save_person",
      save({ name: "ต้นข้าว", add_names: ["นาย ต้น ส"] }),
    );
    expect(refused.content).toMatch(/shared_name true/);
    expect(
      run(
        s,
        "save_person",
        save({ name: "ต้นข้าว", add_names: ["นาย ต้น ส"], shared_name: true }),
      ).isError,
    ).toBe(false);
    expect(s.data.people.map((p) => p.aliases)).toEqual([
      ["นาย ต้น ส"],
      ["นาย ต้น ส"],
    ]); // not moved off ต้นกล้า
    expect(new People(s.data.people).describe()).toContain(
      '"นาย ต้น ส" (also ต้นข้าว: ask who)',
    );
    // The shared printed name can't be used to change one of them.
    expect(
      run(s, "save_person", save({ name: "นาย ต้น ส", note: "x" })).content,
    ).toMatch(/ต้นกล้า and ต้นข้าว/);
  });
});

describe("people: context and search", () => {
  it("lists people in the AI's context", () => {
    const ctx = buildContext(
      snap({
        people: [
          person("Guitar", {
            aliases: ["NATTHAPAT K"],
            who: "partner",
            category: "Family & partner",
            subcategory: "Partner",
          }),
        ],
      }),
      TODAY,
    );
    expect(ctx).toContain(
      '- Guitar (partner; on statements/slips: "NATTHAPAT K"; money to them is usually Family & partner > Partner)',
    );
    expect(buildContext(snap(), TODAY)).toContain("People: none saved yet.");
  });

  it("search also looks at the text the bank printed", () => {
    const found = searchTransactions(
      [tx("t_1", { description: "TRF TO SOMCHAI J" }), tx("t_2")],
      { text: "somchai" },
    );
    expect(found.map((t) => t.id)).toEqual(["t_1"]);
  });
});
