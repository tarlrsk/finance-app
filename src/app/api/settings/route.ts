import { todayBangkok } from "@/lib/finance/dates";
import type { Snapshot } from "@/lib/finance/model";
import { MONTH_START_KEY, startDayOf } from "@/lib/finance/periods";
import { Session } from "@/lib/finance/session";
import { SheetStore } from "@/lib/server/sheet-store";
import {
  GoogleApiError,
  SheetMissingError,
  ensureSheet,
} from "@/lib/server/sheets";
import {
  AuthError,
  authErrorResponse,
  requireUser,
  type SignedInUser,
} from "@/lib/server/user";
import { daySettingsChange, type DaySettings } from "@/lib/settings-protocol";

// The Months & credit cards page: the day the user's month starts, and each card's closing and due day.
// Saves the same settings as saying them in the chat (no AI).

function settingsOf(data: Snapshot): DaySettings {
  return {
    today: todayBangkok(),
    startDay: startDayOf(data),
    cards: data.accounts
      .filter((a) => a.type === "card" && !a.closed)
      .map((a) => ({
        name: a.name,
        statementDay: a.statementDay,
        dueDay: a.dueDay ?? 0,
      })),
  };
}

const reply = (data: Snapshot) =>
  Response.json(settingsOf(data), {
    headers: { "Cache-Control": "private, no-store" },
  });

async function withStore(
  req: Request,
  failed: string,
  run: (store: SheetStore) => Promise<Response>,
): Promise<Response> {
  let user: SignedInUser;
  try {
    user = await requireUser(req);
  } catch (err) {
    if (err instanceof AuthError) return authErrorResponse(err);
    throw err;
  }
  try {
    const spreadsheetId =
      user.spreadsheetId ??
      (await ensureSheet(user.accessToken, undefined, { mayCreate: false }))
        .spreadsheetId;
    return await run(new SheetStore(user.accessToken, spreadsheetId));
  } catch (err) {
    if (!(err instanceof GoogleApiError || err instanceof SheetMissingError))
      throw err;
    console.error(err.message);
    const signIn = err instanceof GoogleApiError && err.status === 401;
    return Response.json(
      { error: failed, signIn },
      { status: signIn ? 401 : 502 },
    );
  }
}

export async function GET(req: Request) {
  return withStore(
    req,
    "Couldn't read your Google Sheet. Try again.",
    async (store) => reply(await store.load()),
  );
}

export async function POST(req: Request) {
  return withStore(
    req,
    "Couldn't save to your Google Sheet. Try again.",
    async (store) => {
      const parsed = daySettingsChange.safeParse(
        await req.json().catch(() => null),
      );
      if (!parsed.success)
        return Response.json({ error: "Invalid request" }, { status: 400 });
      const session = new Session(await store.load());
      const change = parsed.data;
      if ("startDay" in change) {
        session.saveMemory(MONTH_START_KEY, String(change.startDay));
      } else {
        const card = session.data.accounts.find(
          (a) => a.name === change.card && a.type === "card" && !a.closed,
        );
        if (!card)
          return Response.json(
            { error: "That card isn't in your Accounts tab any more." },
            { status: 409 },
          );
        session.saveAccount({
          ...card,
          statementDay: change.statementDay,
          dueDay: change.dueDay,
        });
      }
      await store.commit(session.ops);
      return reply(session.data);
    },
  );
}
