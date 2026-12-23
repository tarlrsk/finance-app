"use server";

import { auth, CALENDAR_SCOPE, SCOPES, signIn, signOut } from "@/auth";

export async function signInWithGoogle() {
  await signIn("google", { redirectTo: "/" });
}

/** Asks Google for the calendar too (read only). Refusing it leaves the app as it was. */
export async function connectCalendar() {
  const email = (await auth())?.user?.email;
  await signIn(
    "google",
    { redirectTo: "/" },
    {
      scope: `${SCOPES} ${CALENDAR_SCOPE}`,
      ...(email && { login_hint: email }),
    },
  );
}

export async function signOutOfApp() {
  await signOut({ redirectTo: "/" });
}
