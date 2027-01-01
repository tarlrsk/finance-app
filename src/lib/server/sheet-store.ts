import "server-only";
import {
  fromSheetDateTime,
  fromSheetSerial,
  isIsoDate,
} from "@/lib/finance/dates";
import {
  ACCOUNT_TYPES,
  type AccountRow,
  type AccountType,
} from "@/lib/finance/accounts";
import type { CategoryKind, CategoryRow } from "@/lib/finance/categories";
import {
  COMMITMENT_EVERY,
  COMMITMENT_KINDS,
  INTEREST_TYPES,
  type InterestType,
  type Commitment,
  type CommitmentEvery,
  type CommitmentKind,
} from "@/lib/finance/commitments";
import type {
  BudgetRow,
  DeletableTab,
  SharedItem,
  ImportRecord,
  MemoryEntry,
  ReviewItem,
  Rule,
  Snapshot,
  Transaction,
  WriteOp,
} from "@/lib/finance/model";
import { PERSON_WHO, type Person, type PersonWho } from "@/lib/finance/people";
import type { FinanceStore } from "@/lib/finance/store";
import { columnLetter, TABS } from "@/lib/sheet-schema";
import { SHEETS, google, repairAfterSave } from "@/lib/server/sheets";

type Cell = string | number | boolean | undefined;

const LAST = {
  Transactions: columnLetter(TABS.Transactions.length),
  Rules: columnLetter(TABS.Rules.length),
  Memory: columnLetter(TABS.Memory.length),
  "To review": columnLetter(TABS["To review"].length),
  Imported: columnLetter(TABS.Imported.length),
  Categories: columnLetter(TABS.Categories.length),
  Accounts: columnLetter(TABS.Accounts.length),
  Budgets: columnLetter(TABS.Budgets.length),
  Shared: columnLetter(TABS.Shared.length),
  People: columnLetter(TABS.People.length),
  Commitments: columnLetter(TABS.Commitments.length),
};

type WritableTab = keyof typeof LAST;

/** Only the Memory tab (settings), for the app's start-up. */
export async function readMemory(
  accessToken: string,
  spreadsheetId: string,
): Promise<MemoryEntry[]> {
  const range = encodeURIComponent(`'Memory'!A2:${LAST.Memory}`);
  const res = await google<{ values?: Cell[][] }>(
    accessToken,
    `${SHEETS}/${spreadsheetId}/values/${range}?valueRenderOption=UNFORMATTED_VALUE`,
  );
  return rowsOf(res.values ?? [])
    .map(([cells, row]) => toMemory(cells, row))
    .filter((m) => m.key);
}

/** Only the Imported tab: whether a statement whose reply never arrived was saved. */
export async function readImports(
  accessToken: string,
  spreadsheetId: string,
): Promise<ImportRecord[]> {
  const range = encodeURIComponent(`'Imported'!A2:${LAST.Imported}`);
  const res = await google<{ values?: Cell[][] }>(
    accessToken,
    `${SHEETS}/${spreadsheetId}/values/${range}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`,
  );
  return rowsOf(res.values ?? []).map(([cells, row]) => toImport(cells, row));
}

/** The user's Google Sheet as a FinanceStore: reads in one call; writes adds, updates, then deletes the user asked for. */
export class SheetStore implements FinanceStore {
  constructor(
    private accessToken: string,
    private spreadsheetId: string,
  ) {}

  /** The ID in each Transactions row when it was read, to find a row again that has moved since. */
  private loadedIds = new Map<number, string>();

