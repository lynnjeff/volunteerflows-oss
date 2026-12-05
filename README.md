# VolunteerFlows

Free, source-available volunteer sign-up and hour tracking for schools and similar groups (parent associations, clubs, leagues). It is a mobile-first web app (a PWA) that parents can add to their home screen.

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

You need Node.js 20 or newer, Docker, and the [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started).

```bash
git clone <this repo> volunteerflows && cd volunteerflows
npm ci

# 1. Start the local Supabase stack (applies every migration in supabase/migrations on first start)
supabase start
#    It prints the API URL and an anon key. To rebuild the database from scratch later: supabase db reset
#    Sign-in codes arrive in Inbucket (the URL supabase start prints, often http://127.0.0.1:54324).

# 2. Optional: Google as a second sign-in method. Create an OAuth client in Google Cloud Console
#    (type: Web application) with the authorized redirect URI
#    http://127.0.0.1:54321/auth/v1/callback  and export its id and secret in your shell.
# export GOOGLE_CLIENT_ID=...
# export GOOGLE_CLIENT_SECRET=...

# 3. Configure the app
cp .env.example .env.local
#    Paste the anon key into NEXT_PUBLIC_SUPABASE_ANON_KEY, and the service_role key into
#    SUPABASE_SERVICE_ROLE_KEY (server only; never NEXT_PUBLIC_). The service role key is
#    used only to create an Auth user for an invited first-time email-code sign-in.

npm run dev        # http://localhost:3000
```

### Create your first school

A fresh database has no schools, and school creation is locked on purpose (migration `030`). To create the first one:

1. In `.env.local` set `SELF_SERVE_SIGNUP_ENABLED=true` and restart `npm run dev`.
2. In Supabase Studio (the URL printed by `supabase start`), open the SQL editor and run:
   ```sql
   REVOKE ALL ON FUNCTION public.create_org(text, text, numeric) FROM PUBLIC, anon;
   GRANT EXECUTE ON FUNCTION public.create_org(text, text, numeric) TO authenticated;
   ```
3. Sign in with the emailed 6-digit code (read it in Inbucket) or with Google, then go to `/start` to create a school. You become its administrator.
4. Turn it off again: set `SELF_SERVE_SIGNUP_ENABLED` back to empty and run `REVOKE ALL ON FUNCTION public.create_org(text, text, numeric) FROM PUBLIC, anon, authenticated; GRANT EXECUTE ON FUNCTION public.create_org(text, text, numeric) TO service_role;`

After that, administrators invite parents with invite links, and families join each other with family codes.

## Environment variables

All names are in [`.env.example`](.env.example). Values there are placeholders. **Never commit `.env.local`**, and never put a Supabase `service_role` key in any variable that starts with `NEXT_PUBLIC_`.

| Variable | Needed | Purpose |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | yes | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | yes | Anon / publishable key. Public by design; row level security protects the data |
| `SUPABASE_SERVICE_ROLE_KEY` | for invited first-time email-code sign-in | Server only. Never expose it to the browser. The app uses it only to create an Auth user after a school invite, family-join code, or imported email checks out, to delete an uninvited first-time Google sign-in, and to lift a leftover ban if that person later gets an invite. Existing users can get a code without it |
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

1. Create a Supabase project. Apply the migrations, for example with `supabase link --project-ref <ref>` then `supabase db push`.
2. Sign-in is an emailed 6-digit code, not a password, and not a magic link. In Supabase, Authentication:
   - Providers: enable **Email**. Do not turn on password sign-up or password sign-in. There is no password UI in this app, and migration `032` plus a hook refuse stored passwords and password tokens.
   - Confirm email: **on**. OTP length: **6**. OTP expiry: **10 minutes** (600 seconds).
   - Email templates (Authentication, Email Templates): set **Confirm sign up** and **Magic link** (and, to be safe, **Reset password** and **Change email**) to the files in `supabase/templates/`. Each must include `{{ .Token }}` and must **not** include a sign-in link. Some email scanners open links automatically, which would sign the opener in.
   - Authentication, Hooks (or Auth Hooks): enable the **Custom Access Token** hook and point it at `pg-functions://postgres/vf_auth_hooks/custom_access_token` (created by migration `032`). If this hook is missing or mis-pointed, sign-in fails closed. Hosted Auth does not pick this up from `config.jsonc` automatically.
   - Optional: enable **Google** and add your OAuth client id and secret if you want Google as a second sign-in method.
   - Add `https://<your-domain>/auth/callback` to the allowed redirect URLs, and set the Site URL to your domain.
   - Set `SUPABASE_SERVICE_ROLE_KEY` on the host (server only). The app uses it only to create an Auth user for an invited first-time email-code sign-in, after checking the invite, to delete an uninvited first-time Google sign-in, and to lift a leftover ban if that person later gets an invite. Do not put it in any `NEXT_PUBLIC_` variable.
   - Custom SMTP is required in production so Auth can deliver the codes.
3. Create a Vercel project from this repo and set the environment variables above (`NEXT_PUBLIC_*` values are baked in at build time).
4. Email reminders are off for every school until its administrator turns them on. To let the daily job run, store the hash of your `CRON_SECRET` in the database once (run in the SQL editor; avoid putting the secret in shell history):
   ```sql
   INSERT INTO private.email_cron_auth (id, token_sha256)
   VALUES (1, encode(sha256(convert_to('PASTE-YOUR-CRON_SECRET-HERE', 'UTF8')), 'hex'))
   ON CONFLICT (id) DO UPDATE SET token_sha256 = EXCLUDED.token_sha256;
   ```
   With `CRON_SECRET` set on Vercel, the cron entry in `vercel.json` calls `/api/cron/email` daily with the right header.
5. Preview deployments should use their own Supabase project, not production data.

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

There is no automated test suite yet. Contributions that add one are welcome.

## Contributing and security

Issues and pull requests are welcome. Please do not put real people's data, keys or secrets in issues, pull requests or commits. If you find a security problem, report it privately using this repository's GitHub security advisory feature rather than a public issue.

## License

VolunteerFlows is **source-available, not open source**. You can read, run, and change the code for noncommercial purposes under the [PolyForm Noncommercial License 1.0.0](LICENSE.md).

**Free uses (no license fee):**
- Personal use, hobby projects, study, and private research.
- Use by schools, charities, public research groups, and government bodies, as the PolyForm Noncommercial License allows.

**Paid commercial license required** for anything else. That includes selling it, hosting it as a paid service, bundling it into a product, or a business using it. Commercial licenses are available from Coliena Group LLC.

Required Notice: Copyright (c) 2026 Coliena Group LLC

The software is provided "as is," with no warranty and no promise that it meets any privacy or student-data law. Anyone who deploys it becomes the operator, and is responsible for their own compliance (for example COPPA, FERPA, state student-privacy laws, and CAN-SPAM).

**Commercial license:** To sell, host, or use VolunteerFlows commercially, contact Coliena Group LLC at jeff@colienagroup.com.
