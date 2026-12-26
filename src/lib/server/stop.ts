import "server-only";
import type { Kv } from "@/lib/credit-store";

// The Stop button. Closing the connection isn't enough: Vercel doesn't tell the server, and a dropped
// connection must NOT stop a reply (a statement still gets saved, see import-status). So the phone says
// "stop" in a request of its own. It may land on another server than the one writing the reply, so it is
// left in Upstash for a while, where the running reply looks every moment:
//
//   fc:stop:<person id>:<reply id>   int   deletes itself; the ids say nothing about who or what
const KEEP_SECONDS = 15 * 60;
const LOOK_EVERY_MS = 1500;

/** Whose reply: the store and the person's id in it (both null in local development). */
export type StopOwner = { kv: Kv | null; person: string | null };

// Replies running on this very server, stopped without the detour. On globalThis: each route may get its own
// copy of this module.
const g = globalThis as { __runningReplies?: Map<string, AbortController> };
const running = (g.__runningReplies ??= new Map());

const keyOf = (o: StopOwner, replyId: string) =>
  `fc:stop:${o.person ?? "local"}:${replyId}`;

/** Stops a person's own reply, wherever it is being written. */
export async function requestStop(
  owner: StopOwner,
  replyId: string,
): Promise<void> {
  const key = keyOf(owner, replyId);
  const here = running.get(key);
  if (here) return here.abort();
  if (!owner.kv) return;
  await owner.kv.incrby(key, 1);
  await owner.kv.expire(key, KEEP_SECONDS);
}

/** A signal that fires when the person taps Stop on this reply. Call `end` when the reply is finished. */
export function watchStop(
  owner: StopOwner,
  replyId: string | undefined,
  every = LOOK_EVERY_MS,
): { signal: AbortSignal; end: () => void } {
  const controller = new AbortController();
  if (!replyId) return { signal: controller.signal, end: () => {} }; // an app from before this existed
  const key = keyOf(owner, replyId);
  running.set(key, controller);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let ended = false;
  const look = async () => {
    try {
      if (await owner.kv!.get(key)) controller.abort();
    } catch {
      // Upstash can't be reached for a moment: look again.
    }
    if (!ended && !controller.signal.aborted) timer = setTimeout(look, every);
  };
  if (owner.kv) timer = setTimeout(look, every);
  return {
    signal: controller.signal,
    end: () => {
      ended = true;
      clearTimeout(timer);
      running.delete(key);
    },
  };
}
