# Secure Data Assistant & Interactive Software Guidance System

_Feature identity: **Secure Data Assistant** — "Your private clinic information and software guide." · **Powered by Infinity Web & Apps**_

---

## 1. Overview & Architecture

The **Secure Data Assistant** is a privacy-first, deterministic clinic information retrieval, navigation, workflow shortcut, and interactive software education system integrated directly into Namma Physiotherapy Centre's billing software (`billing-desktop/`).

- **Zero External AI APIs or Cloud LLM Processing**: Every question is parsed locally by a deterministic intent recognizer (`billing-desktop/shared/assistant-knowledge.ts`) using canonical clinical/billing synonyms, Levenshtein fuzzy typo matching, and structured entity extraction.
- **Zero Dynamic SQL Generation**: User questions never generate SQL strings. Every intent maps to a fixed, allowlisted, parameterized PostgreSQL/PGlite query handler in `billing-desktop/server/routes/assistant.ts`.
- **Server-Side Role-Based Access Control (`PERMISSIONS`)**: Every query handler enforces the authenticated user's role (`admin`, `physiotherapist`, `reception`) on the server before querying records, logging denied probes in `audit_log`.
- **Ephemeral Session Memory**: Conversation turns live only in React memory during the active authenticated session and are wiped immediately on sign-out, session timeout, or account switch.

---

## 2. Repository Feature Audit Registry

| Module | Feature | Route | Required Permission | Interactive Walkthrough |
| --- | --- | --- | --- | --- |
| Dashboard | Clinic Dashboard & Daily Snapshot | `/` | Authenticated (`dashboard.financial` for KPIs) | — |
| Patients | Register / Enroll a New Patient | `/patients?new=1` | `patients.write` | `register-patient` |
| Patients | Find Patient, Billing History & Session Statement | `/patients` | `patients.read` | — |
| Patients | Treatment & Clinical Notes (Restricted) | `/patients/:id` | `clinical.read` / `clinical.write` | — |
| Patients | Patient Data Export & Anonymisation | `/patients/:id` | `patients.delete` | — |
| Invoices | Create Physiotherapy Invoice (Single Website Service Selector) | `/invoices/new` | `invoices.write` | `create-invoice` |
| Invoices | View, Print, Edit (Unpaid) or Void Invoice | `/invoices` | `invoices.read` / `invoices.write` / `invoices.void` | — |
| Payments & Receipts | Record Full/Partial Payment & Issue Receipt | `/invoices?status=outstanding` | `payments.write` | `record-payment` |
| Payments & Receipts | Track Unpaid & Partially Paid Balances | `/invoices?status=outstanding` | `invoices.read` | — |
| Detailed Bills | Create Date-Wise Detailed Physiotherapy Bill | `/detailed-bills/new` | `detailed_bills.write` | `create-detailed-bill` |
| Detailed Bills | Sign, Finalize, Duplicate, Supersede & Share Detailed Bill | `/detailed-bills` | `detailed_bills.read` / `signatures.manage` | — |
| Appointments | Schedule & Update Clinic / Home Appointments | `/appointments` | `appointments.write` | `manage-appointments` |
| Appointment Inquiries | Website Inquiry Sync, Search & Offline Cache | `/inquiries` | `inquiries.read` | `check-inquiries` |
| Appointment Inquiries | Connect Website Inquiry Synchronization | `/inquiries` | `settings.write` | — |
| Appointment Inquiries | Enroll Website Inquiry as Patient (Duplicate Check + Consent) | `/inquiries` | `patients.write` | — |
| Reports & Analytics | Revenue, Ageing, Top Services, Payment Methods & CSV/PDF | `/reports` | `reports.read` | `explore-reports` |
| Settings & Security | Clinic Branding, Logo, Numbering, Services, Methods & Tax | `/settings?tab=clinic` | `settings.write` | — |
| Settings & Security | Electronic Handwritten Signatures & Password Change | `/settings?tab=account` | Authenticated (`signatures.manage` for signatures) | — |
| Settings & Security | Staff Accounts & Role Management | `/settings?tab=users` | `users.manage` | — |
| Settings & Security | Database Backups, Snapshots, Download & Restore | `/settings?tab=backups` | `backups.manage` | `configure-backups` |
| Settings & Security | Retention Review & Security Audit Log | `/settings?tab=audit` | `audit.read` / `patients.delete` | — |

---

## 3. Security & Encryption-at-Rest Assessment (Verified Repository Audit)

Per mandatory cybersecurity audit rules, this section reports only verified implementation facts from `billing-desktop/server/`:

