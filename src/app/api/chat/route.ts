import Anthropic from "@anthropic-ai/sdk";
import { chatRequestSchema, type ChatEvent } from "@/lib/chat-protocol";
import { runChat } from "@/lib/finance/agent";
import { nowBangkok } from "@/lib/finance/dates";
import { calendarOf } from "@/lib/server/calendar";
import { creditStore, thisMonth } from "@/lib/server/credit";
import { SheetStore } from "@/lib/server/sheet-store";
import { startCopy } from "@/lib/server/reply-copy";
import { watchStop } from "@/lib/server/stop";
import {
  GoogleApiError,
  SheetMissingError,
  ensureSheet,
} from "@/lib/server/sheets";
import { AuthError, authErrorResponse, requireUser } from "@/lib/server/user";

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser(req);
  } catch (err) {
    if (err instanceof AuthError) return authErrorResponse(err);
    throw err;
  }

  const parsed = chatRequestSchema.safeParse(
    await req.json().catch(() => null),
  );
  if (!parsed.success) {
    return Response.json({ error: "Invalid request" }, { status: 400 });
  }
  if (!process.env.ANTHROPIC_API_KEY) {
    return Response.json(
      { error: "ANTHROPIC_API_KEY is not set on the server" },
      { status: 500 },
    );
  }

  // For when the user switches apps and the phone misses the end of the reply.
  const credits = creditStore();
  const copy = await startCopy(
    {
      kv: credits.kv ?? null,
      person: user.access.id ?? null,
      lock: (t) => credits.lock(t),
      unlock: (t) => credits.unlock(t),
    },
    parsed.data.replyId,
  );
  const failed = async (err: unknown) => {
    await copy.drop();
    return sheetError(err);
  };

  // The sheet id is normally in the sign-in cookie (set when the app opened); look it up if not.
  let spreadsheetId = user.spreadsheetId;
  try {
    spreadsheetId ??= (
      await ensureSheet(user.accessToken, undefined, { mayCreate: false })
    ).spreadsheetId;
  } catch (err) {
    return failed(err);
  }
  const store = new SheetStore(user.accessToken, spreadsheetId);
  // Read the sheet before streaming, so a Google problem becomes a clear error response.
  let snapshotStore;
  try {
    snapshotStore = await preload(store);
  } catch (err) {
    // 400 = a range Google can't read, usually a tab added by an app update while the app was open
    // (tabs are checked when the app opens). Add the missing tabs, then read once more.
    if (!(err instanceof GoogleApiError && err.status === 400))
      return failed(err);
    try {
      await ensureSheet(user.accessToken, spreadsheetId);
      snapshotStore = await preload(store);
    } catch (again) {
      return failed(again);
    }
  }

  const client = new Anthropic();
  const encoder = new TextEncoder();

  const began = Date.now();
  const kind = parsed.data.attachments?.statement
    ? "statement"
    : parsed.data.attachments?.images?.length
      ? "photo"
      : "chat";
  let open = true; // the phone is still listening
  let finished = false;
  // Logged, so a failure on the phone can be explained later. (The Stop button closes the connection too.)
  const phoneLeft = () => {
    if (!open || finished) return;
    open = false;
    console.error(
      `phone disconnected or stopped: ${kind}, after ${Math.round((Date.now() - began) / 1000)} s`,
    );
  };
  req.signal.addEventListener("abort", phoneLeft);

  // Only the Stop button ends the AI's work. A connection that just drops doesn't: what was asked still gets
  // saved (so req.signal isn't passed on).
  const stop = watchStop(
    { kv: creditStore().kv ?? null, person: user.access.id ?? null },
    parsed.data.replyId,
  );
  stop.signal.addEventListener("abort", () =>
    console.log(
      `stopped by the user: ${kind}, after ${Math.round((Date.now() - began) / 1000)} s`,
    ),
  );

  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const events: ChatEvent[] = [];
      const send = (e: ChatEvent) => {
        events.push(e);
        // Every error the user is shown is in the log too (fixed texts, nothing of theirs).
        if (e.type === "error" || e.type === "save_failed")
          console.error(`shown on the phone: ${kind}: ${e.message}`);
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
        } catch {
          phoneLeft(); // keep going so the sheet still gets written
        }
      };
      // iPhone gives up on a connection that sends nothing for about a minute (e.g. while the AI writes a
      // long tool call): say something every 15 seconds.
      const ping = setInterval(() => send({ type: "ping" }), 15_000);
      send({ type: "started", at: nowBangkok() });
      try {
        await runChat({
          messages: parsed.data.messages,
          attachments: parsed.data.attachments,
          summary: parsed.data.summary,
          stopList: parsed.data.stopList,
          store: snapshotStore,
          client,
          send,
          signal: stop.signal,
          calendar: user.calendar ? calendarOf(user.accessToken) : undefined,
          credit: {
            left: user.access.credit,
            charge: (usd, kind) =>
              creditStore().charge(user.access, usd, thisMonth(), kind),
          },
        });
      } catch (err) {
        console.error("chat failed", err);
        send({ type: "error", message: "Something went wrong." });
        send({ type: "done" });
      } finally {
        // Before closing: the server may be paused right after. A stopped reply isn't asked for again.
        if (stop.signal.aborted) await copy.drop();
        else await copy.keep(events);
        clearInterval(ping);
        stop.end();
        finished = true;
        try {
          controller.close();
        } catch {
          // already closed: the phone went away
        }
      }
    },
    cancel: phoneLeft,
  });

  return new Response(body, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "private, no-store",
    },
  });
}

/** Loads the sheet once and hands runChat a store that reuses that read. */
async function preload(store: SheetStore) {
  const snapshot = await store.load();
  return { load: async () => snapshot, commit: store.commit.bind(store) };
}

function sheetError(err: unknown): Response {
  // The sheet is gone (trashed, deleted): the app's start-up screen asks what to do.
  if (
    err instanceof SheetMissingError ||
    (err instanceof GoogleApiError && err.status === 404)
  ) {
    return Response.json(
      {
        error: "Your finance sheet can't be found. Close and reopen the app.",
        missing: true,
      },
      { status: 409 },
    );
  }
  if (err instanceof GoogleApiError) {
    console.error(err.message);
    return Response.json(
      {
        error: "Couldn't read your Google Sheet. Try again.",
        signIn: err.status === 401,
      },
      { status: err.status === 401 ? 401 : 502 },
    );
  }
  throw err;
}
