import "server-only";
import { getToken } from "next-auth/jwt";
import { auth, refreshGoogleToken } from "@/auth";
import type { Access } from "@/lib/credit-store";
import { todayBangkok } from "@/lib/finance/dates";
import { creditStore } from "@/lib/server/credit";

export type SignedInUser = {
  email: string;
  name: string;
  accessToken: string;
  spreadsheetId?: string;
  /** They allowed reading their Google Calendar. */
  calendar: boolean;
  /** Owner or invited, plan and credit (checked on every request, so a removal works at once). */
  access: Extract<Access, { allowed: true }>;
};

export class AuthError extends Error {
  constructor(
    public status: 401 | 403 | 503,
    message: string,
    /** Google Drive wasn't allowed at sign-in, so the page can say what to do. */
    public driveMissing = false,
  ) {
    super(message);
  }
}

/**
 * The signed-in user with a valid Google access token, for route handlers.
 * Throws AuthError (401: sign in again, 403: not invited, 503: the invite list can't be checked now).
 */
export async function requireUser(req: Request): Promise<SignedInUser> {
  // auth() runs the jwt callback, which refreshes an expired Google token and saves it in the cookie.
  const session = await auth();
  if (!session?.user?.email) throw new AuthError(401, "Not signed in");
  if (session.error === "RefreshFailed")
    throw new AuthError(401, "Google sign-in expired");
  const access = await creditStore().access(session.user.email, todayBangkok());
  if (!access.allowed)
    throw access.reason === "unavailable"
      ? new AuthError(
          503,
          "Can't check your access right now. Try again in a minute.",
        )
      : new AuthError(403, "This account is not allowed");

  let token = await getToken({
    req,
    secret: process.env.AUTH_SECRET,
    secureCookie: new URL(req.url).protocol === "https:",
  });
  if (!token?.accessToken) throw new AuthError(401, "Not signed in");
  if (token.driveMissing)
    throw new AuthError(401, "Google Drive access was not allowed", true);
  // The cookie on this request may still hold the old token; refresh in memory if so.
  if (!token.expiresAt || Date.now() / 1000 >= token.expiresAt - 60) {
    token = await refreshGoogleToken(token);
    if (token.error || !token.accessToken)
      throw new AuthError(401, "Google sign-in expired");
  }

  return {
    email: session.user.email,
    name: session.user.name ?? session.user.email,
    accessToken: token.accessToken,
    spreadsheetId: token.spreadsheetId,
    calendar: token.calendar === true,
    access,
  };
}

export function authErrorResponse(err: AuthError): Response {
  return Response.json(
    {
      error: err.message,
      signIn: err.status === 401,
      ...(err.driveMissing && { driveMissing: true }),
    },
    { status: err.status },
  );
}
