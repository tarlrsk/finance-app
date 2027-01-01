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
  One exception: a locked copy of a finished reply waits in Upstash until the phone has it, 15 minutes at most
  (`reply-copy.ts`), because the phone drops the connection when the user switches apps.
- **Rows are deleted only when the user asks** (`delete_rows`). Undoing what was just saved goes at once;
  anything older or several rows needs the user's yes, checked in code. A row is re-read just before it is
  deleted and nothing is written if it changed. Hide / turn off / close / void remain for keeping history.
  Missing tabs/headers may be added; a header that differs is reported, never overwritten.
- **Duplicates: code finds, AI (or the user) decides** (step 3): imported statements tracked by account + month;
  certain duplicates (same ref, or same date + amount + account) are handled by code; every possible match
  (±7 days, close amount, any account) is decided by the AI with `decide_matches`, or by the user when their
  `duplicate_mode` is "ask". Code allows only the candidates it found, one note per line; undecided → To review.
- **Google tokens never reach the browser.** They live in the encrypted Auth.js cookie; the session sent
  to the page has name/email/picture only. Scope is `drive.file` (only files this app created), plus
  read-only calendar (own events) when the user connects it from the menu.
- **Only invited emails** can sign in or call the API: owners in `ADMIN_EMAILS`, plus people invited on the
  owner's People & AI credit page (kept in Upstash, checked on every request; refused if Upstash can't be
  reached). Before the owner first opens that page, the old `ALLOWED_EMAILS` list still decides.
- **The GitHub repo is public.** Never read, print or commit `.env*` files (a hook blocks it), and keep
  emails, keys and sheet IDs out of code, docs and commit messages. Use `.env.example` for names.
- **AI:** called only from route handlers. Models: Haiku 5.5 for quick notes, Sonnet 5.5 for questions,
  advice and statements. Code picks by the words (`clearRoute`); when they don't tell (typos), Haiku is asked "simple or hard?"
  first (`triage.ts`, 2 s at most, any problem = Sonnet). Notes matching a saved rule are logged without an AI call.
- Chat history stays on the phone (localStorage; copies of sent files in IndexedDB); the server gets only the last 20-30 messages plus a
  running summary of the older ones (written by Haiku after a reply, kept on the phone; summary.ts); a list
  gone through one by one is kept in the Memory tab (worklist.ts).
- **Within one reply, never change the system prompt, context or earlier messages** between tool-loop turns:
  Haiku/Sonnet 5.5 bind thinking blocks to the exact conversation and reject edited history (400). Append only.
- **Request order = what is cached:** tools, fixed prompt, lasting sheet data, chat, then live sheet data (`<app_data>` in the newest
  message). Anything that changes with the date or a transaction goes in the live part (`buildContext`, tests/cache-order.test.ts).
- After changing prompts, tools or routing, run `npm run ai-check` (real API, a few cents: ask the user first).

## Next.js 16 notes
- Read `node_modules/next/dist/docs/` before using an API you're unsure of (see AGENTS.md).
- Cache Components is on. The page is a static shell; `App` renders browser-only via `use(browser())`
  inside `<Suspense>`. Server work is in route handlers under `src/app/api/`.
- Middleware is called `proxy` in Next 16 (none used so far).

## Layout
```
src/auth.ts                 Auth.js (Google, JWT cookie, token refresh, allow list)
src/app/api/*/route.ts      bootstrap (find/create/check sheet), chat (streams NDJSON), chat/stop (the Stop button), chat/reply (a finished reply the phone missed), dashboard (no AI), calendar (turn on/off), settings (month start, card days),
                            people (owner's invites + AI credit), keepalive (daily cron for Upstash),
                            import-status (was a statement saved after the connection dropped?), phone-error (errors only the phone saw → log)
src/app/privacy/            what is read, sent and kept (public page; keep it true when that changes)
src/lib/credit*.ts          AI credit: shared types/formatting, and the Upstash store (ids, locking, credit)
src/lib/sheet-schema.ts     tab names + headers (single source for the sheet layout)
src/lib/finance/            pure logic, no Google: model, categories, accounts, settings (Memory keys),
                            periods (month start day), notes (parse/route/rules), people (People tab), habits (habits + clues), names (typos), queries (totals/search),
                            session (changes + write queue), tools (schemas + validation), prompt, agent (chat loop),
                            triage (Haiku picks the model when the words don't tell),
                            statements (duplicate checks for imports: code decides, not AI), balance-check (did the AI miss a statement line?),
                            calendar (cleans up Google Calendar events, the text the AI sees),
                            forecast (will the money last: all sums in code), card-cycles (each card's cycle and last bill),
                            category-detail (what is behind a category on the dashboard)
src/lib/client/             browser-only: chat history (localStorage), copies of sent files (file-store.ts, IndexedDB), photo shrinking, PDF reading (pdf.js;
                            the statement password stays on the phone)
src/lib/server/             server-only: user/session helper, Google Sheets/Drive/Calendar REST, SheetStore
src/lib/chat-protocol.ts    request schema + stream events shared by browser and server
src/components/             App (sign-in, boot), Chat (messages, composer, attachments), SentFiles (previews, viewer), Dashboard, CategorySheet (what is behind a category), DaySettings (Months & credit cards), Cards
tests/                      vitest unit tests (pure logic, no network)
tests-ai/                   `npm run ai-check`: real Claude calls on an in-memory sheet (costs cents; ask first)
```

## Done means
`npm run check` passes, the spec checklist is ticked, any new decision is in `docs/decisions.md`,
and the change is committed with a conventional message (`feat: …`, `fix: …`).