  async load(): Promise<Snapshot> {
    const ranges = [
      `'Transactions'!A2:${LAST.Transactions}`,
      `'Rules'!A2:${LAST.Rules}`,
      `'Memory'!A2:${LAST.Memory}`,
      `'To review'!A2:${LAST["To review"]}`,
      `'Imported'!A2:${LAST.Imported}`,
      `'Categories'!A2:${LAST.Categories}`,
      `'Accounts'!A2:${LAST.Accounts}`,
      `'Budgets'!A2:${LAST.Budgets}`,
      `'Shared'!A2:${LAST.Shared}`,
      `'People'!A2:${LAST.People}`,
      `'Commitments'!A2:${LAST.Commitments}`,
    ];
    const params = new URLSearchParams({
      valueRenderOption: "UNFORMATTED_VALUE",
      dateTimeRenderOption: "SERIAL_NUMBER",
    });
    for (const r of ranges) params.append("ranges", r);
    const res = await google<{ valueRanges: { values?: Cell[][] }[] }>(
      this.accessToken,
      `${SHEETS}/${this.spreadsheetId}/values:batchGet?${params}`,
    );
    const [
      tx,
      rules,
      memory,
      reviews,
      imports,
      categories,
      accounts,
      budgets,
      shared,
      people,
      commitments,
    ] = res.valueRanges.map((v) => v.values ?? []);
    this.loadedIds = new Map(
      rowsOf(tx).map(([cells, row]) => [row, text(cells[0])]),
    );
    return {
      transactions: rowsOf(tx)
        .map(([cells, row]) => toTransaction(cells, row))
        .filter((t) => t.id),
      rules: rowsOf(rules)
        .map(([cells, row]) => toRule(cells, row))
        .filter((r) => r.pattern),
      memory: rowsOf(memory)
        .map(([cells, row]) => toMemory(cells, row))
        .filter((m) => m.key),
      reviews: rowsOf(reviews)
        .map(([cells, row]) => toReview(cells, row))
        .filter((r) => r.id),
      imports: rowsOf(imports)
        .map(([cells, row]) => toImport(cells, row))
        .filter((r) => r.account || r.fileHash),
      categories: rowsOf(categories)
        .map(([cells, row]) => toCategory(cells, row))
        .filter((c) => c.category),
      accounts: rowsOf(accounts)
        .map(([cells, row]) => toAccount(cells, row))
        .filter((a) => a.name),
      budgets: rowsOf(budgets)
        .map(([cells, row]) => toBudget(cells, row))
        .filter((b) => b.category),
      shared: rowsOf(shared)
        .map(([cells, row]) => toShared(cells, row))
        .filter((x) => x.id),
      people: rowsOf(people)
        .map(([cells, row]) => toPerson(cells, row))
        .filter((p) => p.name),
      commitments: rowsOf(commitments)
        .map(([cells, row]) => toCommitment(cells, row))
        .filter((c) => c.name),
    };
  }

