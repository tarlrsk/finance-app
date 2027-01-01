# Spec — Finance Chat

Personal finance chat app (Thai/English, amounts in THB) for me, my girlfriend and friends.
This is the source of truth for *what* we build. Tick boxes as things land; `npm run check` lists open ones.

## App
- Next.js PWA, installable to the phone home screen, feels like the Claude app: streaming replies,
  slip/receipt photo upload, charts and budget cards inside the chat.
- Code on GitHub (public repo, no secrets in it); Vercel deploys from GitHub. *(Changed from "Vercel CLI, no GitHub" — see decisions.)*

## Users & data
- Each user signs in with Google. The app creates their own Google Sheet with tabs:
  Transactions, Rules, Categories, Accounts, To review, Budgets, Shared, Memory, People, Imported.
- All money data lives only in their sheet. Chat history is stored on the phone (localStorage;
  copies of sent photos and PDFs in IndexedDB).
- Delete rows only when the user asks (older ones after their yes).

## AI
- Claude API with tool use. Haiku 5.5 for quick notes ("ข้าว 60"); Sonnet 5.5 for questions/advice and statements.
- Web search tool only for unknown merchants. Notes matching a saved rule are logged without an AI call.
- Tools: add_transaction, update_transaction, read_month_totals, search_transactions, save_rule, save_memory.
- Context per message: fixed instructions + Memory tab (payday, goals, debts) + this month's budget/totals
  + last ~30 messages. Search the sheet only for older questions.
- Cache profile and totals when the app opens; write to the sheet in the background after replying.

## Rules
- Categories: Food, Transport, Shopping, Bills, Subscriptions, Health, Family, Transfer.
- Unknown merchant = ask, don't guess; answers become rules.
- Card bill payments and own-account moves = Transfer.

## Duplicates (in code, not AI)
- Track imported statements (account + month).
- Skip rows with same date + amount + account.
- A note matching a statement line is updated, not duplicated: code finds possible matches, the AI decides
  (or the user, if they set duplicate_mode "ask"), and each match is shown.

## Reminders & cost
- Daily evening push notification with what's left of the budget.
- Anthropic API key with a monthly spending cap; per-user monthly limit.

---

## Step 1 — chat screen + Google sign-in + sheet creation
- [x] Chat screen: streaming replies, markdown, stop button, retry, history on the phone per account
- [x] Stop ends the AI's work on the server too, and what it had used is counted (tests/stop.test.ts)
- [x] Installable PWA: manifest, icons, phone safe areas, Thai font
- [x] Google sign-in (Auth.js), allow list, Google tokens kept server-side
- [x] Sheet found or created on app open, with all 6 tabs and header rows; missing tabs repaired; wrong headers reported
- [x] Plain AI reply (Haiku 5.5, no tools yet) so the chat can be tested end to end
- [x] Tested locally by the user: Google sign-in works, sheet created in Drive with all 6 tabs
- [x] Tested locally by the user: chat reply streams
- [x] GitHub repo + Vercel deploy; installed on a phone and tested

**How to test:** `npm run dev` → open http://localhost:3000 → Sign in with Google → a sheet named
"Finance Chat" appears in your Drive with the 6 tabs → type "สวัสดี" and watch the reply stream →
reload: the chat is still there. Sign in with an email not in `ALLOWED_EMAILS` → refused.
Delete the "Memory" tab in the sheet, reopen the app → it comes back (nothing else touched).

## Step 2 — quick notes with tools and rules
- [x] Route messages: quick note → Haiku 5.5, question/advice → Sonnet 5.5 (in code, `clearRoute`; unclear or misspelled → Haiku decides, `triage.ts`)
- [x] Tools: add_transaction, update_transaction, read_month_totals, search_transactions, save_rule, save_memory
- [x] Notes matching a saved rule logged without an AI call
- [x] Unknown merchant → ask, answer saved as a rule; web search only for unknown merchants
- [x] Everyday items the AI is sure about are saved as rules automatically
- [x] Default account per user (Memory tab), asked once, changeable by chat
- [x] Cancel = Status "void" (row kept, left out of totals); Status column added to existing sheets
- [x] Sheet writes happen after the reply, shown as receipt cards; failures shown, never silent
- [x] Sample notes to check the AI (`npm run ai-check`, costs a few cents)
- [x] `npm run ai-check` passes (19 checks)
- [x] Tested by the user on the phone

