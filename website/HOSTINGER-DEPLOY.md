# Deploying the Namma Physiotherapy Centre website on Hostinger (Node.js)

This zip is the website **source code** (no `node_modules`, no build output, **no passwords or keys**).
Hostinger installs it, builds it and runs it. Needs a Hostinger plan with **Node.js apps**
(Business / Cloud web hosting). Hostinger's menu names change from time to time, so a label may differ slightly.

Keep the current Vercel site running until the Hostinger copy works, then move the domain.

---

## 0. Updating the site that is already live (click by click)
Use this every time there is a new version. Your settings (environment variables), domain and SSL stay as they are.

1. **Get the new zip.** The developer sends `namma-physio-website-hostinger.zip`. Save it on your computer. Don't unzip it.
2. Go to <https://hpanel.hostinger.com> and log in.
3. In the top menu click **Websites**. Find the clinic website and click **Manage** (or **Dashboard**) next to it.
4. In the left menu, open the Node.js app page. It is usually called **Node.js** or **Deployments**. On some accounts it's under **Advanced → Node.js**.
5. Click **Settings and redeploy** (on some screens it's **Redeploy**, or **⋮ → Upload new files**).
6. Choose **Upload files** and select the new `namma-physio-website-hostinger.zip`. It replaces the old code. Your environment variables are kept.
7. Check the build settings are unchanged: **Next.js**, Node.js **22.x**, root directory `/`, install `npm ci`, build `npm run build`, start `npm run start`.
8. Click **Deploy** (or **Save and redeploy**). Wait until the status shows **Running** or **Deployed**. This takes about 3–6 minutes. If it shows **Failed**, open **Build logs**, copy the last 30 lines and send them to the developer.
9. Check the live site in a private/incognito window: home page, **/reviews** and **/admin** login. Press **Ctrl + F5** if you still see the old version.

Tip: in the same Node.js screen you can choose **Connect GitHub repository** instead of uploading a zip (repository `Namma-physio-centre`, branch `main`, root directory `website`). After that, every update the developer pushes to `main` deploys by itself.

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
| `NEXT_PUBLIC_SITE_URL` | `https://nammaphysiocentre.in` (no `www.`, no trailing slash — `www.` redirects `307` to `/`) |
| `DATABASE_URL` | Neon → project **namma-physio-website** → **Connect** → copy the connection string (pooled) |
| `ADMIN_PASSWORD_HASH` | Hash of the /admin password (same value as in Vercel, or make a new one, see §4) |
| `ADMIN_SESSION_SECRET` | A long random string (any 40+ random letters/numbers) |
| `OAUTH_TOKEN_ENCRYPTION_KEY` | Exactly **64** characters of `0-9a-f` (random). Encrypts stored Google tokens |
| `CRON_SECRET` | A long random string (protects the reviews sync URL) |
| `GMAIL_APP_PASSWORD` | Optional 16-character Google App Password for `Smilewithsidhu2008@gmail.com` so appointment notifications & patient confirmation emails send immediately even before Google OAuth setup |

### For Google reviews / Gmail emails (after the Google setup in `docs/GOOGLE-REVIEWS-SETUP.md`)
| Name | Value |
|---|---|
| `GOOGLE_OAUTH_CLIENT_ID` | From Google Cloud → Credentials |
| `GOOGLE_OAUTH_CLIENT_SECRET` | From Google Cloud → Credentials |
| `GOOGLE_PLACES_API_KEY` | Optional quick start. Google Cloud → APIs & Services → enable **Places API (New)** → Credentials → Create API key (restrict it to Places API (New)). Shows the live rating, live review count and up to 5 Google-selected reviews, with no approval wait. Google needs a billing account on the project for this API. |
| `GOOGLE_PLACE_ID` | The clinic's Place ID, from <https://developers.google.com/maps/documentation/places/web-service/place-id> (search "Namma Physio Centre JP Nagar") |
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
- **Which reviews show:** only reviews rated **3, 4 or 5 stars** with written text appear as cards, newest first. 1★ and 2★ reviews are hidden on the website. The overall rating and total number of reviews are Google's real figures and include every review.
- **Daily reviews sync:** Vercel's scheduled job doesn't exist on Hostinger. The site still refreshes reviews by itself
  (at most every 8 hours, when someone visits). Optional: hPanel → **Advanced → Cron Jobs**, daily:
  `curl -s -H "Authorization: Bearer YOUR_CRON_SECRET" https://YOUR-DOMAIN/api/cron/reviews-sync`
- **Billing app → Settings → Appointment Inquiries:** reconnect using the new website address.
- When everything works on Hostinger, the Vercel website project can be paused.
