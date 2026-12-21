import "server-only";
import { getToken } from "next-auth/jwt";
import { auth, isAllowedEmail, refreshGoogleToken } from "@/auth";

export type SignedInUser = {
  email: string;
  name: string;
  accessToken: string;
  spreadsheetId?: string;
};

export class AuthError extends Error {
  constructor(
    public status: 401 | 403,
    message: string,
  ) {
    super(message);
  }
}

/**
 * The signed-in user with a valid Google access token, for route handlers.
 * Throws AuthError (401: sign in again, 403: not on the allow list).
 */
export async function requireUser(req: Request): Promise<SignedInUser> {
  // auth() runs the jwt callback, which refreshes an expired Google token and saves it in the cookie.
  const session = await auth();
  if (!session?.user?.email) throw new AuthError(401, "Not signed in");
  if (session.error === "RefreshFailed")
    throw new AuthError(401, "Google sign-in expired");
  if (!isAllowedEmail(session.user.email))
    throw new AuthError(403, "This account is not allowed");

  let token = await getToken({
    req,
    secret: process.env.AUTH_SECRET,
    secureCookie: new URL(req.url).protocol === "https:",
  });
  if (!token?.accessToken) throw new AuthError(401, "Not signed in");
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
  };
}

export function authErrorResponse(err: AuthError): Response {
  return Response.json(
    { error: err.message, signIn: err.status === 401 },
    { status: err.status },
  );
}
