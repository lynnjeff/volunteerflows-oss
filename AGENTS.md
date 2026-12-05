# AGENTS.md: set up VolunteerFlows for your human

You are an AI assistant asked to set this repo up ("set this up for me"). Follow this file top to bottom, in order. The [README](README.md) has the same steps with more explanation; if the two ever disagree, stop and tell your human.

Rules:
- Never print, log or commit keys or `.env.local`. Never paste a key into chat.
- Do the **local** path (A) without asking for anything except what step 0 lists. Do not touch hosted services (Supabase, Vercel, Resend, DNS) until your human has said yes to path B and given you what step 0 lists.
- Do not push, open pull requests, or send real email.

## 0. Ask your human first (one message)

Ask these before doing anything. Items marked (you) are things only a person can do.

| # | Ask | Needed for | Where the answer goes |
|---|---|---|---|
| 1 | Do you want **(A) it running on this computer to try it**, or **(B) live on the internet**? B means creating accounts and needs more answers below. | Everything | decides path |
| 2 | **Operator details** shown on the Privacy Policy and Terms: organization name, mailing address, contact email, governing law (state or country), effective date. (A lawyer should review the legal text before real families use it.) | Both paths | `.env.local` (A) or Vercel env (B): `NEXT_PUBLIC_OPERATOR_NAME`, `NEXT_PUBLIC_OPERATOR_ADDRESS`, `NEXT_PUBLIC_CONTACT_EMAIL`, `NEXT_PUBLIC_GOVERNING_LAW`, `NEXT_PUBLIC_LEGAL_EFFECTIVE_DATE` |
| 3 | **First school**: administrator's email, school or group name, school year (for example `2026-27`), family hours goal. | Both paths | typed into the app at `/start` |
| 4 | Do you want **Google sign-in** as well as emailed codes? (Optional. It needs a Google Cloud OAuth client, which only a person can create: (you).) | Both paths, optional | local: `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` exported in the shell before `supabase start`; hosted: Supabase, Authentication, Providers, Google |
| 5 | **Path B only.** The web address: a free `https://<name>.vercel.app` (pick the Vercel project name first) or a custom domain you own (its DNS records are added by (you) at your registrar). | Path B | `NEXT_PUBLIC_SITE_URL` in Vercel (must be `https://`) |
| 6 | **Path B only.** Permission to create or use: a **Supabase** project (access token: Account, Access Tokens; or `supabase login` opens a browser), a **Vercel** project (`vercel login`; the free Hobby plan is non-commercial only), and a **Resend** account with a **domain you own verified** (Resend, Domains; DNS records added by (you)). Resend's free plan has send limits; paid plans are a spend decision (you). | Path B | you create the accounts; the assistant stores keys only in Vercel env |
| 7 | **Path B only.** The sender address for sign-in codes and reminders on the verified Resend domain (for example `login@mail.example.com`) and a display name. | Path B | Supabase SMTP settings and `EMAIL_FROM_ADDRESS` |
| 8 | **Path B only, before each of these:** approval to deploy to production, to push Auth settings with `supabase config push`, and to send any real email. | Path B | n/a |

## 1. Check tools (both paths)

```bash
node -v          # 20+ (22.6+ only for `npm run test:auth`)
docker info      # Docker must be running
supabase --version
psql --version   # or use the `docker exec` alternative in step 4
curl --version
python3 --version   # only for `npm run test:auth`
```

If something is missing, tell your human what to install and stop. Ports `3000` and the Supabase ports in `supabase/config.jsonc` (`54321`-`54329`) must be free. If a Supabase port or the project name is taken, run this once (it renames the project and moves `543xx` to `583xx`):

```bash
sed -i.bak -e 's/"project_id": "volunteerflows-oss"/"project_id": "my-volunteerflows"/' \
           -e 's/\b543\([0-9][0-9]\)\b/583\1/g' supabase/config.jsonc && rm supabase/config.jsonc.bak
```

## 2. Install, database, configure, run (path A)

