// One chat message's view of the user's data: changes apply here at once (so later reads in the
// same reply see them) and are queued as write operations, written to the sheet after the reply.
import { daysBetween, nowBangkok } from "@/lib/finance/dates";
import {
  DEFAULT_ACCOUNT_KEY,
  memoryValue,
  newReviewId,
  newTransactionId,
  receiptOf,
  type BudgetRow,
  type SharedItem,
  newSharedId,
  type ImportRecord,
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
import { Categories, DEFAULT_CATEGORIES, TRANSFER, type CategoryKind, type CategoryRow } from "@/lib/finance/categories";
import { normalizeLabel } from "@/lib/finance/notes";
import { Accounts, guessType, type AccountRow } from "@/lib/finance/accounts";
import type { Card } from "@/lib/finance/cards";
import { duplicateModeOf, type DuplicateMode } from "@/lib/finance/settings";
import {
  monthsOf,
  planImport,
  unmatchedNotes,
  type Categorized,
  type StatementLine,
} from "@/lib/finance/statements";

/** Photos: a saved payment with the same amount within this many days may be the same one. */
const PHOTO_MATCH_DAYS = 2;

export { DUPLICATE_MODE_KEY } from "@/lib/finance/settings";

type Candidate = { id: string; date: string; amount: number; label: string; account: string };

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

export type StatementFile = { fileName: string; fileHash: string };

export type ImportSummary = {
  account: string;
  months: string[];
  added: number;
  linked: number;
  skipped: number;
  review: { id: string; date: string; amount: number; description: string; question: string }[];
  /** Statement lines matched to a note (shown to the user, so a wrong match can be undone). */
  matched: { line: string; amount: number; noteId: string; note: string; noteAmount: number }[];
  /** Possible matches for the AI to decide with decide_matches. */
  toDecide: { match_id: string; date: string; amount: number; description: string; candidates: Candidate[] }[];
  /** Notes for this account in the statement's dates that no line matched (wrong account? cancelled?). */
  notOnStatement: { id: string; date: string; amount: number; label: string }[];
  /** Months of this account imported before from another file (line checks still prevent doubles). */
  monthsSeenBefore: string[];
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
  Pick<Transaction, "date" | "amount" | "type" | "category" | "subcategory" | "merchant" | "note" | "account" | "status" | "statementRef">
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
    // An existing sheet gets its Accounts tab filled with the accounts it already uses.
    if (!data.accounts.length) {
      const used = [this.defaultAccount ?? "", ...data.transactions.filter((t) => t.status === "active").map((t) => t.account)];
      for (const name of used) if (name.trim() && !this.accounts.find(name)) this.addAccount({ name, type: guessType(name), last4: "", statementDay: 0, note: "" });
    }
  }

  /** The user's message this reply answers (some checks depend on what they said). */
  userText = "";

  /** Cards (budget, charts) to show under this reply. */
  readonly cards: Card[] = [];

  /** Sets a monthly budget (0 = none). Updates the row for the same category. */
  setBudget(category: string, amount: number, note = ""): { budget: BudgetRow; created: boolean } {
    const existing = this.data.budgets.find((b) => b.category.trim().toLowerCase() === category.trim().toLowerCase());
    const budget: BudgetRow = { category: existing?.category ?? category.trim(), amount, note: note.trim() || existing?.note || "", row: existing?.row };
    if (!existing) {
      this.data.budgets.push(budget);
      this.ops.push({ kind: "add-budget", budget });
      return { budget, created: true };
    }
    Object.assign(existing, budget);
    const queued = this.ops.findIndex((o) => o.kind === "add-budget" && o.budget.category === budget.category);
    if (queued !== -1) this.ops[queued] = { kind: "add-budget", budget };
    else this.ops.push({ kind: "update-budget", budget });
    return { budget, created: false };
  }

  /** Records money shared with someone, owed until it is paid back. */
  recordShared(input: Omit<SharedItem, "id" | "status" | "settledAt" | "createdAt" | "row">): SharedItem {
    const item: SharedItem = { ...input, id: newSharedId(), status: "open", settledAt: "", createdAt: this.now() };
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
      item.description = `${item.description} (฿${amount.toLocaleString("en-US")} paid back)`.slice(0, 300);
    } else {
      item.status = "settled";
      item.settledAt = this.now();
    }
    const queued = this.ops.findIndex((o) => o.kind === "add-shared" && o.item.id === id);
    if (queued !== -1) this.ops[queued] = { kind: "add-shared", item: { ...item } };
    else this.ops.push({ kind: "update-shared", item: { ...item } });
    return item;
  }

  get accounts(): Accounts {
    return new Accounts(this.data.accounts);
  }

  /**
   * The exact account name for what the AI wrote, or an error listing the accounts. A brand-new user
   * (no accounts yet) can use any name: it is added to the Accounts tab.
   */
  resolveAccount(name: string, opts: { check?: boolean } = {}): { name: string } | { error: string } {
    const found = this.accounts.find(name);
    if (found) return { name: found.name };
    if (!this.data.accounts.length && name.trim()) {
      if (opts.check) return { name: name.trim() }; // only checking: nothing is added yet
      const added = this.addAccount({ name, type: guessType(name), last4: "", statementDay: 0, note: "" });
      return { name: added.name };
    }
    return {
      error: `Unknown account '${name}'. The user's accounts: ${this.accounts.names.join(", ")}. Use one of these exactly. If the user means a new account, call save_account first (ask them if unsure).`,
    };
  }

  /** Adds an account, or updates the one with the same name. */
  saveAccount(input: Omit<AccountRow, "row">): { account: AccountRow; created: boolean } {
    const existing = this.data.accounts.find((a) => a.name.trim().toLowerCase() === input.name.trim().toLowerCase());
    if (!existing) return { account: this.addAccount(input), created: true };
    const account: AccountRow = { ...input, name: existing.name, note: input.note.trim(), closed: input.closed ?? existing.closed, row: existing.row };
    Object.assign(existing, account);
    const queued = this.ops.findIndex((o) => o.kind === "add-account" && o.account.name === existing.name);
    if (queued !== -1) this.ops[queued] = { kind: "add-account", account };
    else this.ops.push({ kind: "update-account", account });
    return { account, created: false };
  }

  private addAccount(input: Omit<AccountRow, "row">): AccountRow {
    const account: AccountRow = { ...input, name: input.name.trim().replace(/\s+/g, " "), note: input.note.trim() };
    this.data.accounts.push(account);
    this.ops.push({ kind: "add-account", account });
    return account;
  }

  /** The user's categories as they are now (changes made earlier in this reply included). */
  get categories(): Categories {
    return new Categories(this.data.categories);
  }

  /** Lines shown under the reply for changes that have no receipt (e.g. "Renamed Food → Meals"). */
  readonly notes: string[] = [];

  /**
   * Adds, renames, hides or unhides a category (subcategory '' = the whole category) or one subcategory.
   * A rename also updates past transactions, rules and budgets. Rows are never deleted: hiding marks them.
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
    const reserved = (n: string) => n.toLowerCase() === "total" || n.toLowerCase() === TRANSFER.toLowerCase();
    this.materializeCategories();
    const rows = (cat: string) => this.data.categories.filter((r) => r.category.trim().toLowerCase() === cat.toLowerCase());
    const subRows = (cat: string, s: string) => rows(cat).filter((r) => r.subcategory.trim().toLowerCase() === s.toLowerCase());

    if (input.action === "add") {
      if (!name) {
        if (reserved(category)) return { error: `'${category}' is a reserved name. Pick another.` };
        if (cats.names.length >= 40) return { error: "There are already 40 categories. Suggest using a subcategory, or hiding one first." };
        const kind = input.kind || "expense";
        this.addCategoryRow({ category, subcategory: sub, kind, note: "" });
        this.notes.push(`Category added: ${sub ? `${category} > ${sub}` : category}`);
        return { ok: `added ${category}${sub ? ` > ${sub}` : ""} (${kind}); it can be used now` };
      }
      if (!sub) {
        if (!cats.isHidden(name)) return { error: `'${name}' already exists.` };
        return this.editCategory({ ...input, action: "unhide", category: name });
      }
      if (cats.findSub(name, sub)) return { error: `'${name} > ${sub}' already exists.` };
      if (cats.findHiddenSub(name, sub)) return this.editCategory({ ...input, action: "unhide", category: name });
      if (cats.isHidden(name)) return { error: `'${name}' is hidden. Unhide it first (action 'unhide').` };
      this.addCategoryRow({ category: name, subcategory: sub, kind: cats.kindOf(name)!, note: "" });
      this.notes.push(`Subcategory added: ${name} > ${sub}`);
      return { ok: `added ${name} > ${sub}; it can be used now` };
    }

    if (!name) return { error: `Unknown category '${category}'. The user's categories: ${cats.names.join(", ")}.` };
    const subName = sub ? (cats.findSub(name, sub) ?? cats.findHiddenSub(name, sub)) : "";
    if (sub && !subName) return { error: `'${name}' has no subcategory '${sub}'. Its subcategories: ${cats.subcategories(name).join(", ") || "(none)"}.` };

    if (input.action === "hide" || input.action === "unhide") {
      const hidden = input.action === "hide";
      if (!sub && name.toLowerCase() === TRANSFER.toLowerCase()) return { error: `${TRANSFER} is always there (card bills, own accounts); it can't be hidden.` };
      if (hidden && !sub && cats.names.filter((n) => cats.kindOf(n) === "expense").length <= 1 && cats.kindOf(name) === "expense") {
        return { error: "That is the last spending category; it can't be hidden." };
      }
      for (const r of subName ? subRows(name, subName) : rows(name)) this.patchCategoryRow(r, { hidden });
      const label = subName ? `${name} > ${subName}` : name;
      this.notes.push(`${hidden ? "Hidden" : "Shown again"}: ${label}`);
      return { ok: hidden ? `hid ${label}: past entries keep it, new ones can't use it` : `${label} can be used again` };
    }

    // rename
    if (!newName) return { error: "new_name is required for 'rename'." };
    if (!subName) {
      if (name.toLowerCase() === TRANSFER.toLowerCase()) return { error: `${TRANSFER} can't be renamed (the app relies on it).` };
      if (reserved(newName)) return { error: `'${newName}' is a reserved name. Pick another.` };
      const clash = cats.find(newName);
      if (clash && clash.toLowerCase() !== name.toLowerCase()) {
        return { error: `'${clash}' already exists. Merging two categories isn't supported: pick a new name, or hide '${name}'.` };
      }
      for (const r of rows(name)) this.patchCategoryRow(r, { category: newName });
      let txs = 0;
      for (const t of this.data.transactions) if (t.category.trim().toLowerCase() === name.toLowerCase()) txs += this.patchQuietly(t.id, { category: newName });
      let rules = 0;
      for (const r of this.data.rules) if (r.category.trim().toLowerCase() === name.toLowerCase()) rules += this.patchRule(r, { category: newName });
      const budget = this.data.budgets.find((b) => b.category.trim().toLowerCase() === name.toLowerCase());
      if (budget) this.renameBudget(budget, newName);
      const also = [txs && count(txs, "transaction"), rules && count(rules, "rule"), budget && "its budget"].filter(Boolean).join(", ");
      this.notes.push(`Renamed ${name} → ${newName}${also ? ` (${also} updated)` : ""}`);
      return { ok: `renamed ${name} to ${newName}; updated ${also || "no past entries"}. It can be used now` };
    }
    const subClash = cats.findSub(name, newName) ?? cats.findHiddenSub(name, newName);
    if (subClash && subClash.toLowerCase() !== subName.toLowerCase()) return { error: `'${name} > ${subClash}' already exists.` };
    for (const r of subRows(name, subName)) this.patchCategoryRow(r, { subcategory: newName });
    const same = (cat: string, s: string) => cat.trim().toLowerCase() === name.toLowerCase() && s.trim().toLowerCase() === subName.toLowerCase();
    let txs = 0;
    for (const t of this.data.transactions) if (same(t.category, t.subcategory)) txs += this.patchQuietly(t.id, { subcategory: newName });
    let rules = 0;
    for (const r of this.data.rules) if (same(r.category, r.subcategory)) rules += this.patchRule(r, { subcategory: newName });
    const also = [txs && count(txs, "transaction"), rules && count(rules, "rule")].filter(Boolean).join(", ");
    this.notes.push(`Renamed ${name} > ${subName} → ${newName}${also ? ` (${also} updated)` : ""}`);
    return { ok: `renamed ${name} > ${subName} to ${newName}; updated ${also || "no past entries"}. It can be used now` };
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
    const queued = this.ops.some((o) => (o.kind === "add-category" || o.kind === "update-category") && o.row === row);
    const was = { category: row.category, subcategory: row.subcategory };
    Object.assign(row, patch);
    if (!queued) this.ops.push({ kind: "update-category", row, was });
  }

  private patchRule(rule: Rule, patch: Partial<Rule>): number {
    Object.assign(rule, patch);
    const key = normalizeLabel(rule.pattern);
    const i = this.ops.findIndex((o) => (o.kind === "add-rule" || o.kind === "update-rule") && normalizeLabel(o.rule.pattern) === key);
    const op = this.ops[i];
    if (i === -1) this.ops.push({ kind: "update-rule", rule: { ...rule }, quiet: true });
    else if (op.kind === "add-rule") this.ops[i] = { kind: "add-rule", rule: { ...rule } };
    else if (op.kind === "update-rule") this.ops[i] = { kind: "update-rule", rule: { ...rule }, quiet: op.quiet };
    return 1;
  }

  private renameBudget(budget: BudgetRow, category: string) {
    const was = budget.category;
    budget.category = category;
    const queued = this.ops.findIndex((o) => (o.kind === "add-budget" || o.kind === "update-budget") && o.budget.category === was);
    const op = this.ops[queued];
    if (op?.kind === "add-budget") this.ops[queued] = { kind: "add-budget", budget };
    else if (op?.kind === "update-budget") this.ops[queued] = { kind: "update-budget", budget, was: op.was ?? was };
    else this.ops.push({ kind: "update-budget", budget, was });
  }

  /** Turns a rule off (kept in the sheet, not used) or back on. */
  switchRule(pattern: string, on: boolean): { ok: string } | { error: string } {
    const key = normalizeLabel(pattern);
    const rule = this.data.rules.find((r) => normalizeLabel(r.pattern) === key);
    if (!rule) return { error: `No rule '${pattern}'. Rules: ${this.data.rules.map((r) => r.pattern).slice(-30).join(", ") || "(none)"}.` };
    if (Boolean(rule.off) === !on) return { ok: `rule '${rule.pattern}' is already ${on ? "on" : "off"}` };
    this.patchRule(rule, { off: !on });
    this.notes.push(`Rule ${on ? "on" : "off"}: “${rule.pattern}”`);
    return { ok: `rule '${rule.pattern}' is now ${on ? "on" : "off"}` };
  }

  /** Closes an account (kept for old entries and statements, not used for new ones) or reopens it. */
  closeAccount(name: string, closed: boolean): { ok: string } | { error: string } {
    const found = this.accounts.find(name);
    if (!found) return { error: `Unknown account '${name}'. The user's accounts: ${this.accounts.names.join(", ")}.` };
    const account = this.data.accounts.find((a) => a.name === found.name)!;
    if (closed && this.defaultAccount?.trim().toLowerCase() === account.name.toLowerCase()) {
      return { error: `${account.name} is the default account. Ask which account should be the default now, save it (save_memory '${DEFAULT_ACCOUNT_KEY}'), then close ${account.name}.` };
    }
    if (Boolean(account.closed) === closed) return { ok: `${account.name} is already ${closed ? "closed" : "open"}` };
    account.closed = closed;
    const queued = this.ops.findIndex((o) => o.kind === "add-account" && o.account.name === account.name);
    if (queued !== -1) this.ops[queued] = { kind: "add-account", account: { ...account } };
    else this.ops.push({ kind: "update-account", account: { ...account }, quiet: true });
    this.notes.push(`${closed ? "Account closed" : "Account reopened"}: ${account.name}`);
    return { ok: `${account.name} is now ${closed ? "closed: old entries keep it, new ones can't use it" : "open again"}` };
  }

  get defaultAccount(): string | undefined {
    return memoryValue(this.data, DEFAULT_ACCOUNT_KEY);
  }

  addTransaction(input: NewTransaction): Transaction {
    const at = this.now();
    const tx: Transaction = {
      id: newTransactionId(),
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

  updateTransaction(id: string, patch: TransactionPatch): Transaction | undefined {
    const tx = this.writeTransaction(id, patch);
    if (!tx) return undefined;
    const action = patch.status === "void" ? "voided" : "updated";
    const r = this.receipts.findIndex((x) => x.id === id);
    const receipt = receiptOf(tx, r !== -1 && this.receipts[r].action === "added" && action !== "voided" ? "added" : action);
    if (r !== -1) this.receipts[r] = receipt;
    else this.receipts.push(receipt);
    return tx;
  }

  /** Changes a transaction without a receipt in the chat (e.g. renaming a category). Returns 1 if changed. */
  private patchQuietly(id: string, patch: TransactionPatch): number {
    return this.writeTransaction(id, patch) ? 1 : 0;
  }

  private writeTransaction(id: string, patch: TransactionPatch): Transaction | undefined {
    const i = this.data.transactions.findIndex((t) => t.id === id);
    if (i === -1) return undefined;
    const tx: Transaction = { ...this.data.transactions[i], ...patch, updatedAt: this.now() };
    this.data.transactions[i] = tx;
    // A row added (or updated) earlier in this same reply is still queued: replace that op.
    const queued = this.ops.findIndex((o) => (o.kind === "add-transaction" || o.kind === "update-transaction") && o.tx.id === id);
    if (queued !== -1) this.ops[queued] = this.ops[queued].kind === "add-transaction" ? { kind: "add-transaction", tx } : { kind: "update-transaction", tx };
    else this.ops.push({ kind: "update-transaction", tx });
    return tx;
  }

  /** Active transactions that look like the same payment (same amount and type, within ±2 days). */
  possibleDuplicates(input: { date: string; amount: number; type: TxType }): Transaction[] {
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
  importStatement(account: string, lines: StatementLine[], file: StatementFile): ImportSummary {
    const plan = planImport(this.data, account, lines, this.categories);
    const notOnStatement = unmatchedNotes(this.data, account, plan).map((t) => ({
      id: t.id,
      date: t.date,
      amount: t.amount,
      label: labelOf(t),
    }));
    const months = monthsOf(lines);
    const monthsSeenBefore = months.filter((m) =>
      this.data.imports.some((r) => r.month === m && r.account.trim().toLowerCase() === account.trim().toLowerCase()),
    );
    const summary: ImportSummary = {
      account,
      months,
      added: 0,
      linked: 0,
      skipped: 0,
      review: [],
      matched: [],
      toDecide: [],
      notOnStatement,
      monthsSeenBefore,
    };
    const refOf = (l: StatementLine) => l.ref.trim() || file.fileName.slice(0, 80);

    for (const p of plan) {
      const l = p.line;
      switch (p.action) {
        case "skip":
          summary.skipped++;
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
        rowsAdded: inMonth.filter((p) => p.action !== "skip" && p.action !== "link").length,
        rowsSkipped: inMonth.filter((p) => p.action === "skip" || p.action === "link").length,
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
  decideMatches(decisions: MatchDecision[]): { decided: number; errors: string[] } {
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
      const usable = candidate && !taken.has(candidate.id) && this.isUnconfirmed(candidate.id);
      if (d.decision === "same" && !usable) {
        errors.push(`${d.match_id}: ${d.same_as_id} is not one of its candidates or is already matched; asked the user`);
      }
      if (this.duplicateMode === "ask" || d.decision === "unsure" || (d.decision === "same" && !usable)) {
        this.askAboutMatch(m, usable ? candidate : undefined, d.reason);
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

  private isUnconfirmed(id: string): boolean {
    const t = this.data.transactions.find((x) => x.id === id);
    return Boolean(t && t.status === "active" && !t.statementRef && t.source !== "statement");
  }

  /** The statement confirms a note: keep the user's category and note; take the statement's amount, account and ref. */
  private linkNote(note: Transaction, l: StatementLine, account: string, ref: string, summary: ImportSummary) {
    const before = { amount: note.amount, label: labelOf(note) };
    this.updateTransaction(note.id, {
      statementRef: ref,
      amount: l.amount,
      account,
      merchant: note.merchant || l.merchant || l.description.slice(0, 100),
    });
    const i = this.data.transactions.findIndex((t) => t.id === note.id);
    if (!this.data.transactions[i].description) this.data.transactions[i].description = l.description.slice(0, 300);
    const r = this.receipts.findIndex((x) => x.id === note.id);
    if (r !== -1) this.receipts[r] = { ...this.receipts[r], action: "linked" };
    summary.linked++;
    summary.matched.push({ line: l.description, amount: l.amount, noteId: note.id, note: before.label, noteAmount: before.amount });
  }

  private applyCategorized(p: Categorized, account: string, ref: string, summary: ImportSummary) {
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
    } else {
      this.reviewLine(l, account, ref, p.question, summary);
    }
  }

  private askAboutMatch(m: PendingMatch, suggestion: Transaction | undefined, reason: string) {
    const shown = suggestion ? [suggestion] : m.candidates;
    const notes = shown.map((t) => `${t.id} "${labelOf(t)}" ฿${t.amount} on ${t.date} (${t.account})`).join(" or ");
    const question =
      (suggestion ? `Probably the same as your note ${notes}` : `Same as your note ${notes}`) +
      `? Or a separate payment?${reason ? ` (${reason.slice(0, 120)})` : ""}`;
    this.reviewLine(m.line, m.account, m.ref, question, m.summary);
  }

  private reviewLine(l: StatementLine, account: string, ref: string, question: string, summary: ImportSummary) {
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
    summary.review.push({ id: item.id, date: l.date, amount: l.amount, description: l.description, question });
  }

  addReview(input: Omit<ReviewItem, "id" | "status" | "createdAt" | "resolvedAt">): ReviewItem {
    const item: ReviewItem = { ...input, id: newReviewId(), status: "open", createdAt: this.now(), resolvedAt: "" };
    this.data.reviews.push(item);
    this.ops.push({ kind: "add-review", item });
    return item;
  }

  /** Marks a review item resolved (rows are never deleted). */
  resolveReview(id: string): ReviewItem | undefined {
    const i = this.data.reviews.findIndex((r) => r.id === id);
    if (i === -1) return undefined;
    const item: ReviewItem = { ...this.data.reviews[i], status: "resolved", resolvedAt: this.now() };
    this.data.reviews[i] = item;
    const queued = this.ops.findIndex((o) => o.kind === "add-review" && o.item.id === id);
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
    const existing = this.data.rules.find((r) => normalizeLabel(r.pattern) === key);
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
      this.queue({ kind: "update-rule", rule }, (o) => o.kind === "add-rule" && normalizeLabel(o.rule.pattern) === key);
      return { rule, created: false };
    }
    this.data.rules.push(rule);
    this.ops.push({ kind: "add-rule", rule });
    return { rule, created: true };
  }

  saveMemory(key: string, value: string): void {
    const k = key.trim();
    const existing = this.data.memory.find((m) => m.key.toLowerCase() === k.toLowerCase());
    const entry = { key: existing?.key ?? k, value: value.trim(), updatedAt: this.now(), row: existing?.row };
    if (existing) {
      Object.assign(existing, entry);
      this.queue(
        { kind: "update-memory", entry },
        (o) => o.kind === "add-memory" && o.entry.key.toLowerCase() === k.toLowerCase(),
      );
    } else {
      this.data.memory.push(entry);
      this.ops.push({ kind: "add-memory", entry });
    }
  }

  /** Queues an update, unless the row was added earlier in this reply: then the add is replaced. */
  private queue(op: Extract<WriteOp, { kind: "update-rule" | "update-memory" }>, isQueuedAdd: (o: WriteOp) => boolean) {
    const i = this.ops.findIndex(isQueuedAdd);
    if (i === -1) this.ops.push(op);
    else this.ops[i] = op.kind === "update-rule" ? { kind: "add-rule", rule: op.rule } : { kind: "add-memory", entry: op.entry };
  }
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const labelOf = (t: Transaction) => t.merchant || t.note || t.category;

const candidateOf = (t: Transaction): Candidate => ({
  id: t.id,
  date: t.date,
  amount: t.amount,
  label: [t.merchant, t.note, t.description].filter(Boolean).join(" / ") || t.category,
  account: t.account,
});
