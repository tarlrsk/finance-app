# Finance Chat

A chat app for tracking personal spending in Thai or English (amounts in THB). Installable to a phone's
home screen. Each user signs in with Google and their money data lives in their own Google Sheet.

- **Stack:** Next.js 16 (PWA), Auth.js (Google), Google Sheets/Drive REST, Claude API, Vercel
- **Spec and progress:** [`docs/spec.md`](docs/spec.md) · **Decisions:** [`docs/decisions.md`](docs/decisions.md)
- **Setup:** [`docs/setup.md`](docs/setup.md)

```bash
# copy the example env file to .env.local and fill in values (see docs/setup.md)
npm install
npm run dev     # http://localhost:3000
npm run check   # is everything in place?
```
