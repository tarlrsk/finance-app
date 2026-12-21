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
    return Response.json(await pageData(user.email), { headers: noStore });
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

  // The permanent record in the owner's own sheet, written while the list is read again (both take a
  // moment). The change above is already saved, so a problem with the sheet is reported, not undone.
  const log = (async (): Promise<string | undefined> => {
    try {
      const sheetId =
        user.spreadsheetId ??
        (await ensureSheet(user.accessToken, undefined, { mayCreate: false }))
          .spreadsheetId;
      await logCredit(user.accessToken, sheetId, [row]);
      return undefined;
    } catch (err) {
      console.error(
        "credit log failed:",
        err instanceof Error ? err.message : err,
      );
      return "Saved, but it couldn't be written to the AI credit tab in your sheet.";
    }
  })();
  try {
    const [data, warning] = await Promise.all([pageData(user.email), log]);
    return Response.json({ ...data, warning }, { headers: noStore });
  } catch (err) {
    await log;
    return fail(err);
  }
}
