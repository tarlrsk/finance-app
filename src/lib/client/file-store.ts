// Copies of sent photos and statement PDFs, so the chat can show and open them. Kept only on this phone
// (IndexedDB: localStorage is too small), per signed-in account. A PDF is kept as it came: one with a
// password stays locked, and the password is never kept.

export const MAX_KEPT_FILES = 200;
export const MAX_KEPT_BYTES = 150_000_000;
const DAY = 24 * 60 * 60 * 1000;

export type KeptFile = {
  thumb?: Blob; // small picture for the chat (a PDF's first page)
  full: Blob; // the photo as it was sent, or the original PDF
};
export type KeptInfo = {
  id: string;
  email: string;
  at: number;
  size: number;
};

/**
 * Which copies to drop: ones whose message is gone from the chat (after a day, as another tab may still be
 * saving its message), then the oldest ones over the limits.
 */
export function filesToDrop(
  files: KeptInfo[],
  usedIds: Set<string>,
  now: number,
  maxFiles = MAX_KEPT_FILES,
  maxBytes = MAX_KEPT_BYTES,
): string[] {
  const drop: string[] = [];
  let count = 0;
  let bytes = 0;
  let full = false;
  for (const f of [...files].sort((a, b) => b.at - a.at)) {
    if (!usedIds.has(f.id) && now - f.at > DAY) {
      drop.push(f.id);
      continue;
    }
    count++;
    bytes += f.size;
    // Once one doesn't fit, everything older goes too: no gaps in the middle of the chat.
    full ||= count > maxFiles || bytes > maxBytes;
    if (full) drop.push(f.id);
  }
  return drop;
}

// Two stores, so tidying up reads only the small info rows, not the files.
const INFO = "info";
const FILES = "files";
let dbPromise: Promise<IDBDatabase> | undefined;

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("finance-chat-files", 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(INFO, { keyPath: "id" });
      req.result.createObjectStore(FILES);
    };
    req.onsuccess = () => {
      // The phone can close it while the app is in the background: open it again next time.
      req.result.onclose = () => (dbPromise = undefined);
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  }).catch((err) => {
    dbPromise = undefined;
    throw err;
  });
  return dbPromise;
}

const result = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

/** Runs `work` on both stores; done when it is safely written. */
async function write(work: (info: IDBObjectStore, files: IDBObjectStore) => void) {
  const tx = (await openDb()).transaction([INFO, FILES], "readwrite");
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
  work(tx.objectStore(INFO), tx.objectStore(FILES));
  await done;
}

async function infoOf(email: string): Promise<KeptInfo[]> {
  const tx = (await openDb()).transaction(INFO);
  const all = await result<KeptInfo[]>(tx.objectStore(INFO).getAll());
  return all.filter((f) => f.email === email.toLowerCase());
}

const remove = (ids: string[]) =>
  write((info, files) => {
    for (const id of ids) {
      info.delete(id);
      files.delete(id);
    }
  });

// Copies being written right now: the message shows at once, and its picture waits for this.
const writing = new Map<string, Promise<void>>();

/** Keeps a copy. Never throws: with storage full or blocked, the chat shows only the file's name. */
export function keepFile(
  email: string,
  id: string,
  make: () => KeptFile | Promise<KeptFile>,
): Promise<void> {
  const job = (async () => {
    try {
      const file = await make();
      const info: KeptInfo = {
        id,
        email: email.toLowerCase(),
        at: Date.now(),
        size: file.full.size + (file.thumb?.size ?? 0),
      };
      await write((infos, files) => {
        infos.put(info);
        files.put(file, id);
      });
    } catch {
      // Not kept.
    } finally {
      writing.delete(id);
    }
  })();
  writing.set(id, job);
  return job;
}

export async function loadFile(id: string): Promise<KeptFile | null> {
  try {
    await writing.get(id);
    const tx = (await openDb()).transaction(FILES);
    const file = await result<KeptFile | undefined>(
      tx.objectStore(FILES).get(id),
    );
    return file ?? null;
  } catch {
    return null;
  }
}

/** Drops copies the chat no longer shows, and the oldest ones over the limits. */
export async function tidyFiles(email: string, usedIds: Set<string>) {
  try {
    const drop = filesToDrop(await infoOf(email), usedIds, Date.now());
    if (drop.length) await remove(drop);
  } catch {
    // Storage blocked: nothing is kept anyway.
  }
}

/** Deletes every copy of this account. Throws when it couldn't, so the person can be told. */
export async function clearFiles(email: string) {
  if (typeof indexedDB === "undefined") return;
  await Promise.all(writing.values());
  await remove((await infoOf(email)).map((f) => f.id));
}
