# Handoff: current state & next steps

**Hostinger image fix (Dec 9):** Next.js now serves the bundled images directly. Home Visit and Neurological Rehabilitation failed through the optimizer despite working source files. Verify all 11 service images after deployment. No billing or database changes.
_Last updated: 2026-12-09 (configured canonical apex domain `https://nammaphysiocentre.in`, connected website & billing software for bidirectional appointment reflection + 1-click patient confirmation emails, merged all Dec 5–9 production features into `main`, and overhauled billing app performance across DB queries, caching, and lazy bundle splitting). Update this file whenever you commit (see `CLAUDE.md`, Rule 1)._

## Continuation prompt
Paste this into a new session (Claude Code, Antigravity, etc.) with the GitHub repo attached:

```text
Repository: harshavardhangowda525-spec/Namma-physio-centre
Active production branch: main (kept in sync with feat/client-enhancements-v2 and claude/laughing-turing-saug5v)
Clean pre-upgrade backup branch: backup/pre-enhancements-20261127

Before doing anything, read CLAUDE.md, docs/HANDOFF.md, docs/WEBSITE-SETUP.md and
docs/CLINIC-CONFIRMATION-CHECKLIST.md. They describe the two strictly separated products
(public Next.js website in website/, private offline billing app in billing-desktop/),
the live deployments, the non-negotiable rules (no invented clinic facts,
no Gmail/approval controls inside billing-desktop, no secrets in git), and the exact
remaining client sign-off items.

Then continue with the "Next steps" section of docs/HANDOFF.md, starting at the
first unchecked item. Show me your plan before making changes. After each piece of
work: run the checks listed in CLAUDE.md, commit, update docs/HANDOFF.md, and push
to main (and keep feat/client-enhancements-v2 in sync).
```

## Current state
- **Branches**:
  - `main` (`origin/main`): live production branch (`https://namma-physio-centre-psi.vercel.app`), synced with `feat/client-enhancements-v2` and `claude/laughing-turing-saug5v`. Neon additive schema changes also auto-apply idempotently via `ensureSchema()` in `website/src/lib/db.ts`.
  - `gh-pages` (`origin/gh-pages`): live client billing demo (`https://harshavardhangowda525-spec.github.io/Namma-physio-centre/`) updated with the 5-minute Detailed Physiotherapy Bill module & smartphone handwritten signatures.
  - `backup/pre-enhancements-20261127`: untouched snapshot prior to the v2 client enhancement suite (`7ba331f`).
- **Website (`website/`)**:
  - **Medical & Service Updates**:
    - Homepage statistics 2nd column updated from `"2 — Clinic & Home"` to **`18+ Years` · `Clinical Experience`** (corrected from 8+ on Nov 28; value lives in `doctor.experienceYears`).
    - Homepage **Our Services** expanded from 6 to **7 featured cards** (added **Sports Injury Rehabilitation**) with symmetrical 4-col/6-col responsive centering.
    - **11 published services**: added and published **Neurological Rehabilitation** (`neurological-rehabilitation`, legacy slug `neurological-physiotherapy` supported) with 6 condition items flagged in `proposedConditions` and zero specialist certification claims.
    - Added prominent **Evidence-Based Physiotherapy Practice** spotlight & 6 clinical highlights in *Why Choose Namma Physiotherapy Centre?*.
    - Added **Intervertebral Disc Prolapse (IVDP)**, **Lumbar spondylosis**, and **Cervical spondylosis** to *Back and Neck Pain Physiotherapy*.
    - Global public replacement of `"ligament strains"` / `"ligament sprains"` with **`"Ligament problems"`** (0 remaining public occurrences).
    - Reordered **Knee Injury Rehabilitation** (removed final two items *Knee Joint Stiffness* and *Arthritis-related Mobility Limitations*; placed *Meniscus injuries* 1st, *Ligament problems* 2nd, *Kneecap (patellofemoral) problems* 3rd).
    - Reordered **Post-Surgical Rehabilitation** (combined fracture + trauma into *Post-fracture and trauma rehabilitation*; placed *Post Total Knee Replacement (TKR) and Partial Knee Replacement (PKR) Rehabilitation* 1st in `proposedConditions`, *Post Total Hip Replacement (THR) Rehabilitation* 2nd, *Post-fracture and trauma rehabilitation* 3rd, *Rehabilitation following fracture fixation surgery* 4th).
    - Replaced defective 3-hand `shoulder-pain-rehabilitation.jpg` with anatomically verified physiotherapy artwork and added *Post-arthroscopic shoulder rehabilitation*; generated anatomically verified `neurological-rehabilitation.jpg`; expanded *Home Visit Physiotherapy* for geriatric, neurological, and post-surgical care.
    - Expanded **Sunil Kumar** profile (`18+ Years of Clinical Physiotherapy Experience`, 3-paragraph clinical bio, 10 Areas of Clinical Care, 4 Customized Treatment Protocol pillars, honest `"Pending clinic certificate verification"` badge for unverified degrees/registrations).
  - **Branding, Contact & Reviews**:
    - Two-row desktop header (`28–30px` prominent clinic name) + responsive mobile header; preserved current live logo until client approves one of the **3 original logo concept suites** previewed at `/brand-concepts` (`public/brand-concepts/`).
    - Floating **WhatsApp** (with exact pre-filled message) & **Call Now** (`tel:+919916453616`) buttons across all public pages.
    - Footer attribution linked to `https://infinity-web-apps.vercel.app` (`NEXT_PUBLIC_SHOW_EXPANDED_DEV_CTA=false` until client approves expanded promo).
    - **Dynamic Google Reviews** (`src/lib/reviews.ts`, `/api/admin/google-reviews/{connect,callback}`, `/api/cron/reviews-sync` daily at `02:30 UTC` in `vercel.json` for Vercel Hobby compatibility, plus on-visit refresh when cache > 8h) + 6-second auto-sliding accessible carousel (`src/components/reviews.tsx`).
  - **Gmail OAuth 2.0 Appointment Notification & Doctor Approval Workflow**:
    - Reversible Neon migration `website/db/migrations/002_enhancements_v2.sql` (and `002_enhancements_v2_down.sql`) adding `appointment_action_tokens`, `appointment_audit_log`, `email_delivery_logs`, `google_reviews_sync_meta`, and expanded statuses (`pending_approval`, `confirmed`, `reschedule_proposed`, `declined`, `cancelled`, `completed`) while preserving 100% compatibility with `/api/inquiries/pair` & `/api/inquiries/sync`.
    - Gmail API OAuth 2.0 (`src/lib/gmail.ts`, `/api/admin/gmail/{connect,callback}`) targeting `Smilewithsidhu2008@gmail.com` with Resend fallback, deduplication, and retry logging.
    - Mobile-friendly signed-token doctor review page (`/appointments/manage/[token]`) & patient reschedule response page (`/appointments/respond/[token]`) + Google Calendar event sync + automated patient confirmation emails.
