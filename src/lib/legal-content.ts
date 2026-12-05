/**
 * Starting-point text for /privacy and /terms. THIS IS A TEMPLATE, NOT LEGAL ADVICE.
 * If you deploy this app, you become the operator. You are responsible for your own
 * compliance, including COPPA, FERPA, state student-privacy laws, and CAN-SPAM.
 * Have a lawyer review and adapt this text for your jurisdiction and your actual setup
 * (providers, hosting region, retention, children's data, and any school agreement)
 * before real people use the app. Do not go live on the stock text.
 * Do not promise a School Data Addendum unless you actually have one (this repository
 * does not include one). Do not promise that AI providers cannot train on the data
 * unless your contract with them says so. Change the Google / Supabase / Vercel /
 * Resend list if you use different services.
 * Sign-in codes: the Privacy Policy Resend row includes "and one-time sign-in codes" on the
 * basis that Supabase Auth sends those codes through Resend SMTP (the same account as other
 * mail). If a deployment uses Supabase's own mailer instead, drop that phrase from the Resend
 * row and change the Supabase row's "What for" cell to "Database, sign-in, and sending sign-in code emails".
 * Deployment details come from src/lib/config.ts ({{OPERATOR_NAME}}, {{OPERATOR_ADDRESS}}, {{CONTACT_EMAIL}},
 * {{GOVERNING_LAW}}, {{GO_LIVE_DATE}}), set through NEXT_PUBLIC_* environment variables.
 * To change the text: edit the Markdown below. Only a safe Markdown subset is rendered (see src/lib/legal-markdown.ts):
 * headings, paragraphs, lists, tables, bold, italic, code and links to this site or https:// addresses. No raw HTML.
 * {{GO_LIVE_DATE}} is replaced with the effective date from config.
 */
import { parseMarkdown, type Block } from "@/lib/legal-markdown";
import { CONTACT_EMAIL, GOVERNING_LAW, LEGAL_EFFECTIVE_DATE, OPERATOR_ADDRESS, OPERATOR_NAME } from "@/lib/config";

export const GO_LIVE_DATE = LEGAL_EFFECTIVE_DATE;

export type LegalDoc = { title: string; blocks: Block[] };

