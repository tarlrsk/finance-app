// Where money data is read from and written to. The app uses the Google Sheet store;
// tests and the AI check use the in-memory store.
import type { Snapshot, WriteOp } from "@/lib/finance/model";

export interface FinanceStore {
  /** Reads transactions, rules and memory in one go (once per chat message). */
  load(): Promise<Snapshot>;
  /** Writes the changes from one chat message. Only adds or updates rows; never deletes. */
  commit(ops: WriteOp[]): Promise<void>;
}

export class MemoryStore implements FinanceStore {
  committed: WriteOp[] = [];

  constructor(public data: Snapshot = { transactions: [], rules: [], memory: [] }) {}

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
      }
    }
  }
}
