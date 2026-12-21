// A long statement is sent in parts, one request each: writing out hundreds of lines in one reply takes longer
// than a request may run (Vercel cuts it after about 5 minutes). Shared by the phone (splits) and tests.
import type { Attachments } from "@/lib/chat-protocol";

type Statement = NonNullable<Attachments["statement"]>;

/** About 100-120 statement lines, counted without the spaces that line up the columns (a wide PDF has more
 *  spaces than text: counting them made a 350-line KBank statement 11 parts). The AI answers each line with a
 *  short row (statement-rows.ts), so a part takes it under a minute. */
export const PART_CHARS = 12000;
/** And at most this many transaction lines (dated lines) per part. */
export const PART_ROWS = 120;
/** Size as the AI sees it: runs of spaces are cheap, the text and the number of transactions are not. */
const sizeOf = (s: string) => ({
  chars: s.replace(/\s+/g, " ").length,
  rows: s.split("\n").filter((l) => STARTS_WITH_DATE.test(l)).length,
});
/** Lines from the top of the first page (bank, account number, period) repeated in every later part. */
const HEADER_LINES = 8;
/** A transaction line starts with its date ("03/11/26", "03-11-2026", "3 พ.ย. 69", "03 Nov 26"): the header ends there. */
const STARTS_WITH_DATE =
  /^\s*(\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{1,2}\s*[A-Za-z\u0E00-\u0E7F.]{2,6}\s*\d{2,4})\b/;

/**
 * Splits a statement's text into parts at page breaks (a very long page is split between lines). Every part
 * after the first starts with the statement's header, so the account can be read from it. A statement that
 * fits, or one sent as page pictures, stays whole (no part number).
 */
export function splitStatement(
  st: Statement,
  maxChars = PART_CHARS,
): Statement[] {
  const text = st.text.trim();
  const fits = (s: { chars: number; rows: number }) =>
    s.chars <= maxChars && s.rows <= PART_ROWS;
  if (!text || st.pageImages?.length || fits(sizeOf(text))) return [st];

  const pages = text.split(/\n(?=--- page \d+ ---)/);
  const chunks: string[] = [];
  let current = "";
  let size = { chars: 0, rows: 0 };
  const flush = () => {
    if (current.trim()) chunks.push(current.trim());
    current = "";
    size = { chars: 0, rows: 0 };
  };
  const add = (piece: string, s: { chars: number; rows: number }) => {
    if (
      current &&
      !fits({ chars: size.chars + s.chars + 1, rows: size.rows + s.rows })
    )
      flush();
    current += (current ? "\n" : "") + piece;
    size = { chars: size.chars + s.chars + 1, rows: size.rows + s.rows };
  };
  for (const page of pages) {
    const s = sizeOf(page);
    if (fits(s)) add(page, s);
    else for (const line of page.split("\n")) add(line, sizeOf(line));
  }
  flush();
  if (chunks.length < 2) return [st];

  const top = text
    .split("\n")
    .filter((l) => l.trim() && !/^--- page \d+ ---$/.test(l.trim()));
  const firstLine = top.findIndex((l) => STARTS_WITH_DATE.test(l));
  const header = top
    .slice(
      0,
      Math.min(HEADER_LINES, firstLine === -1 ? HEADER_LINES : firstLine),
    )
    .join("\n");
  return chunks.map((chunk, i) => ({
    ...st,
    text:
      i === 0
        ? chunk
        : `[Statement header, repeated from page 1]\n${header}\n[Lines of this part]\n${chunk}`,
    part: { index: i + 1, count: chunks.length },
  }));
}