  async commit(ops: WriteOp[]): Promise<void> {
    const deletes = ops.filter(
      (o): o is Extract<WriteOp, { kind: "delete" }> => o.kind === "delete",
    );
    // Checked before anything is written: if a row to delete no longer holds what was loaded, nothing is written.
    const sheetIds = deletes.length
      ? await this.checkDeletes(deletes)
      : undefined;
    const rowNow = ops.some((o) => o.kind === "update-transaction")
      ? await this.transactionRows()
      : (row: number) => row;
    const updates: { range: string; values: Cell[][] }[] = [];
    const adds: Record<WritableTab, Cell[][]> = {
      Transactions: [],
      Rules: [],
      Memory: [],
      "To review": [],
      Imported: [],
      Categories: [],
      Accounts: [],
      Budgets: [],
      Shared: [],
      People: [],
      Commitments: [],
    };

    for (const op of ops) {
      switch (op.kind) {
        case "add-transaction":
          adds.Transactions.push(transactionCells(op.tx));
          break;
        case "update-transaction":
          if (!op.tx.row) throw new Error(`transaction ${op.tx.id} has no row`);
          updates.push({
            range: `'Transactions'!A${rowNow(op.tx.row)}:${LAST.Transactions}${rowNow(op.tx.row)}`,
            values: [transactionCells(op.tx)],
          });
          break;
        case "add-rule":
          adds.Rules.push(ruleCells(op.rule));
          break;
        case "update-rule":
          if (!op.rule.row)
            throw new Error(`rule ${op.rule.pattern} has no row`);
          updates.push({
            range: `'Rules'!A${op.rule.row}:${LAST.Rules}${op.rule.row}`,
            values: [ruleCells(op.rule)],
          });
          break;
        case "add-memory":
          adds.Memory.push(memoryCells(op.entry));
          break;
        case "update-memory":
          if (!op.entry.row)
            throw new Error(`memory ${op.entry.key} has no row`);
          updates.push({
            range: `'Memory'!A${op.entry.row}:${LAST.Memory}${op.entry.row}`,
            values: [memoryCells(op.entry)],
          });
          break;
        case "add-review":
          adds["To review"].push(reviewCells(op.item));
          break;
        case "update-review":
          if (!op.item.row) throw new Error(`review ${op.item.id} has no row`);
          updates.push({
            range: `'To review'!A${op.item.row}:${LAST["To review"]}${op.item.row}`,
            values: [reviewCells(op.item)],
          });
          break;
        case "add-import":
          adds.Imported.push(importCells(op.record));
          break;
        case "update-import":
          if (!op.record.row)
            throw new Error(`import ${op.record.fileName} has no row`);
          updates.push({
            range: `'Imported'!A${op.record.row}:${LAST.Imported}${op.record.row}`,
            values: [importCells(op.record)],
          });
          break;
        case "add-shared":
          adds.Shared.push(sharedCells(op.item));
          break;
        case "update-shared":
          if (!op.item.row) throw new Error(`shared ${op.item.id} has no row`);
          updates.push({
            range: `'Shared'!A${op.item.row}:${LAST.Shared}${op.item.row}`,
            values: [sharedCells(op.item)],
          });
          break;
        case "add-commitment":
          adds.Commitments.push(commitmentCells(op.item));
          break;
        case "update-commitment":
          if (!op.item.row)
            throw new Error(`commitment ${op.item.name} has no row`);
          updates.push({
            range: `'Commitments'!A${op.item.row}:${LAST.Commitments}${op.item.row}`,
            values: [commitmentCells(op.item)],
          });
          break;
        case "add-person":
          adds.People.push(personCells(op.person));
          break;
        case "update-person":
          if (!op.person.row) throw new Error(`person ${op.was} has no row`);
          updates.push({
            range: `'People'!A${op.person.row}:${LAST.People}${op.person.row}`,
            values: [personCells(op.person)],
          });
          break;
        case "add-budget":
          adds.Budgets.push(budgetCells(op.budget));
          break;
        case "update-budget":
          if (!op.budget.row)
            throw new Error(`budget ${op.budget.category} has no row`);
          updates.push({
            range: `'Budgets'!A${op.budget.row}:${LAST.Budgets}${op.budget.row}`,
            values: [budgetCells(op.budget)],
          });
          break;
        case "add-account":
          adds.Accounts.push(accountCells(op.account));
          break;
        case "add-category":
          adds.Categories.push(categoryCells(op.row));
          break;
        case "update-category":
          if (!op.row.row)
            throw new Error(`category ${op.was.category} has no row`);
          updates.push({
            range: `'Categories'!A${op.row.row}:${LAST.Categories}${op.row.row}`,
            values: [categoryCells(op.row)],
          });
          break;
        case "update-account":
          if (!op.account.row)
            throw new Error(`account ${op.account.name} has no row`);
          updates.push({
            range: `'Accounts'!A${op.account.row}:${LAST.Accounts}${op.account.row}`,
            values: [accountCells(op.account)],
          });
          break;
      }
    }

    const base = `${SHEETS}/${this.spreadsheetId}`;
    // Changes to existing rows first, by the row numbers read at the start; new rows after them, so a
    // new row can never move a row before it is changed.
    if (updates.length) {
      await google(this.accessToken, `${base}/values:batchUpdate`, {
        method: "POST",
        body: JSON.stringify({
          valueInputOption: "USER_ENTERED",
          data: updates,
        }),
      });
    }
    const added = new Map<string, { first: number; count: number }>(); // where each tab's new rows went
    const append = async (tab: string, rows: Cell[][]) => {
      if (!rows.length) return;
      const range = encodeURIComponent(`'${tab}'!A1`);
      const res = await google<{ updates?: { updatedRange?: string } }>(
        this.accessToken,
        `${base}/values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
        { method: "POST", body: JSON.stringify({ values: rows }) },
      );
      const first = Number(
        res.updates?.updatedRange?.match(/![A-Z]+(\d+)/)?.[1],
      );
      if (first) added.set(tab, { first, count: rows.length });
      // New rows belong under the header. In row 1 they went above it: Google didn't see the tab's
      // rows (column A is hidden). Logged, and repaired below.
      if (first === 1)
        console.error(
          `rows added above the header in ${tab}: ${res.updates?.updatedRange}`,
        );
    };
    // "Imported" goes in after everything else is: a row there means that statement really was saved.
    const { Imported: imported, ...others } = adds;
    await Promise.all(
      Object.entries(others).map(([tab, rows]) => append(tab, rows)),
    );
    await append("Imported", imported);

    // Deletes last, bottom row first, so the row numbers used above (and below) stay right. New rows that
    // went in above a row to delete have pushed it down.
    if (deletes.length && sheetIds) {
      const deleteAt = (d: (typeof deletes)[number]) => {
        const a = added.get(d.tab);
        return a && a.first <= d.row! ? d.row! + a.count : d.row!;
      };
      const requests = [...deletes]
        .sort((a, b) => b.row! - a.row!)
        .map((d) => ({
          deleteDimension: {
            range: {
              sheetId: sheetIds.get(d.tab),
              dimension: "ROWS",
              startIndex: deleteAt(d) - 1,
              endIndex: deleteAt(d),
            },
          },
        }));
      await google(this.accessToken, `${base}:batchUpdate`, {
        method: "POST",
        body: JSON.stringify({ requests }),
      });
    }

    const above = [...added].filter(([, a]) => a.first === 1);
    if (above.length)
      await repairAfterSave(
        this.accessToken,
        this.spreadsheetId,
        above.map(([tab]) => tab as WritableTab),
      );
  }

  /**
   * Where each Transactions row read by load() is now: the user can sort the tab (▾ on a column) while the AI
   * is replying. Throws when a row can't be told for sure, so nothing is written over another entry.
   */
  private async transactionRows(): Promise<(row: number) => number> {
    const loaded = this.loadedIds;
    if (!loaded.size) return (row) => row; // nothing was read through this store
    const range = encodeURIComponent("'Transactions'!A2:A");
    const res = await google<{ values?: Cell[][] }>(
      this.accessToken,
      `${SHEETS}/${this.spreadsheetId}/values/${range}?valueRenderOption=UNFORMATTED_VALUE`,
    );
    const now = new Map(
      rowsOf(res.values ?? []).map(([cells, row]) => [row, text(cells[0])]),
    );
    if ([...loaded].every(([row, id]) => now.get(row) === id))
      return (row) => row;
    return (row) => {
      const id = loaded.get(row);
      const at = [...now].filter(([, x]) => x === id).map(([r]) => r);
      if (!id || at.length !== 1)
        throw new Error(
          `row ${row} of Transactions moved and can't be found for sure; nothing written`,
        );
      return at[0];
    };
  }

