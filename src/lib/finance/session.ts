// One chat message's view of the user's data: changes apply here at once (so later reads in the
// same reply see them) and are queued as write operations, written to the sheet after the reply.
import type { CalendarEvent } from "@/lib/finance/calendar";
import { daysBetween, nowBangkok, shortDate } from "@/lib/finance/dates";
import {
  DEFAULT_ACCOUNT_KEY,
  MAX_REVIEWS_IN_CONTEXT,
  memoryValue,
  numberedIds,
  receiptOf,
  rowId,
  type BudgetRow,
  type DeletableTab,
  type IdPrefix,
  type SharedItem,
  type ImportRecord,
  type MemoryEntry,
  type Receipt,
  type ReviewItem,
  type Rule,
  type RuleMatch,
  type Snapshot,
  type Transaction,
  type TxSource,
  type TxType,
  type WriteOp,
} from "@/lib/finance/model";
import {
  Categories,
  DEFAULT_CATEGORIES,
  TRANSFER,
  type CategoryKind,
  type CategoryRow,
} from "@/lib/finance/categories";
import { normalizeLabel } from "@/lib/finance/notes";
import { Accounts, guessType, type AccountRow } from "@/lib/finance/accounts";
import type { Card } from "@/lib/finance/cards";
import type { Commitment } from "@/lib/finance/commitments";
import {
  People,
  normalizeName,
  type Person,
  type PersonWho,
} from "@/lib/finance/people";
import {
  FOR_NOW_KEY,
  WORK_LIST_KEY,
  forNowOf,
  serializeNotes,
} from "@/lib/finance/worklist";
import { duplicateModeOf, type DuplicateMode } from "@/lib/finance/settings";
import {
  confirmedDate,
  monthsOf,
  planImport,
  unmatchedNotes,
  type Categorized,
  type StatementLine,
} from "@/lib/finance/statements";

/** Photos: a saved payment with the same amount within this many days may be the same one. */
const PHOTO_MATCH_DAYS = 2;

export { DUPLICATE_MODE_KEY } from "@/lib/finance/settings";

type Candidate = {
  id: string;
  date: string;
  amount: number;
  label: string;
  account: string;
};

export type MatchDecision = {
  match_id: string;
  decision: "same" | "different" | "unsure";
  same_as_id: string; // for "same" (and the suggestion for "unsure"): one of the match's candidates
  reason: string; // short, shown to the user in "ask" mode
};

type PendingMatch = {
  id: string; // m1, m2, … within this reply
  account: string;
  ref: string;
  line: StatementLine;
  candidates: Transaction[];
  otherwise: Categorized;
  summary: ImportSummary;
};

export type StatementFile = {
  fileName: string;
  fileHash: string;
  part?: { index: number; count: number };
  text?: string; // the text read from the PDF (import rows point at its lines)
};

export type ImportSummary = {
  account: string;
  months: string[];
  added: number;
  linked: number;
  skipped: number;
  inReview: number; // lines already waiting in To review (the statement was sent before)
  review: {
    id: string;
    date: string;
    amount: number;
    description: string;
    question: string;
  }[];
  /** Statement lines matched to a note (shown to the user, so a wrong match can be undone). */
  matched: {
    line: string;
    amount: number;
    noteId: string;
    note: string;
    noteAmount: number;
    /** When the note's date isn't the statement's: both, and whether the change is suggested (never made). */
    date?: { note: string; statement: string; suggest: boolean };
  }[];
  /** Possible matches for the AI to decide with decide_matches. */
  toDecide: {
    match_id: string;
    date: string;
    amount: number;
    description: string;
    candidates: Candidate[];
  }[];
  /** Notes for this account in the statement's dates that no line matched (wrong account? cancelled?). */
  notOnStatement: { id: string; date: string; amount: number; label: string }[];
  /** Months of this account imported before from another file (line checks still prevent doubles). */
  monthsSeenBefore: string[];
  /** Lines at shops the user buys different things at: put under the usual category, a guess to check. */
  guessed: {
    merchant: string;
    category: string;
    lines: number;
    amount: number;
    other: string[];
  }[];
};

export type NewTransaction = {
  date: string;
  amount: number;
  type: TxType;
  category: string;
  merchant: string;
  note: string;
  account: string;
  subcategory?: string;
  description?: string;
  source?: TxSource;
  statementRef?: string;
};

export type TransactionPatch = Partial<
  Pick<
    Transaction,
    | "date"
    | "amount"
    | "type"
    | "category"
    | "subcategory"
    | "merchant"
    | "note"
    | "account"
    | "status"
    | "statementRef"
  >
>;

export class Session {
  readonly ops: WriteOp[] = [];
  readonly receipts: Receipt[] = [];
  readonly imports: ImportSummary[] = [];
  /** Where new transactions in this message come from: "slip" when the user sent photos. */
  source: TxSource = "note";
  /** The statement file sent with this message, if any. */
  statement?: StatementFile;
  private pending: PendingMatch[] = [];

  get duplicateMode(): DuplicateMode {
    return duplicateModeOf(this.data);
  }

  constructor(
    readonly data: Snapshot,
    private now: () => string = () => nowBangkok(),
  ) {
    // The first cells of every row as loaded: a delete names them, and the sheet store checks them again.
    const keep = (
      tab: DeletableTab,
      rows: { row?: number }[],
      key: (x: never) => string[],
    ) => {
      for (const r of rows)
        if (r.row) this.loadedKeys.set(`${tab}:${r.row}`, key(r as never));
    };
    keep("Transactions", data.transactions, (x: Transaction) => [x.id]);
    keep("Rules", data.rules, (x: Rule) => [x.pattern]);
    keep("Categories", data.categories, (x: CategoryRow) => [
      x.category,
      x.subcategory,
    ]);
    keep("Accounts", data.accounts, (x: AccountRow) => [x.name]);
    keep("To review", data.reviews, (x: ReviewItem) => [x.id]);
    keep("Budgets", data.budgets, (x: BudgetRow) => [x.category]);
    keep("Shared", data.shared, (x: SharedItem) => [x.id]);
    keep("Memory", data.memory, (x: MemoryEntry) => [x.key]);
    keep("People", data.people, (x: Person) => [x.name]);
    data.commitments ??= [];
    keep("Commitments", data.commitments, (x: Commitment) => [x.name]);
    this.countIds();
    this.renumberTwins("t", data.transactions, (tx) => ({
      kind: "update-transaction",
      tx,
    }));
    this.renumberTwins("r", data.reviews, (item) => ({
      kind: "update-review",
      item,
      quiet: true,
    }));
    this.renumberTwins("s", data.shared, (item) => ({
      kind: "update-shared",
      item,
      quiet: true,
    }));
    const open = data.reviews.filter((r) => r.status === "open");
    if (open.length > MAX_REVIEWS_IN_CONTEXT)
      this.shownReviews = open
        .slice(0, MAX_REVIEWS_IN_CONTEXT)
        .map((r) => r.id);
    // An existing sheet gets its Accounts tab filled with the accounts it already uses.
    if (!data.accounts.length) {
      const used = [
        this.defaultAccount ?? "",
        ...data.transactions
          .filter((t) => t.status === "active")
          .map((t) => t.account),
      ];
      for (const name of used)
        if (name.trim() && !this.accounts.find(name))
          this.addAccount({
            name,
            type: guessType(name),
            last4: "",
            statementDay: 0,
            note: "",
          });
    }
  }

  /** The review items the AI was shown, when there were too many to show all; else empty. */
  private readonly shownReviews: string[] = [];

  /** A list with every review item the AI was shown means "all of To review": the ones it couldn't see
   * are added, so a long list isn't cut off. A smaller choice stays as it is. */
  withHiddenReviews(ids: string[]): string[] {
    const open = this.data.reviews
      .filter((r) => r.status === "open")
      .map((r) => r.id);
    const shown = this.shownReviews.filter((id) => open.includes(id)); // some may be settled in this reply
    return shown.length && shown.every((id) => ids.includes(id))
      ? [...new Set([...ids, ...open])]
      : ids;
  }

  /** Ends the list being gone through, with the "for now" notes that belong to it. */
  endWorkList(today: string) {
    this.saveMemory(WORK_LIST_KEY, "");
    const kept = forNowOf(this.data, today).filter((n) => !n.list);
    this.saveMemory(FOR_NOW_KEY, serializeNotes(kept));
  }

  /** The last number used per kind of row id. */
  private readonly lastId: Record<IdPrefix, number> = { t: 0, r: 0, s: 0 };

  /** Ids two rows shared when the sheet was read, with the new ids of those rows. */
  readonly twinIds = new Map<string, string[]>();

