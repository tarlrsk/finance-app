// Where money data is read from and written to. The app uses the Google Sheet store;
// tests and the AI check use the in-memory store.
import {
  emptySnapshot,
  type DeletableTab,
  type Snapshot,
  type WriteOp,
} from "@/lib/finance/model";

export interface FinanceStore {
  /** Reads transactions, rules, memory, review items and imports in one go (once per chat message). */
  load(): Promise<Snapshot>;
  /** Writes the changes from one chat message: adds, updates, and deletes the user asked for. */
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

  /** Removes the first row of a tab whose key cells match (the in-memory rows have no row numbers). */
  private remove(tab: DeletableTab, key: string[]) {
    const lower = (s: string) => s.trim().toLowerCase();
    const same = (cells: string[]) =>
      key.every((k, i) => lower(k) === lower(cells[i] ?? ""));
    const drop = <T>(rows: T[], cells: (x: T) => string[]) => {
      const i = rows.findIndex((x) => same(cells(x)));
      if (i !== -1) rows.splice(i, 1);
    };
    const d = this.data;
    if (tab === "Transactions") drop(d.transactions, (x) => [x.id]);
    else if (tab === "Rules") drop(d.rules, (x) => [x.pattern]);
    else if (tab === "Categories")
      drop(d.categories, (x) => [x.category, x.subcategory]);
    else if (tab === "Accounts") drop(d.accounts, (x) => [x.name]);
    else if (tab === "To review") drop(d.reviews, (x) => [x.id]);
    else if (tab === "Budgets") drop(d.budgets, (x) => [x.category]);
    else if (tab === "Shared") drop(d.shared, (x) => [x.id]);
    else if (tab === "People") drop(d.people, (x) => [x.name]);
    else if (tab === "Commitments")
      drop((d.commitments ??= []), (x) => [x.name]);
    else drop(d.memory, (x) => [x.key]);
  }

  async commit(ops: WriteOp[]): Promise<void> {
    for (const op of ops) {
      this.committed.push(op);
      switch (op.kind) {
        case "add-transaction":
          this.data.transactions.push(op.tx);
          break;
        case "update-transaction":
          this.data.transactions = this.data.transactions.map((t) =>
            t.id === op.tx.id ? op.tx : t,
          );
          break;
        case "add-rule":
          this.data.rules.push(op.rule);
          break;
        case "update-rule":
          this.data.rules = this.data.rules.map((r) =>
            r.pattern.toLowerCase() === op.rule.pattern.toLowerCase()
              ? op.rule
              : r,
          );
          break;
        case "add-memory":
          this.data.memory.push(op.entry);
          break;
        case "update-memory":
          this.data.memory = this.data.memory.map((m) =>
            m.key === op.entry.key ? op.entry : m,
          );
          break;
        case "add-review":
          this.data.reviews.push(op.item);
          break;
        case "update-review":
          this.data.reviews = this.data.reviews.map((r) =>
            r.id === op.item.id ? op.item : r,
          );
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
          this.data.shared = this.data.shared.map((x) =>
            x.id === op.item.id ? op.item : x,
          );
          break;
        case "add-person":
          this.data.people.push(op.person);
          break;
        case "add-commitment":
          (this.data.commitments ??= []).push(op.item);
          break;
        case "update-commitment":
          this.data.commitments = (this.data.commitments ?? []).map((x) =>
            x.name.toLowerCase() === op.was.toLowerCase() ? op.item : x,
          );
          break;
        case "update-person":
          this.data.people = this.data.people.map((x) =>
            x.name.toLowerCase() === op.was.toLowerCase() ? op.person : x,
          );
          break;
        case "add-budget":
          this.data.budgets.push(op.budget);
          break;
        case "update-budget": {
          const key = (op.was ?? op.budget.category).toLowerCase();
          this.data.budgets = this.data.budgets.map((b) =>
            b.category.toLowerCase() === key ? op.budget : b,
          );
          break;
        }
        case "add-category":
          this.data.categories.push(op.row);
          break;
        case "update-category":
          this.data.categories = this.data.categories.map((c) =>
            c.category === op.was.category &&
            c.subcategory === op.was.subcategory
              ? op.row
              : c,
          );
          break;
        case "delete":
          this.remove(op.tab, op.key);
          break;
        case "update-account": {
          const name = (op.was ?? op.account.name).toLowerCase();
          this.data.accounts = this.data.accounts.map((a) =>
            a.name.toLowerCase() === name ? op.account : a,
          );
          break;
        }
        case "update-import":
          this.data.imports = this.data.imports.map((r) =>
            r.account === op.was &&
            r.fileHash === op.record.fileHash &&
            r.month === op.record.month
              ? op.record
              : r,
          );
          break;
      }
    }
  }
}
