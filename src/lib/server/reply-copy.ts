import "server-only";
import type { ChatEvent, ReplyCopy } from "@/lib/chat-protocol";
import type { Kv } from "@/lib/credit-store";

// The phone drops the connection when the user switches apps, but the server finishes the reply. A locked
// copy of it waits here until the phone is back, then the phone has it deleted (or it deletes itself):
//
//   fc:reply:<person id>:<reply id>   "running", or the locked events of the finished reply
//
// The one place where a reply (so maybe money data) is outside the user's sheet: see docs/decisions.md.
export const COPY_SECONDS = 15 * 60;
const RUNNING_SECONDS = 6 * 60; // a little over Vercel's limit: a reply cut off there isn't waited for forever
const RUNNING = "running";

export type CopyOwner = {
  kv: Kv | null; // null (local development): kept in this process
  person: string | null;
  lock: (text: string) => string;
  unlock: (locked: unknown) => string;
};

const g = globalThis as {
  __replyCopies?: Map<string, { value: string; until: number }>;
};
const local = (g.__replyCopies ??= new Map());

const keyOf = (o: CopyOwner, replyId: string) =>
  `fc:reply:${o.person ?? "local"}:${replyId}`;

async function put(kv: Kv | null, key: string, value: string, ex: number) {
  if (kv) await kv.set(key, value, { ex });
  else local.set(key, { value, until: Date.now() + ex * 1000 });
}
async function take(kv: Kv | null, key: string): Promise<unknown> {
  if (kv) return kv.get(key);
  const kept = local.get(key);
  return kept && kept.until > Date.now() ? kept.value : null;
}
async function remove(kv: Kv | null, key: string) {
  if (kv) await kv.del(key);
  else local.delete(key);
}

/** Only what the finished reply needs; text that came in pieces is joined. */
export function eventsToKeep(events: ChatEvent[]): ChatEvent[] {
  const out: ChatEvent[] = [];
  for (const e of events) {
    if (["started", "ping", "status", "progress"].includes(e.type)) continue;
    const last = out.at(-1);
    if ((e.type === "text" || e.type === "thinking") && last?.type === e.type)
      out[out.length - 1] = { type: e.type, text: last.text + e.text };
    else out.push(e);
  }
  return out;
}

/**
 * Notes that a reply is being written. `keep` leaves the finished one, `drop` forgets it. Neither ever
 * throws: without a copy, the reply itself still works.
 */
export async function startCopy(owner: CopyOwner, replyId: string | undefined) {
  const none = async () => {};
  if (!replyId) return { keep: none, drop: none };
  const key = keyOf(owner, replyId);
  const safely = async (job: () => Promise<void>) => {
    try {
      await job();
      return true;
    } catch (err) {
      console.error("reply copy failed", err instanceof Error ? err.name : "");
      return false;
    }
  };
  const drop = async () => void (await safely(() => remove(owner.kv, key)));
  await safely(() => put(owner.kv, key, RUNNING, RUNNING_SECONDS));
  return {
    drop,
    keep: async (events: ChatEvent[]) => {
      const kept = await safely(() =>
        put(
          owner.kv,
          key,
          owner.lock(JSON.stringify(eventsToKeep(events))),
          COPY_SECONDS,
        ),
      );
      if (!kept) await drop(); // else the phone would wait for a reply that isn't coming
    },
  };
}

/** A person's own reply, for the phone that missed it. */
export async function readCopy(
  owner: CopyOwner,
  replyId: string,
): Promise<ReplyCopy> {
  const value = await take(owner.kv, keyOf(owner, replyId));
  if (value === RUNNING) return { state: "running" };
  const text = value ? owner.unlock(value) : "";
  return text
    ? { state: "done", events: JSON.parse(text) as ChatEvent[] }
    : { state: "none" };
}

/** The phone has the reply: the copy goes. */
export const deleteCopy = (owner: CopyOwner, replyId: string) =>
  remove(owner.kv, keyOf(owner, replyId));
