// The money data the app works with, independent of where it is stored (Google Sheet, or memory in tests).

export const EXPENSE_CATEGORIES = [
  "Food",
  "Transport",
  "Shopping",
  "Bills",
  "Subscriptions",
  "Health",
  "Family",
  "Transfer", // card bill payments and moves between own accounts: not spending
  "Other",
] as const;
export const CATEGORIES = [...EXPENSE_CATEGORIES, "Income"] as const;
export type Category = (typeof CATEGORIES)[number];

export type TxType = "expense" | "income";
export type TxStatus = "active" | "void";
export type TxSource = "note" | "slip" | "statement";

export type Transaction = {
  id: string;
  date: string; // YYYY-MM-DD
  amount: number; // positive THB
  type: TxType;
  category: string;
  merchant: string;
  note: string;
  account: string;
  source: TxSource;
  statementRef: string;
  createdAt: string; // "YYYY-MM-DD HH:mm:ss" Bangkok time
  updatedAt: string;
  status: TxStatus;
  row?: number; // sheet row, when known
};

export type RuleMatch = "exact" | "contains";

export type Rule = {
  pattern: string;
  match: RuleMatch;
  category: string;
  merchant: string;
  type: TxType;
  createdAt: string;
  note: string;
  row?: number;
};

export type MemoryEntry = { key: string; value: string; updatedAt: string; row?: number };

/** A statement or slip line the app couldn't categorize: waits in the "To review" tab for the user. */
export type ReviewItem = {
  id: string;
  date: string;
  amount: number;
  description: string;
  account: string;
  question: string;
  status: "open" | "resolved";
  createdAt: string;
  resolvedAt: string;
  type: TxType;
  ref: string;
  source: TxSource;
  row?: number;
};

/** One imported statement (Imported tab), used to spot the same file or account + month again. */
export type ImportRecord = {
  account: string;
  month: string; // YYYY-MM
  fileName: string;
  fileHash: string;
  rowsAdded: number;
  rowsSkipped: number;
  importedAt: string;
};

export type Snapshot = {
  transactions: Transaction[];
  rules: Rule[];
  memory: MemoryEntry[];
  reviews: ReviewItem[];
  imports: ImportRecord[];
};

export const emptySnapshot = (): Snapshot => ({ transactions: [], rules: [], memory: [], reviews: [], imports: [] });

/** A change to write back after the reply. Rows are only ever added or updated, never deleted. */
export type WriteOp =
  | { kind: "add-transaction"; tx: Transaction }
  | { kind: "update-transaction"; tx: Transaction }
  | { kind: "add-rule"; rule: Rule }
  | { kind: "update-rule"; rule: Rule }
  | { kind: "add-memory"; entry: MemoryEntry }
  | { kind: "update-memory"; entry: MemoryEntry }
  | { kind: "add-review"; item: ReviewItem }
  | { kind: "update-review"; item: ReviewItem }
  | { kind: "add-import"; record: ImportRecord };

/** What the chat shows under a reply after a transaction was saved or changed. */
export type Receipt = {
  id: string;
  action: "added" | "updated" | "voided" | "linked";
  date: string;
  amount: number;
  type: TxType;
  category: string;
  label: string; // merchant or note
  account: string;
};

export function receiptOf(tx: Transaction, action: Receipt["action"]): Receipt {
  return {
    id: tx.id,
    action,
    date: tx.date,
    amount: tx.amount,
    type: tx.type,
    category: tx.category,
    label: tx.merchant || tx.note,
    account: tx.account,
  };
}

export const DEFAULT_ACCOUNT_KEY = "default_account";

export function memoryValue(snapshot: Snapshot, key: string): string | undefined {
  return snapshot.memory.find((m) => m.key.toLowerCase() === key.toLowerCase())?.value || undefined;
}

function randomId(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return prefix + Array.from(bytes, (b) => (b % 36).toString(36)).join("");
}

export const newTransactionId = () => randomId("t_");
export const newReviewId = () => randomId("r_");
