import NextAuth from "next-auth";
import type { JWT } from "next-auth/jwt";
import Google from "next-auth/providers/google";
import { todayBangkok } from "@/lib/finance/dates";
import { creditStore } from "@/lib/server/credit";

// Google sign-in. `drive.file` lets the app see and edit only the files it created
// (the user's own finance sheet), nothing else in their Drive.
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
export const SCOPES = ["openid", "email", "profile", DRIVE_SCOPE].join(" ");

/** Read only, the user's own events. Asked for only when they tap "Connect Google Calendar". */
export const CALENDAR_SCOPE =
  "https://www.googleapis.com/auth/calendar.events.owned.readonly";

/**
 * May this email sign in? Owners (ADMIN_EMAILS) always; anyone else only if invited on the People & AI
 * credit page (kept in Upstash). Refused when that can't be checked.
 */
export async function isAllowedEmail(
  email: string | null | undefined,
): Promise<boolean> {
  if (!email) return false;
  return (await creditStore().access(email, todayBangkok())).allowed;
}

/** Gets a new Google access token with the refresh token. Used when the old one has expired. */
export async function refreshGoogleToken(token: JWT): Promise<JWT> {
  if (!token.refreshToken) return { ...token, error: "RefreshFailed" };
  try {
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      body: new URLSearchParams({
        client_id: process.env.GOOGLE_CLIENT_ID ?? "",
        client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "",
        grant_type: "refresh_token",
        refresh_token: token.refreshToken,
      }),
    });
    const data = (await res.json()) as {
      access_token?: string;
      expires_in?: number;
      refresh_token?: string;
    };
    if (!res.ok || !data.access_token)
      throw new Error(`refresh failed: ${res.status}`);
    return {
      ...token,
      accessToken: data.access_token,
      expiresAt: Math.floor(Date.now() / 1000) + (data.expires_in ?? 3600),
      refreshToken: data.refresh_token ?? token.refreshToken,
      error: undefined,
    };
  } catch (err) {
    console.error("Google token refresh failed", err);
    return { ...token, error: "RefreshFailed" };
  }
}

export const { handlers, auth, signIn, signOut, unstable_update } = NextAuth({
  providers: [
    Google({
      // Named after the labels Google shows when you create the OAuth client.
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      authorization: {
        params: {
          scope: SCOPES,
          access_type: "offline",
          prompt: "consent",
          // A later normal sign-in keeps the calendar permission given before.
          include_granted_scopes: "true",
        },
      },
    }),
  ],
  session: { strategy: "jwt" },
  // Tapping Cancel at Google comes back to the app (still signed in if they were), not to Auth.js's own page.
  pages: { signIn: "/" },
  callbacks: {
    async signIn({ profile }) {
      return (
        profile?.email_verified === true &&
        (await isAllowedEmail(profile?.email))
      );
    },
    async jwt({ token, account, trigger, session }) {
      // First sign-in: keep Google's tokens in the encrypted cookie (never sent to the page).
      if (account) {
        // Google lets people untick single permissions, so look at what was really given.
        const granted = account.scope?.split(" ") ?? [];
        return {
          ...token,
          accessToken: account.access_token,
          refreshToken: account.refresh_token,
          expiresAt: account.expires_at,
          spreadsheetId: undefined,
          calendar: granted.includes(CALENDAR_SCOPE),
          driveMissing: !granted.includes(DRIVE_SCOPE),
          error: undefined,
        };
      }
      if (trigger === "update" && typeof session?.spreadsheetId === "string") {
        return { ...token, spreadsheetId: session.spreadsheetId };
      }
      if (token.expiresAt && Date.now() / 1000 < token.expiresAt - 60)
        return token;
      return refreshGoogleToken(token);
    },
    session({ session, token }) {
      // Only name, email and picture reach the browser. Google tokens stay server-side.
      return {
        ...session,
        error: token.error,
        user: {
          ...session.user,
          name: session.user?.name,
          email: session.user?.email ?? "",
          image: session.user?.image,
        },
      };
    },
  },
});

declare module "next-auth" {
  interface Session {
    error?: "RefreshFailed";
    /** Only used to pass a new sheet id to unstable_update; never sent to the browser. */
    spreadsheetId?: string;
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    accessToken?: string;
    refreshToken?: string;
    expiresAt?: number;
    spreadsheetId?: string;
    /** The user allowed reading their calendar (missing in cookies from before this existed). */
    calendar?: boolean;
    /** Google Drive was unticked at sign-in: the app can't reach the sheet. */
    driveMissing?: boolean;
    error?: "RefreshFailed";
  }
}
