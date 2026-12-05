# Deploying the Namma Physiotherapy Centre website on Hostinger (Node.js)

This zip is the website **source code** (no `node_modules`, no build output, **no passwords or keys**).
Hostinger installs it, builds it and runs it. Needs a Hostinger plan with **Node.js apps**
(Business / Cloud web hosting). Hostinger's menu names change from time to time, so a label may differ slightly.

Keep the current Vercel site running until the Hostinger copy works, then move the domain.

---

## 1. Create the Node.js app
1. Log in to **hPanel** → **Websites** → **Add website** (or open your domain) → choose **Node.js app** / **Deploy Node.js app**.
2. Choose **Upload files** and upload this zip (`namma-physio-website-hostinger.zip`).
3. Build settings (Hostinger usually detects **Next.js** by itself):
   - **Framework:** Next.js
   - **Node.js version:** **22.x** (20.x also works)
   - **Root directory:** `/` (the zip's top folder already contains `package.json`)
   - **Install command:** `npm ci`
   - **Build command:** `npm run build`
   - **Start command:** `npm run start`
   - **Output directory** (if asked): `.next`

## 2. Environment variables (add BEFORE the first build)
In the same screen, open **Environment variables** and add these. `NEXT_PUBLIC_…` values are baked in at build time,
so if you change one later, **rebuild/redeploy**.

### Required
| Name | Value |
|---|---|
| `NEXT_PUBLIC_SITE_URL` | The final address, e.g. `https://www.nammaphysiocentre.in` (no trailing slash) |
| `DATABASE_URL` | Neon → project **namma-physio-website** → **Connect** → copy the connection string (pooled) |
| `ADMIN_PASSWORD_HASH` | Hash of the /admin password (same value as in Vercel, or make a new one, see §4) |
| `ADMIN_SESSION_SECRET` | A long random string (any 40+ random letters/numbers) |
| `OAUTH_TOKEN_ENCRYPTION_KEY` | Exactly **64** characters of `0-9a-f` (random). Encrypts stored Google tokens |
| `CRON_SECRET` | A long random string (protects the reviews sync URL) |

### For Google reviews / Gmail emails (after the Google setup in `docs/GOOGLE-REVIEWS-SETUP.md`)
| Name | Value |
|---|---|
| `GOOGLE_OAUTH_CLIENT_ID` | From Google Cloud → Credentials |
| `GOOGLE_OAUTH_CLIENT_SECRET` | From Google Cloud → Credentials |
| `CLINIC_GMAIL_ADDRESS` | `Smilewithsidhu2008@gmail.com` (only if different from the default) |

Everything else in `.env.example` is optional.

## 3. Deploy and test
1. Click **Deploy**. The first build takes a few minutes.
2. Open the temporary Hostinger address and check: home page, Services, Book Appointment (send a test request), **/admin** login.
3. **Connect your domain** (hPanel → Domains), wait for HTTPS (SSL) to become active, and make sure
   `NEXT_PUBLIC_SITE_URL` is that exact address (redeploy if you changed it).

## 4. If you need a new /admin password hash
On any computer with Node.js: unzip, then in the folder run `npm ci` and `npm run admin:hash`, type the password,
and paste the printed hash into `ADMIN_PASSWORD_HASH`.

## 5. After moving to the new domain
- **Google Cloud → Credentials → your OAuth client → Authorised redirect URIs:** add the same three paths on the new domain:
  `/api/admin/google-reviews/callback`, `/api/admin/gmail/callback`, `/api/admin/calendar/callback`.
- **Daily reviews sync:** Vercel's scheduled job doesn't exist on Hostinger. The site still refreshes reviews by itself
  (at most every 8 hours, when someone visits). Optional: hPanel → **Advanced → Cron Jobs**, daily:
  `curl -s -H "Authorization: Bearer YOUR_CRON_SECRET" https://YOUR-DOMAIN/api/cron/reviews-sync`
- **Billing app → Settings → Appointment Inquiries:** reconnect using the new website address.
- When everything works on Hostinger, the Vercel website project can be paused.
