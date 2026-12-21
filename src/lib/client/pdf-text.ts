// Turns the positioned text pieces of a PDF page back into lines, keeping table columns apart.
// Pure (no PDF library) so it can be tested.

export type TextPiece = {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

/**
 * Groups pieces into lines (top to bottom) and lays each line out left to right, padding with spaces
 * so table columns line up under their headers (which amount is a withdrawal and which a deposit).
 */
export function linesFromPieces(pieces: TextPiece[]): string[] {
  const visible = pieces.filter((p) => p.str.trim() !== "");
  if (!visible.length) return [];
  const sorted = [...visible].sort((a, b) => b.y - a.y || a.x - b.x);
  const left = Math.min(...visible.map((p) => p.x));
  const charWidth =
    median(
      visible.map((p) => p.width / [...p.str].length).filter((w) => w > 0),
    ) || 5;

  const rows: TextPiece[][] = [];
  for (const p of sorted) {
    const row = rows[rows.length - 1];
    // Same line when the baselines are within ~40% of the text height (Thai vowel marks sit higher).
    const tolerance = Math.max(2, (p.height || 10) * 0.4);
    if (row && Math.abs(row[0].y - p.y) <= tolerance) row.push(p);
    else rows.push([p]);
  }

  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    let line = "";
    let end = -Infinity;
    for (const p of row) {
      if (line) {
        const gap = p.x - end;
        const column = Math.round((p.x - left) / charWidth);
        const pad =
          gap > charWidth * 1.5
            ? Math.max(2, column - line.length)
            : gap > charWidth * 0.3
              ? 1
              : 0;
        line += " ".repeat(pad);
      } else {
        line = " ".repeat(Math.max(0, Math.round((p.x - left) / charWidth)));
      }
      line += p.str;
      end = Math.max(end, p.x + p.width);
    }
    return line.replace(/\s+$/, "");
  });
}

function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/**
 * Whether text from a PDF is usable. Some PDFs use fonts without a text map: the text comes out as
 * boxes or symbols. Then the phone sends pictures of the pages instead.
 */
export function textLooksReadable(text: string): boolean {
  const chars = [...text.replace(/\s/g, "")];
  if (chars.length < 40) return false;
  const digits = chars.filter((c) => /\d/.test(c)).length;
  const broken = chars.filter((c) =>
    /[\uFFFD\uE000-\uF8FF\u0000-\u001F]/.test(c),
  ).length;
  const letters = chars.filter((c) => /[A-Za-z\u0E00-\u0E7F]/.test(c)).length;
  return digits >= 10 && letters >= 10 && broken / chars.length < 0.02;
}