- **Billing Software (`billing-desktop/`)**:
  - Strictly offline-first on `127.0.0.1` with **zero** Gmail authentication or website appointment approval controls; existing Neon-to-SQLite inquiry sync preserved intact.
  - **SQLite Migration v3**: `saved_signatures` (OS-encrypted via `secretStore`), `document_signatures` (SHA-256 payload digest + version lock), `detailed_bills`, and `detailed_bill_sessions`.
  - **Smartphone-Compatible Electronic Handwritten Signatures** (`src/signature-pad.tsx`): HTML5 Pointer Events (`touch-action: none`) for smartphone finger, tablet stylus, or mouse; Undo/Clear/Preview; encrypted reusable clinician signature; mandatory per-document authorization checkbox; RBAC blocking `reception` accounts; automatic edit-lock on signed bills and invoices.
  - **5-Minute Detailed Physiotherapy Bill Module** (`src/pages/detailed-bills.tsx`, `server/routes/detailed-bills.ts`, `src/pdf.ts`):
    - Reproduces the exact layout, column proportions (`[18.47%, 15.02%, 13.89%, 35.41%, 17.21%]`), `Times` typography, date formats (`16-Mar-2026` / `16-Mar-26`), repeating multi-page grey table headers, and Indian currency wording (`"Rupees Forty Four Thousand Four Hundred Only"` for 37 sessions @ ₹1,200 = ₹44,400) of the client's Word reference.
    - Persistent multi-date tap calendar, one-click completed-session import (strictly `completed` sessions for that patient), quick inline new patient modal, auto-saved drafts, superseding revision (`-R2`) workflow, and zero duplicate accounting entries in `invoices`.
  - **Demo Sandbox (`src/demo-backend.ts`)**: updated with seeded Detailed Bill, signature endpoints, RBAC, and revision workflow (`npm run build:demo`).

## Latest changes (Dec 19): website installable (PWA) + stamp below signature
- **Website PWA:** `website/src/app/manifest.ts` (standalone, theme navy, shortcuts Book/Services/Contact), icons in `website/public/icons/` (from the approved Caring Circle logo; maskable has a safe zone), `website/public/sw.js` (network-first pages with offline fallback, cache-first hashed assets; never caches `/api`, `/admin`, `/appointments`), `sw.js` served `no-cache` via `next.config.ts`. `src/components/install-app.tsx` shows an "Add Namma Physio to your home screen" card after 12 s on phones (Android: one-tap install; iPhone Safari: Share → Add to Home Screen steps), bottom-left clear of the WhatsApp/Call buttons, hidden on /admin and /appointments, "Not now" hides it for 14 days. Tested in Pixel 7 + iPhone 13 emulation.
- **Billing: clinic stamp now sits below the signature** (client request) in detailed-bill, invoice and receipt PDFs and in on-screen print views (`RenderedSignatureBlock`). Letterhead layout tightened so 15 dates + signature + stamp still fit one pad sheet; plain paper also fits 15 on one page. Page numbers moved bottom-left. 71/71 tests.

