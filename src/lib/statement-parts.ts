// A long statement is sent in parts, one request each: writing out hundreds of lines in one reply takes longer
// than a request may run (Vercel cuts it after about 5 minutes). Shared by the phone (splits) and tests.
import type { Attachments } from "@/lib/chat-protocol";

type Statement = NonNullable<Attachments["statement"]>;

/** About 100-120 statement lines. The AI answers each line with a short row (statement-rows.ts), so a part
 *  takes it a minute or two; it was 6000 when the AI wrote every line out in full. */
export const PART_CHARS = 12000;
/** Lines from the top of the first page (bank, account number, period) repeated in every later part. */
const HEADER_LINES = 8;
/** A transaction line starts with its date ("03/11/26", "03-11-2026", "3 พ.ย. 69", "03 Nov 26"): the header ends there. */
const STARTS_WITH_DATE = /^\s*(\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{1,2}\s*[A-Za-z\u0E00-\u0E7F.]{2,6}\s*\d{2,4})\b/;

/**
 * Splits a statement's text into parts at page breaks (a very long page is split between lines). Every part
 * after the first starts with the statement's header, so the account can be read from it. A statement that
 * fits, or one sent as page pictures, stays whole (no part number).
 */
export function splitStatement(st: Statement, maxChars = PART_CHARS): Statement[] {
  const text = st.text.trim();
  if (!text || st.pageImages?.length || text.length <= maxChars) return [st];

  const pages = text.split(/\n(?=--- page \d+ ---)/);
  const chunks: string[] = [];
  let current = "";
  const flush = () => {
    if (current.trim()) chunks.push(current.trim());
    current = "";
  };
  for (const page of pages) {
    if (current && current.length + page.length + 1 > maxChars) flush();
    if (page.length <= maxChars) {
      current += (current ? "\n" : "") + page;
      continue;
    }
    for (const line of page.split("\n")) {
      if (current && current.length + line.length + 1 > maxChars) flush();
      current += (current ? "\n" : "") + line;
    }
  }
  flush();
  if (chunks.length < 2) return [st];

  const top = text.split("\n").filter((l) => l.trim() && !/^--- page \d+ ---$/.test(l.trim()));
  const firstLine = top.findIndex((l) => STARTS_WITH_DATE.test(l));
  const header = top.slice(0, Math.min(HEADER_LINES, firstLine === -1 ? HEADER_LINES : firstLine)).join("\n");
  return chunks.map((chunk, i) => ({
    ...st,
    text: i === 0 ? chunk : `[Statement header, repeated from page 1]\n${header}\n[Lines of this part]\n${chunk}`,
    part: { index: i + 1, count: chunks.length },
  }));
}