  /** Reads each row to delete again and returns the tabs' sheet ids; throws if any row changed. */
  private async checkDeletes(
    deletes: Extract<WriteOp, { kind: "delete" }>[],
  ): Promise<Map<DeletableTab, number>> {
    for (const d of deletes)
      if (!d.row)
        throw new Error(`row to delete in ${d.tab} has no row number`);
    const rows = new Set(deletes.map((d) => `${d.tab}:${d.row}`));
    if (rows.size !== deletes.length)
      throw new Error("the same row is deleted twice");
    const params = new URLSearchParams({
      valueRenderOption: "UNFORMATTED_VALUE",
      dateTimeRenderOption: "SERIAL_NUMBER",
    });
    for (const d of deletes)
      params.append(
        "ranges",
        `'${d.tab}'!A${d.row}:${columnLetter(d.key.length)}${d.row}`,
      );
    const base = `${SHEETS}/${this.spreadsheetId}`;
    const [values, meta] = await Promise.all([
      google<{ valueRanges: { values?: Cell[][] }[] }>(
        this.accessToken,
        `${base}/values:batchGet?${params}`,
      ),
      google<{ sheets: { properties: { sheetId: number; title: string } }[] }>(
        this.accessToken,
        `${base}?fields=sheets.properties(sheetId,title)`,
      ),
    ]);
    deletes.forEach((d, i) => {
      const cells = values.valueRanges[i]?.values?.[0] ?? [];
      const same = d.key.every(
        (k, j) => text(cells[j]).toLowerCase() === k.trim().toLowerCase(),
      );
      if (!same)
        throw new Error(
          `row ${d.row} of ${d.tab} changed since it was read; nothing deleted`,
        );
    });
    const ids = new Map<DeletableTab, number>();
    for (const s of meta.sheets)
      ids.set(s.properties.title as DeletableTab, s.properties.sheetId);
    for (const d of deletes)
      if (!ids.has(d.tab)) throw new Error(`no ${d.tab} tab`);
    return ids;
  }
}

