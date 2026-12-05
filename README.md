# VolunteerFlows

Source-available volunteer sign-up and hour tracking code for schools and similar groups (parent associations, clubs, leagues). It is a mobile-first web app (a PWA) that parents can add to their home screen.

> **This repository is source code only, not a hosted service for the public.** Coliena Group LLC runs a closely related version of this code as its own service for its clients, but it does not host separate or private instances of this repository for others, and it provides no free hosting, accounts, or support for self-hosted copies. If you deploy your own copy, you run it on your own Supabase, Vercel, and Resend (or other email) accounts, you pay for that usage yourself, and you are the operator responsible for it. Personal and other noncommercial use, including by schools and charities, is free under the license below. For a commercial license or to become a Coliena customer, contact jeff@colienagroup.com.

- Parents sign in with an emailed 6-digit code (Google is optional), join their family, and sign up for shifts.
- Administrators create events and shifts, take attendance, adjust hours, import families from a CSV, and export reports to Excel.
- Each family sees progress toward the school's volunteer-hour goal. Hours short of the goal can carry over to next year.
- Optional email shift reminders, hours reminders, invitations and "add to calendar" (ICS) links.
- Several schools can run on one deployment, and each school's data is kept separate with Postgres row level security.

VolunteerFlows is for adults. Children never have accounts. A family may record a child's first name, grade and classroom, nothing more.

**Built by directing Grok Bot agents.** The author is not a software engineer. The code, the database migrations and the security reviews were produced by AI agents (Grok Bot) that were directed, reviewed and shipped by a person. Read the code and test it for yourself before trusting it with real data.

## Stack

