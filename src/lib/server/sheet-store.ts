import "server-only";
import { fromSheetDateTime, fromSheetSerial, isIsoDate } from "@/lib/finance/dates";
import type { MemoryEntry, Rule, Snapshot, Transaction, WriteOp } from "@/lib/finance/model";
import type { FinanceStore } from "@/lib/finance/store";
import { columnLetter, TABS } from "@/lib/sheet-schema";
import { SHEETS, google } from "@/lib/server/sheets";

type Cell = string | number | boolean | undefined;

const LAST = {
  Transactions: columnLetter(TABS.Transactions.length),
  Rules: columnLetter(TABS.Rules.length),
  Memory: columnLetter(TABS.Memory.length),
};

/** The user's Google Sheet as a FinanceStore: reads in one call, writes only adds and updates. */
export class SheetStore implements FinanceStore {
  constructor(
    private accessToken: string,
    private spreadsheetId: string,
  ) {}

  async load(): Promise<Snapshot> {
    const ranges = [
      `'Transactions'!A2:${LAST.Transactions}`,
      `'Rules'!A2:${LAST.Rules}`,
      `'Memory'!A2:${LAST.Memory}`,
    ];
    const params = new URLSearchParams({ valueRenderOption: "UNFORMATTED_VALUE", dateTimeRenderOption: "SERIAL_NUMBER" });
    for (const r of ranges) params.append("ranges", r);
    const res = await google<{ valueRanges: { values?: Cell[][] }[] }>(
      this.accessToken,
      `${SHEETS}/${this.spreadsheetId}/values:batchGet?${params}`,
    );
    const [tx, rules, memory] = res.valueRanges.map((v) => v.values ?? []);
    return {
      transactions: rowsOf(tx).map(([cells, row]) => toTransaction(cells, row)).filter((t) => t.id),
      rules: rowsOf(rules).map(([cells, row]) => toRule(cells, row)).filter((r) => r.pattern),
      memory: rowsOf(memory).map(([cells, row]) => toMemory(cells, row)).filter((m) => m.key),
    };
  }

  async commit(ops: WriteOp[]): Promise<void> {
    const updates: { range: string; values: Cell[][] }[] = [];
    const adds: Record<"Transactions" | "Rules" | "Memory", Cell[][]> = { Transactions: [], Rules: [], Memory: [] };

    for (const op of ops) {
      switch (op.kind) {
        case "add-transaction":
          adds.Transactions.push(transactionCells(op.tx));
          break;
        case "update-transaction":
          if (!op.tx.row) throw new Error(`transaction ${op.tx.id} has no row`);
          updates.push({ range: `'Transactions'!A${op.tx.row}:${LAST.Transactions}${op.tx.row}`, values: [transactionCells(op.tx)] });
          break;
        case "add-rule":
          adds.Rules.push(ruleCells(op.rule));
          break;
        case "update-rule":
          if (!op.rule.row) throw new Error(`rule ${op.rule.pattern} has no row`);
          updates.push({ range: `'Rules'!A${op.rule.row}:${LAST.Rules}${op.rule.row}`, values: [ruleCells(op.rule)] });
          break;
        case "add-memory":
          adds.Memory.push(memoryCells(op.entry));
          break;
        case "update-memory":
          if (!op.entry.row) throw new Error(`memory ${op.entry.key} has no row`);
          updates.push({ range: `'Memory'!A${op.entry.row}:${LAST.Memory}${op.entry.row}`, values: [memoryCells(op.entry)] });
          break;
      }
    }

    const base = `${SHEETS}/${this.spreadsheetId}`;
    const calls: Promise<unknown>[] = [];
    if (updates.length) {
      calls.push(
        google(this.accessToken, `${base}/values:batchUpdate`, {
          method: "POST",
          body: JSON.stringify({ valueInputOption: "USER_ENTERED", data: updates }),
        }),
      );
    }
    for (const [tab, rows] of Object.entries(adds)) {
      if (!rows.length) continue;
      const range = encodeURIComponent(`'${tab}'!A1`);
      calls.push(
        google(
          this.accessToken,
          `${base}/values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
          { method: "POST", body: JSON.stringify({ values: rows }) },
        ),
      );
    }
    await Promise.all(calls);
  }
}

// --- rows → objects (lenient: people may edit the sheet by hand) -------------

function rowsOf(values: Cell[][]): [Cell[], number][] {
  return values
    .map((cells, i): [Cell[], number] => [cells, i + 2])
    .filter(([cells]) => cells.some((c) => c !== "" && c !== undefined));
}

const text = (c: Cell) => (c === undefined || c === null ? "" : String(c).trim());

function dateOf(c: Cell): string {
  if (typeof c === "number") return fromSheetSerial(c);
  const s = text(c);
  if (isIsoDate(s)) return s;
  const dmy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); // en_GB display format
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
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
    row,
  };
}

function toMemory(c: Cell[], row: number): MemoryEntry {
  return { key: text(c[0]), value: text(c[1]), updatedAt: dateTimeOf(c[2]), row };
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
  ];
}

function ruleCells(r: Rule): Cell[] {
  return [asText(r.pattern), r.match, asText(r.category), asText(r.merchant), r.type, r.createdAt, asText(r.note)];
}

function memoryCells(m: MemoryEntry): Cell[] {
  return [asText(m.key), asText(m.value), m.updatedAt];
}