**How to test:** "ข้าว 60" → first time it asks for your usual account → receipt card ✓ and a row in
Transactions. Send "ข้าว 60" again → "⚡ saved rule, no AI used". "เปลี่ยนเป็น 80" → same row updated.
"ลบอันเมื่อกี้" → row stays, Status = void. "Zvorbleck 85" → it asks what that is. "เดือนนี้ใช้ไปเท่าไหร่" → total.

## Step 3 — slip photos and PDF statements with duplicate checks
- [x] Photo upload of slips/receipts/bills (shrunk on the phone, read by Sonnet 5.5, source "slip")
- [x] A photo matching a saved payment (same amount, ±2 days) is asked about, not saved twice
- [x] PDF statement import, any bank or card: opened on the phone with its password (never sent), text sent
- [x] Imported tab tracks account + month + file; the same file twice is refused
- [x] Duplicate checks in code (see Duplicates above), with unit tests
- [x] Close amounts asked about; notes not on the statement listed after an import
- [x] Unclear lines go to "To review"; answers settle them (add / same as a note / skip) and become rules
- [x] `npm run ai-check` covers a slip, a duplicate slip, a statement and a review answer
- [x] `npm run ai-check` passes (25 checks)
- [x] Long statements are sent in parts (one request each, within the server time limit)
- [x] Connection dropped while a statement is read: the app looks in the sheet, says it was saved and goes on with the
      next part; an error with Retry only when it wasn't. Drops and errors shown on the phone are in the server log
- [x] Switching apps during a reply: the server finishes it and the app shows it on return, also after the phone closed the
      app; Retry looks for the finished reply first (tests/reply-copy.test.ts)
- [ ] Switching apps, and scrolling with the keyboard open, tried on the iPhone by the user
- [ ] New photo and PDF viewer (swipe sideways, swipe down to close, zoom) tried on the iPhone by the user
- [x] Several files at once: up to 8 photos in one message, up to 10 PDF statements sent one after another (each its own
      request and duplicate check). Stop or an error holds the rest and names them; Retry goes on from there
      (tests/send-steps.test.ts)
- [x] Sent photos and statements show as small pictures in the chat; a tap opens them full screen, with pinch and double-tap zoom (a locked
      PDF asks for its password again). Copies only on the phone, deleted with "Clear chat"
- [x] Balance check: when the statement prints the money left after each line, code notices a line the AI skipped or read wrong
- [ ] Tested by the user on the phone with a real statement

**How to test:** 📎 → a transfer slip → receipt card with the amount and payee. Send the same slip again →
it asks if it's the same payment. 📎 → a bank or card PDF → type its password → "Import this statement" →
summary line (added / matched your notes / already in sheet / to review) and a short list of questions.
Answer them → "review items settled". Import the same PDF again → "already imported".

## Extra — month start day
- [x] Each user's month can start on their payday (`month_start_day` in Memory, set by chat, default 1)
- [x] Menu → "Months & credit cards" (also "Change dates" next to the dates on Overview): month start day, and each
      card's closing and due day, with the dates they give; the same settings as by chat
- [x] Credit card cycles worked out by code: this cycle so far, the last bill and what is still to pay of it, on
      Overview and in the chat; spending still counts on the day of purchase
- [x] AI checks for card cycles (tests-ai/cards.ai.ts, 2 checks) pass
- [ ] Tried on the phone by the user

## Merge — ideas from my old sheet
- [x] Categories tab per user (category, subcategory, kind), starts with the default list, editable;
      the AI and checks use only that list; Transactions has Subcategory + Description (raw text)
- [x] `npm run ai-check` passes with categories (26 checks)
- [x] Possible duplicates: code finds candidates (±7 days, close amount, any account), the AI judges them,
      each match is shown; per-user `duplicate_mode` "ask" makes the user decide with the AI's suggestion
- [x] A matched note with another date than the statement: the statement's date is suggested ("your date 10 Dec, the
      statement says 8 Dec") and changed only after the user says yes. Suggested only when code can see it printed
      (cards: only with both purchase and posting date) (tests/statement-dates.test.ts)