```bash
git clone https://github.com/lynnjeff/volunteerflows-oss.git volunteerflows && cd volunteerflows
npm ci
supabase start        # applies all 37 migrations; first run downloads Docker images
cp .env.example .env.local
eval "$(supabase status -o env 2>/dev/null | grep -E '^(API_URL|ANON_KEY|SERVICE_ROLE_KEY|DB_URL|MAILPIT_URL|INBUCKET_URL)=')"
sed -i.bak -e "s|^NEXT_PUBLIC_SUPABASE_URL=.*|NEXT_PUBLIC_SUPABASE_URL=$API_URL|" \
           -e "s|^NEXT_PUBLIC_SUPABASE_ANON_KEY=.*|NEXT_PUBLIC_SUPABASE_ANON_KEY=$ANON_KEY|" \
           -e "s|^SUPABASE_SERVICE_ROLE_KEY=.*|SUPABASE_SERVICE_ROLE_KEY=$SERVICE_ROLE_KEY|" .env.local && rm .env.local.bak
```

Edit `.env.local`: set the five operator lines from question 2, and `SELF_SERVE_SIGNUP_ENABLED=true` (temporary, for the first school). Then build and run (leave it running, for example in a second terminal or as a background process):

```bash
npm run build && npm run start     # http://localhost:3000
```

`npm run dev` also works but is not what you should judge or deploy. Rebuild after changing any `NEXT_PUBLIC_*` value; restart after changing the others.

## 3. Create the first school (path A)

```bash
eval "$(supabase status -o env 2>/dev/null | grep -E '^(DB_URL|MAILPIT_URL|INBUCKET_URL)=')"
psql "$DB_URL" -c "REVOKE ALL ON FUNCTION public.create_org(text, text, numeric) FROM PUBLIC, anon;" \
               -c "GRANT EXECUTE ON FUNCTION public.create_org(text, text, numeric) TO authenticated;"
```

(No `psql`: `docker exec -i supabase_db_<project_id> psql -U postgres -c "<statement>"`, with `<project_id>` from `supabase/config.jsonc`.)

1. Open **`http://localhost:3000/start` first**, not `/login`. With Auth sign-up off, a code is only sent to a new address when sign-in began at `/start`; from `/login` the page says "code sent" but no email is sent.
2. Enter the administrator's email. Read the 6-digit code from the local mail catcher (Mailpit; address `MAILPIT_URL`, default `http://127.0.0.1:54324`):
   ```bash
   curl -s "$MAILPIT_URL/api/v1/message/latest" | grep -oE '\\n[0-9]{6}\\n' | head -1 | tr -dc 0-9
   ```
   (Use `curl -s -X DELETE "$MAILPIT_URL/api/v1/messages"` first to empty the inbox so "latest" is the new one. A second code request for the same address within 60 seconds is refused.)
3. Create the school (question 3). You are then asked for the administrator's own name, **at least one child's first name**, and the consent tick box.
4. **Turn school creation off:** set `SELF_SERVE_SIGNUP_ENABLED=` (empty) in `.env.local`, restart the app, then:
   ```bash
   psql "$DB_URL" -c "REVOKE ALL ON FUNCTION public.create_org(text, text, numeric) FROM PUBLIC, anon, authenticated; GRANT EXECUTE ON FUNCTION public.create_org(text, text, numeric) TO service_role;"
   ```
5. Invites: Admin, **Invite**. **Role: Admin** makes a coordinator link (7 days, one use). **Role: Parent** makes a parent link (unlimited). A link is shown **once**; give it to your human to send. Families add each other with Profile, **Invite another adult**, **Make a new link**.

## 4. Verify (path A)

```bash
npm test                  # security-header check + TypeScript check; needs nothing running
npm run test:auth         # optional: the Auth probe; needs the local stack, psql, python3, Node 22.6+
```

- `http://localhost:3000/privacy` and `/terms` show the operator values from question 2.
- Reminder emails are off until an administrator turns them on (Admin, Settings, Reminders), and nothing is sent without `EMAIL_LIVE_SEND=1`.
- When you are done and your human does not want it kept running: stop the app and `supabase stop --no-backup`.