const PRIVACY_MD = `# VolunteerFlows Privacy Policy

**Effective:** {{GO_LIVE_DATE}}
**Last updated:** {{GO_LIVE_DATE}}
**Operator:** {{OPERATOR_NAME}} ("we," "us")
**Mailing address:** {{OPERATOR_ADDRESS}}
**Privacy contact:** {{CONTACT_EMAIL}}

**Template notice — delete this paragraph after a lawyer has reviewed and adapted this text.** This is starting-point text, not legal advice, and it is not a promise of legal compliance. {{OPERATOR_NAME}} is the operator of this deployment and is responsible for complying with the laws that apply to it, including children's privacy (COPPA), student-privacy rules (FERPA and state laws), and email rules (CAN-SPAM). Do not present this text to families as a finished policy until it has been reviewed and adapted for this deployment.

VolunteerFlows is a web app that helps schools and similar groups ("organizations," for example a school or its parent group) run volunteer sign-ups and track volunteer hours. This policy says what information the app handles, who can see it, who helps us run it, and what you can ask us to do. We have tried to use plain English.

## 1. Who is responsible for what

- **Your organization (for example, your child's school) decides what information goes into VolunteerFlows and why.** It chooses who is invited, who is an administrator, which email reminders are on, and what happens to the information. We call it the "school" below, but it may be another kind of group.
- **We are the school's service provider.** We store and process the information for the school, to run the service. We use it only for that purpose and not for our own marketing or any other purpose of our own (see section 5).
- If you have a question about how the school uses its volunteer information, ask the school. For questions about the app itself, email {{CONTACT_EMAIL}}.

If we have a written data-processing agreement with your school, that agreement also applies. Ask the school or us for a copy.

## 2. Who uses the app, and children

VolunteerFlows is for **adults**: parents and guardians who volunteer, and the school's administrators. You must be 18 or older to use it.

**Children do not use the app.** They do not have accounts, cannot sign in, and we do not ask children for anything. The app is not directed to children. A parent or guardian (or sometimes a school administrator) may enter a few details about a child so the family and the school can recognize the family's volunteer record:

- the child's **first name** (required),
- the child's **grade** (optional), and
- the child's **classroom** (optional).

We do **not** ask for children's last names, birth dates, photos, home addresses, student ID numbers, grades or test scores, health or disability information, or any other school record. **Please do not type any of those into the app, including in free-text boxes such as notes.** The app does not check what you type, so please help us keep it minimal.

We do not knowingly collect personal information directly from a child under 13. If you think a child has used the app or entered their own information, tell us at {{CONTACT_EMAIL}} or tell the school, and we will help remove it promptly.

See section 10 for the rules that apply to children's information.

## 3. What information the app handles

**Sign-in (adults)**
- **Your email address**, and a one-time sign-in code we email to you when you choose to sign in by email. The code expires in 10 minutes and works only once. Our sign-in provider (Supabase) keeps a record of the sign-in, such as the time and IP addresses (your device's address when you enter a code, and our server's address when a code is requested), to keep accounts secure.
- **Account-email notices.** VolunteerFlows does not let you change your account email yourself. If someone tries, our sign-in provider may send a short notice to the current and the new address saying the email was not changed this way. The notice has no code or link and no unsubscribe link. If you did not expect it, you can ignore it.
- **Or, if you choose "Continue with Google,"** your name and email address from your Google account. Google and our sign-in provider may also keep basic profile details, such as a profile-picture link, with your account. We never see your Google password.
- If you use "Continue with Google" without an invitation and you have no VolunteerFlows profile (including if every school has removed you), and you are not creating a new school when that option is on, we do not create a profile for you and we delete your Google sign-in record, however long ago it was made. If we cannot delete it, we try to block the sign-in, and the record (your email, name, and any profile-picture link Google provided) may remain until we delete it or you ask us to delete it (section 11). Records a school keeps, such as consent records, are not affected.
- We do not use passwords. The app offers only these two ways to sign in.

**Your profile**
- Your full name as you enter it, an optional phone number, your role (parent or administrator), the school you belong to, and when you joined.
- A record that you used a particular invitation link. We keep only a one-way scrambled "hash" of the link, not the link.

**Agreement records**
- When you tick the agreement box while registering or joining a family, we record which wording you agreed to, its version, when, and for which family and school. We do not keep a separate record when you continue past the sign-in screen.

**Family and children**
- A family name (shown as saved), a family invite code, and which adults belong to the family.
- For each child: first name, and optionally grade and classroom (section 2).
- Any "carryover" hours an administrator records for the family, with an optional short note.

**Volunteering**
- Shift sign-ups with status (signed up, completed, no-show, canceled), hours earned, and whether you confirmed you attended.
- Hours entered by you or an administrator by hand, with a note, optional activity and date, review status and any reason for rejection. We keep an audit trail of these entries (what changed, when, and by whom, including the person's name).
- If an administrator overrides a sign-up, the reason and who did it.

**Imports by administrators**
- An administrator may upload a spreadsheet of families. For people who have not signed in yet, we store the family name, parent name, email, phone number, and any hours or carryover in the file, so they can be invited and matched to their family when they sign in with that email. We also keep the file name and counts for each import. The import does not include children.

**Email**
- A log of each email we send for the app (invitation, shift reminder, hours reminder, or sign-up confirmation): the recipient's email address, type, subject line, status, the delivery provider's message ID, and when it was handled.
- If you unsubscribe your family from reminders, we record that choice and whether it came from the link or the one-click option.
- The school's settings for which kinds of emails are on.

**Calendar links**
- If you use "Add to Calendar," we create a private calendar link for your family. We store only a fingerprint of the link in our database, not the link. Calendar entries show shift names, times, and places. They do not show anyone's name or any child's information.
- Anyone who has your calendar link can see those shifts, so treat it like a password. You can reset the link in the app, which stops the old link from working.
- To limit abuse, we keep a short-lived record of failed calendar-link attempts (the requesting address and time).

**Technical information**
- Our hosting and database providers automatically process normal technical information, such as IP address, browser type and request logs, to deliver the service and keep it secure. **Web addresses appear in these logs, including calendar-link addresses.** Our providers keep these logs for a limited time under their own policies.
- We do not use advertising, analytics or tracking tools (section 7).

## 4. Who can see it inside the app

- **School administrators** can see the information about their own school: members' names, emails and phone numbers, families, children's first names, grades and classrooms, sign-ups, hours, and can export reports to Excel/CSV. Please ask the school who its administrators are.
- **Adults in the same family** can see the family's children, hours and sign-ups. An adult who joins a family with a family invite code or link can **view and edit the children's details and the family's hours** from then on. Share a family code only with another adult who should have that access. You can reset the code in the app.
- **Other families and other schools** cannot see your information. The app is built so each school's data is separate and each family sees only its own.
- **The operator and its helpers.** {{OPERATOR_NAME}} and any people it authorizes can access the information, but only as needed to run, fix, secure and support the service and to answer your requests. If we use other service providers for those same purposes, they are listed in section 6 and may use the information only for those purposes.

## 5. How we use information, and what we do not do

We use information to:
- set up your account and put you in the right school and family;
- let you sign up for shifts, record attendance and track hours against the school's goal (including carryover and year-end reports; if the school uses a fee for missing hours, **the school collects any payment, not us**);
- show administrators the people, families, events and hours for their school;
- send **invitations, shift reminders, hours reminders and sign-up confirmations** (section 8);
- provide the private calendar link and "add to calendar" buttons; and
- keep the service secure, prevent abuse, and fix problems.

We do **not**:
- **sell or rent** information;
- use it for **advertising**, targeted advertising, or marketing profiles;
- use children's information for anything other than running the school's volunteer program;
- share it with other schools or any outside company except the providers in section 6 and as described at the end of that section;
- let a service provider use it for anything except helping us run and support VolunteerFlows for the school.

## 6. Who we share it with (our service providers)

These companies and tools process information for us only to provide their service, and are bound by confidentiality and use limits.

| Provider | What for | What they handle |
|---|---|---|
| **Supabase** (say where your database is hosted, for example in the United States) | Database and sign-in | All information in section 3 |
| **Vercel** | Hosting the website and app | Web traffic, request logs, and the app code that processes your information |
| **Resend** | Delivering email | Recipient email address, first name, and email content (school name, shift details, hours status, family name in hours reminders, and one-time sign-in codes). Resend keeps its own copy of sent email for a limited time. |
| **Google** | Optional "Continue with Google" sign-in | If you choose it, Google tells us your name and email. Google's own privacy policy applies to your Google account. |

When you tap a button to add a shift to Google Calendar or Outlook, you go to that company's site or app, and we send it only the shift details in that link. A calendar subscription link you give to a calendar app lets that app fetch your family's shifts.

We may disclose information if the law requires it, or to protect safety, rights or security, or in a sale or reorganization of our business. In a sale or reorganization, the buyer must keep honoring this policy for the information it receives, and we will tell each school first.

## 7. Cookies and similar storage

We use only what the app needs to work:
- **Sign-in cookies** from our sign-in library keep you signed in on your device. Signing out removes them.
- **A "current school" cookie (\`vf_org\`)** remembers which school you last opened, for people in more than one. Signing out removes it.
- **Local storage on your device** remembers your light/dark theme choice and that you dismissed the "install app" prompt.
- **App cache on your device.** The installable (PWA) version stores icons and may store copies of pages you visited so the app loads quickly. **Signing out does not clear this cache.** Clear your browser's site data or uninstall the app to remove it, especially on a shared device.

We do not use advertising cookies, third-party analytics, social-media pixels or tracking scripts.

## 8. Email

- Emails come from a sending address configured for this deployment, with a display name like "School Name via VolunteerFlows," on behalf of the school. They are sent by {{OPERATOR_NAME}}, {{OPERATOR_ADDRESS}}, and our postal address appears in each email.
- Types: **invitations** (a school invited this email address), **sign-up confirmations**, **shift reminders** (the day before), and **hours reminders** (monthly, for families behind pace). Emails go out only once the school turns email on, and the school decides which types are switched on.
- **Sign-in code emails** are sent only when you ask to sign in by email. They are needed to use the app, so they have no unsubscribe link and are sent even if the school has not turned other emails on.
- **Reminders, hours reminders and sign-up confirmations** include an unsubscribe link and a one-click unsubscribe option that stops all three for your family. We stop them promptly, and in any case within 10 business days.
- **Invitation emails do not have an unsubscribe link.** If you do not want invitations, write to {{CONTACT_EMAIL}} and we will stop them.
- We do not send advertising or newsletters through VolunteerFlows.

## 9. How long we keep information

We keep a school's information while the school uses VolunteerFlows, so it can follow hours across school years. We will delete information as described below, within the times stated. If any of these deletions are done by hand rather than automatically, we still meet these times.

- **Families that leave.** A family has **"left"** when (a) the school's administrator removes the family, (b) a parent deletes, or asks us to delete, the family's account, or (c) the school ends its use of the service. **Inactivity does not count**: we do not delete a family just because it has not signed in. **We will delete the family's information 1 year after it leaves.** This covers the adults' profile details, the family and children records, and any import invitations. We keep the 1 year so a family that returns, or a school that needs last year's totals, does not lose its record.
- **Earlier deletion on request.** If a parent or the school asks us to delete sooner, we will do it within 30 days (section 11).
- **Children who leave the school.** When the school or a parent tells us a child is no longer at the school, we will remove that child's information within 30 days if asked, and otherwise with the family under the 1-year rule above.
- **Email log (our records of emails we sent).** We will delete each entry within 1 year after the email is sent. When a family's information is deleted, we will also remove its email address from the log. Our email provider keeps its own copy of sent email for a limited time under its own policy.
- **Agreement records (proof that you agreed to our terms or to sharing your children's information).** If you delete your account, we keep a stripped-down record showing which wording was agreed to, its version, when, and for which family and school. Your name and account link are removed, and only a scrambled (hashed) form of your email is kept so the record can be matched if a question comes up. We will delete these records 4 years after the account is deleted. If a school's information is deleted, whether at the school's instruction or after it stops using VolunteerFlows, its agreement records are deleted along with it, even if 4 years have not passed.
- **Backups.** We do not promise that backups exist. **If we keep backups** (for example, a manual copy before a change, or backups made by our database provider), **deleted information is removed from them as they roll off, within about 30 days** after it is deleted from the live system. We do not restore deleted information from a backup except to recover from a system failure, and we delete it again right after.
- **Calendar-link failed-attempt log.** Short-lived, as described in section 3.
- **When a school stops using VolunteerFlows.** On request we will return a copy of its information (a spreadsheet export) within 30 days, and we will delete it within 30 days of the school's written instruction to delete. If the school gives no instruction, we will delete all of its information 1 year after the service ends, consistent with the families rule above.
- **Records of hours may be kept without your name** until the family's information is deleted. When an adult's account is removed, past sign-ups and hours may stay in the school's totals with the link to you removed, so the school's reports stay accurate.
- **Legal holds.** We may keep information longer if the law requires it or to handle a legal claim.

## 10. Children's information

**Information about children comes from parents and the school, not from children.** Children have no accounts and we do not ask children for information.

- **Children's online privacy (COPPA).** The federal children's online privacy law is about personal information collected online *from* children under 13. VolunteerFlows is for adults, children do not use it, and we do not knowingly collect information directly from children under 13. Information a parent or school adds about a child is used only to run the school's volunteer program. We do not use children's information for advertising or any commercial purpose, and we keep it no longer than reasonably needed (section 9).
- **Student records (FERPA).** FERPA applies to schools that receive U.S. Department of Education funds. Whether it applies to a particular school is for that school to decide, and we do not assume either answer. A volunteer sign-up list with a child's name, grade and classroom may or may not be an "education record." **To the extent FERPA applies to a school, we act as a "school official"** that is a service provider under the school's direct control, for the limited purpose of running its volunteer program: we use the information only as the school directs and do not re-disclose it except as the school allows or the law requires. **We apply the same limits to every school, whether or not FERPA applies.** We do not certify that any school is FERPA-compliant. The school decides what it may share with us and what notices, consents or opt-outs it owes families, including its directory-information choices.
- **State student-privacy rules.** Some states restrict companies that serve schools from using student information for advertising, selling it, or building profiles for non-school purposes, and require reasonable security and deletion when a school asks. **We follow those principles for every school:** no advertising, no sale of student information, no profiling beyond running the school's volunteer program, reasonable security, and deletion at the school's request.
- **Parent choices.** A parent can see, correct or delete their child's information at any time (section 11), and can ask the school to do the same. If you tell us your child's information was entered in a way you did not intend, we will help remove it.

## 11. Your choices: access, correction and deletion

- **In the app (Profile page):** you can view and edit your name, phone and your children's first name, grade and classroom, remove a child, change your family name, and reset your calendar link and family code.
- **There is no "delete my account" button yet.** To get a copy of your information, to correct it, to delete your account, or to delete a child's information, **email {{CONTACT_EMAIL}} from the email address on the account** and tell us what you want. We may ask the school to confirm anything it controls, or refer you to the school. We will respond and complete the request within 30 days.
- **What deletion covers.** When you ask us to delete your account, we will remove your sign-in, your profile (name, email, phone), your family membership and invitation-link records. Past sign-ups and hours may stay without a link to you (section 9). We will also remove the family record and the children listed under it, and clear your email address from import invitations and the email log, when you ask us to. Copies in backups, if any, age out as described in section 9.
- An account cannot be deleted while it is the only administrator of a school; the school must name another administrator first.
- **Unsubscribe** from reminders using the link in the email (section 8).

## 12. Security

We use reasonable measures to protect information, including: encrypted connections (HTTPS); sign-in with Google or a single-use, short-lived emailed code (we do not use or store passwords); database rules that limit each person to their own school's information and each parent to their own family; one-time-use invitation links stored only as a one-way hash; a hard-to-guess private calendar link; admin-only reports; and limits on automated abuse. No system is perfectly secure and we cannot promise absolute security.

**If there is a breach.** If we confirm that information we hold for a school was accessed without authorization, we will tell the affected school within 72 hours of confirming it, and help it notify families where required. We will notify affected people as the law that applies to us requires.

## 13. Changes to this policy

If we make a significant change, we will tell each school and post the new version here with a new date. We will not use previously collected children's information in a materially different way without notice to the school.

## 14. Governing law

This policy is governed by the laws of {{GOVERNING_LAW}} and any applicable federal law, without regard to conflict-of-law rules.

## 15. Contact

{{OPERATOR_NAME}} — VolunteerFlows
Email: {{CONTACT_EMAIL}}
Mailing address: {{OPERATOR_ADDRESS}}
`;

