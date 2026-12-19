// One chat message's view of the user's data: changes apply here at once (so later reads in the
// same reply see them) and are queued as write operations, written to the sheet after the reply.
import { nowBangkok } from "@/lib/finance/dates";
import {
  DEFAULT_ACCOUNT_KEY,
  memoryValue,
  newTransactionId,
  receiptOf,
  type Receipt,
  type Rule,
  type RuleMatch,
  type Snapshot,
  type Transaction,
  type TxSource,
  type TxType,
  type WriteOp,
} from "@/lib/finance/model";
import { normalizeLabel } from "@/lib/finance/notes";

export type NewTransaction = {
  date: string;
  amount: number;
  type: TxType;
  category: string;
  merchant: string;
  note: string;
  account: string;
  source?: TxSource;
};

export type TransactionPatch = Partial<
  Pick<Transaction, "date" | "amount" | "type" | "category" | "merchant" | "note" | "account" | "status">
>;

export class Session {
  readonly ops: WriteOp[] = [];
  readonly receipts: Receipt[] = [];

  constructor(
    readonly data: Snapshot,
    private now: () => string = () => nowBangkok(),
  ) {}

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
      merchant: input.merchant.trim(),
      note: input.note.trim(),
      account: input.account.trim(),
      source: input.source ?? "note",
      statementRef: "",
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

  /** Adds a rule, or updates the rule with the same pattern. Returns whether it was new. */
  saveRule(input: { pattern: string; match: RuleMatch; category: string; merchant: string; type: TxType; note: string }): {
    rule: Rule;
    created: boolean;
  } {
    const key = normalizeLabel(input.pattern);
    const existing = this.data.rules.find((r) => normalizeLabel(r.pattern) === key);
    const rule: Rule = {
      pattern: input.pattern.trim(),
      match: input.match,
      category: input.category,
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