  private newId(prefix: IdPrefix): string {
    return rowId(prefix, ++this.lastId[prefix]);
  }

  /** Ids named in a text count as used, so the id of a row deleted since isn't given to a new one. */
  noteIds(text: string) {
    for (const { prefix, n } of numberedIds(text))
      this.lastId[prefix] = Math.max(this.lastId[prefix], n);
  }

  private countIds() {
    const d = this.data;
    for (const x of [...d.transactions, ...d.reviews, ...d.shared])
      this.noteIds(x.id);
    // Places that may still name a deleted row.
    for (const x of d.shared) this.noteIds(x.transactionId);
    for (const x of d.reviews) this.noteIds(x.question);
    for (const x of d.memory) this.noteIds(x.value);
  }

  /**
   * Two devices saving at the same moment (or a row copied by hand) can give two rows one id. All of them
   * get new ids, so a change can never land on the wrong one; runTool refuses the shared id.
   */
  private renumberTwins<T extends { id: string; row?: number }>(
    prefix: IdPrefix,
    rows: T[],
    op: (row: T) => WriteOp,
  ) {
    const byId = new Map<string, T[]>();
    for (const x of rows)
      if (x.id) byId.set(x.id, [...(byId.get(x.id) ?? []), x]);
    for (const [id, twins] of byId) {
      if (twins.length < 2) continue;
      for (const x of twins) {
        x.id = this.newId(prefix);
        this.ops.push(op(x));
      }
      this.twinIds.set(
        id,
        twins.map((x) => x.id),
      );
      this.notes.push(
        `${twins.length} rows had the same ID ${id}: now ${twins.map((x) => x.id).join(", ")}`,
      );
    }
  }

  /** The user's message this reply answers (some checks depend on what they said). */
  userText = "";
  /** Calendar events the AI was shown in this reply, by id: a forecast may use only these (or none). */
  shownEvents = new Map<string, CalendarEvent>();

  /** Cards (budget, charts) to show under this reply. */
  readonly cards: Card[] = [];

  /** Sets a monthly budget (0 = none). Updates the row for the same category. */
  setBudget(
    category: string,
    amount: number,
    note = "",
  ): { budget: BudgetRow; created: boolean } {
    const existing = this.data.budgets.find(
      (b) => b.category.trim().toLowerCase() === category.trim().toLowerCase(),
    );
    const budget: BudgetRow = {
      category: existing?.category ?? category.trim(),
      amount,
      note: note.trim() || existing?.note || "",
      row: existing?.row,
    };
    if (!existing) {
      this.data.budgets.push(budget);
      this.ops.push({ kind: "add-budget", budget });
      return { budget, created: true };
    }
    Object.assign(existing, budget);
    const queued = this.ops.findIndex(
      (o) => o.kind === "add-budget" && o.budget.category === budget.category,
    );
    if (queued !== -1) this.ops[queued] = { kind: "add-budget", budget };
    else this.ops.push({ kind: "update-budget", budget });
    return { budget, created: false };
  }

  /** Records money shared with someone, owed until it is paid back. */
  recordShared(
    input: Omit<
      SharedItem,
      "id" | "status" | "settledAt" | "createdAt" | "row"
    >,
  ): SharedItem {
    const item: SharedItem = {
      ...input,
      id: this.newId("s"),
      status: "open",
      settledAt: "",
      createdAt: this.now(),
    };
    this.data.shared.push(item);
    this.ops.push({ kind: "add-shared", item });
    return item;
  }

  /** Pays back some or all of a shared item. A part payment keeps the rest open. */
  settleShared(id: string, amount: number): SharedItem | undefined {
    const item = this.data.shared.find((x) => x.id === id);
    if (!item) return undefined;
    const left = Math.round((item.amount - amount) * 100) / 100;
    if (left > 0) {
      item.amount = left;
      item.description =
        `${item.description} (฿${amount.toLocaleString("en-US")} paid back)`.slice(
          0,
          300,
        );
    } else {
      item.status = "settled";
      item.settledAt = this.now();
    }
    const queued = this.ops.findIndex(
      (o) => o.kind === "add-shared" && o.item.id === id,
    );
    if (queued !== -1)
      this.ops[queued] = { kind: "add-shared", item: { ...item } };
    else this.ops.push({ kind: "update-shared", item: { ...item } });
    return item;
  }

  get accounts(): Accounts {
    return new Accounts(this.data.accounts);
  }

  get people(): People {
    return new People(this.data.people);
  }

  /**
   * Adds a person, or changes the one with this name (or statement name): rename, add or remove statement
   * names, who they are, their usual category. null leaves a field as it is. A rename also renames past
   * transactions that name them.
   */
  savePerson(input: {
    name: string;
    newName: string;
    addNames: string[];
    removeNames: string[];
    who: PersonWho | null;
    category: string | null;
    subcategory: string | null;
    note: string | null;
    sharedName?: boolean; // the user said a printed name another person has is also this (different) person's
  }): { ok: string; created: boolean } | { error: string } {
    const people = this.people;
    const existing = people.find(input.name);
    const sharing = people.printedAs(input.name);
    if (!existing && sharing.length > 1)
      return {
        error: `'${input.name}' is how the bank prints ${sharing.map((p) => p.name).join(" and ")}: use the name the user calls the one they mean.`,
      };
    const name = (input.newName || existing?.name || input.name)
      .trim()
      .replace(/\s+/g, " ");
    const clash = people.find(name);
    if (clash && clash !== existing)
      return {
        error: `'${clash.name}' is already in the People list${clash.name !== name ? ` ('${name}' is one of their statement names)` : ""}. Use that person.`,
      };
    if (!input.sharedName)
      for (const a of input.addNames) {
        const owner = people.printedAs(a).find((p) => p !== existing);
        if (owner)
          return {
            error: `'${a}' is already a statement name of ${owner.name}. If the user says this is a different person the bank prints the same way, call again with shared_name true: both keep it, and lines with that name are asked about (who was it?). Never move it off ${owner.name} for that.`,
          };
      }
    const drop = new Set(input.removeNames.map(normalizeName));
    const aliases: string[] = [];
    for (const a of [...(existing?.aliases ?? []), ...input.addNames]) {
      const n = normalizeName(a);
      if (
        !n ||
        drop.has(n) ||
        n === normalizeName(name) ||
        aliases.some((x) => normalizeName(x) === n)
      )
        continue;
      aliases.push(a.trim().replace(/\s+/g, " "));
    }
    const person: Person = {
      name,
      aliases,
      who: input.who ?? existing?.who ?? "other",
      category: input.category ?? existing?.category ?? "",
      subcategory:
        input.category === ""
          ? ""
          : (input.subcategory ?? existing?.subcategory ?? ""),
      note: (input.note ?? existing?.note ?? "").trim(),
      updatedAt: this.now(),
      row: existing?.row,
    };
    if (person.who === "me") {
      const me = this.data.people.find((p) => p.who === "me" && p !== existing);
      if (me)
        return {
          error: `${me.name} is already the user. Add these as statement names of ${me.name} instead.`,
        };
    }
    if (!existing) {
      this.data.people.push(person);
      this.ops.push({ kind: "add-person", person });
      return { ok: `added ${name}`, created: true };
    }
    const was = existing.name;
    Object.assign(existing, person);
    const lower = (s: string) => s.trim().toLowerCase();
    const queued = this.ops.findIndex(
      (o) =>
        (o.kind === "add-person" || o.kind === "update-person") &&
        lower(o.person.name) === lower(was),
    );
    const op = this.ops[queued];
    if (op?.kind === "add-person")
      this.ops[queued] = { kind: "add-person", person: { ...existing } };
    else if (op?.kind === "update-person")
      this.ops[queued] = {
        kind: "update-person",
        person: { ...existing },
        was: op.was,
      };
    else this.ops.push({ kind: "update-person", person: { ...existing }, was });
    let renamed = 0;
    if (lower(was) !== lower(name)) {
      for (const t of this.data.transactions)
        if (lower(t.merchant) === lower(was))
          renamed += this.patchQuietly(t.id, { merchant: name });
      if (renamed)
        this.notes.push(
          `Renamed ${was} → ${name} on ${count(renamed, "transaction")}`,
        );
    }
    return {
      ok: `updated ${name}${renamed ? `; ${count(renamed, "transaction")} renamed` : ""}`,
      created: false,
    };
  }