## Fix (Dec 9): wrong password in "Connect website" no longer logs you out
- Bug: if the website rejected the admin password / sync token, billing answered HTTP 401, and the app treats any 401 as "session expired" → user was thrown to the sign-in page.
- Fix: `server/inquiry-sync.ts` now returns 400 with a clear message ("Wrong website admin password…"); test updated.
- Reminder: the Connect box needs the website **/admin password**, NOT the `ADMIN_PASSWORD_HASH` string (that only goes into Hostinger/Vercel settings). /admin password was reset on Dec 9; the Hostinger `ADMIN_PASSWORD_HASH` must be updated by the owner for the new password to work on www.nammaphysiocentre.in.

## Changes (Dec 9): Live apex domain `nammaphysiocentre.in`, bidirectional website ↔ billing appointment connection & confirmation emails, and billing speed overhaul
- **Live Apex Domain `https://nammaphysiocentre.in` (`website/src/content/clinic.ts`, `website/.env.example`, `billing-desktop/server/inquiry-sync.ts`):**
  - Verified live HTTP routing on Hostinger CDN: `https://nammaphysiocentre.in` returns `200 OK`, whereas `https://www.nammaphysiocentre.in` returns `307 Temporary Redirect` (`Location: /`), which strips `/api/...` paths! Canonicalized production origin to **`https://nammaphysiocentre.in`** (`canonicalSiteUrl()` and `validateWebsiteUrl()` automatically normalize `www.nammaphysiocentre.in` and legacy `namma-physio-centre-psi.vercel.app` to `https://nammaphysiocentre.in`).
  - Updated all Gmail, Calendar, and Google Business Profile OAuth callback URLs and email action links to use `canonicalSiteUrl(...)`.
- **Bidirectional Website ↔ Billing Appointment Sync & Patient Confirmation Emails (`website/src/app/api/inquiries/{pair,sync,decide}/route.ts`, `website/src/lib/appointment-workflow.ts`, `website/src/lib/notify.ts`, `billing-desktop/server/inquiry-sync.ts`, `billing-desktop/src/pages/{inquiries,appointments,dashboard}.tsx`):**
  - Enriched `SyncedInquiry` with `status`, `requested_service`, `confirmed_date`, `confirmed_time`, `proposed_date`, `proposed_time`, `clinic_message`, and `updated_at`, plus `updated_since` delta watermarks and automatic outbound webhook registration (`billing_webhook_target`) during `/api/inquiries/pair`.
  - Added `POST /api/inquiries/decide` on `website/` (authenticated via paired Bearer sync token) and `POST /api/inquiries/:reference/decide` on `billing-desktop/` (`requirePerm("appointments.write")`) so Dr. Sunil can approve/confirm or decline website appointment requests directly from **Dashboard**, **Appointments**, or **Appointment Inquiries** in `namma-physio-billing.vercel.app` (as well as from Gmail or `nammaphysiocentre.in/admin`) while keeping all email credentials strictly on `website/`.
  - Confirmed website bookings automatically mirror onto the clinic's **Appointments** schedule (`appointments.website_reference`, Migration v8) without auto-enrolling unapproved inquiries, and send the patient a confirmation email stating their appointment is confirmed and they can visit the clinic at the confirmed date and time (supporting Gmail OAuth 2.0, zero-dependency `GMAIL_APP_PASSWORD` TLS SMTP on port 465, or Resend).
- **Billing Software Speed & Data-Fetching Overhaul (`billing-desktop/server/{db,auth,settings}.ts`, `server/routes/{reports,core,detailed-bills,inquiries,assistant,admin}.ts`, `src/{api,layout,assistant,main}.tsx`, `vercel.json`):**
  - Collapsed all `GET /api/dashboard` queries into **one single `Promise.all`**, parallelized `/patients` (`CROSS JOIN LATERAL` + concurrent count), `/patients/:id`, `/invoices`, `/invoices/:id`, `/reports/revenue`, `/inquiries`, and `/assistant/*`, added Migration v7 composite indexes, tuned `pg.Pool` (`max: 10, idleTimeoutMillis: 60_000, keepAlive: true`), fast-pathed `migrate()` when up to date, and added short-TTL `WeakMap` caches for session lookups (20s) and clinic settings (30s).
  - Added session-scoped Stale-While-Revalidate `GET` caching + concurrent request deduplication in `src/api.ts` (cleared immediately on any mutation/logout), post-login background route prefetching, `React.lazy()` route code-splitting in `src/main.tsx` (cutting initial entry JS from >1.1 MB to ~321 KB / 95 KB gzipped), and 1-year `immutable` asset caching in `billing-desktop/vercel.json`.

