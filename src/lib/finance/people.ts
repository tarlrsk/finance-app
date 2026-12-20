// The people the user sends money to or gets money from (People tab): the name they call each person
// ("Guitar", "ไอซ์"), the names banks print for them ("NATTHAPAT K", "นาย ธนกร ส"), and who they are.
// Code uses it to name the person on statement lines; the AI uses it for notes and slips.
import type { TxType } from "@/lib/finance/model";

export const PERSON_WHO = [
  "me",
  "partner",
  "family",
  "friend",
  "other",
] as const;
export type PersonWho = (typeof PERSON_WHO)[number];

export type Person = {
  name: string; // what the user calls them
  aliases: string[]; // names as printed on statements and slips
  who: PersonWho; // "me": the user's own name (money between their own accounts)
  category: string; // usual category for money sent to them, or ''
  subcategory: string;
  note: string;
  updatedAt: string;
  row?: number;
};

/** Titles banks print before names; dropped when comparing. */
const TITLES =
  /^(นางสาว|น\.ส\.|นาย|นาง|ด\.ช\.|ด\.ญ\.|คุณ|mrs?\.?|ms\.?|miss|khun)\s*/i;

/** Lowercase, no title, no dots, no spaces: "นาย ธนกร ส." and "ธนกร ส" compare equal. */
export function normalizeName(s: string): string {
  let n = s.trim().toLowerCase().replace(/\s+/g, " ");
  n = n.replace(TITLES, "");
  return n.replace(/[.\s]/g, "");
}

/** Shortest alias that may be looked for inside a longer statement description. */
const MIN_ALIAS = 4;

export class People {
  constructor(readonly rows: Person[]) {}

  /**
   * The person a name refers to: their name, or a statement name only they have. A statement name two people
   * share (different people the bank prints the same way) points to neither: the user is asked who it was.
   */
  find(name: string): Person | undefined {
    const n = normalizeName(name);
    if (!n) return undefined;
    const byName = this.rows.find((p) => normalizeName(p.name) === n);
    if (byName) return byName;
    const owners = this.printedAs(name);
    return owners.length === 1 ? owners[0] : undefined;
  }

  /** Everyone the bank prints with this name. */
  printedAs(name: string): Person[] {
    const n = normalizeName(name);
    return n
      ? this.rows.filter((p) => p.aliases.some((a) => normalizeName(a) === n))
      : [];
  }

  /**
   * The person on a statement line: the AI's merchant is their name or a statement name, or one of their
   * statement names appears in the description. Undefined when none, or more than one person fits.
   */
  onLine(description: string, merchant: string): Person | undefined {
    const byMerchant = merchant.trim() ? this.find(merchant) : undefined;
    if (byMerchant) return byMerchant;
    const text = normalizeName(description);
    const hits = this.rows.filter((p) =>
      p.aliases.some(
        (a) =>
          normalizeName(a).length >= MIN_ALIAS &&
          text.includes(normalizeName(a)),
      ),
    );
    return hits.length === 1 ? hits[0] : undefined;
  }

  /** Lines for the AI's context. */
  describe(): string {
    return this.rows
      .map((p) => {
        const bits = [
          p.who === "me" ? "the user themself" : p.who,
          p.aliases.length
            ? `on statements/slips: ${p.aliases
                .map((a) => {
                  const others = this.printedAs(a).filter((o) => o !== p);
                  return `"${a}"${others.length ? ` (also ${others.map((o) => o.name).join(", ")}: ask who)` : ""}`;
                })
                .join(", ")}`
            : "",
          p.category
            ? `money to them is usually ${p.category}${p.subcategory ? ` > ${p.subcategory}` : ""}`
            : "",
          p.note,
        ].filter(Boolean);
        return `- ${p.name} (${bits.join("; ")})`;
      })
      .join("\n");
  }
}

/** The question for a statement line to or from a person whose purpose isn't known. */
export function personQuestion(person: Person, type: TxType): string {
  return type === "expense"
    ? `Money to ${person.name}: what was it for?`
    : `Money from ${person.name}: what was it for?`;
}