  /** Changes a person quietly (when a category they use is renamed). */
  private patchPerson(person: Person, patch: Partial<Person>) {
    Object.assign(person, patch);
    const i = this.ops.findIndex(
      (o) =>
        (o.kind === "add-person" || o.kind === "update-person") &&
        o.person.name === person.name,
    );
    const op = this.ops[i];
    if (op?.kind === "add-person")
      this.ops[i] = { kind: "add-person", person: { ...person } };
    else if (op?.kind === "update-person")
      this.ops[i] = {
        kind: "update-person",
        person: { ...person },
        was: op.was,
      };
    else
      this.ops.push({
        kind: "update-person",
        person: { ...person },
        was: person.name,
      });
  }

  /** Transactions written with this merchant name (any case or spacing). */
  merchantUses(name: string): Transaction[] {
    const k = normalizeLabel(name);
    return this.data.transactions.filter(
      (t) => t.status === "active" && normalizeLabel(t.merchant) === k,
    );
  }

  /** Writes one spelling for a merchant on all its transactions ("Starbuck" → "Starbucks"). */
  renameMerchant(from: string, to: string): number {
    const name = to.trim().replace(/\s+/g, " ");
    let n = 0;
    for (const t of this.merchantUses(from))
      if (t.merchant !== name) n += this.patchQuietly(t.id, { merchant: name });
    if (n)
      this.notes.push(
        `Renamed ${from} → ${name} on ${count(n, "transaction")}`,
      );
    return n;
  }

  /** Adds a commitment, or replaces the one with this name (case ignored); `was` renames one. */
  saveCommitment(
    input: Omit<Commitment, "row" | "updatedAt">,
    was?: string,
  ): { item: Commitment; created: boolean } {
    const find = (n: string) =>
      this.data.commitments.find(
        (c) => c.name.toLowerCase() === n.trim().toLowerCase(),
      );
    const existing = find(was ?? input.name);
    const item: Commitment = {
      ...input,
      name: input.name.trim(),
      updatedAt: this.now(),
      row: existing?.row,
    };
    if (!existing) {
      this.data.commitments.push(item);
      this.ops.push({ kind: "add-commitment", item });
      return { item, created: true };
    }
    const loaded = existing.name;
    Object.assign(existing, item);
    // A write already queued for it (added or changed earlier in this reply) writes the latest values.
    const queued = this.ops.some(
      (o) =>
        (o.kind === "add-commitment" || o.kind === "update-commitment") &&
        o.item === existing,
    );
    if (!queued)
      this.ops.push({ kind: "update-commitment", item: existing, was: loaded });
    return { item: existing, created: false };
  }

  deleteCommitment(name: string): Commitment | undefined {
    const found = this.data.commitments.find(
      (c) => c.name.toLowerCase() === name.trim().toLowerCase(),
    );
    if (!found) return undefined;
    this.removeRow(
      "Commitments",
      this.data.commitments,
      found,
      [found.name],
      (o) =>
        (o.kind === "add-commitment" || o.kind === "update-commitment") &&
        o.item === found,
    );
    return found;
  }

  deletePerson(name: string): Person | undefined {
    const found = this.people.find(name);
    if (!found) return undefined;
    const lower = found.name.toLowerCase();
    this.removeRow(
      "People",
      this.data.people,
      found,
      [found.name],
      (o) =>
        (o.kind === "add-person" || o.kind === "update-person") &&
        o.person.name.toLowerCase() === lower,
    );
    return found;
  }

  /**
   * The exact account name for what the AI wrote, or an error listing the accounts. A brand-new user
   * (no accounts yet) can use any name: it is added to the Accounts tab.
   */
  resolveAccount(
    name: string,
    opts: { check?: boolean } = {},
  ): { name: string } | { error: string } {
    const found = this.accounts.find(name);
    if (found) return { name: found.name };
    if (!this.data.accounts.length && name.trim()) {
      if (opts.check) return { name: name.trim() }; // only checking: nothing is added yet
      const added = this.addAccount({
        name,
        type: guessType(name),
        last4: "",
        statementDay: 0,
        note: "",
      });
      // The first account a new user pays with is their usual one (the AI asked which account they usually use).
      if (!this.defaultAccount)
        this.saveMemory(DEFAULT_ACCOUNT_KEY, added.name);
      return { name: added.name };
    }
    return {
      error: `Unknown account '${name}'. The user's accounts: ${this.accounts.names.join(", ")}. Use one of these exactly. If the user means a new account, call save_account first (ask them if unsure).`,
    };
  }

  /** Adds an account, or updates the one with the same name. */
  saveAccount(input: Omit<AccountRow, "row">): {
    account: AccountRow;
    created: boolean;
  } {
    const existing = this.data.accounts.find(
      (a) => a.name.trim().toLowerCase() === input.name.trim().toLowerCase(),
    );
    if (!existing) return { account: this.addAccount(input), created: true };
    const account: AccountRow = {
      ...input,
      name: existing.name,
      note: input.note.trim(),
      closed: input.closed ?? existing.closed,
      row: existing.row,
    };
    Object.assign(existing, account);
    const queued = this.ops.findIndex(
      (o) => o.kind === "add-account" && o.account.name === existing.name,
    );
    if (queued !== -1) this.ops[queued] = { kind: "add-account", account };
    else this.ops.push({ kind: "update-account", account });
    return { account, created: false };
  }

  private addAccount(input: Omit<AccountRow, "row">): AccountRow {
    const account: AccountRow = {
      ...input,
      name: input.name.trim().replace(/\s+/g, " "),
      note: input.note.trim(),
    };
    this.data.accounts.push(account);
    this.ops.push({ kind: "add-account", account });
    return account;
  }

  private readonly loadedKeys = new Map<string, string[]>();

  /** Transactions the previous reply saved ("[saved t_…]" lines): deleting one of them is an undo. */
  justSaved = new Set<string>();

  /** Whether a transaction was saved by this reply or the one before (deleting it needs no question). */
  isFresh(id: string): boolean {
    return (
      this.justSaved.has(id) ||
      this.ops.some((o) => o.kind === "add-transaction" && o.tx.id === id)
    );
  }

  /**
   * Removes a row from the data and the queued writes. A row added in this reply just isn't written;
   * a row from the sheet gets a delete op with its first cells as loaded.
   */
  private removeRow<T extends { row?: number }>(
    tab: DeletableTab,
    list: T[],
    item: T,
    key: string[],
    isOp: (o: WriteOp) => boolean,
  ) {
    const i = list.indexOf(item);
    if (i !== -1) list.splice(i, 1);
    const added = this.ops.some((o) => o.kind.startsWith("add-") && isOp(o));
    for (let j = this.ops.length - 1; j >= 0; j--)
      if (isOp(this.ops[j])) this.ops.splice(j, 1);
    if (!added)
      this.ops.push({
        kind: "delete",
        tab,
        row: item.row,
        key: (item.row && this.loadedKeys.get(`${tab}:${item.row}`)) || key,
      });
  }

  /** quiet: no receipt in the chat (many rows deleted with a category or account; a note sums it up). */
  deleteTransaction(
    id: string,
    { quiet = false } = {},
  ): Transaction | undefined {
    const tx = this.data.transactions.find((t) => t.id === id);
    if (!tx) return undefined;
    this.removeRow(
      "Transactions",
      this.data.transactions,
      tx,
      [tx.id],
      (o) =>
        (o.kind === "add-transaction" || o.kind === "update-transaction") &&
        o.tx.id === id,
    );
    const r = this.receipts.findIndex((x) => x.id === id);
    const wasAdded = r !== -1 && this.receipts[r].action === "added";
    if (r !== -1) this.receipts.splice(r, 1);
    if (!wasAdded && !quiet) this.receipts.push(receiptOf(tx, "deleted"));
    return tx;
  }

  deleteRule(pattern: string): Rule | undefined {
    const key = normalizeLabel(pattern);
    const rule = this.data.rules.find((r) => normalizeLabel(r.pattern) === key);
    if (!rule) return undefined;
    this.removeRow(
      "Rules",
      this.data.rules,
      rule,
      [rule.pattern],
      (o) =>
        (o.kind === "add-rule" || o.kind === "update-rule") &&
        normalizeLabel(o.rule.pattern) === key,
    );
    return rule;
  }

  deleteBudget(category: string): BudgetRow | undefined {
    const budget = this.data.budgets.find(
      (b) => b.category.trim().toLowerCase() === category.trim().toLowerCase(),
    );
    if (!budget) return undefined;
    this.removeRow(
      "Budgets",
      this.data.budgets,
      budget,
      [budget.category],
      (o) =>
        (o.kind === "add-budget" || o.kind === "update-budget") &&
        o.budget.category.toLowerCase() === budget.category.toLowerCase(),
    );
    return budget;
  }

