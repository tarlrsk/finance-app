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

**2026-12-19 · The Google Client ID is permanent** — by: user
Sheets are found by a tag and opened through `drive.file`, both tied to this app's OAuth client. Switching to a new
Client ID would make every user get a new empty sheet (old data safe but unreachable). If the secret leaks, add a new
secret to the same client and retire the old one; never replace the client.

**2026-12-19 · Google app stays in Testing for now** — by: user
Test users only (max 100), sign-ins expire after 7 days. Publish after adding a homepage and privacy page.

**2026-12-19 · Step 2 choices** — by: user
Default account is per user, kept in their Memory tab (`default_account`), asked once and changeable by chat.
Everyday items the AI is sure about are saved as rules automatically. Cancelling never deletes: Transactions got a
`Status` column (active | void); void rows stay but don't count.

**2026-12-19 · Step 2 design** — by: claude
- Routing is plain code: a note with an amount → Haiku 5.5 (effort low); questions/advice → Sonnet 5.5 (effort medium)
  with server-side refusal fallback on. A note whose label exactly equals a saved rule is logged with no AI call.
- Categories: the spec's list plus `Other` and `Income`. Transfer is never counted as spending.
- The sheet is read once per message (Transactions, Rules, Memory in one call) instead of caching it on the phone:
  always fresh across devices, about 0.3 s. *Differs from the spec's "cache totals when the app opens".*
- Writes are queued during the reply and written in one go after it (append/update only), then shown as receipts.
- Text is written with a leading apostrophe so chat input can never become a formula.

