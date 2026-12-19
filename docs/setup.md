# Setup checklist

Env var **names** live in `.env.example`. Real values go in `.env.local` (local) and in Vercel's
Environment Variables (deployed). Never commit or paste them into chat.
`npm run check` shows which ones are still missing.

## 1. Local env file
- [ ] `cp .env.example .env.local`
- [ ] `AUTH_SECRET`: run `openssl rand -base64 33` and paste the result
- [ ] `ALLOWED_EMAILS`: your Gmail (and later your girlfriend's/friends'), comma separated

## 2. Google Cloud (sign-in + Sheets)
In https://console.cloud.google.com :
- [x] Create a project ("Finance Chat"; created with gcloud)
- [x] **APIs & Services → Library**: enable **Google Sheets API** and **Google Drive API**
- [ ] **Google Auth Platform → Branding**: app name "Finance Chat", your email as support + developer contact
- [ ] **Audience**: User type **External**, status stays *Testing* for now. Add each person's Gmail under
      **Test users** (only they can sign in; max 100). Testing ends sign-ins after 7 days → sign in again weekly.
- [ ] Later, after deploying: add a homepage + `/privacy` page, fill Google's app details, then **Publish app**
      (no more test-user list or weekly sign-in). `ALLOWED_EMAILS` still decides who can use the app.
- [ ] **Data Access → Add scopes**: `.../auth/drive.file` (plus the default openid/email/profile)
- [ ] **Clients → Create client → Web application**
  - Authorized JavaScript origins: `http://localhost:3000`
  - Authorized redirect URIs: `http://localhost:3000/api/auth/callback/google`
- [ ] Copy Client ID → `GOOGLE_CLIENT_ID`, Client secret → `GOOGLE_CLIENT_SECRET` in `.env.local`

> On sign-in, Google may show "Google hasn't verified this app" → **Continue**. It's your own app.

## 3. Anthropic API key with a spending cap
In https://platform.claude.com (Claude Console; separate from a claude.ai subscription):
- [ ] Add credits under **Billing**
- [ ] Create a workspace `finance-chat` and set its **monthly spend limit** (e.g. $10)
- [ ] Create an API key **in that workspace** → `ANTHROPIC_API_KEY` in `.env.local`

## 4. Run locally
- [ ] `npm install` then `npm run dev` → http://localhost:3000
- [ ] `npm run check` shows everything green

## 5. GitHub (public repo)
- [x] Repo created and pushed: github.com/tarlrsk/finance-app (public)
- [x] Public is fine: secrets live only in `.env.local` and Vercel. Never put emails, keys or sheet IDs in code or docs.

## 6. Vercel (deploy + phone install)
- [ ] https://vercel.com → **Add New → Project → Import** the GitHub repo (framework: Next.js, defaults are fine)
- [ ] **Settings → Environment Variables**: add the same 5 names with your values (Production + Preview)
- [ ] Deploy, note the URL (e.g. `https://finance-chat-xyz.vercel.app`)
- [ ] Google Cloud → your OAuth client: add origin `https://<your-url>` and redirect URI
      `https://<your-url>/api/auth/callback/google`
- [ ] On the phone, open the URL → **Android Chrome:** menu → *Add to Home screen* / *Install app*;
      **iPhone Safari:** Share → *Add to Home Screen*