  deleteMemory(key: string): MemoryEntry | undefined {
    const entry = this.data.memory.find(
      (m) => m.key.toLowerCase() === key.trim().toLowerCase(),
    );
    if (!entry) return undefined;
    this.removeRow(
      "Memory",
      this.data.memory,
      entry,
      [entry.key],
      (o) =>
        (o.kind === "add-memory" || o.kind === "update-memory") &&
        o.entry.key.toLowerCase() === entry.key.toLowerCase(),
    );
    return entry;
  }

  deleteReview(id: string): ReviewItem | undefined {
    const item = this.data.reviews.find((r) => r.id === id);
    if (!item) return undefined;
    this.removeRow(
      "To review",
      this.data.reviews,
      item,
      [item.id],
      (o) =>
        (o.kind === "add-review" || o.kind === "update-review") &&
        o.item.id === id,
    );
    return item;
  }

  deleteShared(id: string): SharedItem | undefined {
    const item = this.data.shared.find((x) => x.id === id);
    if (!item) return undefined;
    this.removeRow(
      "Shared",
      this.data.shared,
      item,
      [item.id],
      (o) =>
        (o.kind === "add-shared" || o.kind === "update-shared") &&
        o.item.id === id,
    );
    return item;
  }

  private deleteCategoryRow(row: CategoryRow) {
    this.removeRow(
      "Categories",
      this.data.categories,
      row,
      [row.category, row.subcategory],
      (o) =>
        (o.kind === "add-category" || o.kind === "update-category") &&
        o.row === row,
    );
  }

  /**
   * Deletes a category (subcategory '' = all of it) or one subcategory. Transactions using a category must
   * be moved (moveTo: another category of the same kind; this is also how two categories are merged) or
   * deleted too (withTransactions). A deleted subcategory's transactions keep the category ('' or moveTo).
   * check: only say what would happen.
   */
  deleteCategory(
    category: string,
    sub: string,
    opts: { moveTo: string; withTransactions: boolean; check?: boolean },
  ): { ok: string } | { error: string } {
    const cats = this.categories;
    const name = cats.find(category);
    if (!name)
      return {
        error: `Unknown category '${category}'. The user's categories: ${cats.names.join(", ")}.`,
      };
    const lower = (s: string) => s.trim().toLowerCase();
    if (!sub.trim()) {
      if (lower(name) === lower(TRANSFER))
        return {
          error: `${TRANSFER} can't be deleted (card bills, own accounts).`,
        };
      const kind = cats.kindOf(name)!;
      if (
        kind === "expense" &&
        cats.names.filter(
          (n) => cats.kindOf(n) === "expense" && lower(n) !== lower(name),
        ).length === 0
      ) {
        return {
          error: "That is the last spending category; it can't be deleted.",
        };
      }
      const users = this.data.transactions.filter(
        (t) => lower(t.category) === lower(name),
      );
      let target: string | undefined;
      if (opts.moveTo.trim()) {
        target = cats.find(opts.moveTo);
        if (!target || cats.isHidden(target))
          return {
            error: `Unknown category '${opts.moveTo}' to move to. Categories: ${cats.names.join(", ")}.`,
          };
        if (lower(target) === lower(name))
          return { error: "move_to must be another category." };
        if (cats.kindOf(target) !== kind)
          return {
            error: `'${target}' is not the same kind as '${name}' (${kind}); pick a ${kind} category.`,
          };
      } else if (users.length && !opts.withTransactions) {
        return {
          error: `${count(users.length, "transaction")} use '${name}'. Ask the user: move them to another category (move_to, e.g. to merge into it), or delete them too (with_transactions)?`,
        };
      }
      const budget = this.data.budgets.find(
        (b) => lower(b.category) === lower(name),
      );
      const targetBudget = target
        ? this.data.budgets.find((b) => lower(b.category) === lower(target))
        : undefined;
      const rules = this.data.rules.filter(
        (r) => lower(r.category) === lower(name),
      );
      const what = [
        users.length
          ? `${count(users.length, "transaction")} ${target ? `moved to ${target}` : "deleted"}`
          : "",
        rules.length
          ? `${count(rules.length, "rule")} ${target ? `now → ${target}` : "deleted"}`
          : "",
        budget
          ? target && !targetBudget
            ? `its budget moved to ${target}`
            : `its budget (฿${budget.amount}) deleted${targetBudget ? ` (${target} keeps ฿${targetBudget.amount})` : ""}`
          : "",
      ].filter(Boolean);
      const summary = `deleted category ${name}${what.length ? `: ${what.join(", ")}` : ""}`;
      if (opts.check) return { ok: summary };
      this.materializeCategories();
      for (const t of users) {
        if (target)
          this.patchQuietly(t.id, {
            category: target,
            subcategory: cats.findSub(target, t.subcategory) ?? "",
          });
        else this.deleteTransaction(t.id, { quiet: true });
      }
      for (const r of rules) {
        if (target)
          this.patchRule(r, {
            category: target,
            subcategory: cats.findSub(target, r.subcategory) ?? "",
          });
        else this.deleteRule(r.pattern);
      }
      if (budget) {
        if (target && !targetBudget) this.renameBudget(budget, target);
        else this.deleteBudget(budget.category);
      }
      for (const row of this.data.categories.filter(
        (r) => lower(r.category) === lower(name),
      ))
        this.deleteCategoryRow(row);
      this.notes.push(
        `Deleted category ${name}${what.length ? ` (${what.join(", ")})` : ""}`,
      );
      return { ok: summary };
    }

    const subName = cats.findSub(name, sub) ?? cats.findHiddenSub(name, sub);
    if (!subName)
      return {
        error: `'${name}' has no subcategory '${sub}'. Its subcategories: ${cats.subcategories(name).join(", ") || "(none)"}.`,
      };
    let target = "";
    if (opts.moveTo.trim()) {
      const t = cats.findSub(name, opts.moveTo);
      if (!t || lower(t) === lower(subName))
        return {
          error: `move_to must be another subcategory of ${name}: ${cats.subcategories(name).join(", ")}, or ''.`,
        };
      target = t;
    }
    const same = (c: string, s: string) =>
      lower(c) === lower(name) && lower(s) === lower(subName);
    const users = this.data.transactions.filter((t) =>
      same(t.category, t.subcategory),
    );
    const rules = this.data.rules.filter((r) =>
      same(r.category, r.subcategory),
    );
    const what = [
      users.length
        ? `${count(users.length, "transaction")} ${opts.withTransactions ? "deleted" : `now ${target ? `${name} > ${target}` : `${name} with no subcategory`}`}`
        : "",
      rules.length ? `${count(rules.length, "rule")} updated` : "",
    ].filter(Boolean);
    const summary = `deleted ${name} > ${subName}${what.length ? `: ${what.join(", ")}` : ""}`;
    if (opts.check) return { ok: summary };
    this.materializeCategories();
    for (const t of users) {
      if (opts.withTransactions) this.deleteTransaction(t.id, { quiet: true });
      else this.patchQuietly(t.id, { subcategory: target });
    }
    for (const r of rules) this.patchRule(r, { subcategory: target });
    const kind = cats.kindOf(name)!;
    for (const row of this.data.categories.filter((r) =>
      same(r.category, r.subcategory),
    ))
      this.deleteCategoryRow(row);
    if (!this.data.categories.some((r) => lower(r.category) === lower(name)))
      this.addCategoryRow({ category: name, subcategory: "", kind, note: "" });
    this.notes.push(
      `Deleted ${name} > ${subName}${what.length ? ` (${what.join(", ")})` : ""}`,
    );
    return { ok: summary };
  }