// --- rows → objects (lenient: people may edit the sheet by hand) -------------

function rowsOf(values: Cell[][]): [Cell[], number][] {
  return values
    .map((cells, i): [Cell[], number] => [cells, i + 2])
    .filter(([cells]) => cells.some((c) => c !== "" && c !== undefined));
}

const text = (c: Cell) =>
  c === undefined || c === null ? "" : String(c).trim();

function dateOf(c: Cell): string {
  if (typeof c === "number") return fromSheetSerial(c);
  const s = text(c);
  if (isIsoDate(s)) return s;
  const dmy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); // en_GB display format
  if (dmy)
    return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  return s;
}

function dateTimeOf(c: Cell): string {
  return typeof c === "number" ? fromSheetDateTime(c) : text(c);
}

function amountOf(c: Cell): number {
  if (typeof c === "number") return c;
  const n = Number(text(c).replace(/[,฿\s]/g, ""));
  return Number.isFinite(n) ? Math.abs(n) : 0;
}

function toTransaction(c: Cell[], row: number): Transaction {
  const type = text(c[3]).toLowerCase() === "income" ? "income" : "expense";
  const source = text(c[8]).toLowerCase();
  return {
    id: text(c[0]),
    date: dateOf(c[1]),
    amount: amountOf(c[2]),
    type,
    category: text(c[4]),
    merchant: text(c[5]),
    note: text(c[6]),
    account: text(c[7]),
    source: source === "slip" || source === "statement" ? source : "note",
    statementRef: text(c[9]),
    createdAt: dateTimeOf(c[10]),
    updatedAt: dateTimeOf(c[11]),
    status: text(c[12]).toLowerCase() === "void" ? "void" : "active",
    subcategory: text(c[13]),
    description: text(c[14]),
    row,
  };
}

function toRule(c: Cell[], row: number): Rule {
  return {
    pattern: text(c[0]),
    match: text(c[1]).toLowerCase() === "contains" ? "contains" : "exact",
    category: text(c[2]),
    merchant: text(c[3]),
    type: text(c[4]).toLowerCase() === "income" ? "income" : "expense",
    createdAt: dateTimeOf(c[5]),
    note: text(c[6]),
    subcategory: text(c[7]),
    off: text(c[8]).toLowerCase() === "off",
    row,
  };
}

function toCategory(c: Cell[], row: number): CategoryRow {
  const kind = text(c[2]).toLowerCase();
  return {
    category: text(c[0]),
    subcategory: text(c[1]),
    kind: (["income", "transfer"].includes(kind)
      ? kind
      : "expense") as CategoryKind,
    note: text(c[3]),
    hidden: text(c[4]).toLowerCase() === "hidden",
    row,
  };
}

function toAccount(c: Cell[], row: number): AccountRow {
  const type = text(c[1]).toLowerCase();
  const day = (cell: Cell) => {
    const n = Number(cell);
    return Number.isInteger(n) && n >= 1 && n <= 31 ? n : 0;
  };
  return {
    name: text(c[0]),
    type: (ACCOUNT_TYPES as readonly string[]).includes(type)
      ? (type as AccountType)
      : "other",
    last4: text(c[2]).replace(/\D/g, "").slice(-4),
    statementDay: day(c[3]),
    note: text(c[4]),
    closed: text(c[5]).toLowerCase() === "closed",
    dueDay: day(c[6]),
    row,
  };
}

