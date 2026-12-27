// The money data the app works with, independent of where it is stored (Google Sheet, or memory in tests).

// Categories are per user (Categories tab): see categories.ts.
import type { Commitment } from "@/lib/finance/commitments";
import type { AccountRow } from "@/lib/finance/accounts";
import type { CategoryRow } from "@/lib/finance/categories";
import type { Person } from "@/lib/finance/people";

export type TxType = "expense" | "income";
export type TxStatus = "active" | "void";
export type TxSource = "note" | "slip" | "statement";

export type Transaction = {
  id: string;
  date: string; // YYYY-MM-DD
  amount: number; // positive THB
  type: TxType;
  category: string;
  subcategory: string; // '' when none
  merchant: string; // clean name, e.g. "7-Eleven (TrueMoney)"
  note: string;
  account: string;
  source: TxSource;
  statementRef: string;
  createdAt: string; // "YYYY-MM-DD HH:mm:ss" Bangkok time
  updatedAt: string;
  status: TxStatus;
  description: string; // raw text from a statement or slip, e.g. "TMN* BANGKOK" ('' for notes)
  row?: number; // sheet row, when known
};

export type RuleMatch = "exact" | "contains";

export type Rule = {
  pattern: string;
  match: RuleMatch;
  category: string;
  subcategory: string;
  merchant: string;
  type: TxType;
  createdAt: string;
  note: string;
  off?: boolean; // turned off by the user: kept in the sheet, not used
  row?: number;
};

export type MemoryEntry = {
  key: string;
  value: string;
  updatedAt: string;
  row?: number;
};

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
  row?: number;
};

export type Snapshot = {
  transactions: Transaction[];
  rules: Rule[];
  memory: MemoryEntry[];
  reviews: ReviewItem[];
  imports: ImportRecord[];
  categories: CategoryRow[]; // empty = the default list
  accounts: AccountRow[];
  budgets: BudgetRow[];
  shared: SharedItem[];
  people: Person[];
  commitments: Commitment[];
};

/** Money shared with someone (Shared tab): who owes whom, until it is paid back. */
export type SharedItem = {
  id: string; // s_…
  date: string;
  person: string;
  description: string;
  amount: number; // still owed
  direction: "they_owe" | "i_owe";
  status: "open" | "settled";
  settledAt: string;
  transactionId: string; // the purchase it came from, if recorded
  createdAt: string;
  row?: number;
};

/** A monthly budget (Budgets tab). Category "Total" is a budget for all spending. 0 = no budget. */
export type BudgetRow = {
  category: string;
  amount: number;
  note: string;
  row?: number;
};
export const TOTAL_BUDGET = "Total";

export const emptySnapshot = (): Snapshot => ({
  transactions: [],
  rules: [],
  memory: [],
  reviews: [],
  imports: [],
  categories: [],
  accounts: [],
  budgets: [],
  shared: [],
  people: [],
  commitments: [],
});

/** Tabs a row can be deleted from (only when the user asks: see the delete rules in tools.ts). */
export type DeletableTab =
  | "Transactions"
  | "Rules"
  | "Categories"
  | "Accounts"
  | "To review"
  | "Budgets"
  | "Shared"
  | "Memory"
  | "People"
  | "Commitments";