const TERMS_MD = `# VolunteerFlows Terms of Use

**Effective:** {{GO_LIVE_DATE}}
**Last updated:** {{GO_LIVE_DATE}}

These terms are an agreement between you and **{{OPERATOR_NAME}}** ("we," "us"), which runs VolunteerFlows (the "Service"). By tapping "Continue" or signing in, or by using the Service, you agree to these terms and to our [Privacy Policy](/privacy). If you do not agree, please do not use the Service.

**Template notice — delete this paragraph after a lawyer has reviewed and adapted this text.** This is starting-point text, not legal advice, and it is not a promise of legal compliance. {{OPERATOR_NAME}} is the operator of this deployment and is responsible for complying with the laws that apply to it, including children's privacy (COPPA), student-privacy rules (FERPA and state laws), and email rules (CAN-SPAM). Do not present this text to families as a finished policy until it has been reviewed and adapted for this deployment.

## 1. What VolunteerFlows is
VolunteerFlows helps a school or similar group (an "Organization," for example a school or its parent group) run volunteer sign-ups and keep track of volunteer hours for its families. We provide software only. We are not a party to the arrangements between an Organization and its families, and we do not collect payments or fees for an Organization.

## 2. Who can use it
- **You must be 18 or older.** The Service is for parents and guardians who volunteer, and for an Organization's administrators.
- **Children may not use the Service or have accounts.** If you let a child use your account, you are responsible for what they do.
- Access to an Organization is **by invitation** (an invitation link, a family link or code, or an email invitation). If the operator has turned on school creation, a person may also create a new Organization and become its first administrator, without an invitation.
- If you use the Service for an Organization (for example as an administrator), you promise that you are allowed to act for it.

## 3. Your account
- You sign in either with a Google account or with a one-time code we email to you. Keep your Google account and your email account secure, and don't share sign-in codes. You are responsible for activity under your account.
- Give accurate information.
- Invitation links, family codes and calendar links give access. Do not share them with people who should not have it. You can reset your family code and calendar link in the app.
- Tell us right away at {{CONTACT_EMAIL}} if you think someone else has used your account or a link.

## 4. Children's information: what parents agree to
When you add a child to your family in VolunteerFlows:
- you confirm that you are that child's **parent or legal guardian** (or an Organization administrator authorized to enter it), and that you may share it;
- you may enter **only** the child's **first name** and, if you choose, **grade and classroom**. Do not enter last names, birth dates, photos, addresses, ID numbers, health or disability information, school records, or anything else about a child, in any box, including notes;
- you understand that the Organization's volunteer administrators and the other adults in your family can see and edit that information, and that we handle it for the Organization as described in the [Privacy Policy](/privacy);
- if you join an existing family by a family link or code, you understand you can view and edit that family's children's details, and you agree to use that access only for the family's volunteering.

You can remove a child, or ask us to delete a child's information, at any time (see the Privacy Policy).

## 5. Acceptable use
Do not:
- break the law, or use the Service to harass, deceive or harm anyone;
- enter false hours or false sign-ups, or change someone else's records without permission;
- enter information the forms do not ask for, or sensitive information about children (section 4);
- try to see another family's or Organization's information, or probe, scan, overload or interfere with the Service or its security;
- use bots or scraping, or reverse engineer the Service, except as the law allows;
- upload harmful files (for example, spreadsheets with malicious content), or use the Service to send spam.

We may suspend access if we reasonably believe these rules are being broken.

## 6. Organizations and administrators
If you are an administrator, or your Organization uses the Service:
- **The Organization decides what information goes into the Service and is responsible for it.** We handle that information for the Organization as its service provider, under the Privacy Policy and any written data-processing agreement we have with the Organization.
- The Organization is responsible for: deciding who is invited and who is an administrator; having the right to enter and import its members' information (including spreadsheet imports); giving families any notices and obtaining any consents the law requires, including for children's information and, if it is covered by FERPA, for its directory-information choices and FERPA notices; setting its own hour goals, carryover, any fee for missed hours, and the consequences; and collecting any fees itself.
- Organizations should limit administrator access to people who need it, and remove administrators who leave.
- Turning on email reminders and invitations is the Organization's decision. Emails come from a sending address configured for this deployment, with a display name like "Organization Name via VolunteerFlows." Reminder, hours-reminder and confirmation emails have an unsubscribe link. Invitation emails do not; to stop invitations, write to {{CONTACT_EMAIL}}.
- Reports and hour totals are tools to help the Organization. The Organization must check them before relying on them.

## 7. Your content
You keep ownership of the information you enter. You give us permission to store, process and display it as needed to run the Service for you and your Organization. We do not sell it (see the Privacy Policy).

## 8. Free service, provided "as is"
The Service is provided **"as is" and "as available,"** without warranties of any kind, express or implied, including fitness for a particular purpose, accuracy and non-infringement. We do not promise it will be uninterrupted or error-free, or that calendar entries, reminders or hour totals will always be correct or on time. **Do not rely on it as your only record** of an event or of hours that matter. Features may change, be limited or be removed.

## 9. Limit on our liability
To the fullest extent the law allows, We and our owners, employees and providers are **not liable** for indirect, incidental, special, consequential or punitive damages, or for lost data, lost profits, or missed shifts or hours, arising from the Service. Our total liability for any claim relating to the Service is limited to **the greater of (a) the fees you paid us for the Service in the 12 months before the claim or (b) US $100. If you have paid us nothing, the limit is US $100.** Some places do not allow these limits, so they may not fully apply to you. Nothing here limits liability that cannot be limited by law.

## 10. Third-party services
The Service relies on providers such as Supabase (database and sign-in), Vercel, Resend, and optionally Google (sign-in), only to operate and support the Service (see the Privacy Policy). They have their own terms, and we are not responsible for their outages or actions. Links to Google Calendar, Outlook and other sites are for convenience.

## 11. Ending your use
- You may stop using the Service at any time and can ask us to delete your account (see the Privacy Policy; deletion is by email to {{CONTACT_EMAIL}}).
- An Organization may remove a member or administrator. For how long we keep a family's information after it leaves, see the Privacy Policy. A family has "left" when (a) the school's administrator removes the family, (b) a parent deletes, or asks us to delete, the family's account, or (c) the school ends its use of the service. Inactivity does not count: we do not delete a family just because it has not signed in.
- We may suspend or end access for anyone who breaks these terms, or end the Service or a feature, with reasonable notice where practical. If we end the Service for an Organization, we will return or delete its information as described in the Privacy Policy and any written data-processing agreement we have with the Organization.
- When access ends, sections that should continue (such as 7, 8 and 9) will continue.

## 12. Governing law and disputes
These terms are governed by the laws of {{GOVERNING_LAW}}, without regard to conflict-of-law rules. Any dispute will be brought in the courts located in {{GOVERNING_LAW}}, and you agree to their jurisdiction. Please contact us first at {{CONTACT_EMAIL}} so we can try to resolve any issue informally.

## 13. Changes
We may update these terms. We will post the new version with a new effective date and, for significant changes, give notice (for example by email or in the app). If you keep using the Service after the effective date, you accept the changes. If a change affects how children's information is handled, we will tell the Organization first.

## 14. General
These terms and the Privacy Policy are the whole agreement between you and us about the Service. If a part cannot be enforced, the rest still applies. Not enforcing a term is not a waiver. You may not transfer your rights under these terms without our consent; we may transfer ours as part of a sale or reorganization.

## 15. Contact
{{OPERATOR_NAME}} — VolunteerFlows
Email: {{CONTACT_EMAIL}}
Mailing address: {{OPERATOR_ADDRESS}}
`;

function build(md: string): LegalDoc {
  const filled = md
    .split("{{GO_LIVE_DATE}}").join(GO_LIVE_DATE)
    .split("{{OPERATOR_NAME}}").join(OPERATOR_NAME)
    .split("{{OPERATOR_ADDRESS}}").join(OPERATOR_ADDRESS)
    .split("{{CONTACT_EMAIL}}").join(CONTACT_EMAIL)
    .split("{{GOVERNING_LAW}}").join(GOVERNING_LAW);
  const { title, blocks } = parseMarkdown(filled);
  return { title: title.replace(/^VolunteerFlows\s+/, ""), blocks };
}

export const PRIVACY_SOURCE = PRIVACY_MD;
export const TERMS_SOURCE = TERMS_MD;
export const PRIVACY_POLICY: LegalDoc = build(PRIVACY_MD);
export const TERMS_OF_USE: LegalDoc = build(TERMS_MD);