Report to your human: the address (`http://localhost:3000`), that sign-in codes appear in Mailpit, and the invite links.

## 5. Going live (path B). Order matters. Ask for each (you) item; never skip ahead

Details and the Auth settings reference are in the README, "Go live (hosted)". Do not start until question 8 is answered.

1. **Supabase project** (you create it in the dashboard, or `supabase projects create`; keep the database password safe). Then:
   ```bash
   supabase login
   supabase link --project-ref <ref>        # the 20-letter id in the dashboard URL
   ```
2. **Migrations:** `supabase db push` (before the Auth hook is enabled).
3. **Keys:** the Project URL, anon key and service_role key: Dashboard, Project Settings, API, or `supabase projects api-keys --project-ref <ref>`.
4. **Vercel:** set each variable (README env table) in Vercel, and deploy.
   ```bash
   vercel login
   vercel link
   vercel env add NEXT_PUBLIC_SUPABASE_URL production
   vercel env add NEXT_PUBLIC_SUPABASE_ANON_KEY production
   vercel env add SUPABASE_SERVICE_ROLE_KEY production     # secret
   vercel env add NEXT_PUBLIC_SITE_URL production          # https:// address from question 5
   # also the five operator values from question 2 (NEXT_PUBLIC_OPERATOR_NAME, _OPERATOR_ADDRESS, NEXT_PUBLIC_CONTACT_EMAIL, NEXT_PUBLIC_GOVERNING_LAW, NEXT_PUBLIC_LEGAL_EFFECTIVE_DATE)
   vercel deploy --prod
   ```
5. **Resend** (you: account, add the domain, put its DNS records at the registrar, wait for "Verified", create an API key). Put the key in Vercel as `RESEND_API_KEY`, and set `EMAIL_FROM_ADDRESS` to the address from question 7. Leave `EMAIL_LIVE_SEND` and `EMAIL_SEND_ALL` unset until your human says to send.
6. **Supabase Auth settings.** Fill the footer placeholders in `supabase/templates/*.html` with the operator details. Then either click through the README's "Auth settings reference" in the dashboard, or use `supabase config push`. **Warning:** `supabase/config.jsonc` holds LOCAL values; pushed unchanged it overwrites the hosted Site URL and redirect list with `127.0.0.1`, sets emails per hour to 2, and enables Google with empty credentials. Before pushing: `supabase config pull --dry-run`, edit these keys in `supabase/config.jsonc` (do not commit them): `auth.site_url`, `auth.additional_redirect_urls` = `["https://<domain>/auth/callback**"]` (keep the two stars), `auth.rate_limit.email_sent` of at least 100, `auth.external.google.enabled` false unless Google is set up, and the `auth.email.smtp` block from the README (host `smtp.resend.com`, port 465, user `resend`, password `env(RESEND_API_KEY)` exported in your shell). Run `supabase config diff`, show your human the diff, push only on a yes (`supabase config push`; `--yes` when not interactive), then `git checkout supabase/config.jsonc`. If the Custom Access Token hook is not in the diff, enable it in the dashboard (Authentication, Hooks): `pg-functions://postgres/vf_auth_hooks/custom_access_token`, only after step 2.
7. **Reminder cron (optional):** `openssl rand -hex 32` for `CRON_SECRET`; set it in Vercel and redeploy; store its SHA-256 hash with the SQL in the README, "Reminder cron secret" (Supabase SQL editor, or `psql` with the Dashboard, Connect string).
8. **First school on hosted:** set `SELF_SERVE_SIGNUP_ENABLED=true` in Vercel and redeploy; run the two `GRANT`/`REVOKE` statements from section 3 in the Supabase SQL editor; open `https://<domain>/start`, sign in with the emailed code, create the school; then undo all three (empty the variable and redeploy; run the second SQL statement).
9. **Smoke test** (README, Go live, step 8): a real emailed code, an invite link in a private window, one Google sign-in if enabled, `/privacy`, `/terms`.

## 6. Hand back to your human

Summarize what is done and what waits on them (DNS, accounts, legal review, spend and send approvals), where secrets live (Vercel env, never in the repo), and the invite links.
