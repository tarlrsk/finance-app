import { todayBangkok } from "@/lib/finance/dates";
import { buildDashboard } from "@/lib/finance/dashboard";
import { SheetStore } from "@/lib/server/sheet-store";
import {
  GoogleApiError,
  SheetMissingError,
  ensureSheet,
} from "@/lib/server/sheets";
import { AuthError, authErrorResponse, requireUser } from "@/lib/server/user";

// The dashboard: reads the sheet and adds it up in code. No AI, nothing written.
export async function GET(req: Request) {
  let user;
  try {
    user = await requireUser(req);
  } catch (err) {
    if (err instanceof AuthError) return authErrorResponse(err);
    throw err;
  }
  const month = new URL(req.url).searchParams.get("month") ?? undefined;
  if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    return Response.json({ error: "Invalid month" }, { status: 400 });
  }
  try {
    const spreadsheetId =
      user.spreadsheetId ??
      (await ensureSheet(user.accessToken, undefined, { mayCreate: false }))
        .spreadsheetId;
    const data = await new SheetStore(user.accessToken, spreadsheetId).load();
    return Response.json(buildDashboard(data, todayBangkok(), month), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (err) {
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
}