/** A change to write back after the reply. A delete names the row and what its first cells must still be. */
export type WriteOp =
  | { kind: "add-transaction"; tx: Transaction }
  | { kind: "update-transaction"; tx: Transaction }
  | { kind: "add-rule"; rule: Rule }
  | { kind: "update-rule"; rule: Rule; quiet?: boolean } // quiet: described by a session note instead
  | { kind: "add-memory"; entry: MemoryEntry }
  | { kind: "update-memory"; entry: MemoryEntry }
  | { kind: "add-review"; item: ReviewItem }
  | { kind: "update-review"; item: ReviewItem; quiet?: boolean } // quiet: only its id changed
  | { kind: "add-import"; record: ImportRecord }
  | { kind: "update-import"; record: ImportRecord; was: string } // was: the account name before a rename
  | { kind: "add-account"; account: AccountRow }
  | {
      kind: "update-account";
      account: AccountRow;
      quiet?: boolean;
      was?: string;
    } // was: the name before a rename
  | { kind: "add-budget"; budget: BudgetRow }
  | { kind: "update-budget"; budget: BudgetRow; was?: string } // was: the category before a rename
  | { kind: "add-shared"; item: SharedItem }
  | { kind: "update-shared"; item: SharedItem; quiet?: boolean }
  | { kind: "add-commitment"; item: Commitment }
  | { kind: "update-commitment"; item: Commitment; was: string } // was: the name as loaded
  | { kind: "add-person"; person: Person }
  | { kind: "update-person"; person: Person; was: string } // was: the name as loaded
  // Category rows have no id: an update says which row it was (category + subcategory when loaded).
  | { kind: "add-category"; row: CategoryRow }
  | {
      kind: "update-category";
      row: CategoryRow;
      was: { category: string; subcategory: string };
    }
  // key: the row's first cells as loaded (ID, pattern, name…; category + subcategory). The sheet store checks
  // them again just before deleting, so a row that moved (edited by hand meanwhile) is never deleted by mistake.
  | { kind: "delete"; tab: DeletableTab; row?: number; key: string[] };

/** What the chat shows under a reply after a transaction was saved or changed. */
export type Receipt = {
  id: string;
  action: "added" | "updated" | "voided" | "linked" | "deleted";
  date: string;
  amount: number;
  type: TxType;
  category: string;
  subcategory: string;
  label: string; // merchant or note
  account: string;
  statementDate?: string; // the statement has another date: suggested to the user, not changed
};

export function receiptOf(tx: Transaction, action: Receipt["action"]): Receipt {
  return {
    id: tx.id,
    action,
    date: tx.date,
    amount: tx.amount,
    type: tx.type,
    category: tx.category,
    subcategory: tx.subcategory,
    label: tx.merchant || tx.note,
    account: tx.account,
  };
}

/** One review item as the AI sees it, in the context and in resolve_review's result. */
export const reviewLine = (r: ReviewItem) =>
  `- ${r.id}: ${r.date} "${r.description}" ฿${r.amount}${r.type === "income" ? " in" : ""} (${r.account}): ${r.question}`;

/** The AI sees only the oldest open review items, up to this many (and how many there are in all). */
export const MAX_REVIEWS_IN_CONTEXT = 40;
/** With more than this many open, a message that isn't about them gets only the count (read_reviews has the rest). */
export const FEW_REVIEWS = 5;

export const DEFAULT_ACCOUNT_KEY = "default_account";

export function memoryValue(
  snapshot: Pick<Snapshot, "memory">,
  key: string,
): string | undefined {
  return (
    snapshot.memory.find((m) => m.key.toLowerCase() === key.toLowerCase())
      ?.value || undefined
  );
}

/** What a row id starts with: transactions, To review, Shared. */
export type IdPrefix = "t" | "r" | "s";

/**
 * Row ids count up per tab in each user's own sheet: t_0001, t_0002… so people can follow them by eye.
 * After t_9999 comes t_10000. Older rows keep their random ids (t_k3x9qa: 6 characters, so never
 * mistaken for a number of 4 or 5 digits).
 */
export const ID_DIGITS = 4;
export const rowId = (prefix: IdPrefix, n: number) =>
  `${prefix}_${String(n).padStart(ID_DIGITS, "0")}`;

/** The numbered ids found in a text. */
export const numberedIds = (text: string) =>
  [...text.matchAll(/\b([trs])_(\d{4,5})\b/g)].map((m) => ({
    prefix: m[1] as IdPrefix,
    n: Number(m[2]),
  }));
