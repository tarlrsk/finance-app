// Typos in names ("Starbuck", "กีตา", "Ize" for "Ice"): code finds the close spellings of names the user
// already uses (people, merchants, rules), in the same script; the AI matches across scripts ("Guitar" =
// "กีต้าร์") and decides: one clear match → use it and say so; several, or none → ask.
import type { Snapshot } from "@/lib/finance/model";
import { normalizeName } from "@/lib/finance/people";

/** Name without title, case, spaces, dots, dashes or Thai tone marks: what typos most often change. */
export function foldName(s: string): string {
  return normalizeName(s)
    .normalize("NFC")
    .replace(/[\u0E47-\u0E4C'’\-_]/g, "");
}

const isThai = (s: string) => /[\u0E00-\u0E7F]/.test(s);

export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  const A = [...a];
  const B = [...b];
  let prev = Array.from({ length: B.length + 1 }, (_, j) => j);
  for (let i = 1; i <= A.length; i++) {
    const cur = [i];
    for (let j = 1; j <= B.length; j++)
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (A[i - 1] === B[j - 1] ? 0 : 1),
      );
    prev = cur;
  }
  return prev[B.length];
}

/** How many letters may differ for a name of this length. */
const allowed = (len: number) =>
  len <= 2 ? 0 : len <= 5 ? 1 : len <= 10 ? 2 : 3;

export type KnownName = {
  name: string;
  uses: number;
  kind: "person" | "merchant";
};

/** Names the user already uses: people (and their printed names), merchants in the sheet, rule merchants. */
export function knownNames(data: Snapshot): KnownName[] {
  const by = new Map<string, KnownName>();
  const add = (name: string, kind: KnownName["kind"], uses = 1) => {
    const k = foldName(name);
    if (!k) return;
    const found = by.get(k);
    if (found) found.uses += uses;
    else by.set(k, { name: name.trim(), uses, kind });
  };
  for (const p of data.people ?? []) {
    add(p.name, "person", 2);
    for (const a of p.aliases) add(a, "person", 1);
  }
  for (const t of data.transactions)
    if (t.status === "active" && t.merchant) add(t.merchant, "merchant");
  for (const r of data.rules)
    if (!r.off && r.merchant) add(r.merchant, "merchant");
  return [...by.values()];
}

/** Known names spelled like this one but not the same (closest, most used first). [] when it is known as is. */
export function similarNames(name: string, known: KnownName[]): KnownName[] {
  const f = foldName(name);
  if (f.length < 3) return [];
  if (known.some((k) => foldName(k.name) === f)) return [];
  return known
    .filter((k) => isThai(k.name) === isThai(name))
    .map((k) => ({ k, d: editDistance(f, foldName(k.name)) }))
    .filter(
      ({ k, d }) =>
        d > 0 &&
        d <= Math.min(allowed(f.length), allowed(foldName(k.name).length)),
    )
    .sort((a, b) => a.d - b.d || b.k.uses - a.k.uses)
    .slice(0, 3)
    .map(({ k }) => k);
}

/** The names used most in the last months, for the AI's context (it matches nicknames and other scripts). */
export function frequentMerchants(
  data: Snapshot,
  since: string,
  max = 40,
): { name: string; uses: number }[] {
  const by = new Map<string, { name: string; uses: number }>();
  for (const t of data.transactions) {
    if (t.status !== "active" || !t.merchant || t.date < since) continue;
    const k = foldName(t.merchant);
    const found = by.get(k);
    if (found) found.uses++;
    else by.set(k, { name: t.merchant, uses: 1 });
  }
  return [...by.values()].sort((a, b) => b.uses - a.uses).slice(0, max);
}