## Changes (Dec 8): clinic signature + stamp loaded into the live app
- The doctor's signature (from the photo the owner supplied, cleaned, upright) and the clinic stamp are now stored in the live billing database (Neon `namma-physio-billing`, db `billing`):
  - `saved_signatures` row id 1 for user 1 (`Dr. Sunil Kumar PT`).
  - `settings.app_settings` = `{"clinic":{"stampDataUrl":...}}` (other settings fall back to defaults).
  - Both were checked against the local files by md5. The images are NOT in git; copies are in the gitignored `billing-desktop/deploy/` folder.
- `server/app.ts` → `encryptPlainSignatures()` runs at online start-up and re-saves any `plain:` signature row AES-encrypted with `NPB_SECRET_KEY` (test: `tests/encrypt-signatures.test.ts`).
- Result: with "Sign automatically" on (default), every bill the doctor prints or sends on WhatsApp carries the signature and stamp. They can still be replaced in Menu → Sign & stamp.

## Changes (Dec 8): standard session price ₹500
- "Sign & stamp" is now its own item in the main menu (sidebar / More drawer), for doctor and admin logins.
- Owner decision: every service, and the default detailed-bill session charge, start at **₹500** instead of ₹1,200. It can still be changed per line on each bill, and in Settings → Services / Invoices & tax.
- Code defaults: `shared/website-services.ts`, `server/settings.ts`, the invoice editor, detailed bills and the demo. **Migration 6** (`server/db.ts`) updates live data: services still at ₹1,200 become ₹500, and the stored `defaultSessionChargePaise` goes 120000 → 50000. Prices set to anything else, and existing bills, are untouched.

## Changes (Dec 8): Sign & stamp + WhatsApp bill pictures (client-approved design)
- **Settings → Sign & stamp** (`src/sign-stamp-setup.tsx`): one photo of the signature and one of the stamp. `src/ink-cleanup.ts` does everything on the device: it removes the paper and shadows, crops, makes the ink a vivid colour, and makes a tall result landscape. A "Check it reads the right way up / Turn" prompt follows, because a sideways photo can't be told apart from an upside-down one. The signature is stored encrypted via the existing `/signatures/me`, the stamp in `settings.clinic.stampDataUrl`. New setting `invoice.autoSign` (default on).
- **Automatic signing** (`src/auto-sign.ts`): when a user with `signatures.manage` and a saved signature prints, sends on WhatsApp, saves a picture or downloads a PDF of an invoice or detailed bill, the saved signature is applied through the existing audited `/documents/:type/:id/sign` (mode `saved`). That locks the bill, same as manual signing. Reception can't sign.
- **WhatsApp as a picture** (`src/share-image.ts`, `pdfjs-dist` legacy build, lazy-loaded): the jsPDF bill is rendered to PNG (one per page) **with the clinic header** (`digitalCopySettings` turns letterhead mode off for digital copies). Phones get the native share sheet. Computers save the picture and open `wa.me/<patient>`.
- Invoice and detailed-bill screens: phone bar shows **WhatsApp / Print / More** (More = Save picture, PDF, share PDF, sign by hand). Desktop shows WhatsApp, Print, Save image, PDF.
- PDFs and print view keep the stamp/signature proportions (`addImageFit`). Rectangular stamps are no longer squashed into a square.
- Assistant: new guides `sign-stamp` and `share-bill-whatsapp`, walkthrough `setup-sign-stamp`, and a suggestion card when the signature or stamp is missing.

## Changes (Dec 8): billing app installable on phones (PWA)
- `billing-desktop/public/`: `manifest.webmanifest` (display `standalone`: full screen from the home-screen icon, no browser bar), icons (192/512/maskable/apple-touch from `build/icon.png`) and `sw.js`. The service worker caches only the app's own files; `/api` (patient/billing data) is never cached.
- `src/install-app.tsx`: registers the service worker (skipped in Electron), "Install app" card (Android/Chrome one-tap prompt; iPhone shows Share → Add to Home Screen steps). Appears on the login screen, at the top of pages on phones (can be hidden) and in the sidebar/More drawer. It hides itself once installed.
- `index.html`: manifest, theme colour, `viewport-fit=cover`, Apple web-app tags. Layout uses `100dvh` plus safe-area padding (notch/home bar). The sidebar badge says "Private & secure" online instead of "127.0.0.1".

## Changes (Dec 8): review filter + Hostinger update steps
- Owner decision: the website hides **1★ and 2★** review cards. `MIN_DISPLAY_RATING = 3` and `selectDisplayReviews()` in `website/src/lib/reviews.ts` also sort newest first. The rating and total still come from Google unfiltered. The /reviews page copy says "rated 3 stars and above".
- `website/HOSTINGER-DEPLOY.md` §0 has click-by-click steps for updating the live Hostinger site (upload the new zip → redeploy), plus the optional GitHub auto-deploy.

