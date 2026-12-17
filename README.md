# Funding Desk

A five-year compounding plan, trade journal and lot calculator. The plan is built from the
"Five Years TP" workbook: trading days per month, risk %, profit %, withdrawals, lot size,
year totals and the 70% estimate sheet. Works without an account (data stays in the browser).
Signing in saves it to your account and syncs it across devices.

    Browser  ->  Vercel (public/ + 2 Functions in api/)  ->  Supabase (Auth + Postgres with row level security)

## Layout

| Path | What it is |
|---|---|
| `public/index.html`, `public/app.js` | The site |
| `public/plan.js` | The plan engine (same rules as the workbook) |
| `api/auth/[...slug].mjs` | Sign up, sign in, sign out, password reset |
| `api/data/[[...slug]].mjs` | Plan and trades |
| `lib/` | Sessions and input validation |
| `supabase/schema.sql` | Tables, access rules, limits |
| `vercel.json` | Publish folder, security headers |
| `tests/` | Engine-versus-workbook test and end-to-end tests |

No npm packages and no build step.

## How the plan works
Each trading day: risk $ = equity x risk %, profit $ = equity x profit %, lots = risk $ / (stop pips x pip value),
withdrawal = profit x withdraw % (from the chosen day of the month), end equity = equity + profit - withdrawal.
Year totals: gross equity = final equity + all withdrawals; net equity = gross + the start-up adjustment.
Each trade you log counts as the next trading day. Everything is editable on the Plan tab.

Things in the workbook worth a second look (the app keeps your numbers as they are):
- The start-up adjustment is -100,000 for 2027 but +500,000 and +1,000,000 for 2028 and 2029, and the 2029 sheet starts at 250,000 although 2028 says 500,000. These change the five-year total.
- The 2028 and 2029 sheets are titled 2024 and 2025.
- August 2027 has 12 days, but its last day is numbered 17.
- The plan assumes every trading day reaches its profit target.

## Deploy (about 20 minutes)

### 1. Database (Supabase)
1. Create an account and a project at supabase.com. Use the email you will sign in to the app with.
2. Open **SQL Editor**, paste all of `supabase/schema.sql`, and **Run**. It should report success.
3. Copy two values: the **Project URL** and the **publishable key** (`sb_publishable_...`) from Project Settings > API Keys.
   Do **not** use the secret or `service_role` key. The app refuses to start with one.

### 2. Code (GitHub)
1. Create a new **private** repository at github.com.
2. Upload the *contents* of this folder, so `vercel.json` is at the top level of the repository.

### 3. Site (Vercel)
1. At vercel.com choose **Add New > Project**, import the GitHub repository, and set Framework Preset to **Other**.
2. Leave the build command empty. `vercel.json` sets the output folder; functions come from `api/`. Add `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` under Settings > Environment Variables, then deploy. Turn off Deployment Protection (Settings > Deployment Protection) so visitors can open the site.
3. Add the environment variables below, then deploy. If you add or change them later, redeploy.
4. If the project was created as private, make it public in its visibility settings.

| Variable | Value |
|---|---|
| `SUPABASE_URL` | `https://<project-ref>.supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_...` |

### 4. Point Supabase at the site
In **Authentication > URL Configuration** set **Site URL** to your Vercel address (for example
`https://your-site.vercel.app`) and add the same address with a trailing `/` to **Redirect URLs**.
Without this, the email links go to the wrong place.

### 5. Upgrading from version 1
Run the new `supabase/schema.sql` once. It replaces the old settings table (your trades are kept).
Upload the new files to GitHub and let Vercel redeploy.

### 6. First sign-in
1. Open the live site, go to **Plan**, enter your email and a password, and choose **Create account**.
2. Click the link in the email, then confirm the "Continue as" prompt.
3. If the site is only for you: in Supabase, **Authentication > Sign In / Providers**, turn off **Allow new users to sign up**.

## Email limits (important if others will use it)
Supabase's built-in email sender only delivers to members of your Supabase organization, and only
2 messages per hour. That is enough for you alone. For other users, connect your own SMTP sender
under **Authentication > Emails > SMTP Settings**.

## Check the live site
- Create a trade, reload: it is still there.
- Sign in on a second device: the same trade appears.
- Edit it, delete it, export a backup, import it.
- Sign out: account data disappears from the screen.
- Use **Forgot password** and follow the email link.
- Vercel > Logs shows server errors.

## Security
- Sessions are in `HttpOnly` cookies, so page scripts cannot read the tokens.
- Row level security: each account reads and writes only its own rows, using the user's own token.
- No secret key is used anywhere.
- Input is validated in the functions and again by database constraints.
- Changes require a same-origin request. A strict Content Security Policy allows only the site's own scripts.
- Rate limits: 30 auth and 120 data requests per minute per IP address (the free plan allows 2 rules).
  Supabase also applies its own auth limits, which see Vercel's addresses rather than each visitor's.

## Limits and known gaps
- Needs a connection to save when signed in. There is no offline queue.
- Plan changes made on two devices at once: the last save wins. Reload to see another device's settings.
- Up to 10,000 trades per account. Very long notes on thousands of trades could exceed Vercel's request size limits (about 6 MB).
- No self-service account deletion. Delete users in Supabase > Authentication.
- No admin screen: the app has no feature that needs one.
- The default plan numbers are in the page code, so anyone who opens the site can see them.
- Years can be edited but not added or removed.
- Free Supabase projects pause after a period without activity; resume them in the dashboard.

## Local tests
`python3 tests/run.py` runs the real functions and page in a browser against a local PostgreSQL 16, with a
small stand-in for Supabase's API. It needs Linux with root, Node 20+ and Python Playwright.
It does not replace checking the live site.


## Install on a phone
The app is installable (manifest and service worker). iPhone: Share, Add to Home Screen. Android: browser menu, Install app. Note: Vercel has no built-in per-route rate limit on the free plan; Supabase applies its own auth limits.
