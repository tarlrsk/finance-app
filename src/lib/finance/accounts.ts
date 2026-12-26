// The user's accounts (Accounts tab): one exact name per bank account, card or wallet, so notes,
// slips and statements all land on the same name ("KBank", never also "Kasikorn" or "KBANK 1111").
import type { ImportRecord } from "@/lib/finance/model";

export const ACCOUNT_TYPES = [
  "bank",
  "card",
  "wallet",
  "cash",
  "other",
] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export type AccountRow = {
  name: string;
  type: AccountType;
  last4: string; // '' when unknown
  statementDay: number; // day the card/bank statement closes, 0 when unknown (31 = last day of the month)
  dueDay?: number; // day a card's bill is to be paid, 0 or missing when unknown (31 = last day)
  note: string;
  closed?: boolean; // closed by the user: kept for old entries and statements, not used for new ones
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
    const byLast4 = this.rows.filter(
      (r) => r.last4 && digits.includes(r.last4),
    );
    const openByLast4 = byLast4.filter((r) => !r.closed);
    if (openByLast4.length === 1) return openByLast4[0];
    if (byLast4.length === 1) return byLast4[0];
    if (digits.length) return undefined;
    const same = this.sameInstitution(name);
    return same.length === 1 ? same[0] : undefined;
  }

  /**
   * Accounts at the same bank or wallet ("กสิกร", "Kasikorn" and "KBank" are one bank), and of the same
   * kind: a name with "card"/"บัตร" only matches cards, so "บัตรกสิกร" is not the KBank savings account.
   * Closed accounts are left out: a new account at the same bank may replace one.
   */
  sameInstitution(name: string): AccountRow[] {
    const family = familyOf(name);
    if (!family) return [];
    const card = isCardName(name);
    return this.rows.filter(
      (r) =>
        !r.closed &&
        familyOf(r.name) === family &&
        (!card || r.type === "card" || isCardName(r.name)),
    );
  }

  /** Lines for the AI's context: name, type, last 4, statement day, and statements imported so far. */
  describe(imports: ImportRecord[]): string {
    return this.rows
      .map((r) => {
        const months = imports
          .filter((i) => norm(i.account) === norm(r.name))
          .map((i) => i.month)
          .sort();
        const bits = [
          r.type,
          r.last4 ? `last 4: ${r.last4}` : "",
          r.statementDay ? `statement closes on day ${r.statementDay}` : "",
          r.dueDay ? `bill due on day ${r.dueDay}` : "",
          months.length
            ? `statements imported up to ${months[months.length - 1]}`
            : "",
          r.note,
          r.closed ? "CLOSED: not for new entries" : "",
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
  if (/card|บัตร|credit|visa|master|ktc|uob|citi|amex|jcb/.test(n))
    return "card";
  if (
    /truemoney|wallet|rabbit|shopee ?pay|line ?pay|paypal|grab ?pay|วอลเล็ท/.test(
      n,
    )
  )
    return "wallet";
  if (
    /bank|ธนาคาร|kbank|kasikorn|กสิกร|scb|ไทยพาณิชย์|ktb|กรุงไทย|bbl|bangkok bank|กรุงเทพ|krungsri|กรุงศรี|ttb|gsb|ออมสิน|kkp|cimb|lh/.test(
      n,
    )
  )
    return "bank";
  return "other";
}

/** Thai banks, cards and wallets by their usual names, in English and Thai. */
const FAMILIES: [string, RegExp][] = [
  ["kbank", /k-?bank|kasikorn|กสิกร/],
  ["scb", /\bscb\b|siam commercial|ไทยพาณิชย์/],
  ["ktb", /\bktb\b|krung ?thai|กรุงไทย/],
  ["bbl", /\bbbl\b|bangkok bank|bualuang|ธนาคารกรุงเทพ|บัวหลวง|^กรุงเทพ/],
  ["bay", /krungsri|\bbay\b|กรุงศรี/],
  ["ttb", /\bttb\b|\btmb\b|thanachart|ทีทีบี|ทหารไทย|ธนชาต/],
  ["gsb", /\bgsb\b|government savings|ออมสิน/],
  ["kkp", /\bkkp\b|kiatnakin|เกียรตินาคิน/],
  ["cimb", /\bcimb\b|ซีไอเอ็มบี/],
  ["uob", /\buob\b|ยูโอบี/],
  ["ktc", /\bktc\b|เคทีซี/],
  ["citi", /\bciti/],
  ["truemoney", /true ?money|ทรู ?มันนี่|\btmn\b/],
  ["shopeepay", /shopee ?pay|ช้อปปี้ ?เพย์/],
  ["rabbit", /rabbit|แรบบิท/],
  ["cash", /\bcash\b|เงินสด/],
];

function familyOf(name: string): string | undefined {
  const n = norm(name);
  return FAMILIES.find(([, re]) => re.test(n))?.[0];
}

const isCardName = (name: string) => /card|บัตร|credit|เครดิต/.test(norm(name));

const NUMBER_LABEL =
  /(เลขที่บัญชี(?:เงินฝาก)?|บัญชีเลขที่|หมายเลขบัญชี|หมายเลขบัตร(?:เครดิต)?|เลขที่บัตร|account\s*(?:no\.?|number)?|a\/c\s*(?:no\.?)?|card\s*(?:no\.?|number)?)\s*[:.]?\s*([0-9xX*•](?:[0-9xX*•\- ]{2,26})[0-9xX*•])/i;

/**
 * The account or card number printed in a statement's header ("เลขที่บัญชีเงินฝาก 123-4-56789-0",
 * "Account xxx-x-x1234-x", "Card No. 5555-XXXX-XXXX-1234"): its digits and its last 4 (the shown digits
 * when it is masked). Undefined when the header shows none. Only the first lines are read, so a
 * transfer's account later on the page isn't taken for it.
 */
export function statementAccount(
  text: string,
): { digits: string; last4: string } | undefined {
  for (const line of text.split("\n").slice(0, 40)) {
    const m = line.match(NUMBER_LABEL);
    if (!m) continue;
    const digits = m[2].replace(/\D/g, "");
    if (digits.length < 4) continue;
    const masked = /[xX*•]/.test(m[2]);
    const shown = masked ? (m[2].match(/\d{4,}/g) ?? []).pop() : undefined;
    return { digits, last4: (shown ?? digits).slice(-4) };
  }
  return undefined;
}

/** Whether an account's last 4 digits are in a printed number (masked numbers show other digits). */
export const numberMatches = (row: AccountRow, digits: string) =>
  !!row.last4 && digits.includes(row.last4);