**2026-12-19 · Step 3 choices** — by: user
Statements from any bank or card the group uses (not one bank's format). PDFs have passwords. Lines the app
can't categorize go to the "To review" tab and are asked about together in one list.

**2026-12-19 · Step 3 design** — by: claude
- The PDF is opened on the phone with pdf.js; the password never leaves the phone. Only the text (laid out in
  columns) is sent, or pictures of the first pages when the text is unreadable (fonts without a text map).
  Any bank works because Sonnet reads the layout; no per-bank parser.
- The AI only lists the statement's lines. Code (`finance/statements.ts`) decides per line: already imported →
  skip; a note/slip with the same amount and account within ±2 days → link it (keeps the user's date and
  category, records the statement ref); same amount but another account → To review ("same one?");
  saved rule → add; AI sure → add; else To review. Money in must be Income/Transfer; refunds are asked about.
- Same file (SHA-256) twice → refused. Same account + month from another file → allowed; line checks catch doubles.
- Photos go to Sonnet 5.5 (amounts must be exact). A photo of a payment already in the sheet (same amount and
  type, ±2 days, any account) is not saved until the user confirms it's a separate payment.
- "To review" got three columns (Type, Ref, Source), added to existing sheets automatically.
- Strict tools allow at most 16 nullable fields in total (API limit), so `search_transactions` (all optional
  filters, read-only) is not strict; zod still checks every input. A unit test guards the limit.

**2026-12-19 · Month-end check against notes** — by: user
Notes logged during the month are checked against the statement. Added: a note with a close amount (within
฿20 or 10%, ±2 days) is asked about instead of counted twice ("same" corrects the note to the statement's
amount and account); notes for the account in the statement's dates that no line matched are listed after
the import (wrong account / cancelled / paid another way).

**2026-12-19 · Month start day** — by: user
Months can follow each user's payday: Memory `month_start_day` = 1-31 or `last`, set by chat, default 1
(calendar months). Chosen over a per-row "Counts in month" column (the user's own sheet has one) because
it needs no marking per salary. A period is named after the month most of its days are in, so with `last`
the salary on 31 Dec counts for January. Statement imports still record calendar months (Imported tab).
Also fixed: money in marked Transfer (card payment received) no longer counts as income.

**2026-12-19 · Categories are per user** — by: user
Categories live in each sheet's Categories tab (Category, Subcategory, Kind = expense | income | transfer),
not in code. New sheets start with the user's own list from their old sheet (Food … Installments, Salary,
Other income, Transfer) with subcategories. The AI's tools offer only that list; code rejects anything else.
"Transfer" always exists. Existing sheets get the tab with the defaults on next open. A rule whose category
was removed is ignored (the AI asks again). Import from the old sheet: later.

**2026-12-19 · Possible duplicates are decided by the AI, or by the user** — by: user
Fixed windows (±2 days, ฿20/10%) missed late card postings and merchant names like "TMN* BANGKOK" for a
7-11 note. Now code handles only certain cases (same ref, same date + amount + account), finds every possible
match (±7 days, within ฿20 or 30%, any account, top 3) and the AI decides same / different / unsure. Each match
is shown to the user ("↔ …") so a wrong one can be undone. Users who prefer to decide themselves set
`duplicate_mode` = "ask" (by chat): nothing is matched, each possible match goes to To review with the AI's
suggestion. Code still guards: only its own candidates, one note per line, undecided → To review.
Photos keep the simple ±2 days same-amount question.
The AI can't know what a cryptic statement name is ("TMN* BANGKOK" = TrueMoney at 7-11) unless told: when the
user explains one, it is saved in Memory as `name_…` and used for later statements and matches.

**2026-12-19 · Accounts tab and settings by chat** — by: user
Each sheet has an Accounts tab (Name, Type, Last 4, Statement day, Note). Code accepts only names from it
(case ignored, or the one account whose last 4 digits are given), so "Kasikorn"/"KBANK 1111" can't become
separate accounts; the AI maps nicknames and adds new accounts with save_account. One card can't get two
names (same last 4). A new user's first account is added when their first entry is saved; existing sheets get
the tab filled from the accounts already used. "Covered up to" is not stored: it comes from the Imported tab.
Renaming an account is not supported yet (old rows would keep the old name).
Settings live in Memory and are set by chat: `auto_rules` on/off (off: the AI asks before saving a rule) and
`instructions` (the user's own instructions for the AI, up to 1,000 characters, like a Claude project's
instructions; they can't override the rules about recording money, duplicates or never deleting).
Strict tools: with save_account added, the API rejected every request ("compiled grammar is too large", an
unpublished limit on all strict schemas together). save_account, save_memory and decide_matches are now
non-strict (zod still checks them); a unit test pins the list of strict tools.

**2026-12-20 · Budgets and charts** — by: Claude (user approved building step 4)
Budgets live in a Budgets tab (Category, Monthly budget, Note), one standing amount per spending category
plus "Total" for all spending; set by chat (set_budget) or in the sheet; 0 = none. The planned Summary tab
(Month, Category, Budget, Spent, Left) is dropped for new sheets: stored "spent" numbers would go stale.
Existing sheets keep theirs (tabs are never deleted). Cards (budget, categories, trend, compare) are computed
by code from the sheet; the AI only picks which card to show, so a chart can't show a made-up number. Up to 3
cards per reply. Charts use the validated palette slots 1-2; over budget / near budget use status colors with
an icon and text, and every bar has its amount written beside it.
Two prompt-only rules failed some AI runs, so code now enforces them: Thai bank nicknames ("กสิกร",
"Kasikorn" = KBank) map to the one account and a second name for it is refused unless the last 4 digits
differ; with auto_rules off, save_rule is refused unless the user's message asks for or agrees to a rule.

**2026-12-20 · Paybacks and shared money** — by: user (approved Claude's suggestion)
A payback or refund is recorded as money in under the spending category it belongs to (type income, category
Food): it lowers that category and is not counted as income. Statement lines still go to To review unless the
AI is sure. Who-owes-whom lives in a Shared tab (ID, Date, Person, Description, Amount, Direction they_owe /
i_owe, Status, Settled at, Transaction, Created at). The purchase is recorded in full; the owed part is tracked
until settled, and settling records the payback (or the user's own spending for i_owe). The AI tracks only when
the user says someone owes; users who never split costs never see it in chat. The tab itself is created in
every sheet (empty until used): making it optional would cost an extra Google request per message.

**2026-12-20 · A missing sheet is asked about, not replaced** — by: Claude (spec step 5)
If the remembered sheet can't be opened (trashed, deleted, access removed) and no other sheet made by this app
is found, the app shows "Your finance sheet can't be found" (look again / open Drive trash / start a new sheet)
instead of creating a new empty one. A sheet is still created automatically on a first sign-in: when neither the
sign-in cookie nor this phone (a marker kept after sign-out) has used one before.


**2026-12-20 · Reminders and per-user limits wait** — by: user
Push reminders and the per-user monthly AI limit are put off until after the phone test. When built, both use a
small key-value store on our side (Upstash Redis via Vercel) holding only usage counts and push subscriptions,
never money data; the reminder carries no amounts, so no Google sign-in is kept on the server. The Google file
picker is skipped for now (it would put a Google token in the browser).

**2026-12-20 · Categories, rules and accounts editable by chat** — by: user
Everything the user sets can be changed in chat, as in a Claude Project. Tools now take the category as plain text
and code checks it against the list as it is at that moment (it was a fixed list in the tool schema, which can't
change mid-reply), so "add Pets and log cat food 500" works in one message; typos are still refused. Nothing is
deleted: Categories, Rules and Accounts got a Status column (hidden / off / closed). A hidden category or closed
account keeps its old entries (totals unchanged) but can't take new ones; an off rule is ignored. Renaming a
category updates past transactions, rules and its budget; merging two categories is refused for now; Transfer
can't be renamed or hidden; the default account can't be closed until another is the default.

**2026-12-20 · Real deletes when the user asks** — by: user (replaces "never delete rows")
Like a Claude Project, the AI can delete rows (delete_rows): transactions, rules, categories/subcategories,
accounts, budgets, memory, review and shared items. Undoing one transaction the previous reply saved (or anything
made in this reply) goes at once; anything older or several items needs the user's yes, checked in code against
their message. A category or account still in use needs move_to (also how two categories are merged) or
with_transactions. Transfer, the last spending category and the default account can't be deleted. The sheet
store re-reads each row just before deleting and writes nothing if it changed; deletes run last, bottom row
first. Undo: the sheet's File → Version history. Hide / off / close / void stay for keeping history.

**2026-12-20 · Show what the AI is doing** — by: user
Requests use thinking display "summarized" (no extra cost: thinking is billed the same either way), streamed as
"thinking" events; each tool call adds a "step" line written by code from the real result, never by the AI.
Open while the reply streams, folded under it when done; kept on the phone, never sent back as history.
At the efforts we use (Haiku low, Sonnet medium) the model often skips thinking on easy messages, so thinking
shows mostly on harder questions and statements; effort was not raised for it.

**2026-12-20 · Fixes from the first phone test** — by: user
The AI once said it had looked something up and saved the default account when it had done neither. Now: a new
user's first account is saved as the default by code; the prompt requires web_search when the user asks to look
something up and forbids claiming searches or saves no tool result shows (the step list makes any gap visible).
Accounts can be renamed by chat (rename_account); before, the AI worked around it by closing the old account and
adding a new one.

**2026-12-20 · The AI trusts the sheet, not its earlier replies** — by: user
After one wrong claim, the AI "corrected" itself in every later reply and re-saved the default account each time.
Causes: the context said "Memory: nothing saved yet" (meaning other notes) while the default account was saved,
and the new no-false-claims rule made it re-check old replies. Now the context says the default is saved, saving an
unchanged value writes nothing, and the prompt says the context is the current truth: don't revisit or apologise
for earlier replies unless asked. The prompt also lists everything the user can do by chat, after the AI wrongly
said categories can't be added or deleted.

**2026-12-20 · People list** — by: user
Like a Claude Project that remembers "this name on my statement is Ize", a People tab lists who the user sends money
to: the name they use, the names banks print (several, ";"-separated), who they are (me / partner / family / friend /
other) and, only when the user says so, the usual category of money sent to them. Saved by chat (save_person),
deleted with delete_rows. On statements code names the person (merchant), sends lines to the user's own name to
Transfer > Own accounts and uses a person's usual category; otherwise the line goes to To review with a question
naming them. Saved rules still come first. Printed names shorter than 4 characters are only matched exactly, not
inside descriptions. A tab rather than Memory "name_…" keys: one row per person, editable in the sheet, and code can
match on it. Shop names keep using Memory "name_…". search_transactions now also searches the printed text, so the
AI can answer "what was this?" from what the bank wrote.

**2026-12-20 · Habits, guesses, typo fixes, a note about the user** — by: user
Like a Claude Project that remembers the user and helps with lines neither of them recognises.
- Habits are worked out by code from the sheet (habits.ts), never by the AI: monthly payments (3+ months, or 2 in a
  row, amount within 10%, day within 5) and things bought 4+ times in 90 days (how often, how much, weekdays or
  weekends, time of day from notes logged the same day). Shown in the context.
- Clues for an unknown line (look_into, and every To review item after an import): the same name or printed text
  before, the same amount in the last year, a monthly payment it fits, that day's other spending. The AI turns them
  into a guess with "very likely / maybe / no idea" and the reason, not percentages (a number would look more exact
  than it is), and records nothing until the user agrees.
- Typos: code finds close spellings of names already used (people, merchants, rules) in the same script, ignoring
  case, spaces, titles and Thai tone marks; the AI matches across Thai and English. One clear match → use it and say
  so; several or none → ask. rename_merchant makes one spelling; several records need the user's yes.
- A note about the user (Memory "about_user", under 1,500 characters), written by the AI like Claude's memory:
  routines, work, commute, plans. Visible in the sheet, shown as a step when it changes, nothing sensitive unless
  asked, removed when the user says "forget that".

**2026-12-20 · Show where the AI's memory of the chat ends** — by: user
The AI gets the last 10 chat messages (from a user message) plus a fresh read of the sheet. Once a chat is
longer, a thin divider sits above the oldest message the next send will include: "Older messages aren't sent to
the AI · what's saved in your sheet still counts". The divider and the request use the same function
(historyStart), so they can't disagree. Older messages are not greyed out (harder to read, and the line is enough).

**2026-12-20 · Long statements go in parts** — by: user
A 3-month statement (~350 lines) failed with "Load failed". The Vercel logs showed the request ran 156 s and
ended without a timeout: the iPhone dropped it. While the AI writes the lines into one import_statement call the
server sent nothing, and iPhone gives up on a connection that is silent for about a minute (the server then stops
too; nothing was saved, writes happen only after a reply finishes). Fix 1: the server says something at least every
15 s (a "ping"), and while a statement is written it sends "Reading statement… N lines". Fix 2, because ~350 lines
in one call would also come close to Vercel's ~5-minute limit: The phone now splits the PDF's text at page breaks into parts of
about 6,000 characters (~50-60 lines; statement-parts.ts) and sends them one after another, each its own request,
each saved when it finishes. Later parts repeat the statement's header (up to the first dated line) so the account
is known. Earlier parts get a one-line reply; the last part sums up and asks about all review items. A failed part
can be retried on its own; parts skip the "same file already imported" check (lines are checked one by one), and
a file's own earlier parts don't count as "months imported before". AI check: a 55-line part takes well under
3 minutes.

**2026-12-20 · Day dividers and message times** — by: user
"Today" / "Yesterday" / "Sat 19 Dec" where the day changes, and a small time under each message, from the time
already stored with every message. Not sent to the AI (it gets today's date in the context).

**2026-12-20 · Statement rows: the AI points at numbered lines, the code copies the text** — by: user
Most of a statement's cost and time was the AI writing every line out again as a JSON object (~60 output tokens a
line, output priced 5x input). Now the statement text goes to the AI with numbered lines, and import_statement takes
one short row per transaction, `line|date|amount|type|category|subcategory|merchant|ref|question` (~11 tokens). The
code copies the printed text from that line (without dates, times and amounts) into Description, and checks the
amount is printed on that line, so a wrong line number is sent back to the AI and nothing is imported until fixed
(statement-rows.ts). Statements sent as pictures still use the full `lines`. Parts doubled to ~12,000 characters
(~110 lines).

**2026-12-20 · What each reply costs** — by: user (asked to check whether the cost makes sense)
Vercel's free plan keeps no history of requests, and the app didn't record tokens. Now every reply adds up the
tokens of its AI calls and prices them at list prices (usage.ts): the phone shows it in the folded line under the
reply ("Thought · 3 steps · $0.04"), and the server logs one `ai-usage` line (sizes and cost, no text). Also the
whole request is now cached (top-level cache_control), so each tool step of a reply reads the context, statement
and earlier steps at a tenth of the price instead of paying again.

**2026-12-20 · A statement in parts takes two places in the history** — by: user
Each part was a message and a reply, so a 4-part statement used 8 of the 10 messages sent to the AI and pushed out
what was said just before it. Now the history folds a statement's later parts away: their messages are left out and
their one-line replies are joined to the first part's reply (chat-protocol.ts foldParts). The part being sent stays
as the newest message. The "older messages" divider counts the same way.

**2026-12-20 · Part size counts text, not padding** — by: user (after a real 3-month KBank import)
The real import came as 11 parts of ~30 transactions (10-23 s each, ~$0.98 in all): the phone pads PDF columns
with spaces, and the size limit counted them. Parts are now measured with runs of spaces squeezed (12,000
characters) and capped at 120 transaction lines, still cut at page breaks: a 3-month KBank statement is about 3
parts. Each part re-sends the sheet summary (~20k tokens written to cache, about $0.05 a part), so fewer parts
cost less.

**2026-12-20 · Sending a statement again adds nothing and asks nothing again** — by: user (found in their sheet)
The same 3-month statement was imported three times. Each time every unclear line went to To review again (~490
open items, most 2-4 times), and two different payments with the same date and amount (฿60 Yellow Line and ฿60 NTT
DATA on one day) were swapped: one skipped as a duplicate of the other, the other added twice. Now planImport also
checks To review ("inReview": skipped and counted), pairs lines that are surely the same row first (same date and
amount and the same bank codes like X1111, or the same reference within a day) and only then the rest by date and
amount, never pairing lines whose printed codes differ. A reference alone is no longer a duplicate: KBank repeats a
biller's code (the expressway's X3333 four times in one week). Rows must have exactly 9 fields (one part came with
a field too many, which put names in Ref).

**2026-12-20 · The printed time tells identical payments apart** — by: user (asked about two the same in one day)
Lines in one part are never compared with each other, so identical payments in one part are all kept. But each
part is checked against what earlier parts saved, so two identical payments on either side of a part break (฿60
parking at 08:01 and 18:30, same shop code) looked like one. The time now stays in the description, and a
different printed time means a different payment, even with the same code. A statement sent again has the same
times, so it is still recognised.

**2026-12-20 · Not sure it's the same payment → the chat decides or asks** — by: user ("if not sure you can ask")
A statement line with the same date, amount and account as a row already imported from a statement is skipped
only when the printed text shows it's the same (same codes or words), and added only when it's printed apart
(other time or other code). Anything in between (e.g. the saved row has no printed text) is no longer decided
silently: it becomes a possible match for decide_matches, so the AI judges it, the user does in "ask" mode, and an
"unsure" one is a question in To review ("Same as the row already imported from a statement …?").

**2026-12-20 · Accounts are named "Bank · Type · last 4"; the statement's printed number decides** — by: user
(like their own tracker) The first import named the account "MAKE by KBank", the bank's channel column (the app
the payment was made in), not the account. With several accounts at one bank, the last 4 digits are what tells
them apart. import_statement now reads the account or card number printed in the header: the account with those
digits is used whatever name the AI gave; an account without digits gets them; an account with other digits is
refused. New accounts are named like "KBank · Savings · 1111".

**2026-12-20 · The sheet gets a readable look, no dashboard** — by: user
Coloured header, banded rows, no gridlines, dates "1 Sep 26", amounts "1,234.00", income green / expense red /
transfers and void rows grey, the app's own columns (ID, refs, timestamps) hidden. Applied once per tab when the
app checks the sheet (a tab with banding is left alone). Only formatting: the app reads raw values by position,
so columns are not reordered. No dashboard tab: totals and charts belong in the app.

**2026-12-20 · Commitments: what the user must pay, in its own tab** — by: user ("insight or budget has to include
everything I owe") Regular payments live in a Commitments tab (name, kind, amount, monthly or yearly, due day,
account, last payment, still owed, status), not in free-text memory, so code can total them: yearly ones are spread
over 12 months, installments end on their last payment (the money that comes free is shown), and income − commitments
is in every context. Regular payments code finds in the sheet but that aren't listed are suggested, never added
without the user's yes. A one-off share with a friend stays shared money. The unused Summary tab was removed.

**2026-12-20 · One shop, several categories: the user's history decides, not a question** — by: user
A bank line names only the shop, so code looks at what this user put the shop under before: one category →
the same category and its most used subcategory (one shop never lands in two places by chance, and the user
isn't asked); several → the usual one, listed after the import as a guess they can fix. A rule would force
one category, so save_rule refuses for such a shop unless the user said "always". A correction that goes
against a rule makes the AI ask once: a one-off (keep the rule) or the shop varies now (rule off, kept).

**2026-12-20 · One by one: the list is written down, not left to the chat** — by: user
Going through many transactions one at a time (like a long Claude Projects chat) lost the thread once the request
fell out of the history. Instead of sending the whole chat every time (cost grows with every message), the list,
its order and how far the user got are kept in the Memory tab and shown with every message; the history went
from 10 to 30 messages for ordinary back-references. One list at a time; it ends when done, on stop (✕ on the
phone or by chat), when replaced, or after 7 days unused.

**2026-12-20 · "For now" instructions are written down too, and nothing skipped is lost** — by: user
"Skip Ta's for now" fell out of the chat history and the skipped items came back. Instructions for a stretch are
saved (Memory for_now) and shown with every message until the user lifts them, the list they belong to ends, or
a week passes; lasting ones stay in instructions. Skipped items are never dropped: they stay open, are listed when
the list ends ("now or later?"), marked when the user asks what's left, and asked about again after the week.

**2026-12-20 · Two people the bank prints the same way: ask, never pick** — by: user
A printed name ("นาย ต้น ส") can belong to two People when the user says they are different people; then it
names neither (lines with it are asked about), and it is never moved off one person to give it to the other.

## Chat | Overview switch at the top, not a bottom tab bar
Tried a floating tab bar under the text box: two glass pills stacked at the bottom looked odd (the user's
call), and it had to hide for the keyboard. The switch is now a labeled segmented control in the top bar
(each half 44 pt; switching is rare, typing is constant); the bottom is only the text box, set up as before
(home-bar space dropped while the keyboard is up). No logo or app name, and no bar behind the controls:
they float (like iOS 26) over a soft fade at the top edge, so content scrolling under them fades out. Glass only on bars and controls, never on cards or amounts (readability).

**2026-12-21 · Debt math in code, three ways a debt is charged, no laws in code** — by: user
The AI decides (which type a debt is, what to advise, what to ask); code does the arithmetic (plan_debts),
like Claude's code tool, because long interest sums done "in the head" go wrong. Three types: interest on what
is still owed (cards, house, personal loans; default), flat (car/motorbike hire purchase: interest is inside the
installments, never gets extra money; early payoff depends on the contract's discount), none (0%, family).
No legal rules (caps, discounts) are coded: the numbers come from the user's contract, and the AI checks a legal
rule on the web or sends the user to the lender instead of stating it from memory. A code runner for unusual
cases (refinancing, rate changes) can come later if needed.


**2026-12-21 · Invites and prepaid AI credit in Upstash; payments record in the owner's sheet** — by: user
Who may sign in and each friend's AI credit live in Upstash Redis (free plan, US East next to the functions),
not in sheets: it must be checked on every request, counted exactly when two replies finish at once, and the
server has no access to the owner's sheet while a friend chats. Chosen over Prisma Postgres for now (less code,
further from free limits); all Upstash code is in `credit-store.ts`, so moving to Postgres later is one file plus
copying a few KB. Move when chat or reminders start being kept on the server. What's stored: an HMAC id per
email, plan, credit in micro-dollars, name and email locked with AES-GCM, monthly use, last 100 changes. No messages or
money data. Owners (`ADMIN_EMAILS`) are always allowed and never limited; anyone else is refused when Upstash
can't be reached. Friends are prepaid (the owner tops up after being paid outside the app) or unlimited.
Credit is in US dollars (the user's call): a reply costs exactly what Claude charged, no exchange rate to keep
up; $1.50 starting credit, "running low" under $0.50. At $0 the AI isn't called; notes on saved rules and
Overview keep working; the last reply may go a little below 0. Every change on the page is also added to an "AI credit"
tab in the owner's sheet (the permanent record). Region stays iad1: chat makes several calls to Claude (US) per
message, so Singapore would gain little; measure before moving.

**2026-12-21 · One owner's sheet keeps the AI credit record, with a daily snapshot** — by: user
The app can write only to the sheet of the owner using it, and there are two owner accounts (both the user's).
So one owner is the "keeper" (the first to open People & AI credit; "Use mine" moves it): changes the keeper
makes go to their "AI credit" tab at once; changes by another owner wait in Upstash (locked) and are written
the next time the keeper opens the page. Opening the page also adds, once a day, a snapshot row per person
(credit left, this month, total), so the sheet has recent numbers and not only top-ups. AI replies themselves
are counted only in Upstash (friends' replies happen without the owner's Google access).

**2026-12-23 · Older messages are summarised, not dropped** — by: user
The AI silently forgot anything older than 30 messages, and nobody scrolls up to see the divider. Now the last 30 still
go word for word, and about every 20 messages Haiku folds the older ones into a short summary (gist, plans, decisions;
no transactions or totals: the sheet has those). It is written after a reply and before messages fall out, so there is no
wait and no gap; kept on the phone with the chat, cleared with it, and charged to the person's AI credit. The divider
shows only when older messages are not in the summary (offline, no credit). Claude's own threshold compaction wasn't
used: it starts at 50,000 tokens at the earliest, far above these chats.

**2026-12-23 · Calendar in the chat: optional, read only, nothing kept** — by: user
- Read only, the user's own events, main calendar (`calendar.events.owned.readonly`, `primary`). iPhone events count
  only if they are saved to that Google calendar.
- Asked for separately: normal sign-in still asks only for `drive.file`; a menu button asks for the calendar.
- Nothing from the calendar is stored by us: events are read when a message is sent, used for that reply, never
  logged. An event name reaches the sheet only as the note on a transaction it belongs to.
- Code does the sums, the AI does the judging (as with `plan_debts`).
- An event is a clue, not proof: the bot asks when unclear, and never records a payment just because an event exists.
- A calendar problem never blocks the chat: slow, refused or down → the reply goes on without it.

**2026-12-23 · Cancel at Google comes back to the app; sign-in links to the privacy page** — by: claude
Tapping Cancel on Google's page used to end on Auth.js's own plain sign-in page. Now it returns to the app, still signed
in if they were (`pages.signIn` in `auth.ts`). The sign-in screen has a small link to `/privacy`.

**2026-12-23 · A Turn off button for the calendar, in the menu** — by: user
Not only by chat. It switches `use_calendar` off, so the app stops asking Google for events; Google's own permission stays,
because Google can only remove it together with Drive (the sheet). The menu links to Google's page for that. Comes in phase 2.
Google Calendar only: no iCloud (needs a special password) and no Outlook (a separate sign-in) unless someone needs it.

**2026-12-23 · What a forecast counts** — by: claude
From the plan: spent so far + commitments still to come + everyday spending (per day, the middle one of the last 3 full months,
without commitments) + events, against the Total budget or else the average income. Choices made on the way:
- A commitment counts as paid when a payment has its name (half to double the amount: electricity varies) or, from ฿300, the
  same amount within 5 days of its due day. A smaller one is matched by name only, or lunch could pass for a subscription.
- Due earlier this month but not in the sheet: not added in, but the AI is told to mention it (paid, or just not recorded?).
- Against income, only savings and debt commitments come off, not every transfer: a card bill payment is a transfer too, and
  its purchases are already counted as spending.
- An event with "จ่ายแล้ว" or "paid" in its title is left out by code; a trip that crosses into next month counts where it starts.

**2026-12-23 · A search says what it adds up to** — by: claude
search_transactions now returns the sum of every match (transfers left out, paybacks taken off), how much of it is regular
bills, and the rest per day, so "฿4,200 on the days of your trip" is added up by code, not by the AI. Regular bills are the
commitments plus payments from ฿300 that come once a month and aren't commitments yet (a weekly shop doesn't count as one).

**2026-12-26 · Row ids are running numbers: t_0001, r_0001, s_0001** — by: user
The random ids (`t_k3x9qa`) were hard to follow by eye. New rows in Transactions, To review and Shared count up, per tab in
each user's own sheet: the last number found + 1 (after `t_9999` comes `t_10000`). Old rows keep their ids. Not a date or a
timestamp (wrong after a date is corrected, or too long to read), and no second hidden key (too much for this app).
- A number still named in the chat, the Memory tab or a review question isn't given to a new row, even if its row was deleted.
- Two rows with one id (two devices saving at once, or a row copied by hand) all get new numbers at the next message, and the
  shared id is refused: the AI must say which row it means. So a change can't land on the wrong one.

**2026-12-26 · Sent photos and PDFs can be seen and opened in the chat** — by: user
File names alone were hard to follow. Copies are kept on the phone only (IndexedDB), never in the sheet or on our server; not
on other devices, and not for messages sent before this. How (by claude):
- The photo is kept as it was sent (shrunk); the PDF as it came, so one with a password stays locked and asks for it each time.
  The password is never kept. The small picture of the first page can be read without it.
- The latest 200 files or 150 MB; the oldest go first, when the app opens. "Clear chat" deletes them all.
- Retry still asks to attach the file again.

**2026-12-26 · No `theme_color` in the app manifest** — by: Claude (please review)
Chrome on Android paints the gesture bar under an installed app with the manifest's `theme_color`. There is only
one, with no dark version, so dark mode had a white strip at the bottom. Without it, that bar uses Chrome's own
light/dark color, which may be a slightly different shade from our page. The top bar is still ours (`layout.tsx`).

**2026-12-26 · Credit card cycles next to the month, not instead of it** — by: user (asked for it), claude (how)
Each card has a closing day and a due day (Accounts tab, new last column "Due day"), set in the menu or by chat. 31 = the
last day of every month. Spending still counts on the day of purchase; the cycle is a second view, so a bill is never
counted twice. Added up by code from the sheet, so the bank's bill can differ (fees, installments, posting dates).
- Paid = Transfers after the closing day: money in on the card, or money out of another account to the card's name. The
  same payment on both statements (same amount, within 5 days) counts once.
- Only the last bill is followed up; an older unpaid one isn't carried over.
- save_account now keeps what is saved when a field is left empty (before, telling it a closing day could wipe the last 4
  digits or the note).
- Settings that were only known to people who asked the chat now have a page: menu → Months & credit cards.

**2026-12-26 · A "To review" list follows the To review tab** — by: user (the chat kept asking about 40 settled items)
The list only knew what was ticked off in it, so items settled by an import still counted as waiting. Now a resolved review
item counts as done, and a list with nothing left is emptied at the next message. The AI sees only the 40 oldest open items;
when it starts a list with all of those, code adds the rest. A smaller choice ("the first 10") stays as chosen.

**2026-12-26 · The app repairs a sheet whose rows went above the header** — by: user (asked for the fix), claude (how)
Statement imports "failed": they were saved, but above the header, where row 1 is never read. Cause: column A hidden, so
Google's append sees an empty tab. The repair for this was removed on 2026-12-20 on the assumption that everyone starts a new
sheet; a sheet from 2026-12-19 was still in use. The repair is back, and stays, since anyone can hide column A by hand:
- When the app opens: column A is shown again, the app's own header (exact copy only) moves back to row 1, and frozen rows go
  back to 1. Rows only move; nothing is deleted or overwritten. A header the user changed is still only reported.
- Right after a save that landed in row 1: the same repair. If the same message also deletes rows, their row numbers are
  shifted by the rows added above them (before, the wrong rows could have been deleted).

**2026-12-26 · The app also repairs the text colours of those rows** — by: user (asked for it), claude (how)
Rows that had been above the header were white on white: the first look (2026-12-20) made the header white by cell format, and
rows added next to it copied that. The colour rules had been pushed down too. Column A was hidden in that first look only for
tidiness (IDs are for the app, not people); it is narrow instead since the same day, because hiding it is what misplaces rows.
- Repaired once per tab that lacks the "row 1 only" header rule, and in a tab whose header was just moved back to row 1.
- Bold and text colour are cleared and the app's rules and date/amount formats set on every row. This also clears bold or
  colours the user put on text there; their own rules, fills, widths and all values stay. A tab whose header they changed is
  left alone.

**2026-12-26 · A statement suggests the date of a note it confirms; the user decides** — by: user
A match corrects the amount and account but keeps the user's date (step 3 design), so a wrong day stayed wrong. First built as
an automatic correction; the user wants to be asked first. Now the date is only suggested, and changed after a yes in the
next message (code refuses a change in the same reply as the statement). How (by claude):
- Suggested only when code has seen the date printed on that line (or on the dated line above it), never only the AI's reading.
- Bank, wallet, cash: the printed date. Card, or an account of kind "other": only when the line prints two dates; the earlier is
  the purchase. With one date it may be the day the bank processed it, so the chat only mentions it.
- Statement sent as pictures: nothing to check against, so it is only mentioned.
- A To review line the user calls the same payment: suggested on bank, wallet and cash accounts, with the date the AI read (the
  sheet doesn't keep whether it was checked).
- Still true: a note more than 7 days off isn't found as a match, so it can end up twice. And a note that keeps another date
  than the statement isn't recognised for sure when another file with the same days is imported.

**2026-12-26 · A dropped connection isn't a failed import** — by: user (approved), claude (how)
A statement part was read and saved in 60 s, but the phone showed an error, so it was sent and paid for again (nothing was
added twice). Probably the connection dropped; the log couldn't tell. Now:
- Each reply starts with the server's time. If the connection drops while a statement is read, the phone asks
  `/api/import-status` for up to ~40 s whether the Imported tab has that file from that time on. If so, it says so and sends
  the next part; else the error and Retry, as before. Only for statements: other messages leave no such mark in the sheet.
- The Imported row is written after all other new rows (it was at the same time), so it means the lines really are saved.
- A reply that ends without "done" counts as dropped; one that drops after "saved" counts as finished.
- Logged: the phone leaving (Stop looks the same to the server), every error text sent to the phone, and errors only the phone
  sees (`/api/phone-error`: the browser's error, seconds, whether the app was in the background). No message text, file
  names, amounts or emails.

**2026-12-26 · A plain "yes" about a review item takes the guess the chat named** — by: user (approved), claude (how)
"Food or something else?" + "yes" was asked again, probably because the rule for unclear answers before a delete was applied
to review items too.
- For what an item was, "yes" = the one guess named; asked again only when two or more were named. It can be changed later.
  Deletes still ask again. The chat now asks "ค่าข้าวใช่ไหม?" or an open question, never "X or something else?".
- A payback waiting in To review is saved from the statement line and then settles the shared item. Skipping the line and
  recording the money apart loses its link to the statement.

**2026-12-26 · Tap a category on the Overview to see why it is high** — by: user (asked for it), claude (how)
The Overview showed only how much per category. Now a sheet shows what is behind it, all by code (free).
- This month is compared with the same days of last month, an earlier month with the whole month before it.
- "Mostly from" names the one or two shops that moved most in the same direction as the total.
- Shops are grouped like elsewhere (case, spaces and branch numbers ignored); without a shop, by the note.
- The entries come with the Overview's numbers, so a category opens at once, but they are not kept on the phone: the copy
  there holds only totals, as `/privacy` says.

**2026-12-26 · Several statements at once, up to 8 photos** — by: user (asked for it), claude (how)
Only the last PDF picked was kept, and only the last 4 photos, without saying so.
- PDFs go one after another, like the parts of a long statement: one account per request, and each sees what the one before saved.
- The typed note and the photos go with the first statement only, so "lunch 60 too" is not recorded once per file.
- Stop, or an error, holds the statements after it and names them ("Not sent yet: …"). Retry goes on from there while the app
  stays open; after a reload they are attached again.
- Each statement still asks its own questions as it goes; what isn't answered waits in To review.
- The picture size is checked before sending, so a photo can still be removed. Extra files are refused with a message.
- PDFs are opened one at a time: they share one PDF.js worker, and closing one shuts it for the others.

**2026-12-26 · Stop really stops the AI** — by: user (approved), claude (how)
Stop only closed the phone's connection. Vercel doesn't tell the server about that unless the app opts in, so the AI most likely
went on writing, and costing. (Corrects the 2026-12-20 note that the server then stops too.)
- The phone now also sends the reply's id to `/api/chat/stop`. It is left in Upstash for 15 minutes; the running reply looks every
  1.5 s. Keyed per person, so nobody can stop someone else's reply.
- Not Vercel's own setting (`supportsCancellation`): it can't tell Stop from a dropped connection, and a statement must still be
  saved when the connection drops.
- What was finished before Stop is still saved, as the message says.
- A reply cut short is charged for what it used: input as Claude reports it, output estimated from the text that had arrived (hidden
  thinking isn't seen, so rather too low). Before, the cut-off call wasn't counted at all.

**2026-12-27 · Cheaper replies: more on Haiku, more read from the cache** — by: user (approved), claude (how)
Replies cost too much. Two things paid the full price for no gain:
- "ช่วยจดข้าว 60" went to Sonnet because of the word "ช่วย", and so did "ขอบคุณ". Notes asked for that way, and messages that are
  only thanks or an OK, now go to Haiku. Questions, advice, photos and statements stay on Sonnet.
- The sheet summary came before the chat, so each saved transaction made Claude read the summary and the whole chat again at the
  full price. It is now in two parts: what rarely changes (settings, rules, categories, people, accounts) before the chat, and the
  rest (`<app_data>`) after the newest message. It helps when messages follow within 5 minutes.
- Old messages fall out of the history 10 at a time, so the AI sees the last 20-30; the running summary still covers the rest.
- The live part is a text block, not a "system" message in the chat: Sonnet's fallback model may refuse those.
- Not done: keeping the cache for an hour. Writing it costs 2x instead of 1.25x, so it pays off only when messages often come 5-60
  minutes apart. Look at the times of the `ai-usage` log lines first.

**2026-12-27 · Gemini: not now, maybe for photos later** — by: user (asked), claude (compared)
Prices that day per 1M tokens, in / out / cached: Sonnet 5.5 $2 / $10 / $0.10; Gemini 3.8 Flash $1.50 / $7.50 / $0.15 (from 1 Jan
2027; half until then); Gemini 4 Hydrogen $1.50 / $7.50 / $0.075; Gemini 3.5 Flash-Lite $0.30 / $2.50 / $0.03; Haiku 5.5
$0.10 / $0.50 / $0.01.
- About 25% cheaper than Sonnet, but dearer than Haiku. Third-party tests put Sonnet well ahead overall, about equal at using tools,
  and Gemini 3.8 Flash slightly ahead on pictures. None of them used Thai slips.
- Switching means a second AI connection, and slips going to a second company (then `/privacy` must say so). Never the free tier:
  Google uses what is sent there to improve its products.
- Look again if photos are still a big part of the cost after a week with the changes above; then test it on slips only.
- Photos stay on Sonnet, not Haiku: in the small tests found, Haiku 5.5 was much weaker at reading scans, and code can't check a
  photo's amount. Statements could move to Haiku after one is compared line by line on both.

**2026-12-27 · A card bill is saved even when the card isn't named** — by: user (asked for the fix), claude (how)
"จ่ายบัตรเครดิต 15000" was usually not saved when the app didn't know which card. With one open card it is that one; with none or
several, the payment is recorded at once without the card's name, and the reply asks which card it was. Until it is answered, that
card's bill doesn't show as paid.

**2026-12-27 · To review items are sent only when needed** — by: user (asked), claude (how)
Up to 40 open items went to the AI with every message, also with "ข้าว 60". Now with more than 5 open it gets only how many there
are, and reads them itself (`read_reviews`) when the message may be about one.
- The list is still sent when the app's last reply asked something (the message is probably the answer) and with the last part of a
  statement, which asks about the items of all parts.
- 5 or fewer are always sent: that costs less than looking them up.
- `read_reviews` can also search, so an item past the oldest 40 can be found.

**2026-12-27 · Simple spending lookups go to Haiku** — by: user (asked for a cheaper first question), claude (how)
The first Sonnet message after a break of 5 minutes costs about $0.08, nearly all of it for reading the fixed instructions and tools
(~28,000 tokens). Haiku reads them for about 1/20 of that.
- Only a short question for one number about past spending ("เดือนนี้ใช้ไปเท่าไหร่", "how much did I spend on food?"): code does the sums,
  the AI only says them. A word that asks for more (should, why, compare, left, next month, budget…) keeps it on Sonnet.
- Insight, advice, planning and forecasts stay on Sonnet, so a first question of that kind costs the same as before.

**2026-12-27 · AI cost by kind on the owner's page** — by: user (asked), claude (how)
Vercel keeps logs for only 1 hour on the free plan, so `ai-usage` lines can't show a week of real use. Each charge now also adds to one small
Upstash hash per month (`fc:kinds:<month>`: replies and cost per kind).
- Everyone together, not per person: enough to see what to make cheaper, and it says nothing new about a friend.
- 3 more commands per AI reply; the free plan has 500,000 a month and 250 MB. Each month deletes itself after ~13 months.
- If this count fails, the credit is still charged. Use from before this went live is not in it.

**2026-12-27 · Balance check on statements** — by: user (asked), claude (how)
Nothing noticed when the AI skipped a line of a PDF. Code now finds the lines that surely are transactions (old balance ± amount = new balance)
and looks for each in the AI's rows (`balance-check.ts`). No AI call and no change to the prompt.
- A line missing, or with the wrong amount or direction: nothing is saved and the AI is asked once to send the rows again (this costs a
  little, only then). Still wrong the second time: it is imported and the user sees which lines to look at.
- The result is always shown with the import: ✓ with the number of lines, ⚠ with the lines, or that there was no balance to check.
- Not checked: statements without a balance on each line (most credit cards), and statements sent as page pictures.

**2027-01-01 · A reply survives switching apps** — by: user (approved), claude (how)
The iPhone cuts the connection when the user switches to another app. The log showed a chat "Load failed" after 34 s in the background;
the server finished a reply 9 s later, paid for and never seen.
- The server keeps the finished reply in Upstash, locked like names and emails, until the phone says it has it, 15 minutes at most. This is the
  one exception to "money data lives only in the user's sheet"; `/privacy` says so. A stopped reply isn't kept.
- "running" is noted when the message arrives, so the phone can tell "still writing" from "never got there". If Upstash fails, replies work as before.
- The phone also looks when iPhone closed the app meanwhile (the unfinished reply is marked `pending` in the saved chat), and when a
  connection stays silent for 20 s after coming back.
- Retry after a drop looks for the finished reply first. If it is gone, the app says to check the sheet before sending again.
- About 5 more Upstash commands per reply (the free plan has 500,000 a month).
- "AI credit has run out" is now said in words instead of "The AI request failed (400)".

**2027-01-01 · Messages scroll with the keyboard open** — by: user (asked, like LINE), claude (how)
Any drag on the messages used to close the keyboard. Now it closes only when the finger pulls down into the text box. iOS slides the page up
for the keyboard, so room is added above the oldest message once the keyboard has settled; at either end the drag is held, else iOS
would move the whole page.

**2027-01-01 · Photo and PDF previews like a phone's own** — by: user (asked for a redesign), claude (how)
Every file was cropped into the same narrow box, and the viewer was a plain page with a bar and a "Zoom in" text button.
- Chat: one photo keeps its own shape (fixed height, so the chat doesn't jump), several are one grid, a PDF is a file card. The strip above
  the text box uses the same pieces.
- Viewer: dark, full screen. Swipe sideways between the photos of a message, down to close; pinch or double-tap to zoom; a tap hides the
  buttons. A PDF shows its name and "Page 2 of 6". The "Zoom in" button is gone. With a mouse there are ‹ › buttons.
- Opening and closing (the user asked for it to be fast): a photo grows out of its small picture in 0.24 s and goes back into it in 0.2 s
  (`fly.ts`). The small picture shows at once and the sharp one replaces it, for a PDF's first page too. Zoomed in, or with "reduce motion"
  on, it only fades.

**2027-01-01 · Smoother drags (refresh, sheets, viewer)** — by: user (said they felt laggy), claude (how)
Most likely cause, from the code (not measured on an iPhone): Safari redrew the whole page or sheet for every finger move.
- What moves has its own layer (`will-change`): the Overview only from the first pull until it is back, sheets and the viewer while open.
- The Overview glides back before React renders again. Letting go carries on at the finger's speed (`swipe.ts`, 0.13-0.24 s).
- The glass blur and the sheet's shadow stay (the user doesn't want to lose the look). If it is still laggy: drop the shadow while
  dragging, then the blur. Not ours to fix: Low Power Mode (about 30 frames a second), and web apps usually get 60 where native apps get 120.

**2027-01-01 · All simple lookups go to Haiku** — by: user (approved), claude (how)
"เหลือเงินด้วยหรอเดือนที่แล้ว" cost $0.12: 14 of 15 everyday questions went to Sonnet, because only "how much did I spend" counted as a lookup.
- Now also: one category or income in a period, what was bought, how many times, paid yet, who owes whom, what is left in a budget or of a
  month that is over. Each has its own pattern in `notes.ts`; what fits none of them stays on Sonnet.
- Still Sonnet: why, advice, comparing, plans, what is left of this month (it depends on what is still to come), and prices not in the sheet.
- `ai-check` (lookups, twice): every answer had the sheet's numbers; $0.0004-0.004 each. Answers are shorter, without unasked advice.

**2027-01-01 · Thinking stays folded while waiting** — by: user
It opened by itself during every reply, which was annoying. Now one line ("Working · 1 step") until tapped; what is being done right now still
shows next to the dots.

**2027-01-01 · ▾ buttons to sort and filter the Transactions tab** — by: user (asked), claude (how)
New entries go at the bottom, so the tab is in the order they were saved, not by date. The user wants to sort it themselves.
- Google's basic filter, added when the app opens. Not a Table: Google's docs don't say how one goes with the app's colours and the way it adds
  rows. Left alone when the user has a filter, made it a table, or rearranged the columns. If they remove it, it comes back.
- Sorting there really moves rows, and the app changes an entry by row number. So it now reads the IDs again right before changing entries
  and follows one that moved; if it can't tell which row it is, nothing is written. Deletes already checked this.

**2027-01-01 · Unclear or misspelled messages: Haiku decides "simple or hard?"** — by: user (approved), claude (how)
The words in `notes.ts` can't know every typo, and a simple question they missed went to Sonnet ($0.08-0.12 instead of under $0.005).
- Words still decide when they are clear, with no wait. Else Haiku sees only the message and the end of the last reply, and says one word
  (`triage.ts`). Hard, unsure, an error or more than 2 s = Sonnet. Its cost is part of the reply's cost.
- Changing or deleting saved records, and what is left of this month, count as hard.
- A wish with an amount ("อยากเก็บเงิน 50000 ทำไงดี") was taken for a note and went to Haiku; now it is checked too.
- Measured (`tests-ai/triage.ai.ts`, 41 messages, most misspelled, 3 runs): no wrong answer from the check, 0.6 s on average, 0.73 s at most, $0.00005 each.

**2027-01-01 · Colours: neutral, like the iPhone's own apps** — by: user (chose it from pictures)
Replaces the warm look of December (cream `#f8f7f3`, brownish dark `#1d1c1a`). Light page `#f2f2f7`, dark page pure black with `#1c1c1e` cards;
green, charts and layout are unchanged. All of it is in the tokens in `globals.css`, plus the page colour in `layout.tsx` and `manifest.ts`.
- Small grey text is `#69696e` (not Apple's `#6e6e73`) and "running low" `#8a5f00`: easier to read on the new grey.
- In dark mode a sheet has a thin edge line: its shadow can't be seen on black.
- If pure black feels too strong at night: a very dark grey for `--background`.

**2027-01-02 · The app is called "KaiEastTa"** — by: user
Replaces the temporary "Finance Chat", for both the app name and the icon label. The `finance-chat:v1:…` phone storage keys and the
`financeChat` Drive tag keep the old name on purpose: changing them would lose chats and sheets. Existing sheets keep their old title.
Still to do by hand: the app name on the Google consent screen.

**2027-01-02 · The icon is a bald chicken at sunrise** — by: user (chose it from pictures)
The name as one picture: Kai = ไก่ (chicken), East = the sunrise, Ta = ต๊ะ (the shiny bald head). Also on the sign-in and loading screens in
place of the ฿ square. The app's colours stay neutral and green: white text on yellow is hard to read, and yellow already means "running low".
Drawn in `scripts/make-icons.mjs` (`npm run icons`).