  /** Deletes an account. Its transactions must be moved to another account (moveTo) or deleted too. */
  deleteAccount(
    name: string,
    opts: { moveTo: string; withTransactions: boolean; check?: boolean },
  ): { ok: string } | { error: string } {
    const found = this.accounts.find(name);
    if (!found)
      return {
        error: `Unknown account '${name}'. The user's accounts: ${this.accounts.names.join(", ")}.`,
      };
    const account = this.data.accounts.find((a) => a.name === found.name)!;
    const lower = (s: string) => s.trim().toLowerCase();
    if (lower(this.defaultAccount ?? "") === lower(account.name)) {
      return {
        error: `${account.name} is the default account. Ask which account should be the default now, save it (save_memory '${DEFAULT_ACCOUNT_KEY}'), then delete ${account.name}.`,
      };
    }
    const users = this.data.transactions.filter(
      (t) => lower(t.account) === lower(account.name),
    );
    let target: string | undefined;
    if (opts.moveTo.trim()) {
      target = this.accounts.find(opts.moveTo)?.name;
      if (!target || target === account.name)
        return {
          error: `move_to must be another of the user's accounts: ${this.accounts.names.filter((n) => n !== account.name).join(", ")}.`,
        };
    } else if (users.length && !opts.withTransactions) {
      return {
        error: `${count(users.length, "transaction")} use ${account.name}. Ask the user: move them to another account (move_to), or delete them too (with_transactions)? (To keep them, close_account instead.)`,
      };
    }
    const what = users.length
      ? `${count(users.length, "transaction")} ${target ? `moved to ${target}` : "deleted"}`
      : "";
    const summary = `deleted account ${account.name}${what ? `: ${what}` : ""}`;
    if (opts.check) return { ok: summary };
    for (const t of users) {
      if (target) this.patchQuietly(t.id, { account: target });
      else this.deleteTransaction(t.id, { quiet: true });
    }
    this.removeRow(
      "Accounts",
      this.data.accounts,
      account,
      [account.name],
      (o) =>
        (o.kind === "add-account" || o.kind === "update-account") &&
        o.account.name === account.name,
    );
    this.notes.push(
      `Deleted account ${account.name}${what ? ` (${what})` : ""}`,
    );
    return { ok: summary };
  }

  /** The user's categories as they are now (changes made earlier in this reply included). */
  get categories(): Categories {
    return new Categories(this.data.categories);
  }

  /** Lines shown under the reply for changes that have no receipt (e.g. "Renamed Food → Meals"). */
  readonly notes: string[] = [];
  /** The AI was already asked in this reply to fix rows the statement's balances don't agree with. */
  balanceAsked = false;
  /** Numbered statement lines imported in this reply (a file with two accounts takes two calls). */
  readonly linesRead = new Set<number>();

  /**
   * Adds, renames, hides or unhides a category (subcategory '' = the whole category) or one subcategory.
   * A rename also updates past transactions, rules and budgets. Hiding marks rows (deleting is deleteCategory).
   */
  editCategory(input: {
    action: "add" | "rename" | "hide" | "unhide";
    category: string;
    subcategory: string;
    newName: string;
    kind: CategoryKind | "";
  }): { ok: string } | { error: string } {
    const cats = this.categories;
    const clean = (s: string) => s.trim().replace(/\s+/g, " ");
    const category = clean(input.category);
    const sub = clean(input.subcategory);
    const newName = clean(input.newName);
    const name = cats.find(category);
    const reserved = (n: string) =>
      n.toLowerCase() === "total" || n.toLowerCase() === TRANSFER.toLowerCase();
    this.materializeCategories();
    const rows = (cat: string) =>
      this.data.categories.filter(
        (r) => r.category.trim().toLowerCase() === cat.toLowerCase(),
      );
    const subRows = (cat: string, s: string) =>
      rows(cat).filter(
        (r) => r.subcategory.trim().toLowerCase() === s.toLowerCase(),
      );

    if (input.action === "add") {
      if (!name) {
        if (reserved(category))
          return { error: `'${category}' is a reserved name. Pick another.` };
        if (cats.names.length >= 40)
          return {
            error:
              "There are already 40 categories. Suggest using a subcategory, or hiding one first.",
          };
        const kind = input.kind || "expense";
        this.addCategoryRow({ category, subcategory: sub, kind, note: "" });
        this.notes.push(
          `Category added: ${sub ? `${category} > ${sub}` : category}`,
        );
        return {
          ok: `added ${category}${sub ? ` > ${sub}` : ""} (${kind}); it can be used now`,
        };
      }
      if (!sub) {
        if (!cats.isHidden(name)) return { error: `'${name}' already exists.` };
        return this.editCategory({
          ...input,
          action: "unhide",
          category: name,
        });
      }
      if (cats.findSub(name, sub))
        return { error: `'${name} > ${sub}' already exists.` };
      if (cats.findHiddenSub(name, sub))
        return this.editCategory({
          ...input,
          action: "unhide",
          category: name,
        });
      if (cats.isHidden(name))
        return {
          error: `'${name}' is hidden. Unhide it first (action 'unhide').`,
        };
      this.addCategoryRow({
        category: name,
        subcategory: sub,
        kind: cats.kindOf(name)!,
        note: "",
      });
      this.notes.push(`Subcategory added: ${name} > ${sub}`);
      return { ok: `added ${name} > ${sub}; it can be used now` };
    }

    if (!name)
      return {
        error: `Unknown category '${category}'. The user's categories: ${cats.names.join(", ")}.`,
      };
    const subName = sub
      ? (cats.findSub(name, sub) ?? cats.findHiddenSub(name, sub))
      : "";
    if (sub && !subName)
      return {
        error: `'${name}' has no subcategory '${sub}'. Its subcategories: ${cats.subcategories(name).join(", ") || "(none)"}.`,
      };

    if (input.action === "hide" || input.action === "unhide") {
      const hidden = input.action === "hide";
      if (!sub && name.toLowerCase() === TRANSFER.toLowerCase())
        return {
          error: `${TRANSFER} is always there (card bills, own accounts); it can't be hidden.`,
        };
      if (
        hidden &&
        !sub &&
        cats.names.filter((n) => cats.kindOf(n) === "expense").length <= 1 &&
        cats.kindOf(name) === "expense"
      ) {
        return {
          error: "That is the last spending category; it can't be hidden.",
        };
      }
      for (const r of subName ? subRows(name, subName) : rows(name))
        this.patchCategoryRow(r, { hidden });
      const label = subName ? `${name} > ${subName}` : name;
      this.notes.push(`${hidden ? "Hidden" : "Shown again"}: ${label}`);
      return {
        ok: hidden
          ? `hid ${label}: past entries keep it, new ones can't use it`
          : `${label} can be used again`,
      };
    }

    // rename
    if (!newName) return { error: "new_name is required for 'rename'." };
    if (!subName) {
      if (name.toLowerCase() === TRANSFER.toLowerCase())
        return {
          error: `${TRANSFER} can't be renamed (the app relies on it).`,
        };
      if (reserved(newName))
        return { error: `'${newName}' is a reserved name. Pick another.` };
      const clash = cats.find(newName);
      if (clash && clash.toLowerCase() !== name.toLowerCase()) {
        return {
          error: `'${clash}' already exists. Merging two categories isn't supported: pick a new name, or hide '${name}'.`,
        };
      }
      for (const r of rows(name))
        this.patchCategoryRow(r, { category: newName });
      let txs = 0;
      for (const t of this.data.transactions)
        if (t.category.trim().toLowerCase() === name.toLowerCase())
          txs += this.patchQuietly(t.id, { category: newName });
      let rules = 0;
      for (const r of this.data.rules)
        if (r.category.trim().toLowerCase() === name.toLowerCase())
          rules += this.patchRule(r, { category: newName });
      const budget = this.data.budgets.find(
        (b) => b.category.trim().toLowerCase() === name.toLowerCase(),
      );
      if (budget) this.renameBudget(budget, newName);
      for (const p of this.data.people)
        if (p.category.trim().toLowerCase() === name.toLowerCase())
          this.patchPerson(p, { category: newName });
      const also = [
        txs && count(txs, "transaction"),
        rules && count(rules, "rule"),
        budget && "its budget",
      ]
        .filter(Boolean)
        .join(", ");
      this.notes.push(
        `Renamed ${name} → ${newName}${also ? ` (${also} updated)` : ""}`,
      );
      return {
        ok: `renamed ${name} to ${newName}; updated ${also || "no past entries"}. It can be used now`,
      };
    }
    const subClash =
      cats.findSub(name, newName) ?? cats.findHiddenSub(name, newName);
    if (subClash && subClash.toLowerCase() !== subName.toLowerCase())
      return { error: `'${name} > ${subClash}' already exists.` };
    for (const r of subRows(name, subName))
      this.patchCategoryRow(r, { subcategory: newName });
    const same = (cat: string, s: string) =>
      cat.trim().toLowerCase() === name.toLowerCase() &&
      s.trim().toLowerCase() === subName.toLowerCase();
    let txs = 0;
    for (const t of this.data.transactions)
      if (same(t.category, t.subcategory))
        txs += this.patchQuietly(t.id, { subcategory: newName });
    let rules = 0;
    for (const r of this.data.rules)
      if (same(r.category, r.subcategory))
        rules += this.patchRule(r, { subcategory: newName });
    for (const p of this.data.people)
      if (same(p.category, p.subcategory))
        this.patchPerson(p, { subcategory: newName });
    const also = [
      txs && count(txs, "transaction"),
      rules && count(rules, "rule"),
    ]
      .filter(Boolean)
      .join(", ");
    this.notes.push(
      `Renamed ${name} > ${subName} → ${newName}${also ? ` (${also} updated)` : ""}`,
    );
    return {
      ok: `renamed ${name} > ${subName} to ${newName}; updated ${also || "no past entries"}. It can be used now`,
    };
  }