## Changes (Dec 7): print on the clinic's pre-printed letterhead pad
- Client prints bills on A4 pads with the clinic name/logo printed at the top and phone/email/address band at the bottom (photo shared Dec 7; pad also shows **"Dr. Sunil Kumar PT, MIAP"** and a second number **+91 78921 03708**).
- New setting `invoice.letterhead {enabled, topMm, bottomMm}` (default **on, 45 mm / 48 mm**) in `billing-desktop/server/settings.ts`; Settings → Invoices & tax → "Clinic letterhead pad" with an **alignment test page** (`downloadLetterheadTestPdf`).

## Changes (Dec 5): Hostinger package for the website
- User moved the **public website** to Hostinger (plan with Node.js apps). Added `website/HOSTINGER-DEPLOY.md` (build settings, env vars, domain + OAuth redirect updates, optional cron) and `engines.node >=20.9` in `website/package.json`.
- Zip is built from git (`git archive HEAD:website`), so it never contains `.env`, `node_modules` or `.next`. Rebuild with: `git archive --format=zip -o deploy/namma-physio-website-hostinger.zip HEAD:website` (the `deploy/` folder is gitignored).

## Earlier changes (Dec 4): Secure Data Assistant, interactive walkthroughs, inquiry-to-patient prefill & single website-service selector
- **Single Website-Service Selector in Invoice Editor (`billing-desktop/src/pages/invoice-editor.tsx`, `src/demo-backend.ts`):**
  - Replaced the two-dropdown service/condition UI with **one single `Service` dropdown** containing strictly the 11 published Namma Physiotherapy Centre website services (`WEBSITE_SERVICES`), while preserving legacy descriptions when editing historical unpaid invoices. Cleaned `src/demo-backend.ts` service catalogue (`npb_demo_sandbox_v4`) to match the exact 11 website services.
- **Secure Data Assistant & Interactive Software Guidance System (`billing-desktop/shared/assistant-knowledge.ts`, `server/routes/assistant.ts`, `src/assistant.tsx`, `docs/SECURE-DATA-ASSISTANT.md`):**
  - **Privacy-First Local Architecture**: Zero external AI APIs, zero third-party telemetry, and zero natural-language-to-SQL execution. Uses deterministic intent recognition (synonyms, fuzzy typo matching, structured entity extraction) + allowlisted parameterized query handlers enforcing `PERMISSIONS` RBAC on the server (`403` + audit entry on unauthorized probes). Session conversation memory is cleared automatically on sign-out.
  - **3 Operating Modes**: `Ask Clinic` (live revenue, collections, unpaid invoices, ageing, top services, payment methods, multi-match patient disambiguation, detailed bills without revenue double-counting, appointments, website inquiries with offline notices, and backup health), `Guide Me` (searchable 21-feature registry + 8 interactive `data-guide-id` spotlight walkthroughs), and `Quick Actions` (verified state-driven contextual shortcuts + role-filtered workflow launchers).
  - **First-Time Onboarding & Inquiry Enrollment (`src/pages/inquiries.tsx`, `src/pages/patients.tsx`)**: Role-filtered onboarding modal with Skip/Restart support, plus a permission-checked **Enroll as patient** button on `/inquiries` that checks `/patients` for duplicate mobile numbers/names first and prefills `PatientForm` requiring explicit consent verification before saving.

## Earlier changes (Dec 3): Outstanding payments fix, instant billing patient registration & website service options
- **Outstanding payments fixed (`src/pages/reports.tsx`, `src/pages/invoices.tsx`, `src/pages/patients.tsx`, `src/pages/dashboard.tsx`, `server/routes/reports.ts`, `server/routes/core.ts`):**
  - Fixed a React crash on `ReportsPage` where switching to/from the **Outstanding payments** tab rendered the previous tab's payload before the new fetch resolved (`Object.entries(data.buckets)` / `data.totals` threw `TypeError` and blanked the screen). Loaded report payloads are now tagged by `kind: Tab`, deep-linked via `?tab=outstanding`, and rendered with phone-friendly `MobileList`/`MobileRow` cards as well as desktop tables.
  - Standardized the `Outstanding` column across `InvoicesPage` (including an `Outstanding payments` summary bar and URL `?status=outstanding` sync), `PatientsPage` (mobile + desktop), and `DashboardPage` (`Outstanding payments` KPI card). Hardened Postgres queries to sum strictly `unpaid`/`partial` balances with explicit numeric coercion.
- **Instant patient registration inside billing (`src/patient-picker.tsx`, `src/pages/invoice-editor.tsx`, `server/routes/core.ts`, `src/demo-backend.ts`):**
  - Staff no longer need to leave `New invoice` (or `Detailed Bills` / `Appointments`) to add a patient in `Patients` first. Typing a name in `PatientPicker` offers **Register "<Name>" as a new patient right here** (plus a **New patient** button), and `POST /invoices` also accepts `newPatient` directly so even typing a new patient's name and tapping **Create invoice** atomically registers the patient in `patients` (`NPC-P-...`) and creates the invoice in one step.
