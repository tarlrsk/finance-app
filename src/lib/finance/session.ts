// One chat message's view of the user's data: changes apply here at once (so later reads in the
// same reply see them) and are queued as write operations, written to the sheet after the reply.
import { daysBetween, nowBangkok } from "@/lib/finance/dates";
import {
  DEFAULT_ACCOUNT_KEY,
  memoryValue,
  newReviewId,
  newTransactionId,
  receiptOf,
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
import { Categories } from "@/lib/finance/categories";
import { normalizeLabel } from "@/lib/finance/notes";
import { MATCH_DAYS, monthsOf, planImport, unmatchedNotes, type StatementLine } from "@/lib/finance/statements";

export type StatementFile = { fileName: string; fileHash: string };

export type ImportSummary = {
  account: string;
  months: string[];
  added: number;
  linked: number;
  skipped: number;
  review: { id: string; date: string; amount: number; description: string; question: string }[];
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

  constructor(
    readonly data: Snapshot,
    private now: () => string = () => nowBangkok(),
  ) {
    this.categories = new Categories(data.categories);
  }

  readonly categories: Categories;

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
    const i = this.data.transactions.findIndex((t) => t.id === id);
    if (i === -1) return undefined;
    const tx: Transaction = { ...this.data.transactions[i], ...patch, updatedAt: this.now() };
    this.data.transactions[i] = tx;
    // A row added earlier in this same reply is still queued: replace its add instead of updating.
    const queued = this.ops.findIndex((o) => o.kind === "add-transaction" && o.tx.id === id);
    if (queued !== -1) this.ops[queued] = { kind: "add-transaction", tx };
    else this.ops.push({ kind: "update-transaction", tx });
    const action = patch.status === "void" ? "voided" : "updated";
    const r = this.receipts.findIndex((x) => x.id === id);
    const receipt = receiptOf(tx, r !== -1 && this.receipts[r].action === "added" && action !== "voided" ? "added" : action);
    if (r !== -1) this.receipts[r] = receipt;
    else this.receipts.push(receipt);
    return tx;
  }

  /** Active transactions that look like the same payment (same amount and type, within ±2 days). */
  possibleDuplicates(input: { date: string; amount: number; type: TxType }): Transaction[] {
    return this.data.transactions.filter(
      (t) =>
        t.status === "active" &&
        t.type === input.type &&
        Math.abs(t.amount - input.amount) < 0.005 &&
        Math.abs(daysBetween(t.date, input.date)) <= MATCH_DAYS,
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
      label: t.merchant || t.note || t.category,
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
        case "link": {
          // The note is confirmed by the statement: keep the user's category and note, record the ref.
          this.updateTransaction(p.existing.id, {
            statementRef: refOf(l),
            merchant: p.existing.merchant || l.merchant || l.description.slice(0, 100),
          });
          if (!p.existing.description) {
            const i = this.data.transactions.findIndex((t) => t.id === p.existing.id);
            this.data.transactions[i].description = l.description.slice(0, 300);
          }
          const r = this.receipts.findIndex((x) => x.id === p.existing.id);
          if (r !== -1) this.receipts[r] = { ...this.receipts[r], action: "linked" };
          summary.linked++;
          break;
        }
        case "add":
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
            statementRef: refOf(l),
          });
          summary.added++;
          break;
        case "review": {
          const item = this.addReview({
            date: l.date,
            amount: l.amount,
            type: l.type,
            description: l.description,
            account,
            question: p.question,
            ref: refOf(l),
            source: "statement",
          });
          summary.review.push({ id: item.id, date: l.date, amount: l.amount, description: l.description, question: p.question });
          break;
        }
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
        rowsAdded: inMonth.filter((p) => p.action === "add" || p.action === "review").length,
        rowsSkipped: inMonth.filter((p) => p.action === "skip" || p.action === "link").length,
        importedAt: at,
      };
      this.data.imports.push(record);
      this.ops.push({ kind: "add-import", record });
    }
    this.imports.push(summary);
    return summary;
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