- [x] AI checks for asking about the date (tests-ai/statement-dates.ai.ts, 2 checks) pass; the bank one failed once in two runs
      (the note wasn't linked, probably the AI was unsure and left it in To review), so it now prints why
- [x] `npm run ai-check` passes with AI-decided matches (29 checks)
- [x] Accounts tab (name, type, last 4, statement day); every note, slip and statement uses an exact name from it;
      existing sheets get it filled from accounts already used; the AI sees how far statements are imported
- [x] Settings by chat: auto-save rules on/off; the user's own instructions for the AI
- [x] `npm run ai-check` passes with accounts and settings (34 checks)
- [x] Paybacks and refunds: money in under a spending category lowers that spending (not income)
- [x] Shared money: Shared tab (person, amount, they owe / I owe), record and settle by chat, open items in
      the AI's context; the AI tracks only when the user says so
- [x] `npm run ai-check` passes with shared money (43 checks)
- [x] Everything editable by chat: categories and subcategories (add, rename with past entries following, hide,
      unhide; usable in the same message), rules (turn off/on), accounts (close/reopen); nothing is deleted
- [x] `npm run ai-check` passes with list editing (49 checks)
- [x] Real deletes by chat (transactions, rules, categories, accounts, budgets, memory, review, shared): undo of
      what was just saved at once, anything else after the user's yes; merging categories = delete with move_to
- [x] `npm run ai-check` passes with deletes (53 checks)
- [x] While waiting: Claude's thinking summary streams live and each tool adds a step line written by code
      ("Recorded ข้าว ฿60"); folded into one line, also while waiting (a tap opens it)
- [x] `npm run ai-check` passes with thinking and steps (55 checks)
- [x] From the phone test: first account becomes the default in code; rename an account by chat (transactions,
      review items, imports and the default follow); "look it up" really searches the web (57 checks)
- [x] Second phone test: no repeated self-corrections; knows what can be done by chat (59 checks)
- [ ] Import from my old sheet (later)

## Step 4 — Memory tab, budget, in-chat charts
- [x] Memory tab used in context (payday, goals, debts)
- [x] Monthly budget and totals; budget cards in chat (Budgets tab; set by chat; per-day amount left)
- [x] Charts in chat: by category, trend per month, this month vs last (numbers computed by code)
- [x] `npm run ai-check` passes with budgets and charts (38 checks)

## Extra — people
- [x] People tab: name the user uses, names banks print, who (me / partner / family / friend / other), usual category; edited by chat
- [x] Statement lines name the person; the user's own name → Transfer; usual category used; else asked, naming them
- [x] "What was this?": the AI looks the record up (also by the printed text) and says what is known, never guesses
- [x] AI checks for people (tests-ai/people.ai.ts, 4 checks) pass

## Extra — habits, guesses, typos, a note about the user
- [x] Habits worked out by code (monthly payments, frequent buys with days and time of day), in the context
- [x] Clues for unknown lines (look_into, review items after an import); the AI guesses with how sure and why
- [x] Misspelled names: close spellings found by code, the AI fixes a clear one and asks otherwise; rename_merchant
- [x] Short note about the user in Memory (about_user), kept by the AI, editable, nothing sensitive
- [x] AI checks (tests-ai/habits.ai.ts, 4 checks) pass

## Extra — commitments and a readable sheet
- [x] Commitments tab: bills, subscriptions, memberships, installments (payments left), yearly insurance, debts
      paid back (still owed), monthly savings; saved by chat (save_commitment), deleted only with a yes
- [x] Code works out the monthly total (yearly ones / 12), income − commitments, what is due this month, what
      ends soon, and regular payments in the sheet not listed yet; advice and budgets start from these
- [x] AI checks (tests-ai/commitments.ai.ts, 3 checks) pass
- [x] Accounts named "Bank · Type · last 4"; a statement's printed account number decides its account
- [x] The sheet's look (header, bands, formats, colours, technical columns hidden), applied once per tab
- [x] One shop, several categories: a shop the user has used keeps its usual category and subcategory on
      statements (from their own history); a shop with several categories goes under the usual one and is
      listed as a guess; no rule for it unless the user says "always"; a correction against a rule → asked
      one-off or turn the rule off
- [x] AI checks (tests-ai/shops.ai.ts, 2 checks) pass
- [x] One-time sheet repairs removed (users start a new sheet instead). A new sheet is right from the start: column A
      never hidden, header styled only by a row-1 rule, 1 frozen row; checked on a real sheet, every tab, two saves each
- [x] Sheets from before that fix are repaired when the app opens (column A shown, the app's own header moved back to row 1),
      and a save that still lands above the header is repaired at once (tests/sheet-layout.test.ts)
- [x] Rows that copied the header's white text get their colours and formats back (once per old tab, and after a header move)

## Extra — going through things one by one
- [x] A list the user goes through one by one is kept in the Memory tab (work_list: title, ids, done) and shown
      with every message, so it isn't lost when the chat gets long; it ends when finished, stopped, replaced by
      a new list (the AI says which was dropped) or after 7 days unused. A "Going through · 7/23 ✕" bar on the phone
- [x] Review items settled elsewhere (an import, by hand) count as done; a "To review" list holds every open item,
      not only the 40 the AI is shown
- [x] Messages older than the last 30 are folded into a running summary, so the AI keeps the gist of a long chat
- [x] 20-30 messages of history instead of 10; search shows up to 300, oldest first if asked, with the total
- [x] AI checks (tests-ai/worklist.ai.ts, 4 checks) pass
- [x] A plain "yes" to "food or something else?" saves it as food instead of asking again; a payback in To review is
      saved from its statement line, then settles the debt (tests-ai/answers.ai.ts)
- [x] "Leave these for later": skipped items stay as they are and come back when the list ends; "for now"
      instructions (Memory for_now) are shown with every message until lifted, the list ends, or a week passes;
      the bar shows them and its ✕ drops them too
- [x] An answer right after the AI asked about an item is about that item (food or a place = what it was for;
      "อาหารมั้ง" is enough); AI checks (tests-ai/answers.ai.ts, 3 checks) pass on Haiku

## Extra — dashboard
- [x] Chat | Overview switch in the top bar (labeled, 44 pt); the bottom is only the text box. The chat stays
      mounted (a reply keeps streaming, typed text stays). Buttons at least 44 pt
- [x] Glass look on the bars, text box, buttons and menu (light and dark); content scrolls under the bars.
      Solid where the phone asks for less transparency or has no blur
- [x] Month: ‹ month › with glass arrows, tap the name for a month grid (any year), "Back to this month"
- [x] Changing month: card-shaped placeholders until it loads (never the old month under the new name);
      months already seen are instant (kept until the app closes), only the latest tap counts
- [x] Scrolled up in the chat: a glass ↓ above the text box jumps to the newest message
- [x] Debts: interest rate and how it is charged (on what is owed / flat hire purchase / none), payoff plan worked out
      by code (highest interest first, extra money, paid-off payments move on); AI quotes plan_debts, never its own math
- [x] Several tabs (computer): saving keeps the other tab's messages; open tabs update to match
- [x] Unsent text is kept on the phone and comes back after closing the app (text only, not attachments)
- [x] Copy button next to each message's time: copies the whole message as plain text, "✓ Copied"
- [x] Hover on a computer: pointer cursor, glass buttons lift (brighter, a little bigger), text fades, chart shows the amount
- [x] Pull to refresh moves with a transform (no stutter); the switch's pill slides and stretches
- [x] Buttons react on touch-down on iPhone (touchstart listener for :active), no double-tap wait
- [ ] Glass and the top switch tried on the phone by the user (keyboard: no gap, no jump)
- [x] Overview of one month, from the sheet by code (no AI, free): spent with last month at the same point, income
      and what's left, days left, what's waiting (review items, money owed each way, the list in progress),
      budgets, where it went, the last 6 months (tap a month), regular payments due
- [x] Tap a category (or its budget) for what is behind it: the change from last month and which shops caused it,
      its last 6 months (tap a month), by type, by shop or note, every entry (biggest or newest first), and
      "Ask why in the chat". "Everything else" opens into its categories. By code, no AI until you ask
- [ ] Category details tried on the phone by the user
- [x] Shows the last numbers at once (kept on the phone), refreshes when opened and after the chat saved
      something; pull down to refresh. Light and dark checked in a phone-sized screenshot
- [ ] Tried on the phone by the user

## Extra — calendar in the chat
Optional: whoever doesn't connect keeps the app as it was. Read only; no calendar screen, no new tab.
- [x] Phase 1, connect: menu button asks Google for the calendar (own events, read only); refusing or cancelling
      leaves the app working; Drive unticked at sign-in → says to allow it; `/privacy` page (Thai and English)
- [ ] Phase 1 tried by the user on the phone
- [x] Phase 2, recording: events near today (3 days back, 14 ahead) in the context; "จ่าย 1500" on a dinner day → asks
      about the dinner; slow or failing calendar → the reply goes on; rule notes never wait for it;
      `use_calendar` on/off by chat and with a Turn off / Turn on button in the menu (replaces the "Say …" hint)
- [ ] AI checks for phases 2 to 4 (tests-ai/calendar.ai.ts, 8 checks) pass, and notes.ai.ts still does
- [ ] Phase 2 tried by the user on the phone
- [x] Phase 3, forecast: `read_calendar` (other dates, up to 100 days) and `forecast_month` (sums by code, follows the month
      start day, works without a calendar), usual cost per kind of event (`event_cost_…` in Memory)
- [ ] Phase 3 tried by the user on the phone
- [x] Phase 4, insights and budgets that look at the calendar: "why was last week expensive" connects the days of an event
      with the spending on them; a budget suggestion sets money aside for next month's events; a trip's name goes in the
      notes once the user agrees; a search now comes with what it adds up to (bills apart, per day), by code
- [ ] Phase 4 tried by the user on the phone

**How to test phase 1:** do the Calendar steps in `docs/setup.md` first. Menu → Connect Google Calendar → allow → back in
the app with the same sheet and chat, the menu says "connected". Then sign out and in again: does it still say
connected? (If not, it offers Connect again.) Also try Connect → Cancel, and Connect with the calendar unticked:
the app keeps working and the menu still offers Connect.

**How to test phase 2:** put "ดินเนอร์วันเกิดเพื่อน" in the calendar today → "จ่าย 1500" → it asks if it was the dinner → "ใช่" →
saved under Food with the event in the note, and no rule for "จ่าย". "ข้าว 60" → saved as usual, no word about the dinner.
Menu → Turn off → "จ่าย 1500" → it asks what it was, without the dinner. "Use my calendar again" → the menu says On.

**How to test phase 3:** put a wedding and a trip in the calendar later this month → "เดือนนี้เงินจะพอไหม" → enough or not, by how
much, and what the wedding and the trip may cost. Check its numbers against Overview (spent so far, bills due).
"งานแต่งปกติใส่ซอง 1500" → remembered (Memory tab: event_cost_wedding), nothing recorded; ask again → it uses 1,500.

**How to test phase 4:** after a trip or a busy week that is in the calendar → "ทำไมอาทิตย์ที่แล้วใช้เยอะ" → it names the event and what was
spent on those days, with rent and bills apart → say yes to tagging them → "ทริป… หมดไปเท่าไหร่". "ตั้งงบเดือนหน้าเท่าไหร่ดี" → leaves room for
next month's events, and saves a budget only after you agree.

## Step 5 — reminders, then multi-user limits
- [ ] Daily evening push notification with budget left (later, user's call; plan: plain reminder, no amounts)
- [x] Anthropic workspace spend cap documented (docs/setup.md)
- [x] Per-user AI limit as prepaid credit (Upstash): owners in `ADMIN_EMAILS` unlimited; the owner's
      People & AI credit page invites/removes people (no redeploy), tops up, sets an exact credit, switches
      Prepaid/Unlimited, keeps a history, and sets the starting credit ($1.50) and warning ($0.50), all in US dollars;
      each change is also added to an "AI credit" tab in the owner's sheet. Friends see their own credit in the
      menu and a note when low; at $0 the AI isn't called (rule notes and Overview still work). A daily cron keeps the free database active
- [x] People & AI credit page shows what the AI cost was for (simple messages, questions, photos, statements, chat summaries),
      this month and last month, everyone together
- [ ] People & AI credit tried by the owner on the phone (first open copies `ALLOWED_EMAILS` in)
- [x] Sheet recovery: if a known sheet can't be found, ask instead of creating a new one (look again, open
      Drive trash, or start a new sheet on purpose)
- [ ] "Pick my existing sheet" with Google's file picker (skipped for now: needs a Google token in the browser; revisit with the old-sheet import)