  /** An empty Categories tab means the default list: write it out before the first change. */
  private materializeCategories() {
    if (this.data.categories.some((r) => r.category.trim())) return;
    for (const r of DEFAULT_CATEGORIES) this.addCategoryRow({ ...r });
  }

  private addCategoryRow(row: CategoryRow) {
    this.data.categories.push(row);
    this.ops.push({ kind: "add-category", row });
  }

  /** Changes a category row in place; the queued add or update (which holds the same row) writes it. */
  private patchCategoryRow(row: CategoryRow, patch: Partial<CategoryRow>) {
    const queued = this.ops.some(
      (o) =>
        (o.kind === "add-category" || o.kind === "update-category") &&
        o.row === row,
    );
    const was = { category: row.category, subcategory: row.subcategory };
    Object.assign(row, patch);
    if (!queued) this.ops.push({ kind: "update-category", row, was });
  }

  private patchRule(rule: Rule, patch: Partial<Rule>): number {
    Object.assign(rule, patch);
    const key = normalizeLabel(rule.pattern);
    const i = this.ops.findIndex(
      (o) =>
        (o.kind === "add-rule" || o.kind === "update-rule") &&
        normalizeLabel(o.rule.pattern) === key,
    );
    const op = this.ops[i];
    if (i === -1)
      this.ops.push({ kind: "update-rule", rule: { ...rule }, quiet: true });
    else if (op.kind === "add-rule")
      this.ops[i] = { kind: "add-rule", rule: { ...rule } };
    else if (op.kind === "update-rule")
      this.ops[i] = { kind: "update-rule", rule: { ...rule }, quiet: op.quiet };
    return 1;
  }

  private renameBudget(budget: BudgetRow, category: string) {
    const was = budget.category;
    budget.category = category;
    const queued = this.ops.findIndex(
      (o) =>
        (o.kind === "add-budget" || o.kind === "update-budget") &&
        o.budget.category === was,
    );
    const op = this.ops[queued];
    if (op?.kind === "add-budget")
      this.ops[queued] = { kind: "add-budget", budget };
    else if (op?.kind === "update-budget")
      this.ops[queued] = { kind: "update-budget", budget, was: op.was ?? was };
    else this.ops.push({ kind: "update-budget", budget, was });
  }

  /** Turns a rule off (kept in the sheet, not used) or back on. */
  switchRule(pattern: string, on: boolean): { ok: string } | { error: string } {
    const key = normalizeLabel(pattern);
    const rule = this.data.rules.find((r) => normalizeLabel(r.pattern) === key);
    if (!rule)
      return {
        error: `No rule '${pattern}'. Rules: ${
          this.data.rules
            .map((r) => r.pattern)
            .slice(-30)
            .join(", ") || "(none)"
        }.`,
      };
    if (Boolean(rule.off) === !on)
      return { ok: `rule '${rule.pattern}' is already ${on ? "on" : "off"}` };
    this.patchRule(rule, { off: !on });
    this.notes.push(`Rule ${on ? "on" : "off"}: “${rule.pattern}”`);
    return { ok: `rule '${rule.pattern}' is now ${on ? "on" : "off"}` };
  }

  /**
   * Renames an account everywhere: the Accounts row, past transactions, open review items, statement imports
   * and the default account.
   */
  renameAccount(
    name: string,
    newName: string,
  ): { ok: string } | { error: string } {
    const found = this.accounts.find(name);
    if (!found)
      return {
        error: `Unknown account '${name}'. The user's accounts: ${this.accounts.names.join(", ")}.`,
      };
    const to = newName.trim().replace(/\s+/g, " ");
    if (!to) return { error: "new_name is required." };
    const lower = (s: string) => s.trim().toLowerCase();
    const clash = this.data.accounts.find(
      (a) => lower(a.name) === lower(to) && a !== found,
    );
    if (clash)
      return {
        error: `'${clash.name}' already exists. To put ${found.name}'s entries under it, delete ${found.name} with move_to '${clash.name}' (asks the user first).`,
      };
    const account = this.data.accounts.find((a) => a.name === found.name)!;
    const was = account.name;
    if (was === to) return { ok: `${was} already has that name` };
    account.name = to;
    const queued = this.ops.findIndex(
      (o) =>
        (o.kind === "add-account" || o.kind === "update-account") &&
        lower(o.account.name) === lower(was),
    );
    const op = this.ops[queued];
    if (op?.kind === "add-account")
      this.ops[queued] = { kind: "add-account", account: { ...account } };
    else if (op?.kind === "update-account")
      this.ops[queued] = {
        kind: "update-account",
        account: { ...account },
        quiet: true,
        was: op.was ?? was,
      };
    else
      this.ops.push({
        kind: "update-account",
        account: { ...account },
        quiet: true,
        was,
      });
    let txs = 0;
    for (const t of this.data.transactions)
      if (lower(t.account) === lower(was))
        txs += this.patchQuietly(t.id, { account: to });
    this.data.reviews.forEach((r, i) => {
      if (lower(r.account) !== lower(was)) return;
      const item = { ...r, account: to };
      this.data.reviews[i] = item;
      const q = this.ops.findIndex(
        (o) =>
          (o.kind === "add-review" || o.kind === "update-review") &&
          o.item.id === r.id,
      );
      if (q !== -1)
        this.ops[q] =
          this.ops[q].kind === "add-review"
            ? { kind: "add-review", item }
            : { kind: "update-review", item };
      else this.ops.push({ kind: "update-review", item });
    });
    for (const rec of this.data.imports) {
      if (lower(rec.account) !== lower(was)) continue;
      const before = rec.account;
      rec.account = to;
      const q = this.ops.findIndex(
        (o) => o.kind === "add-import" && o.record === rec,
      );
      if (q === -1)
        this.ops.push({
          kind: "update-import",
          record: { ...rec },
          was: before,
        });
    }
    if (lower(this.defaultAccount ?? "") === lower(was))
      this.saveMemory(DEFAULT_ACCOUNT_KEY, to);
    const also = [
      txs && count(txs, "transaction"),
      lower(this.defaultAccount ?? "") === lower(to) && "the default account",
    ]
      .filter(Boolean)
      .join(", ");
    this.notes.push(
      `Renamed account ${was} → ${to}${also ? ` (${also} updated)` : ""}`,
    );
    return { ok: `renamed ${was} to ${to}${also ? `; updated ${also}` : ""}` };
  }

  /** Closes an account (kept for old entries and statements, not used for new ones) or reopens it. */
  closeAccount(
    name: string,
    closed: boolean,
  ): { ok: string } | { error: string } {
    const found = this.accounts.find(name);
    if (!found)
      return {
        error: `Unknown account '${name}'. The user's accounts: ${this.accounts.names.join(", ")}.`,
      };
    const account = this.data.accounts.find((a) => a.name === found.name)!;
    if (
      closed &&
      this.defaultAccount?.trim().toLowerCase() === account.name.toLowerCase()
    ) {
      return {
        error: `${account.name} is the default account. Ask which account should be the default now, save it (save_memory '${DEFAULT_ACCOUNT_KEY}'), then close ${account.name}.`,
      };
    }
    if (Boolean(account.closed) === closed)
      return { ok: `${account.name} is already ${closed ? "closed" : "open"}` };
    account.closed = closed;
    const queued = this.ops.findIndex(
      (o) => o.kind === "add-account" && o.account.name === account.name,
    );
    if (queued !== -1)
      this.ops[queued] = { kind: "add-account", account: { ...account } };
    else
      this.ops.push({
        kind: "update-account",
        account: { ...account },
        quiet: true,
      });
    this.notes.push(
      `${closed ? "Account closed" : "Account reopened"}: ${account.name}`,
    );
    return {
      ok: `${account.name} is now ${closed ? "closed: old entries keep it, new ones can't use it" : "open again"}`,
    };
  }

  get defaultAccount(): string | undefined {
    return memoryValue(this.data, DEFAULT_ACCOUNT_KEY);
  }

