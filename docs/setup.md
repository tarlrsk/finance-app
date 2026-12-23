# Setup checklist

Env var **names** live in `.env.example`. Real values go in `.env.local` (local) and in Vercel's
Environment Variables (deployed). Never commit or paste them into chat.
`npm run check` shows which ones are still missing.

## 1. Local env file
- [x] `cp .env.example .env.local`
- [x] `AUTH_SECRET`: run `openssl rand -base64 33` and paste the result
- [x] `ALLOWED_EMAILS`: your Gmail (and later your girlfriend's/friends'), comma separated

## 2. Google Cloud (sign-in + Sheets)
In https://console.cloud.google.com :
- [x] Create a project ("Finance Chat"; created with gcloud)
- [x] **APIs & Services → Library**: enable **Google Sheets API** and **Google Drive API**
- [x] **Google Auth Platform → Branding**: app name "Finance Chat", your email as support + developer contact
- [x] **Audience**: User type **External**, status stays *Testing* for now. Add each person's Gmail under
      **Test users** (only they can sign in; max 100). Testing ends sign-ins after 7 days → sign in again weekly.
- [ ] Once `/privacy` is live: fill Google's app details, then **Audience → Publish app**
      (no more test-user list or weekly sign-in). `ALLOWED_EMAILS` still decides who can use the app.
- [x] **Data Access → Add scopes**: `.../auth/drive.file` (plus the default openid/email/profile)
- [x] **Clients → Create client → Web application**
  - Authorized JavaScript origins: `http://localhost:3000`
  - Authorized redirect URIs: `http://localhost:3000/api/auth/callback/google`
- [x] Copy Client ID → `GOOGLE_CLIENT_ID`, Client secret → `GOOGLE_CLIENT_SECRET` in `.env.local`

**Calendar (optional for each person, connected from the menu):**
- [ ] Same project: **APIs & Services → Library** → enable **Google Calendar API**
- [ ] **Google Auth Platform → Data Access** → add `.../auth/calendar.events.owned.readonly`
- Keep the same OAuth client. A new one would lose everyone's link to their sheet.
- While the app is in *Testing*, Google ends each connection after 7 days; publishing ends that. After publishing,
  people may see an "unverified app" warning they can continue past (allowed for under 100 users).

> On sign-in, Google may show "Google hasn't verified this app" → **Continue**. It's your own app.

## 3. Anthropic API key with a spending cap
In https://platform.claude.com (Claude Console; separate from a claude.ai subscription):
- [x] Add credits under **Billing**
- [x] Create a workspace `finance-chat` and set its **monthly spend limit** (e.g. $10)
- [x] Create an API key **in that workspace** → `ANTHROPIC_API_KEY` in `.env.local`
- [ ] Before inviting friends: raise the workspace limit to fit everyone (roughly $1–3 per active user a month;
      statements cost the most), and check **Usage** in the Console after the first week. The limit is the hard
      stop for the whole app: when it is reached, replies fail until next month or until it is raised.

## 3b. Upstash (who may sign in + AI credit)
- [x] Vercel → finance-app → **Storage** → **Upstash for Redis**, **Free** plan, region **US East (N. Virginia)**
      (next to the app's functions in iad1), eviction off, connected to the project. Vercel adds
      `KV_REST_API_URL` / `KV_REST_API_TOKEN` (and a few other `KV_*`/`REDIS_URL` names) by itself.
- [x] `ADMIN_EMAILS` in Vercel (Production + Preview): the owner's Gmail.
- [x] `ALLOWED_EMAILS` removed from Vercel (2026-12-21): people are added on **Menu → People & AI credit**.
      (Where it is still set, e.g. locally, it is copied in as Unlimited the first time an owner opens the page.)
- A daily Vercel cron (`vercel.json`, `/api/keepalive`) keeps the free database from being archived.
  Optional: a `CRON_SECRET` env var makes that route accept only Vercel's call.
- Don't change `AUTH_SECRET` without a plan: invite ids and locked names/emails in Upstash are made with it.
  (If it ever must change, the people can be invited again from the "AI credit" tab in the owner's sheet.)

## 4. Run locally
- [x] `npm install` then `npm run dev` → http://localhost:3000
- [x] `npm run check` shows everything green

## 5. GitHub (public repo)
- [x] Repo created and pushed: github.com/tarlrsk/finance-app (public)
- [x] Public is fine: secrets live only in `.env.local` and Vercel. Never put emails, keys or sheet IDs in code or docs.

## 6. Vercel (deploy + phone install)
- [x] https://vercel.com → **Add New → Project → Import** the GitHub repo (framework: Next.js, defaults are fine)
- [x] **Settings → Environment Variables**: add the same 5 names with your values (Production + Preview)
- [x] Deploy, note the URL (e.g. `https://finance-chat-xyz.vercel.app`)
- [x] Google Cloud → your OAuth client: add origin `https://<your-url>` and redirect URI
      `https://<your-url>/api/auth/callback/google`
- [x] On the phone, open the URL → **Android Chrome:** menu → *Add to Home screen* / *Install app*;
      **iPhone Safari:** Share → *Add to Home Screen*
