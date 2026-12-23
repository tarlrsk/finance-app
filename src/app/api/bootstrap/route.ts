import { unstable_update } from "@/auth";
import {
  ensureSheet,
  GoogleApiError,
  SheetMissingError,
} from "@/lib/server/sheets";
import { creditStore, thisMonth } from "@/lib/server/credit";
import { AuthError, authErrorResponse, requireUser } from "@/lib/server/user";

// Called when the app opens: who is signed in, and is their sheet in place?
// Finds the sheet, adds any missing tab, and reports header problems. A sheet is created only for a first
// sign-in (no sheet remembered here or on the phone) or when the user asks (?create=1).
export async function GET(req: Request) {
  try {
    const user = await requireUser(req);
    const params = new URL(req.url).searchParams;
    const hadSheet = Boolean(user.spreadsheetId) || params.get("had") === "1";
    const mayCreate = params.get("create") === "1" || !hadSheet;
    const sheet = await ensureSheet(user.accessToken, user.spreadsheetId, {
      mayCreate,
    });
    if (sheet.spreadsheetId !== user.spreadsheetId) {
      await unstable_update({ spreadsheetId: sheet.spreadsheetId });
    }
    const credit = await creditStore().status(user.access, thisMonth());
    return Response.json(
      {
        user: { email: user.email, name: user.name },
        sheet,
        credit,
        calendar: user.calendar,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (err) {
    if (err instanceof AuthError) return authErrorResponse(err);
    if (err instanceof SheetMissingError) {
      return Response.json(
        { error: "Your finance sheet can't be found", missing: true },
        { status: 409 },
      );
    }
    if (err instanceof GoogleApiError) {
      console.error(err.message);
      // 401 from Google means the token is no good: sign in again.
      return Response.json(
        {
          error: "Could not reach your Google Sheet",
          signIn: err.status === 401,
        },
        { status: err.status === 401 ? 401 : 502 },
      );
    }
    throw err;
  }
}
