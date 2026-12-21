import { z } from "zod";
import {
  formatDollars,
  isEmail,
  normalEmail,
  toDollars,
  toMicros,
  type PeopleData,
} from "@/lib/credit";
import { CreditError } from "@/lib/credit-store";
import { todayBangkok } from "@/lib/finance/dates";
import { adminEmails, creditStore, thisMonth } from "@/lib/server/credit";
import { logCredit, type CreditLogRow } from "@/lib/server/credit-log";
import { ensureSheet } from "@/lib/server/sheets";
import {
  AuthError,
  authErrorResponse,
  requireUser,
  type SignedInUser,
} from "@/lib/server/user";

// The People & AI credit page: owners only (ADMIN_EMAILS). Lists everyone and adds and removes people and changes credit.

const noStore = { "Cache-Control": "private, no-store" };
const plan = z.enum(["prepaid", "unlimited"]);
const dollars = z.number().finite().min(-10_000).max(10_000);

const actionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("invite"),
    email: z.string().trim().max(200).refine(isEmail, "Enter a Gmail address"),
    name: z.string().trim().max(40),
    plan,
  }),
  z.object({
    action: z.literal("topup"),
    id: z.string().min(1),
    amount: dollars,
  }),
  z.object({
    action: z.literal("set"),
    id: z.string().min(1),
    amount: dollars,
  }),
  z.object({ action: z.literal("plan"), id: z.string().min(1), plan }),
  z.object({
    action: z.literal("rename"),
    id: z.string().min(1),
    name: z.string().trim().min(1).max(40),
  }),
  z.object({ action: z.literal("remove"), id: z.string().min(1) }),
  z.object({ action: z.literal("keeper") }),
  z.object({
    action: z.literal("settings"),
    start: z.number().finite().min(0).max(10_000),
    warn: z.number().finite().min(0).max(10_000),
  }),
]);

async function owner(req: Request): Promise<SignedInUser> {
  const user = await requireUser(req);
  if (!user.access.admin)
    throw new AuthError(403, "Only the owner can open this page");
  return user;
}

async function pageData(me: string): Promise<PeopleData> {
  const store = creditStore();
  const month = thisMonth();
  if (!store.kv)
    return {
      month,
      people: [],
      settings: { start: 1.5, warn: 0.5 },
      problem:
        "Upstash isn't connected to this app yet, so people and credit can't be kept.",
    };
  const [people, s] = await Promise.all([
    store.list(month, todayBangkok(), adminEmails(), me),
    store.settings(),
  ]);
  return {
    month,
    people,
    settings: { start: toDollars(s.start), warn: toDollars(s.warn) },
  };
}

async function sheetIdOf(user: SignedInUser): Promise<string> {
  return (
    user.spreadsheetId ??
    (await ensureSheet(user.accessToken, undefined, { mayCreate: false }))
      .spreadsheetId
  );
}

/**
 * The record of changes lives in one owner's sheet (the "keeper"; the app can only write to the sheet of
 * the owner using it). For the keeper: writes the records that were waiting, then `rows`. For another
 * owner: `rows` wait in Upstash (`queue`) until the keeper next opens the page. Nothing is lost when the
 * sheet can't be written: the rows wait and are tried again.
 */
async function keepRecord(
  user: SignedInUser,
  rows: CreditLogRow[],
  queue = true,
): Promise<{ written: boolean; warning?: string }> {
  const store = creditStore();
  const mine = (await store.keeper(user.email)) === store.idOf(user.email);
  if (!mine) {
    const by = user.email.split("@")[0];
    if (queue)
      for (const r of rows)
        await store.queueRecord({ ...r, what: `${r.what} (by ${by})` });
    return { written: false };
  }
  const waiting = await store.pendingRecords<CreditLogRow>();
  const all = [...waiting.rows, ...rows];
  if (!all.length) return { written: true };
  try {
    await logCredit(user.accessToken, await sheetIdOf(user), all);
    await store.dropRecords(waiting.count);
    return { written: true };
  } catch (err) {
    console.error(
      "credit log failed:",
      err instanceof Error ? err.message : err,
    );
    if (queue) for (const r of rows) await store.queueRecord(r);
    return {
      written: false,
      warning:
        "Saved. It couldn't be written to the AI credit tab in your sheet yet; it will be next time you open this page.",
    };
  }
}

/** Whose sheet keeps the record, for the page. */
async function recordInfo(user: SignedInUser): Promise<PeopleData["record"]> {
  const store = creditStore();
  const keeper = await store.keeper(user.email);
  const mine = keeper === store.idOf(user.email);
  const email = adminEmails().find((e) => store.idOf(e) === keeper);
  return {
    mine,
    keeper: mine ? "you" : (email?.split("@")[0] ?? "another owner"),
    waiting: await store.waitingRecords(),
  };
}

