import { unstable_update } from "@/auth";
import { ensureSheet, GoogleApiError } from "@/lib/server/sheets";
import { AuthError, authErrorResponse, requireUser } from "@/lib/server/user";

// Called when the app opens: who is signed in, and is their sheet in place?
// Finds or creates the sheet, adds any missing tab, and reports header problems.
export async function GET(req: Request) {
  try {
    const user = await requireUser(req);
    const sheet = await ensureSheet(user.accessToken, user.spreadsheetId);
    if (sheet.spreadsheetId !== user.spreadsheetId) {
      await unstable_update({ spreadsheetId: sheet.spreadsheetId });
    }
    return Response.json(
      { user: { email: user.email, name: user.name }, sheet },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (err) {
    if (err instanceof AuthError) return authErrorResponse(err);
    if (err instanceof GoogleApiError) {
      console.error(err.message);
      // 401 from Google means the token is no good: sign in again.
      return Response.json(
        { error: "Could not reach your Google Sheet", signIn: err.status === 401 },
        { status: err.status === 401 ? 401 : 502 },
      );
    }
    throw err;
  }
}
