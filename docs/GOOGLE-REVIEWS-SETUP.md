# Showing all Google reviews on the website (free, official)

The website can show **every** Google review of Namma Physiotherapy Centre (469 and counting) and pick up **new reviews automatically every day**. It uses Google's own **Business Profile API**, which Google provides **at no charge** to the owner of a business listing. No paid subscription, no third-party widget, no copying from Google Maps.

The website code for this is already built. What's left is a one-time setup with Google (about 20 minutes of clicking, then Google takes up to ~14 days to approve access).

---

## Before you start

- Use the **Google account (Gmail) that owns or manages the clinic's Google listing** ("Namma Physio Centre", JP Nagar 8th Phase). To check: sign in to <https://business.google.com>. You should see the clinic there.
- The listing must be **verified** and its **website field** should point to the clinic website.
- Do steps 1–4 in that same Google account if possible, so the clinic owns everything.

---

## Step 1: Create a Google Cloud project (free)

1. Open <https://console.cloud.google.com/> and sign in with the clinic's Google account. Accept the terms if asked. **No billing / credit card is needed.**
2. At the top, click the project picker → **New project**.
3. Name: `Namma Physio Website` → **Create**.
4. Find the **Project number** on the project's Dashboard (a long number, e.g. `123456789012`). Note it down; Step 3 needs it.

## Step 2: Request free access to the Business Profile API

Google switches this API on per project after a quick review.

1. Open <https://developers.google.com/my-business/content/prereqs> and click the **access request form** link (choose **"Application for Basic API Access"**).
2. Fill it in:
   - **Project number**: from Step 1.
   - **Business email**: the clinic's Google account.
   - **Business name / website**: Namma Physiotherapy Centre, `https://namma-physio-centre-psi.vercel.app` (or the custom domain once connected).
   - **Reason** (copy this): *"We are the owner of the verified Business Profile for Namma Physiotherapy Centre. We want to display our own customer reviews on our clinic website and keep them up to date. The integration only reads reviews for our own single location."*
3. Submit. Google replies by email, usually within 14 days.
4. **How to tell it's approved:** in Cloud Console → **APIs & Services → Enabled APIs → Google My Business API → Quotas**, the quota shows **300 requests per minute**. **0** means not approved yet.

## Step 3: Turn on the APIs

In Cloud Console → **APIs & Services → Library**, search for and **Enable** each of these:

- **My Business Account Management API**
- **My Business Business Information API**
- **Google My Business API** (this one only appears / works after Step 2 is approved)

## Step 4: Set up sign-in (OAuth) for the website

1. **APIs & Services → OAuth consent screen**:
   - User type: **External** → Create.
   - App name: `Namma Physio Website`. Support email and developer email: the clinic's Gmail.
   - Scopes: you can skip (the website asks for them itself).
   - Test users: add the clinic's Gmail.
   - Save. Then click **Publish app** and set status to **In production**. *(Important: in "Testing" status Google disconnects the website every 7 days. "In production" keeps it connected. Google may show an "unverified app" notice to the owner when connecting. Click **Advanced → Go to Namma Physio Website** to continue. Only the clinic owner ever sees this screen.)*
2. **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   - Application type: **Web application**. Name: `Namma Physio Website`.
   - **Authorised redirect URIs** → Add URI, exactly:
     `https://namma-physio-centre-psi.vercel.app/api/admin/google-reviews/callback`
     (When a custom domain is connected, add the same path on that domain too.)
   - Create. Google shows a **Client ID** and **Client secret**.
3. Hand the Client ID and Client secret to the developer **securely** (not in a public chat or email thread). The developer adds them to the website's private settings in Vercel. Never put them in the code.

## Step 5: Developer adds the settings (Vercel → Project → Settings → Environment Variables, Production)

| Name | Value |
|---|---|
| `GOOGLE_OAUTH_CLIENT_ID` | from Step 4 |
| `GOOGLE_OAUTH_CLIENT_SECRET` | from Step 4 (mark as Sensitive) |
| `OAUTH_TOKEN_ENCRYPTION_KEY` | 64 random hex characters, generated with `openssl rand -hex 32` (Sensitive). Encrypts the stored Google token. |
| `CRON_SECRET` | a long random string, generated with `openssl rand -hex 24` (Sensitive). Protects the daily sync job. |

Then redeploy the website.

## Step 6: Owner connects once (after Step 2 is approved)

1. Go to `https://namma-physio-centre-psi.vercel.app/admin` and log in.
2. In the **Google Reviews** card, click **Connect Google Business Profile**.
3. Sign in with the clinic's Google account and click **Allow**.
4. The website immediately downloads all reviews and shows a success message.

## What happens after that (automatic)

- **Every day** (02:30 UTC / 8:00 AM IST) the website re-syncs: new reviews are added, edited ones are updated, deleted ones are removed. The 5.0 rating and the review count update from Google too.
- The homepage and Reviews page refresh within the hour after each sync.
- Reviews written in Kannada/Hindi etc. are shown in Google's English translation.
- Reviews with only stars and no text are counted in the rating and total but not shown as text cards (there is nothing to display).
- The **/reviews** page lets visitors browse and search every review ("Load more"); the homepage strip shows the newest 24.

## If something goes wrong

- **/admin shows "unconfigured"**: Step 5 settings are missing or the site wasn't redeployed.
- **Connect works but no reviews appear / error 403**: API access (Step 2) isn't approved yet, or the "Google My Business API" isn't enabled (Step 3).
- **"Google did not return a refresh token"**: open <https://myaccount.google.com/permissions>, remove "Namma Physio Website", then click Connect again.
- **Stopped syncing after ~7 days**: the consent screen is still in "Testing". Publish it (Step 4.1), then Connect again.

---

## Quick version used with the client (Nov 30): Manager route, no client password needed

0. **Client** adds the developer's Gmail as **Manager**: Google Maps app → profile photo → Your Business Profile → ⋮ → Business Profile settings → People and access → Add → email → Manager → Invite. Developer accepts the email and confirms at business.google.com.
1. Developer creates the Cloud project with **their own** Gmail; copies the Project number.
2. Access request: <https://support.google.com/business/contact/api_default> → click the blue **"Apply for Google Business Profile API access"** button (not the Submit button). Blank area means the account isn't a manager yet, or try Incognito.
3. Enable: My Business Account Management API, My Business Business Information API, **Gmail API**, **Google Calendar API** (optional), and Google My Business API after approval.
4. OAuth consent: External, **Publish → In production**. Web client with **three** redirect URIs:
   - `https://namma-physio-centre-psi.vercel.app/api/admin/google-reviews/callback`
   - `https://namma-physio-centre-psi.vercel.app/api/admin/gmail/callback`
   - `https://namma-physio-centre-psi.vercel.app/api/admin/calendar/callback`
5. Vercel: add `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET` (Sensitive), Production, then Redeploy. (`OAUTH_TOKEN_ENCRYPTION_KEY` and `CRON_SECRET` were already added Nov 30.)
6. /admin: **Connect Gmail** must be done by whoever can sign in to the clinic Gmail (Smilewithsidhu2008@gmail.com), once. **Connect Google Business Profile** with the developer's Manager Gmail after Google approves.