- **Website physiotherapy services & conditions under Custom / Service selector (`shared/website-services.ts`, `server/db.ts` Migration v5, `src/pages/invoice-editor.tsx`):**
  - Seeded all 11 published Namma Physiotherapy Centre website services into `services` (`ON CONFLICT (name) DO NOTHING`, Migration v5) and added a grouped **Website service / patient issue** selector right under **Custom** (and per-service condition picker) in `InvoiceEditorPage` covering every website service and clinical condition (IVDP, spondylosis, frozen shoulder, meniscus injuries, ligament problems, TKR/PKR, neurological conditions, etc.).

## Earlier changes (Nov 30, night): billing app goes ONLINE (owner approved)
- **Why:** Dr. Sunil uses billing on his phone; the GitHub Pages link is only a demo (sessionStorage, public). Chosen: free Vercel + Neon, one system for phone and laptop (desktop version retired for day-to-day use).
- **Infra:** Neon project `namma-physio-billing` (id `sparkling-glitter-84286325`, region **Singapore** `aws-ap-southeast-1`; Mumbai not available on this account), db `billing`. Vercel project `namma-physio-billing` (root `billing-desktop/`), env: `DATABASE_URL`, `NPB_PUBLIC_ORIGIN=https://namma-physio-billing.vercel.app`, `NPB_SECRET_KEY`, `NPB_SETUP_CODE`, `CRON_SECRET`.
- **Code:** `server/db.ts` rewritten: async adapter (prepare→get/all/run, transaction via AsyncLocalStorage) over `pg` (Neon) or PGlite (local/tests/desktop); SQLite DDL auto-converted (`toPgDdl`), `?`/`@name`→`$n`, LIKE→ILIKE, INSERT returns id. All routes converted with a TS-compiler codemod (every DB call awaited). Reports use `to_char`/date math. Usernames case-insensitive (`lower()` unique index).
- **Online security:** host + origin checks against `NPB_PUBLIC_ORIGIN`, HSTS, Secure/HttpOnly/SameSite=Strict cookie, first-run admin setup requires `NPB_SETUP_CODE`, signatures/sync token AES-256-GCM (`aesSecretStore`).
- **Backups (`server/backup.ts`, Settings → Backups):** JSON export of all tables; "Download backup file"; automatic daily snapshot via Vercel cron `/api/cron/daily` (21:30 UTC = 3:00 AM IST, also syncs website bookings if connected), newest 30 kept in `backup_snapshots`; restore from snapshot or uploaded file (safety snapshot first; clears sessions).
- Tests: 50/50 on PGlite. Sandbox can't reach Neon on 5432, so the live Neon path is verified on Vercel.
- **LIVE (Nov 30):** https://namma-physio-billing.vercel.app (function in `sin1`; server bundled by `scripts/build-api.mjs` → `dist-api/app.mjs`, entry `api/index.js`). Verified live: setup code enforced, foreign origin 403, cron needs secret, daily job wrote snapshot #1 to Neon, HSTS on. **Next:** owner creates the admin account with the one-time setup code (code is in Vercel env `NPB_SETUP_CODE`, given to the user in chat; not in git), then adds services/prices in Settings, and optionally connects website booking sync (Settings → Appointment Inquiries).

## Changes (Nov 30, evening)
- Website top menu: **"Our Services" bold, teal, stethoscope icon, soft outline** on every page (`website/src/components/navbar.tsx`); bold in the mobile menu too.
- Billing **Detailed Physiotherapy Bill PDF: exactly 15 dates per page** (`ROWS_PER_PAGE` in `buildDetailedBillPdfDoc`, `billing-desktop/src/pdf.ts`); 16–30 on page 2, etc. Clinic title + continued strip + column header on every page; totals/signature after the last row.
- Removed the small grey lead sentence under "Why choose Namma Physiotherapy Centre?" (client request).
- **Doctor photo (Dec 1): client prefers the white-coat portrait** → `website/public/images/dr-sunil-kumar-coat.jpg` (683×944, 35 KB; bottom strip with a small sparkle mark trimmed; replaces the earlier green-shirt photo), `doctor.photo` in clinic.ts, `objectPosition` prop on `Media` keeps the face in frame (home + About).. **Open decision:** client wants to use billing on his phone with real data: the GitHub Pages demo keeps data only in the browser tab (sessionStorage) and is public, so it cannot simply be "made live". Options presented to user: clinic laptop over Wi-Fi / phone-only storage / hosted online with login.

