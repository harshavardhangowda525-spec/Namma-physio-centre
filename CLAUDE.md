# Namma Physio Centre: working rules for AI coding sessions

Two separate products, no shared code:
- `website/`: public Next.js site, live at https://nammaphysiocentre.in (Hostinger custom apex domain; note `www.nammaphysiocentre.in` redirects `307` to `/`, so always use `https://nammaphysiocentre.in` without `www.`) and https://namma-physio-centre-psi.vercel.app (Vercel project `namma-physio-centre`). Booking data in Neon project `namma-physio-website`.
- `billing-desktop/`: private billing app. Since Nov 30, 2026 (owner-approved) it runs **online** for phone use: Vercel project `namma-physio-billing` (root `billing-desktop/`, function `api/index.ts`, static `dist/`) + Neon project `namma-physio-billing` (Singapore; Mumbai not offered). Login + one-time setup code, AES-encrypted signatures, daily backup snapshots. Locally/tests it uses PGlite (in-process Postgres). The GitHub Pages demo (`gh-pages`) is a separate fictional sandbox; never put real data there.

Active branch: `claude/laughing-turing-saug5v` (Vercel's production branch is `main`; production deploys so far were made from this branch).

## Rule 1: keep the handoff file current (session limits)
Sessions can stop without warning (usage limits, restarts). Make sure work can always be resumed in another tool (e.g. Antigravity) from GitHub alone:
- Whenever you commit, also update `docs/HANDOFF.md`: current state, what was just done, what's in progress, the exact next steps, and any open questions. Commit it together with the work, then push.
- Never leave important progress only in the chat or uncommitted on disk.
- At the end of any substantial piece of work, and whenever the user asks, give the user the **continuation prompt** from `docs/HANDOFF.md` (section "Continuation prompt"), filled in with the latest next steps.

## Rule 2: content honesty (healthcare site)
- Never invent doctor qualifications, experience, clinic history, statistics, reviews or quotes.
- Only services marked `verified: true, published: true` in `website/src/content/services.ts` appear publicly.
- Generated images are labelled illustrative. Never use a generated person as Dr. Sunil or as clinic staff.
- Unconfirmed facts are tracked in `docs/CLINIC-CONFIRMATION-CHECKLIST.md`.

## Rule 3: secrets
Never commit or echo secrets (DB URLs, admin hash/secret, API keys). They live in Vercel environment variables.

## Commands
- Website: `cd website && npm install && npm run dev` · checks: `npx tsc --noEmit && npx next lint && npx next build`
- Billing: `cd billing-desktop && npm install --include=dev && npm test && npm run build && npm start` → http://127.0.0.1:5180 (local PGlite in `data-dev/pgdata`). Online env vars (Vercel): `DATABASE_URL`, `NPB_PUBLIC_ORIGIN`, `NPB_SECRET_KEY` (never change once data exists), `NPB_SETUP_CODE`, `CRON_SECRET`.