/** One row per person: the daily snapshot of their credit and use. */
function snapshotRows(data: PeopleData, today: string): CreditLogRow[] {
  return data.people.map((p) => ({
    date: today,
    name: p.admin ? p.email.split("@")[0] : p.name,
    email: p.email,
    what: `Snapshot · ${formatDollars(p.used)} this month · ${formatDollars(p.total)} total`,
    after: p.left,
  }));
}

function fail(err: unknown): Response {
  if (err instanceof AuthError) return authErrorResponse(err);
  if (err instanceof CreditError)
    return Response.json({ error: err.message }, { status: 400 });
  console.error(
    "people page failed:",
    err instanceof Error ? err.message : err,
  );
  return Response.json(
    { error: "Couldn't reach the list of people (Upstash). Try again." },
    { status: 503 },
  );
}

export async function GET(req: Request) {
  try {
    const user = await owner(req);
    const id = new URL(req.url).searchParams.get("history");
    if (id)
      return Response.json(
        { history: await creditStore().history(id) },
        { headers: noStore },
      );
    const data = await pageData(user.email);
    if (!creditStore().kv) return Response.json(data, { headers: noStore });
    // Opening the page: the keeper's sheet gets what was waiting, and once a day a snapshot.
    const store = creditStore();
    const today = todayBangkok();
    const snapshot = (await store.snapshotDue(today))
      ? snapshotRows(data, today)
      : [];
    const kept = await keepRecord(user, snapshot, false);
    if (kept.written && snapshot.length) await store.markSnapshot(today);
    return Response.json(
      { ...data, record: await recordInfo(user), warning: kept.warning },
      { headers: noStore },
    );
  } catch (err) {
    return fail(err);
  }
}

export async function POST(req: Request) {
  let user: SignedInUser;
  try {
    user = await owner(req);
  } catch (err) {
    return fail(err);
  }
  const parsed = actionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid request" },
      { status: 400 },
    );
  const a = parsed.data;
  const store = creditStore();
  const today = todayBangkok();
  let row: CreditLogRow;
  try {
    switch (a.action) {
      case "invite": {
        const email = normalEmail(a.email);
        const name = a.name || email.split("@")[0];
        const { credit } = await store.invite(email, name, a.plan, today);
        row = {
          date: today,
          name,
          email,
          what:
            a.plan === "prepaid"
              ? "Added · starting credit"
              : "Added · unlimited",
          amount: a.plan === "prepaid" ? toDollars(credit) : undefined,
          after: a.plan === "prepaid" ? toDollars(credit) : null,
        };
        break;
      }
      case "topup": {
        const r = await store.topUp(a.id, toMicros(a.amount), today);
        row = {
          date: today,
          name: r.name,
          email: r.email,
          what: a.amount < 0 ? "Correction" : "Top-up",
          amount: a.amount,
          after: toDollars(r.left),
        };
        break;
      }
      case "set": {
        const r = await store.setCredit(a.id, toMicros(a.amount), today);
        row = {
          date: today,
          name: r.name,
          email: r.email,
          what: `Set credit (was ${formatDollars(toDollars(r.was))})`,
          amount: a.amount,
          after: a.amount,
        };
        break;
      }
      case "plan": {
        const r = await store.setPlan(a.id, a.plan, today);
        row = {
          date: today,
          name: r.name,
          email: r.email,
          what: a.plan === "unlimited" ? "Plan → Unlimited" : "Plan → Prepaid",
          after: a.plan === "unlimited" ? null : toDollars(r.left),
        };
        break;
      }
      case "rename": {
        const r = await store.rename(a.id, a.name, today);
        row = { date: today, name: a.name, email: r.email, what: "Renamed" };
        break;
      }
      case "remove": {
        const r = await store.remove(a.id);
        row = {
          date: today,
          name: r.name,
          email: r.email,
          what: "Removed",
          after: r.plan === "prepaid" ? toDollars(r.left) : null,
        };
        break;
      }
      case "keeper": {
        await store.setKeeper(user.email);
        row = {
          date: today,
          name: "",
          email: "",
          what: "The record is kept in this sheet from now on",
        };
        break;
      }
      case "settings": {
        await store.saveSettings({
          start: toMicros(a.start),
          warn: toMicros(a.warn),
        });
        row = {
          date: today,
          name: "",
          email: "",
          what: `Settings: start ${formatDollars(a.start)} · low at ${formatDollars(a.warn)}`,
        };
        break;
      }
    }
  } catch (err) {
    return fail(err);
  }

  // The record (this sheet, or waiting for the keeper's), written while the list is read again.
  try {
    const [data, kept] = await Promise.all([
      pageData(user.email),
      keepRecord(user, [row]),
    ]);
    return Response.json(
      { ...data, record: await recordInfo(user), warning: kept.warning },
      { headers: noStore },
    );
  } catch (err) {
    return fail(err);
  }
}