function toBudget(c: Cell[], row: number): BudgetRow {
  const amount =
    typeof c[1] === "number"
      ? c[1]
      : Number(String(c[1] ?? "").replace(/[,฿\s]/g, ""));
  return {
    category: text(c[0]),
    amount: Number.isFinite(amount) && amount > 0 ? amount : 0,
    note: text(c[2]),
    row,
  };
}

function budgetCells(b: BudgetRow): Cell[] {
  return [asText(b.category), b.amount, asText(b.note)];
}

function accountCells(a: AccountRow): Cell[] {
  return [
    asText(a.name),
    a.type,
    asText(a.last4),
    a.statementDay || "",
    asText(a.note),
    a.closed ? "closed" : "open",
    a.dueDay || "",
  ];
}

function categoryCells(c: CategoryRow): Cell[] {
  return [
    asText(c.category),
    asText(c.subcategory),
    c.kind,
    asText(c.note),
    c.hidden ? "hidden" : "active",
  ];
}

function toMemory(c: Cell[], row: number): MemoryEntry {
  return {
    key: text(c[0]),
    value: text(c[1]),
    updatedAt: dateTimeOf(c[2]),
    row,
  };
}

function toReview(c: Cell[], row: number): ReviewItem {
  const source = text(c[11]).toLowerCase();
  return {
    id: text(c[0]),
    date: dateOf(c[1]),
    amount: amountOf(c[2]),
    description: text(c[3]),
    account: text(c[4]),
    question: text(c[5]),
    status: text(c[6]).toLowerCase() === "resolved" ? "resolved" : "open",
    createdAt: dateTimeOf(c[7]),
    resolvedAt: dateTimeOf(c[8]),
    type: text(c[9]).toLowerCase() === "income" ? "income" : "expense",
    ref: text(c[10]),
    source: source === "slip" || source === "note" ? source : "statement",
    row,
  };
}

function toImport(c: Cell[], row: number): ImportRecord {
  const month =
    typeof c[1] === "number" ? fromSheetSerial(c[1]).slice(0, 7) : text(c[1]);
  return {
    account: text(c[0]),
    month,
    fileName: text(c[2]),
    fileHash: text(c[3]),
    rowsAdded: Number(c[4]) || 0,
    rowsSkipped: Number(c[5]) || 0,
    importedAt: dateTimeOf(c[6]),
    row,
  };
}

// --- objects → rows ----------------------------------------------------------

/**
 * Text written with USER_ENTERED gets a leading apostrophe, so Sheets keeps it as text:
 * no formulas from chat input ("=…"), and "7/11" or "0812…" stay as typed.
 */
const asText = (s: string) => (s ? `'${s}` : "");

function transactionCells(t: Transaction): Cell[] {
  return [
    asText(t.id),
    t.date,
    t.amount,
    t.type,
    asText(t.category),
    asText(t.merchant),
    asText(t.note),
    asText(t.account),
    t.source,
    asText(t.statementRef),
    t.createdAt,
    t.updatedAt,
    t.status,
    asText(t.subcategory),
    asText(t.description),
  ];
}

function ruleCells(r: Rule): Cell[] {
  return [
    asText(r.pattern),
    r.match,
    asText(r.category),
    asText(r.merchant),
    r.type,
    r.createdAt,
    asText(r.note),
    asText(r.subcategory),
    r.off ? "off" : "on",
  ];
}

function memoryCells(m: MemoryEntry): Cell[] {
  return [asText(m.key), asText(m.value), m.updatedAt];
}

function toShared(c: Cell[], row: number): SharedItem {
  return {
    id: text(c[0]),
    date: dateOf(c[1]),
    person: text(c[2]),
    description: text(c[3]),
    amount: amountOf(c[4]),
    direction: text(c[5]).toLowerCase() === "i_owe" ? "i_owe" : "they_owe",
    status: text(c[6]).toLowerCase() === "settled" ? "settled" : "open",
    settledAt: dateTimeOf(c[7]),
    transactionId: text(c[8]),
    createdAt: dateTimeOf(c[9]),
    row,
  };
}

