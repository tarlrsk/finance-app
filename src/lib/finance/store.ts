// Where money data is read from and written to. The app uses the Google Sheet store;
// tests and the AI check use the in-memory store.
import { emptySnapshot, type Snapshot, type WriteOp } from "@/lib/finance/model";

export interface FinanceStore {
  /** Reads transactions, rules, memory, review items and imports in one go (once per chat message). */
  load(): Promise<Snapshot>;
  /** Writes the changes from one chat message. Only adds or updates rows; never deletes. */
  commit(ops: WriteOp[]): Promise<void>;
}

export class MemoryStore implements FinanceStore {
  committed: WriteOp[] = [];

  data: Snapshot;

  constructor(data: Partial<Snapshot> = {}) {
    this.data = structuredClone({ ...emptySnapshot(), ...data }); // never share a caller's arrays
  }

  async load(): Promise<Snapshot> {
    return structuredClone(this.data);
  }

  async commit(ops: WriteOp[]): Promise<void> {
    for (const op of ops) {
      this.committed.push(op);
      switch (op.kind) {
        case "add-transaction":
          this.data.transactions.push(op.tx);
          break;
        case "update-transaction":
          this.data.transactions = this.data.transactions.map((t) => (t.id === op.tx.id ? op.tx : t));
          break;
        case "add-rule":
          this.data.rules.push(op.rule);
          break;
        case "update-rule":
          this.data.rules = this.data.rules.map((r) =>
            r.pattern.toLowerCase() === op.rule.pattern.toLowerCase() ? op.rule : r,
          );
          break;
        case "add-memory":
          this.data.memory.push(op.entry);
          break;
        case "update-memory":
          this.data.memory = this.data.memory.map((m) => (m.key === op.entry.key ? op.entry : m));
          break;
        case "add-review":
          this.data.reviews.push(op.item);
          break;
        case "update-review":
          this.data.reviews = this.data.reviews.map((r) => (r.id === op.item.id ? op.item : r));
          break;
        case "add-import":
          this.data.imports.push(op.record);
          break;
        case "add-account":
          this.data.accounts.push(op.account);
          break;
        case "add-shared":
          this.data.shared.push(op.item);
          break;
        case "update-shared":
          this.data.shared = this.data.shared.map((x) => (x.id === op.item.id ? op.item : x));
          break;
        case "add-budget":
          this.data.budgets.push(op.budget);
          break;
        case "update-budget": {
          const key = (op.was ?? op.budget.category).toLowerCase();
          this.data.budgets = this.data.budgets.map((b) => (b.category.toLowerCase() === key ? op.budget : b));
          break;
        }
        case "add-category":
          this.data.categories.push(op.row);
          break;
        case "update-category":
          this.data.categories = this.data.categories.map((c) =>
            c.category === op.was.category && c.subcategory === op.was.subcategory ? op.row : c,
          );
          break;
        case "update-account":
          this.data.accounts = this.data.accounts.map((a) =>
            a.name.toLowerCase() === op.account.name.toLowerCase() ? op.account : a,
          );
          break;
      }
    }
  }
}
