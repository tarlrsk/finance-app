import { z } from "zod";
import { Session } from "@/lib/finance/session";
import { USE_CALENDAR_KEY } from "@/lib/finance/settings";
import { SheetStore } from "@/lib/server/sheet-store";
import { GoogleApiError, SheetMissingError, ensureSheet } from "@/lib/server/sheets";
import { AuthError, authErrorResponse, requireUser } from "@/lib/server/user";

// The Turn off / Turn on button in the menu: saves the same setting as saying it in the chat (no AI).
// Google's own permission stays; it can only be removed together with Drive, on Google's page.
export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser(req);
  } catch (err) {
    if (err instanceof AuthError) return authErrorResponse(err);
    throw err;
  }
  const parsed = z
    .object({ on: z.boolean() })
    .safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return Response.json({ error: "Invalid request" }, { status: 400 });
  try {
    const spreadsheetId =
      user.spreadsheetId ??
      (await ensureSheet(user.accessToken, undefined, { mayCreate: false }))
        .spreadsheetId;
    const store = new SheetStore(user.accessToken, spreadsheetId);
    const session = new Session(await store.load());
    session.saveMemory(USE_CALENDAR_KEY, parsed.data.on ? "on" : "off");
    await store.commit(session.ops);
    return Response.json({ on: parsed.data.on });
  } catch (err) {
    if (!(err instanceof GoogleApiError || err instanceof SheetMissingError))
      throw err;
    console.error(err.message);
    const signIn = err instanceof GoogleApiError && err.status === 401;
    return Response.json(
      { error: "Couldn't save to your Google Sheet. Try again.", signIn },
      { status: signIn ? 401 : 502 },
    );
  }
}
