// What one tap on Send becomes: one request, or several sent one after another (each statement on its own, a
// long one in parts). A step that is stopped or fails holds the rest; Retry sends it again, then the rest.
import { MAX_BODY_BYTES, type Attachments } from "@/lib/chat-protocol";
import type { SentFile } from "@/lib/client/chat-store";
import { splitStatement } from "@/lib/statement-parts";

type Image = NonNullable<Attachments["images"]>[number];
type Statement = NonNullable<Attachments["statement"]>;

export type ToSend = {
  images: Image[];
  photos: SentFile[]; // the same photos, as the chat shows them
  statements: { statement: Statement; file: SentFile }[];
};
export type SendStep = {
  text: string;
  attachments: Attachments;
  files: SentFile[];
  part?: { index: number; count: number };
};

/** Room kept in a request for everything that isn't a picture (chat history, summary, statement text). */
const OTHER_BYTES = 600_000;

/**
 * Whether the pictures fit in one request: the photos go with the first statement, which may itself be sent as
 * pictures of its pages. Asked before sending, while a photo can still be removed.
 */
export function picturesFit(
  images: Image[],
  statements: (Statement | undefined)[],
): boolean {
  const size = (list: Image[] = []) =>
    list.reduce((sum, i) => sum + i.data.length, 0);
  const first = statements.find(Boolean);
  return size(images) + size(first?.pageImages) <= MAX_BODY_BYTES - OTHER_BYTES;
}

/** The typed note and the photos go with the first step only, so nothing in them is recorded twice. */
export function stepsFor(text: string, send: ToSend): SendStep[] {
  const { images, photos, statements } = send;
  const withPhotos = images.length ? { images } : {};
  if (!statements.length)
    return [{ text, attachments: withPhotos, files: photos }];

  const many = statements.length > 1;
  return statements.flatMap(({ statement, file }, s) => {
    const parts = splitStatement(statement);
    const count = parts.length;
    const which = [
      many ? `${s + 1} of ${statements.length}` : "",
      count > 1 ? `${count} parts` : "",
    ].filter(Boolean);
    const title = `Import this statement${which.length ? ` (${which.join(", ")})` : ""}`;
    return parts.map((part, i): SendStep => {
      const first = s === 0 && i === 0;
      return {
        text:
          i > 0
            ? `Statement part ${i + 1} of ${count}` // this exact text folds it away in the history
            : (first && text.trim()) || title,
        attachments: { ...(first ? withPhotos : {}), statement: part },
        files: [
          ...(first ? photos : []),
          count > 1
            ? { ...file, name: `${file.name} (part ${i + 1} of ${count})` }
            : file,
        ],
        ...(count > 1 ? { part: { index: i + 1, count } } : {}),
      };
    });
  });
}

/** After step `at` was stopped or failed: the other statements still waiting ("" = none). */
export function notSentText(steps: SendStep[], at: number): string {
  const current = steps[at].attachments.statement?.fileHash;
  const names = new Map<string, string>();
  for (const { attachments } of steps.slice(at + 1)) {
    const st = attachments.statement;
    if (st && st.fileHash !== current) names.set(st.fileHash, st.fileName);
  }
  return names.size ? `Not sent yet: ${[...names.values()].join(", ")}.` : "";
}