- [Next.js](https://nextjs.org) 15 (App Router) and React 19, TypeScript
- [Supabase](https://supabase.com): Postgres, Auth (email 6-digit code, optional Google), row level security, security-definer functions. The schema lives in `supabase/migrations/`
- Hosting: built for [Vercel](https://vercel.com), including one daily cron job (`vercel.json`). Anything that runs Next.js can host it
- Email (optional): [Resend](https://resend.com)

## Run it locally

> Setting this up with an AI assistant? Point it at [`AGENTS.md`](AGENTS.md): one ordered checklist, including what it must ask you first.

You need:

- Node.js 20 or newer (22.6 or newer only if you want to run the Auth probe), and `npm`
- Docker, running
- the [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started)
- `psql` (the PostgreSQL command-line client). No `psql`? Use the `docker exec` alternative shown in step 4
- `curl`, and `python3` (only for the Auth probe)
- free ports: `3000`, and the Supabase ports in `supabase/config.jsonc` (`54321`-`54329` by default)

**If those Supabase ports or the project name are already taken** (for example another local Supabase stack is running), change them in your copy before `supabase start`. This renames the project and moves every `543xx` port to `583xx`:

```bash
sed -i.bak -e 's/"project_id": "volunteerflows-oss"/"project_id": "my-volunteerflows"/' \
           -e 's/\b543\([0-9][0-9]\)\b/583\1/g' supabase/config.jsonc && rm supabase/config.jsonc.bak
```

Nothing below hard-codes a port: URLs and keys come from `supabase status`.

### 1. Install and start the database

```bash
git clone https://github.com/lynnjeff/volunteerflows-oss.git volunteerflows && cd volunteerflows
npm ci
supabase start     # applies every migration in supabase/migrations on first start; the first run downloads Docker images
```

To rebuild the database from scratch later: `supabase db reset`.

### 2. Configure the app

```bash
cp .env.example .env.local
eval "$(supabase status -o env 2>/dev/null | grep -E '^(API_URL|ANON_KEY|SERVICE_ROLE_KEY|DB_URL|MAILPIT_URL|INBUCKET_URL)=')"
sed -i.bak -e "s|^NEXT_PUBLIC_SUPABASE_URL=.*|NEXT_PUBLIC_SUPABASE_URL=$API_URL|" \
           -e "s|^NEXT_PUBLIC_SUPABASE_ANON_KEY=.*|NEXT_PUBLIC_SUPABASE_ANON_KEY=$ANON_KEY|" \
           -e "s|^SUPABASE_SERVICE_ROLE_KEY=.*|SUPABASE_SERVICE_ROLE_KEY=$SERVICE_ROLE_KEY|" .env.local && rm .env.local.bak
```

That copies the three local Supabase values into `.env.local` without printing them: `API_URL` is the Supabase URL, `ANON_KEY` is the anon key, and `SERVICE_ROLE_KEY` is the service role key (server only; never put it in a `NEXT_PUBLIC_` variable). The service role key is used only to create the Auth user for an invited first-time email-code sign-in. Newer CLIs also print `PUBLISHABLE_KEY` and `SECRET_KEY`; the app wants the `ANON_KEY` and `SERVICE_ROLE_KEY` values.

Then open `.env.local` and set the five operator lines (`NEXT_PUBLIC_OPERATOR_NAME`, `NEXT_PUBLIC_OPERATOR_ADDRESS`, `NEXT_PUBLIC_CONTACT_EMAIL`, `NEXT_PUBLIC_GOVERNING_LAW`, `NEXT_PUBLIC_LEGAL_EFFECTIVE_DATE`). They show on the Privacy Policy and Terms and are baked in when you build. Optional Google sign-in is in "Google sign-in (optional)" below.

### 3. Build and run

```bash
npm run build && npm run start     # http://localhost:3000
```

`NEXT_PUBLIC_*` values are baked in at build time, so rebuild after changing any of them. Other variables only need a restart. `npm run dev` also works (the security policy is relaxed for development only, see below), but it is slower and is not what you should judge or deploy.

### Reading sign-in codes (local mail catcher)

Local sign-in codes are not sent anywhere. They land in the Supabase mail catcher, **Mailpit** on current CLIs (Inbucket on older ones). Its address is `MAILPIT_URL` in `supabase status -o env`, which is `http://127.0.0.1:54324` by default (the `local_smtp.port` in `supabase/config.jsonc`). Open it in a browser, or from a script:

```bash
curl -s -X DELETE "$MAILPIT_URL/api/v1/messages"                 # optional: empty the inbox before you request a code
# ...request a code in the app, then:
curl -s "$MAILPIT_URL/api/v1/message/latest" | grep -oE '\\n[0-9]{6}\\n' | head -1 | tr -dc 0-9
```

A code works once and expires in 10 minutes. A second request for the same address within 60 seconds is refused ("wait a minute").

### Create your first school (local)

A fresh database has no schools, and school creation is locked on purpose (migration `030`). To create the first one:

1. In `.env.local` set `SELF_SERVE_SIGNUP_ENABLED=true` and restart the app (`npm run start`; stop it first if it is running).
2. Allow school creation in the database. From a terminal (`DB_URL` was set in step 2; if you opened a new terminal, run `eval "$(supabase status -o env 2>/dev/null | grep '^DB_URL=')"` first):
   ```bash
   psql "$DB_URL" -c "REVOKE ALL ON FUNCTION public.create_org(text, text, numeric) FROM PUBLIC, anon;" \
                  -c "GRANT EXECUTE ON FUNCTION public.create_org(text, text, numeric) TO authenticated;"
   ```
   No `psql`? Run the same two statements with `docker exec -i supabase_db_<project_id> psql -U postgres -c "<statement>"` (`<project_id>` is in `supabase/config.jsonc`, `volunteerflows-oss` unless you renamed it). Or paste them into the SQL editor in Supabase Studio (the `STUDIO_URL` from `supabase status`).
3. **Open `http://localhost:3000/start` first.** You are sent to the sign-in page. Enter your email, then the 6-digit code from the mail catcher, and you land back on `/start`. **Do not start from `/login`:** with Auth sign-up off, a code is only emailed to a brand-new address when the sign-in began at `/start`. From `/login` the page still says "We sent a 6-digit code", but nothing is sent. (Google also works here, once the Google settings below are in place.)
4. Create the school (name, school year, hours goal). You become its administrator. You are then asked once for your own name and **at least one child's first name**, plus the consent tick box, like every family.
5. Turn school creation off again: set `SELF_SERVE_SIGNUP_ENABLED` back to empty, restart the app, and run:
   ```bash
   psql "$DB_URL" -c "REVOKE ALL ON FUNCTION public.create_org(text, text, numeric) FROM PUBLIC, anon, authenticated; GRANT EXECUTE ON FUNCTION public.create_org(text, text, numeric) TO service_role;"
   ```

### Invite people

- **Coordinators (more administrators):** sign in, open **Admin, Invite**, set **Role** to **Admin**, **Create link**. Admin links expire after 7 days and work once by default.
- **Parents:** the same page with **Role: Parent**. Parent links default to unlimited uses and no expiry. You can limit both.
- Each link is shown **once**, in a box under the form (links are stored only as a hash). Copy it then. Send it to the person; they open it on their own device, sign in with the emailed code, tick the consent box and add their children.
- **Family codes:** a parent opens **Profile**, then **Invite another adult**, then **Make a new link**. Whoever opens that link joins the same family.

### Google sign-in (optional)

Skip this unless you want it. Create an OAuth client in Google Cloud Console (type: Web application) with the authorized redirect URI `http://127.0.0.1:54321/auth/v1/callback` (use your own API port if you moved it), then export its id and secret in the shell where you run `supabase start`:

```bash
export GOOGLE_CLIENT_ID=...
export GOOGLE_CLIENT_SECRET=...
```

`supabase/config.jsonc` ships with Google enabled and empty credentials, so without them the "Continue with Google" button shows an error. If you do not want Google, set `auth.external.google.enabled` to `false` in that file.

### Development mode

`npm run dev` works. Next's development mode evaluates strings as JavaScript, which the production Content-Security-Policy forbids, so `next.config.ts` adds `'unsafe-eval'` to `script-src` only when `NODE_ENV` is `development`. Production builds (`npm run build`, `npm run start`) keep the strict policy; `npm test` checks that.

## Environment variables

All names are in [`.env.example`](.env.example). Values there are placeholders. **Never commit `.env.local`**, and never put a Supabase `service_role` key in any variable that starts with `NEXT_PUBLIC_`.

| Variable | Needed | Purpose |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | yes | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | yes | Anon / publishable key. Public by design; row level security protects the data |
| `SUPABASE_SERVICE_ROLE_KEY` | yes, for sign-in | Server only. Never expose it to the browser. **Required for invited first-time email-code sign-in, and required whenever Google sign-in is turned on.** The app uses it only to (1) check an invite and create the Auth user for an invited first-time email-code sign-in, (2) delete an uninvited first-time Google sign-in, and (3) lift a leftover ban the app itself set if that person later gets an invite. **Without it no one can sign in with Google** (existing Google-only users included; people who already signed in by email can still use Google). An invited first-time email-code sign-in also cannot be completed: the person is told the code could not be sent. People who already have an Auth account can still get a code without it |
| `NEXT_PUBLIC_SITE_URL` | in production | Your public https address, used in invite and email links |
| `NEXT_PUBLIC_OPERATOR_NAME`, `_OPERATOR_ADDRESS`, `_CONTACT_EMAIL`, `_GOVERNING_LAW`, `_LEGAL_EFFECTIVE_DATE` | before real use | Who runs this deployment. Shown in the Privacy Policy, Terms, consent text and email footers. Defaults are obvious placeholders |
| `RESEND_API_KEY` | for email | Resend API key (server only) |
| `EMAIL_FROM_ADDRESS` | for email | The single address mail is sent from, on a domain you verified with your provider. If unset, no email is sent |
| `EMAIL_ALLOWLIST` | for email | Comma-separated test recipients. Empty by default, so nobody is emailed |
| `EMAIL_LIVE_SEND` | for email | `1` allows real sends. Without it every message is a dry run |
| `EMAIL_SEND_ALL` | for email | `1` on the production deployment lets real users be emailed, not just the allowlist. It only takes effect when `VERCEL_ENV=production` |
| `CRON_SECRET` | for email | Random string, at least 32 characters (for example `openssl rand -hex 32`), that protects `/api/cron/email`. The database rejects shorter secrets. |
| `SELF_SERVE_SIGNUP_ENABLED` | no | Exactly `true` shows `/start` (school creation). See above |

## Deploy notes

1. Create a Supabase project and link it (`supabase link --project-ref <ref>`).
2. **Order matters.** Do these in this order:
   1. Apply the migrations: `supabase db push`. This includes `032` (passwords refused), `033` (invite gate), `034` (imported families can claim an invite after an emailed-code sign-in), `035` (finds a leftover blocked sign-in), `036` (no self-service email change) and `037` (finds an unconfirmed leftover so an invited person is not locked out while sign-up is off).
   2. Only after `032` is applied, enable the Custom Access Token hook (step 3 below). Enabling the hook before `032` makes **every** sign-in fail with a 500.
   3. Set up Authentication as described in step 3 (provider, templates, OTP settings, SMTP, rate limits).
   4. Set `SUPABASE_SERVICE_ROLE_KEY` and the other environment variables on the host. A missing service key means no one can sign in with Google (existing Google-only users included), and an invited first-time email-code sign-in is told the code could not be sent.
3. In Supabase, Authentication:
   - Providers: enable **Email**. Do not turn on password sign-up or password sign-in. There is no password UI in this app, and migration `032` plus the hook refuse stored passwords and password tokens.
   - Turn **Allow new users to sign up** (`enable_signup`) **off**, as shipped in `config.jsonc`. The app's server still creates invited first-time email-code users with the service role after its invite check (admin creates are not affected by this switch). A first-time Google sign-in is refused by Auth; people sign in once with the emailed code, and Google then links to the same account. Read the sign-in security notes below before changing it.
   - Confirm email: **on**. OTP length: **6**. OTP expiry: **10 minutes** (600 seconds). Minimum interval between emails to the same address: 60 seconds.
   - Email templates (Authentication, Email Templates): set **Confirm sign up**, **Magic link**, and **Reset password** to the files in `supabase/templates/`. Those three must include `{{ .Token }}` and must **not** include a sign-in link. Some email scanners open links automatically, which would sign the opener in. Set **Change email** to `supabase/templates/email_change.html` as well; that one is a notice only (no code and no link), because the app does not allow self-service email changes. Fill in the footer placeholders with your own organization details.
   - Authentication, Hooks (or Auth Hooks): enable the **Custom Access Token** hook and point it at `pg-functions://postgres/vf_auth_hooks/custom_access_token` (created by migration `032`). If the hook is enabled but the function is missing or mis-pointed, **every sign-in fails (HTTP 500)**. If the hook is not enabled at all, there is no hook layer; the trigger from `032` still keeps passwords from being stored. Hosted Auth does not pick this up from `config.jsonc` automatically.
   - Google is optional. If you use it, add your OAuth client id and secret and keep `SUPABASE_SERVICE_ROLE_KEY` set. If you do not use Google, set `auth.external.google.enabled` to `false` in `supabase/config.jsonc` (it ships as `true` with empty credentials, so the Google button will show an error until credentials are added).
   - Add `https://<your-domain>/auth/callback**` (note the two stars) to the allowed redirect URLs, and set the Site URL to your domain. The stars are required so a return with `?next=` still matches; an exact `/auth/callback` entry sends every Google return to the Site URL instead. After hosted setup, test one real Google sign-in (a first-time try and a later one, if you can) to confirm the allow-list works.
   - **Custom SMTP is required in production** so Auth can deliver the codes. The Privacy Policy template says sign-in codes go out through Resend; that is true only if you set Resend as Supabase's SMTP server. If you use Supabase's own mailer or another provider, edit the Resend row and the sign-in bullets in `src/lib/legal-content.ts`.
   - **Rate limits (hosted).** Raise the emails-per-hour limit well above Supabase's low default (the local `config.jsonc` value of 2 is only for development) so a school's sign-ins in one morning are not blocked. Set the token verifications limit (`token_verifications`, per 5 minutes per IP) to **30** (Supabase's default); a school on one Wi-Fi network shares it. Keep it at or below that: Supabase Auth does not cap wrong guesses per code, so this per-IP limit and the 10-minute expiry are what stop someone guessing a 6-digit code. Leave the hosted rate-limit header as Supabase sets it (per-IP limits are skipped without it, as in a local `supabase start`).
   - **Known limit: shared server IP.** Code requests are made by this app's server, not by each person's browser, so Supabase's per-IP limits for code requests count everyone on the app server's IP together. Leave generous headroom, and watch for people being told to wait. Making the first request from the browser instead would fix that but would let a visitor tell which addresses already have accounts; that trade-off is open.
   - Don't use the Supabase dashboard's **Invite user** button: it sends Supabase's default link email, which has no code and has no page in this app. Use school invite links, family codes and the import tool instead.
   - **Leftover blocked sign-ins.** If an uninvited first-time Google sign-in cannot be deleted, the app bans it and sets `app_metadata.vf_invite_refused` to `true`. A later genuine invite lifts the ban automatically, and so does anyone holding a family code or a multi-use school link who asks for a code for that address. If you ban such a leftover yourself, also set `vf_invite_refused` to `false` (or delete the user), or the app may lift your ban. To find them yourself: `select id, email from auth.users where raw_app_meta_data ->> 'vf_invite_refused' = 'true';` and delete them in the dashboard if you want them gone. The app logs a "delete this Auth user by hand" line if even the ban failed.
4. Create a Vercel project from this repo, set the environment variables above (`NEXT_PUBLIC_*` values are baked in at build time), and deploy the app.
5. Email reminders are off for every school until its administrator turns them on. To let the daily job run, store the hash of your `CRON_SECRET` in the database once (run in the SQL editor; avoid putting the secret in shell history):
   ```sql
   INSERT INTO private.email_cron_auth (id, token_sha256)
   VALUES (1, encode(sha256(convert_to('PASTE-YOUR-CRON_SECRET-HERE', 'UTF8')), 'hex'))
   ON CONFLICT (id) DO UPDATE SET token_sha256 = EXCLUDED.token_sha256;
   ```
   With `CRON_SECRET` set on Vercel, the cron entry in `vercel.json` calls `/api/cron/email` daily with the right header.
6. Preview deployments should use their own Supabase project, not production data.

## Sign-in security notes

- `enable_signup` is **off**. Supabase's own sign-up routes (`/signup`, `/otp` with account creation, `/magiclink`, and a first-time Google, ID-token or other provider sign-in) are refused by Auth with `signup_disabled`, so nobody can create an Auth account or trigger a code email to a new address without the app's invite check. Invited first-time email-code users are created by the app's server with the service role. An unconfirmed Auth user left over from when sign-up was on is confirmed by the app after the invite check, so the invited owner of that address can still get a code. A first-time Google sign-in shows "use the emailed code first"; after one code sign-in Google links to the same account.
- If you turn `enable_signup` back **on**, anyone can call those Auth routes directly: they get an empty Auth account (no school data, because every school read is invite-gated in SQL) and can make Auth email a code to any address. A Google sign-in finished outside `/auth/callback` (implicit flow or the ID-token grant) also skips the app's Google gate.
- A family code, a multi-use school invite link, or `/start` (when school creation is on) lets whoever holds it create or unblock an account for any address. They still cannot sign in without access to that inbox.
- A Google-only person with no school profile who signs in from plain `/login` with no invite is refused and their empty Auth record is deleted, however old the account is. That includes someone a school has removed from every school. Nothing of theirs in the app is lost: consent records survive, and related rows are set to null.
- An email outage (Auth is up, mail is not) is visible only for addresses that already have an account: those people see "Couldn't send the code." An unknown address still gets the generic "check your email" result, because Auth never tries to send mail for an address with no account. A repeat request within 60 seconds is the same kind of difference ("wait a minute" only for existing accounts).
- People cannot change their own sign-in email (migration `036`). Supabase Auth would otherwise let any signed-in person switch their account to another address once they have the code mailed there, and that account would then join any family a school imported for that address. Change an address by hand with the admin API or Dashboard if a parent asks. Auth may still send a notice to the current and the new address for a refused change request; that notice has no code and no link, and nothing is changed.

## Hosted operations

- The database owner or a superuser can disable the no-password trigger, and the no-email-change trigger (`036`). There is no alarm when that happens.
- Restoring a data-only dump can bring password hashes back, and can also re-introduce a pending email change. After any restore, re-run `select vf_auth_hooks.clear_stored_passwords();` in the SQL editor, and also clear pending `email_change` (the same reset as migration `036`).
- Access tokens issued before the Custom Access Token hook was enabled stay valid for up to 1 hour (a refresh is refused). Sign out all sessions when you first turn the hook on in a hosted project.
- No CI job runs `tests/auth-probe`. Run it yourself against a local `supabase start` before a release (see Scripts).

## Before you use it with real families

- **Privacy Policy and Terms are templates, not legal advice.** The text in `src/lib/legal-content.ts` describes this app's design. If you deploy this app, you are the operator. You are responsible for your own compliance, including COPPA, FERPA, state student-privacy laws, and CAN-SPAM. Have a lawyer review and adapt the text for your location, your school, and the services you actually use. Change the provider list if you do not use Google, Supabase, Vercel, or Resend. Do not tell schools they can ask for a data addendum unless you actually have one (this repository does not include one). The consent wording is in `src/lib/consent.ts`.
- The app stores parents' names, emails and optional phone numbers, and children's first names, grades and classrooms. Treat your database and backups accordingly, and never commit exports or backups to a public repo (`backups/` is git-ignored).
- Review the Supabase row level security policies and functions in `supabase/migrations/` yourself, and run your own security review before launch.

## Scripts

```bash
npm run dev         # development server
npm run build       # production build
npm run start       # run the production build
npm run lint        # ESLint
npm run typecheck   # TypeScript check
```

There is no in-app unit test suite yet. A local Auth probe lives in `tests/auth-probe/`. It talks to a local `supabase start` (fake data only, never a hosted project) and exercises the email-code and Google-gate paths:

```bash
supabase start
python3 tests/auth-probe/tests.py
supabase stop --no-backup
```

The script reads URLs and keys from `supabase status`. Run it once the stack has been up for about 10 seconds; the script waits for mail itself. Do not point it at a hosted project, and do not commit its output.

## Contributing and security

Issues and pull requests are welcome. Please do not put real people's data, keys or secrets in issues, pull requests or commits. If you find a security problem, report it privately using this repository's GitHub security advisory feature rather than a public issue.

## License

VolunteerFlows is **source-available, not open source**. You can read, run, and change the code for noncommercial purposes under the [PolyForm Noncommercial License 1.0.0](LICENSE.md).

**Free uses (no license fee):**
- Personal use, hobby projects, study, and private research.
- Use by schools, charities, public research groups, and government bodies, as the PolyForm Noncommercial License allows.

**Paid commercial license required** for anything else. That includes selling it, hosting it as a paid service, bundling it into a product, or a business using it. Commercial licenses are available from Coliena Group LLC.

The [NOTICE](NOTICE) file is the Required Notice under the license. You must keep that notice in all copies, as the license requires. The `Powered by VolunteerFlows · Noncommercial license` line in the app footer is part of that Required Notice; please keep it.

The software is provided "as is," with no warranty and no promise that it meets any privacy or student-data law. Anyone who deploys it becomes the operator, and is responsible for their own compliance (for example COPPA, FERPA, state student-privacy laws, and CAN-SPAM).

**Commercial license:** To sell, host, or use VolunteerFlows commercially, contact Coliena Group LLC at jeff@colienagroup.com.
