# Decisions

One short entry per choice that isn't obvious from the code. Newest at the bottom.
**By:** `user` = you decided · `claude` = proposed by Claude, open for your review (change your mind anytime).

---

**2026-12-19 · Light knowledge base, no logging** — by: user
`docs/spec.md`, `docs/decisions.md`, `docs/setup.md` and `npm run check`. No journals, session logs or
question logs; git commits are the history. (The old expense-tracker setup was too heavy.)

**2026-12-19 · Keep Next.js 16** — by: user
The app is a browser-only chat shell plus route handlers (an officially supported SPA pattern).
Browser-only rendering uses `use(browser())` in `<Suspense>`, as the Next 16 docs recommend.

**2026-12-19 · GitHub + Vercel Git deploys** — by: user
Changes the original "Vercel CLI, no GitHub". Public repo (decided 2026-12-19); Vercel deploys on push.
So: no secrets, emails or sheet IDs in code, docs or commits — they live in env vars only.

**2026-12-19 · Auth.js v5 with JWT cookie** — by: claude
No database needed. Google access/refresh tokens live in the encrypted cookie and are refreshed there;
the browser only ever sees name, email and picture. Risk: Auth.js v5 is still beta (contained in `src/auth.ts`).

**2026-12-19 · Google scope `drive.file` only** — by: claude
The app can only see files it created. The user's sheet is found again on any device by a Drive
app property (`financeChat=v1`), so no server-side storage of sheet IDs.

**2026-12-19 · Allow list `ALLOWED_EMAILS`** — by: claude
Every AI call costs money, and per-user limits come only in step 5. Until then, only listed emails can sign in
or use the API.

**2026-12-19 · Sheet layout** — by: claude
Columns per tab are in `src/lib/sheet-schema.ts`. Locale `en_GB` (dd/mm/yyyy, Gregorian years; `th_TH` would
show Buddhist years), time zone Asia/Bangkok. Transactions have `Type` = expense | income; Transfer is a category.
Amounts are positive THB. Extra columns added by hand to the right are allowed.

**2026-12-19 · Google APIs via plain REST** — by: claude
`fetch` to the Sheets/Drive REST endpoints instead of the large `googleapis` package: smaller and faster to start on Vercel.

**2026-12-19 · Step 1 AI = Haiku 5.5, no tools** — by: claude
Effort `low`, just to test streaming end to end. Routing to Sonnet 5.5 and tools come in step 2.

**2026-12-19 · Chat history on the phone** — by: claude
localStorage, one list per signed-in account, last 300 messages kept; only the last 10 are sent to the server.

**2026-12-19 · Temporary name "Finance Chat"** — by: user
Kept until a final name is chosen. The name lives only in `src/lib/app-name.ts`; renaming later is safe because
existing sheets are found by their hidden Drive tag, not their title. Also rename: Google consent screen app name.
