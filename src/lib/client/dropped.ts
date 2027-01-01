// What the phone does when the connection drops during a reply. The server may well have finished: a
// statement that is in the sheet must not look like a failed one (2026-12-26: it did, and was sent twice).
import type {
  ChatEvent,
  ImportStatus,
  PhoneError,
  ReplyCopy,
} from "@/lib/chat-protocol";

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

/** Resolves once the app is on screen again: in the background, iPhone lets nothing through. */
const onScreen = (signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (typeof document === "undefined" || !document.hidden || signal.aborted)
      return resolve();
    const look = () => {
      if (document.hidden && !signal.aborted) return;
      document.removeEventListener("visibilitychange", look);
      signal.removeEventListener("abort", look);
      resolve();
    };
    document.addEventListener("visibilitychange", look);
    signal.addEventListener("abort", look);
  });

/** What became of a reply whose connection dropped. */
export type Missed =
  | { state: "done"; events: ChatEvent[] }
  | { state: "none" } // the server doesn't have it: it never got there, or the copy is gone
  | { state: "unknown" }; // couldn't ask (offline, signed out, stopped)

/** Gets the reply the server finished without us; waits while it is still being written. */
export async function missedReply(
  replyId: string,
  signal: AbortSignal,
  wait = pause,
): Promise<Missed> {
  let noAnswer = 0;
  let none = 0;
  for (let look = 0; ; look++) {
    await onScreen(signal);
    // At once, then less and less often: a reply takes seconds, a statement minutes.
    if (look) await wait(Math.min(1000 + look * 500, 8000), signal);
    if (signal.aborted) return { state: "unknown" };
    try {
      const res = await fetch("/api/chat/reply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ replyId }),
        signal,
      });
      if (res.status === 401 || res.status === 403) return { state: "unknown" };
      if (!res.ok) throw new Error(String(res.status));
      const copy = (await res.json()) as ReplyCopy;
      noAnswer = 0;
      if (copy.state === "done") return copy;
      // Asked twice: the message itself may only just be arriving.
      if (copy.state === "none" && ++none >= 2) return copy;
    } catch {
      if (!document.hidden && ++noAnswer >= 6) return { state: "unknown" };
    }
  }
}

/** The phone has the whole reply: the server's copy can go. If this fails, it goes by itself in 15 minutes. */
export function replyReceived(replyId: string): void {
  void fetch("/api/chat/reply", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ replyId, received: true }),
    keepalive: true,
  }).catch(() => {});
}

/** The error shown when the reply couldn't be fetched. `began`: part of it had arrived, or it is long ago. */
export function missedText(state: "none" | "unknown", began: boolean): string {
  if (state === "unknown")
    return "The connection dropped. Retry looks for the finished reply first, so nothing is saved twice.";
  return began
    ? "The connection dropped and this reply is gone. It may still have been saved: check your sheet before sending it again."
    : "The connection dropped before your message got through. Try again.";
}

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
