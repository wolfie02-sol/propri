# Propri: the website

The same app as the claude.ai version, built as a normal website:

| Piece | What it does | Where it runs |
|---|---|---|
| `public/index.html` | The whole app (built from `mtlre/template.html` with `python3 -m mtlre --web`) | Static hosting (Vercel) |
| `src/platform.js` | Replaces what claude.ai provided: accounts, storage, Claude, dictation, downloads | In the browser |
| `api/claude.js` | Calls the Claude API with Propri's key, after checking the broker's session; daily limit per broker | Vercel function |
| `api/delete-account.js` | "Delete all my data": removes the account and everything in it | Vercel function |
| `supabase/migrations/0001_init.sql` | Tables and row-level security (each broker sees only their own rows) | Supabase, Canada (Central) |
| City data (`addr/`, `search/`, `map/`, `hist/`, ~250 MB) | Property reports | Cloudflare R2 (or any static host) |

The app code is shared: `python3 -m mtlre` builds the claude.ai version, `python3 -m mtlre --web` the website.

## Set it up (about an hour)

You create the accounts; nothing here needs a credit card until you have paying users, except the Claude API.

1. **Supabase** (accounts and database): create a project at supabase.com and choose the **Canada (Central)** region.
   - SQL Editor: paste and run `supabase/migrations/0001_init.sql`.
   - Authentication > URL configuration: set the Site URL to your domain (for example `https://propri.ca`).
   - Authentication > Providers > Email: keep "Confirm email" on.
   - Authentication > Policies: minimum password length 12; turn on leaked-password protection if your plan has it.
   - Project Settings > API: you'll need the **Project URL**, the **anon key** (public) and the **service_role key** (secret).
2. **Anthropic** (Claude): create an API key at console.anthropic.com under an organization for Propri, and set a monthly spend limit.
3. **City data**: create a Cloudflare R2 bucket, upload the four folders `addr`, `search`, `map`, `hist` from `site/`, and give the bucket a public domain (for example `data.propri.ca`). Allow your site's domain in the bucket's CORS settings (GET only).
4. **Vercel** (hosting): import the GitHub repository, set the **Root Directory** to `web`, and add these environment variables (see `.env.example`):
   - `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `PROPRI_DATA_BASE` (public)
   - `SUPABASE_SERVICE_ROLE_KEY`, `ANTHROPIC_API_KEY` (secret: never put them anywhere else)
   - `AI_DAILY_LIMIT` (optional, default 300 requests per broker per day)
5. **Domain**: add it in Vercel and point your DNS to it. HTTPS is automatic.
6. If the data host isn't `*.r2.dev`, add its domain to `connect-src` in `vercel.json`.

Each time the app changes: run `python3 -m mtlre --web` in the project root and commit `web/public/index.html`; Vercel redeploys.

## Security and privacy built in

- Passwords and sessions are handled by Supabase Auth; passwords of 12+ characters, email confirmation, sign-in links, password reset.
- Row-level security in the database: a broker can only read and write rows under their own account; shared numbers (deals, rents) only within their team. This holds even if someone tampers with the page.
- The Claude and service keys live only in server functions. The page holds the public anon key, which can't bypass row-level security.
- The Claude function checks the session on every request, caps daily use per broker, and logs only counts, never content. Requests opt into Anthropic's server-side fallback if a safety check declines.
- Security headers (`vercel.json`): HTTPS only (HSTS), no framing, content security policy, microphone and location only for this site.
- In the app: notice before AI use, download all my data, delete my account, sign out clears the browser, another account on the same browser can't see leftovers, reminder about old closed files.

## Before taking paying clients (to do)

- **Law 25 paperwork:** privacy policy and terms on the site; name the person in charge of personal information (you, at first) and publish their title and contact; keep the incident register (`privacy_incidents` table); do a privacy impact assessment, since data goes to Anthropic (in the US) for AI processing. Have a lawyer or privacy consultant review.
- **Two-step verification:** Supabase supports authenticator apps (TOTP); the enrollment screens aren't built yet.
- **Teams:** the tables exist; screens to create an agency team and invite brokers aren't built yet.
- **Payments:** Stripe subscriptions, if you charge.
- **Backups:** Supabase's daily backups come with paid plans; turn on point-in-time recovery when you have real users.
- **Monitoring:** error alerts (Vercel or Sentry) and a usage dashboard for Claude costs.
