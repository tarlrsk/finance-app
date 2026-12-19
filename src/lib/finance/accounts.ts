// The user's accounts (Accounts tab): one exact name per bank account, card or wallet, so notes,
// slips and statements all land on the same name ("KBank", never also "Kasikorn" or "KBANK 1111").
import type { ImportRecord } from "@/lib/finance/model";

export const ACCOUNT_TYPES = ["bank", "card", "wallet", "cash", "other"] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export type AccountRow = {
  name: string;
  type: AccountType;
  last4: string; // '' when unknown
  statementDay: number; // day the card/bank statement closes, 0 when unknown
  note: string;
  row?: number;
};

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

export class Accounts {
  constructor(readonly rows: AccountRow[]) {}

  get names(): string[] {
    return this.rows.map((r) => r.name);
  }

  /**
   * The account a name refers to: the exact name (case and spaces ignored), or the one account whose
   * last 4 digits appear in it ("KTC 1111", "xxxx-1111"). Undefined when unknown or ambiguous.
   */
  find(name: string): AccountRow | undefined {
    const n = norm(name);
    const exact = this.rows.find((r) => norm(r.name) === n);
    if (exact) return exact;
    const digits: string[] = name.match(/\d{4}/g) ?? [];
    const byLast4 = this.rows.filter((r) => r.last4 && digits.includes(r.last4));
    return byLast4.length === 1 ? byLast4[0] : undefined;
  }

  /** Lines for the AI's context: name, type, last 4, statement day, and statements imported so far. */
  describe(imports: ImportRecord[]): string {
    return this.rows
      .map((r) => {
        const months = imports.filter((i) => norm(i.account) === norm(r.name)).map((i) => i.month).sort();
        const bits = [
          r.type,
          r.last4 ? `last 4: ${r.last4}` : "",
          r.statementDay ? `statement closes on day ${r.statementDay}` : "",
          months.length ? `statements imported up to ${months[months.length - 1]}` : "",
          r.note,
        ].filter(Boolean);
        return `- ${r.name} (${bits.join(", ")})`;
      })
      .join("\n");
  }
}

/** A first guess at the type of an account that was only ever used by name. */
export function guessType(name: string): AccountType {
  const n = norm(name);
  if (/cash|เงินสด/.test(n)) return "cash";
  if (/card|บัตร|credit|visa|master|ktc|uob|citi|amex|jcb/.test(n)) return "card";
  if (/truemoney|wallet|rabbit|shopee ?pay|line ?pay|paypal|grab ?pay|วอลเล็ท/.test(n)) return "wallet";
  if (/bank|ธนาคาร|kbank|kasikorn|กสิกร|scb|ไทยพาณิชย์|ktb|กรุงไทย|bbl|bangkok bank|กรุงเทพ|krungsri|กรุงศรี|ttb|gsb|ออมสิน|kkp|cimb|lh/.test(n)) return "bank";
  return "other";
}