  addTransaction(input: NewTransaction): Transaction {
    const at = this.now();
    const tx: Transaction = {
      id: this.newId("t"),
      date: input.date,
      amount: Math.round(input.amount * 100) / 100,
      type: input.type,
      category: input.category,
      subcategory: input.subcategory ?? "",
      merchant: input.merchant.trim(),
      note: input.note.trim(),
      account: input.account.trim(),
      description: (input.description ?? "").trim(),
      source: input.source ?? this.source,
      statementRef: input.statementRef ?? "",
      createdAt: at,
      updatedAt: at,
      status: "active",
    };
    this.data.transactions.push(tx);
    this.ops.push({ kind: "add-transaction", tx });
    this.receipts.push(receiptOf(tx, "added"));
    return tx;
  }

  updateTransaction(
    id: string,
    patch: TransactionPatch,
  ): Transaction | undefined {
    const tx = this.writeTransaction(id, patch);
    if (!tx) return undefined;
    const action = patch.status === "void" ? "voided" : "updated";
    const r = this.receipts.findIndex((x) => x.id === id);
    const receipt = receiptOf(
      tx,
      r !== -1 && this.receipts[r].action === "added" && action !== "voided"
        ? "added"
        : action,
    );
    if (r !== -1) this.receipts[r] = receipt;
    else this.receipts.push(receipt);
    return tx;
  }

  /** Changes a transaction without a receipt in the chat (e.g. renaming a category). Returns 1 if changed. */
  private patchQuietly(id: string, patch: TransactionPatch): number {
    return this.writeTransaction(id, patch) ? 1 : 0;
  }

  private writeTransaction(
    id: string,
    patch: TransactionPatch,
  ): Transaction | undefined {
    const i = this.data.transactions.findIndex((t) => t.id === id);
    if (i === -1) return undefined;
    const tx: Transaction = {
      ...this.data.transactions[i],
      ...patch,
      updatedAt: this.now(),
    };
    this.data.transactions[i] = tx;
    // A row added (or updated) earlier in this same reply is still queued: replace that op.
    const queued = this.ops.findIndex(
      (o) =>
        (o.kind === "add-transaction" || o.kind === "update-transaction") &&
        o.tx.id === id,
    );
    if (queued !== -1)
      this.ops[queued] =
        this.ops[queued].kind === "add-transaction"
          ? { kind: "add-transaction", tx }
          : { kind: "update-transaction", tx };
    else this.ops.push({ kind: "update-transaction", tx });
    return tx;
  }

  /** Active transactions that look like the same payment (same amount and type, within ±2 days). */
  possibleDuplicates(input: {
    date: string;
    amount: number;
    type: TxType;
  }): Transaction[] {
    return this.data.transactions.filter(
      (t) =>
        t.status === "active" &&
        t.type === input.type &&
        Math.abs(t.amount - input.amount) < 0.005 &&
        Math.abs(daysBetween(t.date, input.date)) <= PHOTO_MATCH_DAYS,
    );
  }

  /** Whether this exact file was imported before (and when). */
  importedBefore(fileHash: string): ImportRecord | undefined {
    return this.data.imports.find((r) => r.fileHash && r.fileHash === fileHash);
  }

  /** Imports one statement's lines for one account: adds, links, skips and review items, decided in code. */
  importStatement(
    account: string,
    lines: StatementLine[],
    file: StatementFile,
  ): ImportSummary {
    const plan = planImport(this.data, account, lines, this.categories);
    const notOnStatement = unmatchedNotes(this.data, account, plan).map(
      (t) => ({
        id: t.id,
        date: t.date,
        amount: t.amount,
        label: labelOf(t),
      }),
    );
    const months = monthsOf(lines);
    const monthsSeenBefore = months.filter((m) =>
      this.data.imports.some(
        (r) =>
          r.month === m &&
          r.account.trim().toLowerCase() === account.trim().toLowerCase() &&
          r.fileHash !== file.fileHash, // earlier parts of this file don't count
      ),
    );
    const summary: ImportSummary = {
      account,
      months,
      added: 0,
      linked: 0,
      skipped: 0,
      inReview: 0,
      review: [],
      matched: [],
      toDecide: [],
      notOnStatement,
      monthsSeenBefore,
      guessed: [],
    };
    const refOf = (l: StatementLine) =>
      l.ref.trim() || file.fileName.slice(0, 80);

    for (const p of plan) {
      const l = p.line;
      switch (p.action) {
        case "skip":
          summary.skipped++;
          break;
        case "inReview":
          summary.inReview++;
          break;
        case "link":
          this.linkNote(p.existing, l, account, refOf(l), summary);
          break;
        case "match": {
          const m: PendingMatch = {
            id: `m${this.pending.length + 1}`,
            account,
            ref: refOf(l),
            line: l,
            candidates: p.candidates,
            otherwise: p.otherwise,
            summary,
          };
          this.pending.push(m);
          summary.toDecide.push({
            match_id: m.id,
            date: l.date,
            amount: l.amount,
            description: l.description,
            candidates: p.candidates.map(candidateOf),
          });
          break;
        }
        default:
          this.applyCategorized(p, account, refOf(l), summary);
      }
    }

    const at = this.now();
    for (const month of months) {
      const inMonth = plan.filter((p) => p.line.date.startsWith(month));
      const record: ImportRecord = {
        account,
        month,
        fileName: file.fileName,
        fileHash: file.fileHash,
        rowsAdded: inMonth.filter(
          (p) =>
            p.action !== "skip" &&
            p.action !== "link" &&
            p.action !== "inReview",
        ).length,
        rowsSkipped: inMonth.filter(
          (p) =>
            p.action === "skip" ||
            p.action === "link" ||
            p.action === "inReview",
        ).length,
        importedAt: at,
      };
      this.data.imports.push(record);
      this.ops.push({ kind: "add-import", record });
    }
    this.imports.push(summary);
    return summary;
  }

  /**
   * Applies the AI's decisions on possible matches. In "ask" mode nothing is matched: every one goes to
   * To review with the AI's suggestion. Code checks that a decision names one of the match's own
   * candidates and that no note is matched twice; anything else becomes a question for the user.
   */
  decideMatches(decisions: MatchDecision[]): {
    decided: number;
    errors: string[];
  } {
    const errors: string[] = [];
    const taken = new Set<string>();
    let decided = 0;
    for (const d of decisions) {
      const m = this.pending.find((x) => x.id === d.match_id);
      if (!m) {
        errors.push(`${d.match_id}: unknown or already decided`);
        continue;
      }
      this.pending = this.pending.filter((x) => x !== m);
      decided++;
      const candidate = m.candidates.find((c) => c.id === d.same_as_id);
      const imported = !!candidate && this.isImported(candidate.id); // a row from a statement: "same" adds nothing
      const usable =
        candidate &&
        !taken.has(candidate.id) &&
        (this.isUnconfirmed(candidate.id) || imported);
      if (d.decision === "same" && !usable) {
        errors.push(
          `${d.match_id}: ${d.same_as_id} is not one of its candidates or is already matched; asked the user`,
        );
      }
      if (
        this.duplicateMode === "ask" ||
        d.decision === "unsure" ||
        (d.decision === "same" && !usable)
      ) {
        this.askAboutMatch(m, usable ? candidate : undefined, d.reason);
      } else if (d.decision === "same" && imported) {
        taken.add(candidate!.id);
        m.summary.skipped++;
      } else if (d.decision === "same") {
        taken.add(candidate!.id);
        this.linkNote(candidate!, m.line, m.account, m.ref, m.summary);
      } else {
        this.applyCategorized(m.otherwise, m.account, m.ref, m.summary);
      }
    }
    return { decided, errors };
  }

  /** Matches nobody decided by the end of the reply become questions for the user (never guessed). */
  settleUndecided(): void {
    for (const m of this.pending) this.askAboutMatch(m, undefined, "");
    this.pending = [];
  }

  private isImported(id: string): boolean {
    const t = this.data.transactions.find((x) => x.id === id);
    return Boolean(
      t &&
      t.status === "active" &&
      (t.statementRef || t.source === "statement"),
    );
  }

  private isUnconfirmed(id: string): boolean {
    const t = this.data.transactions.find((x) => x.id === id);
    return Boolean(
      t && t.status === "active" && !t.statementRef && t.source !== "statement",
    );
  }

