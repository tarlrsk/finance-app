// What the phone does when the connection drops during a reply. The server may well have finished: a
// statement that is in the sheet must not look like a failed one (2026-12-26: it did, and was sent twice).
import type { ImportStatus, PhoneError } from "@/lib/chat-protocol";

/** Waits before each look at the sheet, in ms: the server may still be reading or saving. */
const LOOKS = [1_000, 4_000, 7_000, 10_000, 15_000];

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done);
  });

/**
 * How many lines of the statement the sheet got from the reply that began at `since`; null when none were
 * found, the sheet couldn't be asked, or the user tapped Stop.
 */
export async function linesSaved(
  fileHash: string,
  since: string,
  signal: AbortSignal,
  wait = pause,
): Promise<number | null> {
  for (const ms of LOOKS) {
    if (signal.aborted) return null;
    await wait(ms, signal);
    if (signal.aborted) return null;
    try {
      const res = await fetch("/api/import-status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileHash, since }),
        signal,
      });
      if (res.status === 401 || res.status === 403) return null;
      if (!res.ok) continue;
      const { lines } = (await res.json()) as ImportStatus;
      if (lines !== null) return lines;
    } catch {
      // Still no connection: look again.
    }
  }
  return null;
}

/** The reply shown for a statement (or a part of it) that was saved although its reply never arrived. */
export function savedAnywayText(
  lines: number,
  part?: { index: number; count: number },
): string {
  const what = part ? `Part ${part.index} of ${part.count}` : "The statement";
  const last = !part || part.index === part.count;
  return (
    `The connection dropped, but ${what[0].toLowerCase()}${what.slice(1)} is saved in your sheet: ${lines} line${lines === 1 ? "" : "s"} read. Nothing needs to be sent again.` +
    (last
      ? " If anything is unclear it is in To review: ask me to go through it."
      : "")
  );
}

/** Tells the server to stop writing this reply (closing the connection doesn't). Offline: nothing to do. */
export function stopReply(replyId: string): void {
  void fetch("/api/chat/stop", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ replyId }),
    keepalive: true, // also when the app is closed right after
  }).catch(() => {});
}

/** Tells the server log about an error only the phone saw. Never gets in the way: a failure is ignored. */
export function reportError(error: PhoneError): void {
  void fetch("/api/phone-error", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...error, message: error.message.slice(0, 200) }),
    keepalive: true,
  }).catch(() => {});
}