1. **Primary Database Engine & Encryption-at-Rest Audit (`billing-desktop/server/db.ts`)**:
   - **Local / Offline Mode**: Uses embedded WASM PostgreSQL (`@electric-sql/pglite`) stored under `<dataDir>/pgdata` and served exclusively on loopback `127.0.0.1` (never `0.0.0.0`). **Audit finding**: PGlite data files on local disk are **not** encrypted at the database-file layer by PGlite itself. On local clinic workstations, at-rest disk confidentiality relies on OS full-disk encryption (Windows BitLocker / macOS FileVault) and OS user-profile ACLs. Implementing custom file-level encryption around live PGlite data directories would require an explicit, backward-compatible storage migration and owner approval before touching production data.
   - **Authenticated Online Mode (`getOnlineApp` in `server/app.ts`)**: Connects to Neon PostgreSQL over TLS (`ssl: { rejectUnauthorized: true }`), where storage volumes are encrypted at rest by Neon/AWS KMS.
2. **Application-Layer Secret Encryption (`server/context.ts`, `electron/main.cjs`)**:
   - Reusable clinician signature PNGs (`saved_signatures.image_cipher`), signed document signature images (`document_signatures.image_cipher`), and the website pairing token (`inquiry_sync_token`) are encrypted before storage via `SecretStore`:
     - **Electron Desktop**: OS keychain / Windows DPAPI (`safeStorage.encryptString`).
     - **Online Server**: Authenticated **AES-256-GCM** (`aesSecretStore`) keyed by `SHA-256(NPB_SECRET_KEY)` with random 96-bit IVs and 128-bit auth tags.
     - **Automated Tests / Unconfigured Dev**: Base64 `plain:` fallback (never used in online production, where missing `NPB_SECRET_KEY` throws at startup).
3. **Backup Snapshots & Downloaded Backup Files (`server/backup.ts`)**:
   - Daily automatic snapshots and manual snapshots are stored in `backup_snapshots` with SHA-256 integrity digests (`keep = 30`).
   - **Audit finding**: Downloaded `.json` backup files (`GET /backups/download`) are exported as **plaintext JSON** so the clinic owner can inspect/restore them portably, as explicitly warned in the UI (*"The file contains all patients, bills and payments. Treat it like a confidential patient record"*). Store downloaded `.json` backups only on encrypted drives or access-controlled clinic storage, and require the administrator's current account password (`POST /backups/restore`) before restoring.
4. **Authentication, Session & CSRF Controls (`server/auth.ts`, `server/app.ts`)**:
   - Passwords hashed with Node `crypto.scrypt` (`N=16384, r=8, p=1`, 16-byte random salt, timing-safe comparison).
   - Brute-force lockout after 5 failed attempts within 15 minutes (15-minute cooldown).
   - Session tokens stored in DB only as `SHA-256` hashes (`sessions.token_hash`), 12-hour lifetime + 30-minute idle timeout, `HttpOnly; SameSite=Strict` cookie.
   - Strict `Host` allowlist (blocks DNS rebinding with HTTP `421`), `Origin` / `Sec-Fetch-Site` CSRF enforcement (`403`), and strict CSP (`default-src 'self'`).
5. **Assistant Non-Leakage Guarantees**:
   - Assistant endpoints (`GET /api/assistant/suggestions`, `POST /api/assistant/query`) never query `users.password_hash`, `sessions.token_hash`, `settings` secret keys, or `image_cipher` columns.
   - No mutations (creating, editing, voiding, signing, deleting, or restoring records) can be executed by `POST /api/assistant/query`.

---

## 4. Installation, Local Build & Verification Guide

### Prerequisites
- Node.js 20+ and npm.

### Run Locally (Development)
```bash
cd billing-desktop
npm install
npm run dev
```
The Express API binds strictly to `127.0.0.1` and Vite serves the authenticated frontend locally.

### Run Typecheck, Full Test Suite & Production Builds
```bash
cd billing-desktop
npm run typecheck
npx vitest run --no-file-parallelism
npm run build
node scripts/build-api.mjs
npm run build:demo
```

### Using the Secure Data Assistant
1. **Launch**: Click **Secure Data Assistant** in the bottom-right corner (desktop), the left sidebar, or the top bar on mobile — or press **`Alt + A`** from any screen.
2. **Ask Clinic**: Type natural-language questions (e.g., *"How much revenue did we generate today?"*, *"Show all unpaid invoices"*, *"Find patient 9845012345"*, *"Show home visit inquiries"*). Every response displays the result, period/date range, source module, freshness indicator, and one-click navigation buttons.
3. **Guide Me**: Search help topics or click **Start interactive guide** to launch an on-screen step-by-step spotlight walkthrough (`Next`, `Previous`, `Skip`, `Restart guide`, `Exit guide`). Click **Restart Onboarding** anytime to reopen the welcome tour.
4. **Quick Actions**: Launch daily clinic workflows or act on verified live status alerts (*Today's appointments*, *Website inquiries available*, *Outstanding payments*, *Unsigned detailed bills*, *Backup overdue*).
5. **Enroll Inquiry as Patient**: On `/inquiries`, click **Enroll as patient** on any inquiry card. The system checks `/patients` for duplicate mobile numbers or names first, prefills the standard `New patient` form, and requires explicit staff verification and storage-consent confirmation before saving.