## Changes (Nov 30): Google reviews, Option A (official, free Business Profile API)
- Client chose **Option A only** (no Takeout import, no paid widgets/scrapers). The Business Profile API is free (Google: "available to registered users at no charge"); it needs Google's access approval (~14 days) + owner OAuth connect.
- Client/developer guide: **`docs/GOOGLE-REVIEWS-SETUP.md`** (Cloud project → access request form → enable APIs → OAuth consent *In production* + web client with redirect `https://namma-physio-centre-psi.vercel.app/api/admin/google-reviews/callback` → Vercel env vars → owner clicks Connect in /admin).
- Fixes so the sync works at full scale: `/` and `/reviews` were static (built once), now `revalidate = 3600` + `revalidatePath` after each successful sync; batched `unnest` upsert in `saveSyncedGoogleReviews` (db.ts) instead of 469 sequential inserts; `maxDuration = 60` on cron + OAuth callback; `cleanGbpComment()` keeps Google's English translation instead of dropping "(Translated by Google)" reviews; homepage carousel limited to newest 24 (all reviews browsable on /reviews).
- **Vercel env vars:** `OAUTH_TOKEN_ENCRYPTION_KEY` and `CRON_SECRET` added Nov 30 (sensitive, production). **Still missing:** `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` (user is creating them by hand from the setup guide); redeploy after adding. Present: ADMIN_PASSWORD_HASH, ADMIN_SESSION_SECRET, DATABASE_URL, NEXT_PUBLIC_SITE_URL.
- Next: client submits the access request + creates the OAuth client; add env vars; redeploy; owner connects in /admin; verify reviews appear.

## Earlier changes (Nov 29)
- **Top menu bar bigger & broader** (client asked for the "Our Services" wording at the top to be broader): `website/src/components/navbar.tsx` desktop menu now 16.5px text, larger pills (`px-5 py-2.5`, `xl:px-6`), items spread across the full header width (`justify-between`). Wide service cards kept (client confirmed).
- **Billing app is phone-friendly** (Dr. Sunil uses it on his phone; desktop/laptop layout from `lg` up is unchanged). Waiting for the client's feedback on convenience.
  - `src/layout.tsx`: phone bottom tab bar (Home · Patients · Bills · Appointments · More = drawer), round "+" quick-create button with a bottom sheet (new invoice / detailed bill / patient / appointment; `/appointments?new=1` opens the form), compact demo banner, account initial instead of "Menu".
  - `src/ui.tsx`: `MobileList`/`MobileRow` (phone card rows; tables only from `sm` up), `FilterBar` (search always shown, other filters fold behind "Filters (n)"), `FitToWidth` (scales A4 invoice/receipt/bill preview to the screen; print unaffected via `.fit-scaled`/`.fit-box` in `styles.css`). Small buttons 40px on phones; inputs 46px and 16px text (no iOS zoom). `--tabbar-h` CSS var positions bottom bars.
  - Phone cards: invoices, detailed bills, patients, patient billing/payments/sessions, dashboard recent transactions (2-column stat tiles). Appointments: time badge, Clinic/Home, tap-to-Call, Mark complete/Confirm/Edit buttons.
  - Invoice & receipt views: sticky bottom bar (Payment · PDF · Print · Sign). Detailed bill builder: sticky bar with running total + Save · PDF · Share; session rows as cards with big inputs; Edit/Preview tabs full width.
  - Verified: no sideways scrolling on any of 12 screens at iPhone 13 (390px) and Pixel 7 (412px); 50/50 tests pass. Gotcha: Tailwind's `table` class sets `display:table`, so hide tables with a wrapping `div.hidden sm:block`, not `hidden` on the table.
- **Services cards wider/elongated** (`website/src/components/services.tsx`, shared by homepage + /services): landscape cards, image left (42%) + icon, title, summary, up to 3 short condition chips (<=34 chars) and Explore/Enquire on the right. 2 per row on desktop, 1 landscape per row on tablet, stacked on phones; an odd last card is centred at half width. Modal unchanged.
- **Doctor name** now `"Dr. Sunil Kumar PT"` (`doctor.name`), `shortName` `"Dr. Sunil Kumar"` in `website/src/content/clinic.ts` (used on home, about, JSON-LD, emails). Billing default signer (`server/settings.ts`) and PDF fallback also `Dr. Sunil Kumar PT`; demo admin display name updated. **Qualifications still pending**: when the client sends them, add to `doctor.qualifications` (website) and Settings → signer qualification (billing).
- **Detailed Physiotherapy Bill PDF** (`billing-desktop/src/pdf.ts`, `buildDetailedBillPdfDoc`): clinic title (name, address, phone) is drawn on every page; continuation pages show a "DETAILED PHYSIOTHERAPY BILL (continued) | patient | Bill No." strip, then the grey Sl. No/Date/Day/Particulars/Amount header, then sessions. Multi-page bills get "Page X of Y".