  /**
   * The statement confirms a note: keep the user's category, note and date; take the statement's amount,
   * account and ref. Its date is suggested when that is surely the day of the payment (confirmedDate).
   */
  private linkNote(
    note: Transaction,
    l: StatementLine,
    account: string,
    ref: string,
    summary: ImportSummary,
  ) {
    const before = {
      amount: note.amount,
      label: labelOf(note),
      date: note.date,
    };
    const paid = confirmedDate(l, this.accounts.find(account)?.type);
    const shown = paid ?? l.date;
    this.updateTransaction(note.id, {
      statementRef: ref,
      amount: l.amount,
      account,
      merchant: note.merchant || l.merchant || l.description.slice(0, 100),
    });
    const i = this.data.transactions.findIndex((t) => t.id === note.id);
    if (!this.data.transactions[i].description)
      this.data.transactions[i].description = l.description.slice(0, 300);
    const r = this.receipts.findIndex((x) => x.id === note.id);
    if (r !== -1) this.receipts[r] = { ...this.receipts[r], action: "linked" };
    if (paid && paid !== before.date) this.suggestDate(note, paid);
    summary.linked++;
    summary.matched.push({
      line: l.description,
      amount: l.amount,
      noteId: note.id,
      note: before.label,
      noteAmount: before.amount,
      ...(shown !== before.date
        ? {
            date: {
              note: before.date,
              statement: shown,
              suggest: Boolean(paid),
            },
          }
        : {}),
    });
  }

  /**
   * The user says a To review line is the same payment as this note. Another date on the statement is
   * suggested on a bank account, wallet or cash; a card's line may be dated by the day it was processed.
   */
  confirmNote(note: Transaction, item: ReviewItem) {
    const type = this.accounts.find(item.account)?.type ?? "";
    const differs =
      item.source === "statement" &&
      item.date !== note.date &&
      note.source !== "statement" && // not a row another statement already dated
      !note.statementRef;
    this.updateTransaction(note.id, {
      account: item.account,
      amount: item.amount,
      statementRef: item.ref,
    });
    if (!differs) return;
    const both = `${labelOf(note)}: your date ${shortDate(note.date)}, the statement says ${shortDate(item.date)}`;
    if (["bank", "wallet", "cash"].includes(type)) {
      this.suggestDate(note, item.date);
      this.notes.push(`${both} (not changed)`);
    } else
      this.notes.push(
        `${both}, but that may not be the day you paid (not changed)`,
      );
  }

  /** Dates on a statement that differ from the user's notes: only suggested, the user decides. */
  readonly dateSuggestions: {
    id: string;
    label: string;
    your_date: string;
    statement_date: string;
  }[] = [];

  private suggestDate(note: Transaction, date: string) {
    this.dateSuggestions.push({
      id: note.id,
      label: labelOf(note),
      your_date: note.date,
      statement_date: date,
    });
    const r = this.receipts.findIndex((x) => x.id === note.id);
    if (r !== -1)
      this.receipts[r] = { ...this.receipts[r], statementDate: date };
  }

  private applyCategorized(
    p: Categorized,
    account: string,
    ref: string,
    summary: ImportSummary,
  ) {
    const l = p.line;
    if (p.action === "add") {
      this.addTransaction({
        date: l.date,
        amount: l.amount,
        type: p.type,
        category: p.category,
        subcategory: p.subcategory,
        merchant: p.merchant || l.description.slice(0, 100),
        description: l.description.slice(0, 300),
        note: "",
        account,
        source: "statement",
        statementRef: ref,
      });
      summary.added++;
      if (p.by === "guess") {
        const g = summary.guessed.find(
          (x) => x.merchant === p.merchant && x.category === p.category,
        );
        if (g) {
          g.lines++;
          g.amount += l.amount;
        } else
          summary.guessed.push({
            merchant: p.merchant,
            category: p.category,
            lines: 1,
            amount: l.amount,
            other: p.also ?? [],
          });
      }
    } else {
      this.reviewLine(l, account, ref, p.question, summary);
    }
  }

  private askAboutMatch(
    m: PendingMatch,
    suggestion: Transaction | undefined,
    reason: string,
  ) {
    const shown = suggestion ? [suggestion] : m.candidates;
    const notes = shown
      .map(
        (t) =>
          `${t.id} "${labelOf(t)}" ฿${t.amount} on ${t.date} (${t.account})`,
      )
      .join(" or ");
    const what = shown.every((t) => this.isImported(t.id))
      ? "the row already imported from a statement"
      : "your note";
    const question =
      (suggestion
        ? `Probably the same as ${what} ${notes}`
        : `Same as ${what} ${notes}`) +
      `? Or a separate payment?${reason ? ` (${reason.slice(0, 120)})` : ""}`;
    this.reviewLine(m.line, m.account, m.ref, question, m.summary);
  }

  private reviewLine(
    l: StatementLine,
    account: string,
    ref: string,
    question: string,
    summary: ImportSummary,
  ) {
    const item = this.addReview({
      date: l.date,
      amount: l.amount,
      type: l.type,
      description: l.description,
      account,
      question,
      ref,
      source: "statement",
    });
    summary.review.push({
      id: item.id,
      date: l.date,
      amount: l.amount,
      description: l.description,
      question,
    });
  }

  addReview(
    input: Omit<ReviewItem, "id" | "status" | "createdAt" | "resolvedAt">,
  ): ReviewItem {
    const item: ReviewItem = {
      ...input,
      id: this.newId("r"),
      status: "open",
      createdAt: this.now(),
      resolvedAt: "",
    };
    this.data.reviews.push(item);
    this.ops.push({ kind: "add-review", item });
    return item;
  }

  /** Marks a review item resolved. */
  resolveReview(id: string): ReviewItem | undefined {
    const i = this.data.reviews.findIndex((r) => r.id === id);
    if (i === -1) return undefined;
    const item: ReviewItem = {
      ...this.data.reviews[i],
      status: "resolved",
      resolvedAt: this.now(),
    };
    this.data.reviews[i] = item;
    const queued = this.ops.findIndex(
      (o) => o.kind === "add-review" && o.item.id === id,
    );
    if (queued !== -1) this.ops[queued] = { kind: "add-review", item };
    else this.ops.push({ kind: "update-review", item });
    return item;
  }

  /** Adds a rule, or updates the rule with the same pattern. Returns whether it was new. */
  saveRule(input: {
    pattern: string;
    match: RuleMatch;
    category: string;
    subcategory?: string;
    merchant: string;
    type: TxType;
    note: string;
  }): {
    rule: Rule;
    created: boolean;
  } {
    const key = normalizeLabel(input.pattern);
    const existing = this.data.rules.find(
      (r) => normalizeLabel(r.pattern) === key,
    );
    const rule: Rule = {
      pattern: input.pattern.trim(),
      match: input.match,
      category: input.category,
      subcategory: input.subcategory ?? "",
      merchant: input.merchant.trim(),
      type: input.type,
      createdAt: existing?.createdAt ?? this.now(),
      note: input.note.trim(),
      off: false, // saving a rule again turns it back on
      row: existing?.row,
    };
    if (existing) {
      Object.assign(existing, rule);
      this.queue(
        { kind: "update-rule", rule },
        (o) => o.kind === "add-rule" && normalizeLabel(o.rule.pattern) === key,
      );
      return { rule, created: false };
    }
    this.data.rules.push(rule);
    this.ops.push({ kind: "add-rule", rule });
    return { rule, created: true };
  }

  saveMemory(key: string, value: string): void {
    const k = key.trim();
    const existing = this.data.memory.find(
      (m) => m.key.toLowerCase() === k.toLowerCase(),
    );
    if (existing && existing.value === value.trim()) return; // already saved: nothing to write
    const entry = {
      key: existing?.key ?? k,
      value: value.trim(),
      updatedAt: this.now(),
      row: existing?.row,
    };
    if (existing) {
      Object.assign(existing, entry);
      this.queue(
        { kind: "update-memory", entry },
        (o) =>
          o.kind === "add-memory" &&
          o.entry.key.toLowerCase() === k.toLowerCase(),
      );
    } else {
      this.data.memory.push(entry);
      this.ops.push({ kind: "add-memory", entry });
    }
  }

  /** Queues an update, unless the row was added earlier in this reply: then the add is replaced. */
  private queue(
    op: Extract<WriteOp, { kind: "update-rule" | "update-memory" }>,
    isQueuedAdd: (o: WriteOp) => boolean,
  ) {
    const i = this.ops.findIndex(isQueuedAdd);
    if (i === -1) this.ops.push(op);
    else
      this.ops[i] =
        op.kind === "update-rule"
          ? { kind: "add-rule", rule: op.rule }
          : { kind: "add-memory", entry: op.entry };
  }
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const labelOf = (t: Transaction) => t.merchant || t.note || t.category;

const candidateOf = (t: Transaction): Candidate => ({
  id: t.id,
  date: t.date,
  amount: t.amount,
  label:
    (t.source === "statement" || t.statementRef
      ? "already imported from a statement: "
      : "") +
    ([t.merchant, t.note, t.description].filter(Boolean).join(" / ") ||
      t.category),
  account: t.account,
});
