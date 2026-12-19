# Spec — Finance Chat

Personal finance chat app (Thai/English, amounts in THB) for me, my girlfriend and friends.
This is the source of truth for *what* we build. Tick boxes as things land; `npm run check` lists open ones.

## App
- Next.js PWA, installable to the phone home screen, feels like the Claude app: streaming replies,
  slip/receipt photo upload, charts and budget cards inside the chat.
- Code on GitHub (public repo, no secrets in it); Vercel deploys from GitHub. *(Changed from "Vercel CLI, no GitHub" — see decisions.)*

## Users & data
- Each user signs in with Google. The app creates their own Google Sheet with tabs:
  Transactions, Rules, To review, Summary, Memory, Imported.
- All money data lives only in their sheet. Chat history is stored on the phone (localStorage).
- Never delete rows.

## AI
- Claude API with tool use. Haiku 5.5 for quick notes ("ข้าว 60"); Sonnet 5.5 for questions/advice and statements.
- Web search tool only for unknown merchants. Notes matching a saved rule are logged without an AI call.
- Tools: add_transaction, update_transaction, read_month_totals, search_transactions, save_rule, save_memory.
- Context per message: fixed instructions + Memory tab (payday, goals, debts) + this month's budget/totals
  + last ~10 messages. Search the sheet only for older questions.
- Cache profile and totals when the app opens; write to the sheet in the background after replying.

## Rules
- Categories: Food, Transport, Shopping, Bills, Subscriptions, Health, Family, Transfer.
- Unknown merchant = ask, don't guess; answers become rules.
- Card bill payments and own-account moves = Transfer.

## Duplicates (in code, not AI)
- Track imported statements (account + month).
- Skip rows with same date + amount + account.
- A note matching a statement line (same amount, ±2 days) is updated, not duplicated.

## Reminders & cost
- Daily evening push notification with what's left of the budget.
- Anthropic API key with a monthly spending cap; per-user monthly limit.

---

## Step 1 — chat screen + Google sign-in + sheet creation
- [x] Chat screen: streaming replies, markdown, stop button, retry, history on the phone per account
- [x] Installable PWA: manifest, icons, phone safe areas, Thai font
- [x] Google sign-in (Auth.js), allow list, Google tokens kept server-side
- [x] Sheet found or created on app open, with all 6 tabs and header rows; missing tabs repaired; wrong headers reported
- [x] Plain AI reply (Haiku 5.5, no tools yet) so the chat can be tested end to end
- [x] Tested locally by the user: Google sign-in works, sheet created in Drive with all 6 tabs
- [ ] Tested locally by the user: chat reply streams (needs `ANTHROPIC_API_KEY`)
- [ ] GitHub repo + Vercel deploy; installed on a phone and tested

**How to test:** `npm run dev` → open http://localhost:3000 → Sign in with Google → a sheet named
"Finance Chat" appears in your Drive with the 6 tabs → type "สวัสดี" and watch the reply stream →
reload: the chat is still there. Sign in with an email not in `ALLOWED_EMAILS` → refused.
Delete the "Memory" tab in the sheet, reopen the app → it comes back (nothing else touched).

## Step 2 — quick notes with tools and rules
- [ ] Route messages: quick note → Haiku 5.5, question/advice → Sonnet 5.5
- [ ] Tools: add_transaction, update_transaction, read_month_totals, search_transactions, save_rule, save_memory
- [ ] Notes matching a saved rule logged without an AI call
- [ ] Unknown merchant → ask, answer saved as a rule; web search only for unknown merchants
- [ ] Sheet writes happen in the background after the reply
- [ ] Small fixed set of sample notes to check parsing (`npm run ai-check`)

## Step 3 — slip photos and PDF statements with duplicate checks
- [ ] Photo upload of slips/receipts
- [ ] PDF statement import; Imported tab tracks account + month
- [ ] Duplicate checks in code (see Duplicates above), with unit tests

## Step 4 — Memory tab, budget, in-chat charts
- [ ] Memory tab used in context (payday, goals, debts)
- [ ] Monthly budget and totals; budget cards in chat
- [ ] Charts in chat

## Step 5 — reminders, then multi-user limits
- [ ] Daily evening push notification with budget left
- [ ] Per-user monthly AI limit; Anthropic workspace spend cap documented