## Earlier changes (Nov 28, evening)
- **Logo approved by client: "Caring Circle"** (two hands circling a person in motion). Applied everywhere:
  - Website: `Logo` component in `website/src/components/ui.tsx` (header, footer white version, appointment pages), `website/public/brand/logo-mark.png` + `logo-mark-white.png`, browser-tab icon `website/src/app/icon.png`, iPhone icon `apple-icon.png` (old `icon.svg` removed).
  - Billing app: `billing-desktop/src/brand.ts` (inline PNG data URLs) used by the sidebar/login `Logo`, on-screen invoices/receipts, generated PDFs (fallback when no clinic logo uploaded in Settings), Settings preview; browser-tab icon `src/assets/favicon.png`; installer icon `billing-desktop/build/icon.png` (`electron-builder.yml`).
  - Source artwork: Figma file "Namma Physio Centre – Service Images" (key `LSijHcTjGKvIthcUZAIp54`). Raster for now; redraw as vector before print/signage. Run a reverse-image + IP India Class 44 check before registering (hands-in-circle is a common motif).
- **Branches in sync (Nov 28):** `main` fast-forwarded to `claude/laughing-turing-saug5v` (Vercel production builds from `main`). `gh-pages` billing demo republished from `npm run build:demo` with the new logo (copy `dist-demo/` + `404.html` = `index.html` + `.nojekyll`).
- **Experience corrected to 18+ years** (owner-confirmed; Antigravity had 8+). Single source: `doctor.experienceYears` / `experienceHighlight` / `experience` in `website/src/content/clinic.ts`; one literal kept in `services.ts` ("Over 18 years…", keep in sync).
- **Reviews carousel** (`website/src/components/reviews.tsx`): continuous self-sliding marquee, pauses on hover/touch/focus/Pause button, tapping a review opens a full-review pop-up (`ReviewDialog`, also used on the /reviews list). Reduced-motion users get a swipeable row.
- **All 469 Google reviews:** only via the official Business Profile API (already built: `/api/admin/google-reviews/connect`). Needs: Google Cloud project with Business Profile APIs access approved, `GOOGLE_OAUTH_CLIENT_ID/SECRET`, `OAUTH_TOKEN_ENCRYPTION_KEY`, `CRON_SECRET` in Vercel, then the clinic owner clicks Connect in /admin. Never scrape or copy reviews from Google Maps.

## Next steps
- [x] Create clean backup branch `backup/pre-enhancements-20261127` and preview branch `feat/client-enhancements-v2`.
- [x] Implement all Part B–E website medical content, practitioner profile, header, 3 logo concept suites, floating WhatsApp/Call CTAs, and footer attribution.
- [x] Implement Part F dynamic Google Reviews architecture + 6-second auto-sliding carousel.
- [x] Implement Part G Gmail OAuth 2.0 appointment notifications, mobile doctor approval/reschedule/decline token pages, Google Calendar sync, and patient confirmation emails.
- [x] Implement Part H–J electronic handwritten signatures + 5-minute Detailed Physiotherapy Bill module + automated tests across `billing-desktop/`.
- [x] Push & synchronize `main` (Vercel production), `claude/laughing-turing-saug5v`, `feat/client-enhancements-v2`, and `gh-pages` (GitHub Pages live billing demo).
- [ ] **Environment Variables for OAuth & Cron (Vercel)**: Configure `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `CALENDAR_TOKEN_ENCRYPTION_KEY`, `GMAIL_NOTIFICATION_EMAIL=Smilewithsidhu2008@gmail.com`, `APPOINTMENT_ACTION_TOKEN_SECRET`, and `CRON_SECRET` in Vercel (note: additive Neon v2 tables/columns are created automatically via `ensureSchema()` or `website/db/migrations/002_enhancements_v2.sql`).
- [ ] **One-Time Clinic Owner OAuth Authorizations** on `/admin`:
  1. Click **Connect Gmail (`Smilewithsidhu2008@gmail.com`)** to authorize automated doctor notifications & patient confirmation emails.
  2. Click **Connect Google Calendar** (optional) to enable automatic slot clash checks & calendar events.
  3. Click **Connect Google Business Profile** (or configure `GOOGLE_PLACES_API_KEY` + `GOOGLE_PLACE_ID`) to activate live dynamic Google Reviews synchronization.
- [ ] **Client Design & Clinical Sign-Offs**:
  1. Choose one of the 3 logo concepts on `/brand-concepts` (or keep current logo).
  2. Confirm whether to enable expanded Infinity Web & Apps footer CTA (`NEXT_PUBLIC_SHOW_EXPANDED_DEV_CTA=true`).
  3. Add Dr. Sunil Kumar PT's qualifications once the client sends them (client said they will). Confirm formal degree & registration number from official certificates (do **not** use unverified KiviHealth directory listing showing `20+ years`).
  4. Confirm proposed conditions in Neurological Rehabilitation, Post-Surgical Rehabilitation (combined TKR/PKR wording), and Knee Injury Rehabilitation.