function sharedCells(x: SharedItem): Cell[] {
  return [
    asText(x.id),
    x.date,
    asText(x.person),
    asText(x.description),
    x.amount,
    x.direction,
    x.status,
    x.settledAt,
    asText(x.transactionId),
    x.createdAt,
  ];
}

function reviewCells(r: ReviewItem): Cell[] {
  return [
    asText(r.id),
    r.date,
    r.amount,
    asText(r.description),
    asText(r.account),
    asText(r.question),
    r.status,
    r.createdAt,
    r.resolvedAt,
    r.type,
    asText(r.ref),
    r.source,
  ];
}

function importCells(r: ImportRecord): Cell[] {
  // Month as text ('2026-11), so Sheets doesn't turn it into a date.
  return [
    asText(r.account),
    asText(r.month),
    asText(r.fileName),
    asText(r.fileHash),
    r.rowsAdded,
    r.rowsSkipped,
    r.importedAt,
  ];
}

function toPerson(c: Cell[], row: number): Person {
  const who = text(c[2]).toLowerCase();
  return {
    name: text(c[0]),
    aliases: text(c[1])
      .split(";")
      .map((a) => a.trim())
      .filter(Boolean),
    who: (PERSON_WHO as readonly string[]).includes(who)
      ? (who as PersonWho)
      : "other",
    category: text(c[3]),
    subcategory: text(c[4]),
    note: text(c[5]),
    updatedAt: dateTimeOf(c[6]),
    row,
  };
}

function personCells(p: Person): Cell[] {
  return [
    asText(p.name),
    asText(p.aliases.join("; ")),
    p.who,
    asText(p.category),
    asText(p.subcategory),
    asText(p.note),
    p.updatedAt,
  ];
}

function toCommitment(c: Cell[], row: number): Commitment {
  const kind = text(c[1]).toLowerCase();
  const every = text(c[3]).toLowerCase();
  const int = (x: Cell, max: number) => {
    const n = Math.round(Number(text(x)));
    return Number.isFinite(n) && n >= 0 && n <= max ? n : 0;
  };
  // A month typed into the sheet by hand may have become a date.
  const last =
    typeof c[7] === "number"
      ? fromSheetSerial(c[7]).slice(0, 7)
      : text(c[7]).slice(0, 7);
  return {
    name: text(c[0]),
    kind: (COMMITMENT_KINDS as readonly string[]).includes(kind)
      ? (kind as CommitmentKind)
      : "other",
    amount: amountOf(c[2]),
    every: (COMMITMENT_EVERY as readonly string[]).includes(every)
      ? (every as CommitmentEvery)
      : "month",
    dueDay: int(c[4], 31),
    dueMonth: int(c[5], 12),
    account: text(c[6]),
    lastPayment: /^\d{4}-\d{2}$/.test(last) ? last : "",
    owedTotal: amountOf(c[8]),
    status: text(c[9]).toLowerCase() === "ended" ? "ended" : "active",
    note: text(c[10]),
    updatedAt: dateTimeOf(c[11]),
    interestRate: rateOf(c[12]),
    interestType: (INTEREST_TYPES as readonly string[]).includes(
      text(c[13]).toLowerCase(),
    )
      ? (text(c[13]).toLowerCase() as InterestType)
      : undefined,
    row,
  };
}

/** "16", 16 or "16%" (Sheets may keep a typed "16%" as 0.16): % a year. Blank or not a number: unknown. */
function rateOf(c: Cell): number | undefined {
  const raw = text(c).replace("%", "").trim();
  if (raw === "") return undefined;
  let n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return undefined;
  if (typeof c === "number" && n > 0 && n < 1) n *= 100;
  return n > 100 ? undefined : Math.round(n * 100) / 100;
}

function commitmentCells(x: Commitment): Cell[] {
  return [
    asText(x.name),
    x.kind,
    x.amount,
    x.every,
    x.dueDay || "",
    x.dueMonth || "",
    asText(x.account),
    asText(x.lastPayment),
    x.owedTotal || "",
    x.status,
    asText(x.note),
    x.updatedAt,
    x.interestRate ?? "",
    x.interestType ?? "",
  ];
}
