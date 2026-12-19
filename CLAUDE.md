# Finance Chat — instructions for Claude Code

A personal finance chat PWA (Thai/English, THB) for a few friends. Next.js 16 on Vercel, Google sign-in,
each user's money data in their own Google Sheet, Claude API for replies.

@AGENTS.md

## Where things are written down (keep it light)
- `docs/spec.md` — what we're building, the 5 steps as checklists, how to test each. Tick boxes as work lands.
- `docs/decisions.md` — one short entry per choice that isn't obvious from the code. Add one when the user
  decides something or a choice of yours needs their review. Don't log routine work.
- `docs/setup.md` — Google Cloud / Anthropic / Vercel / GitHub setup checklist. Env var **names** only.
- History = git commits. No journals, no session logs, no question logs.
- `npm run check` (`scripts/check.sh`) says whether everything is in place: env vars set, types, lint,
  tests, and which spec items are still open. Run it before saying a step is done.

## Non-negotiable rules
- **Money data lives only in the user's sheet.** No database of transactions on our side.
- **Never delete rows** in a sheet. Corrections update a row; review items are marked resolved.
  Missing tabs/headers may be added; a header that differs is reported, never overwritten.
- **Duplicate checks are code, not AI** (step 3): imported statements tracked by account + month;
  skip same date + amount + account; a note matching a statement line (same amount, ±2 days) is updated.
- **Google tokens never reach the browser.** They live in the encrypted Auth.js cookie; the session sent
  to the page has name/email/picture only. Scope is `drive.file` (only files this app created).
- **Only allow-listed emails** (`ALLOWED_EMAILS`) can sign in or call the API.
- **The GitHub repo is public.** Never read, print or commit `.env*` files (a hook blocks it), and keep
  emails, keys and sheet IDs out of code, docs and commit messages. Use `.env.example` for names.
- **AI:** called only from route handlers. Models: Haiku 5.5 for quick notes, Sonnet 5.5 for questions,
  advice and statements. Notes matching a saved rule are logged without an AI call.
- Chat history stays on the phone (localStorage); the server gets only the last ~10 messages.

## Next.js 16 notes
- Read `node_modules/next/dist/docs/` before using an API you're unsure of (see AGENTS.md).
- Cache Components is on. The page is a static shell; `App` renders browser-only via `use(browser())`
  inside `<Suspense>`. Server work is in route handlers under `src/app/api/`.
- Middleware is called `proxy` in Next 16 (none used so far).

## Layout
```
src/auth.ts                 Auth.js (Google, JWT cookie, token refresh, allow list)
src/app/api/*/route.ts      bootstrap (find/create/check sheet), chat (streams NDJSON)
src/lib/sheet-schema.ts     tab names + headers (single source for the sheet layout)
src/lib/server/             server-only: user/session helper, Google Sheets/Drive REST calls
src/lib/chat-protocol.ts    request schema + stream events shared by browser and server
src/components/             App (sign-in, boot), Chat (messages, composer)
tests/                      vitest unit tests (pure logic)
```

## Done means
`npm run check` passes, the spec checklist is ticked, any new decision is in `docs/decisions.md`,
and the change is committed with a conventional message (`feat: …`, `fix: …`).
