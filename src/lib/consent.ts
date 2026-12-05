/**
 * In-app consent wording: ONE versioned place. Legal may still change any of this (for example dropping "classrooms").
 *
 *  - Change a sentence here, then bump CONSENT_VERSION. The version is what the checkbox submits, what the server
 *    checks, and what is stored in public.consent_records, so an old record always says which words were agreed to.
 *  - Wording comes from the approved v2 mockup (project owner, Nov 15 2026). It is not a legal draft and carries no legal text.
 *  - The Privacy Policy and Terms pages have their own starting-point text in lib/legal-content.ts.
 */
import { OPERATOR_NAME } from "@/lib/config";

export const CONSENT_VERSION = "2026-11-15.v2";

/** Which child details the checkbox says are shared. Drop "classrooms" here if Legal asks (and bump the version). */
export const CONSENT_FIELDS = "first names, grades and classrooms";
export const CONSENT_COMPANY = `VolunteerFlows (${OPERATOR_NAME})`;

export type LegalKey = "terms" | "privacy";
export const LEGAL_PATHS: Record<LegalKey, string> = { terms: "/terms", privacy: "/privacy" };

/** A piece of wording: plain text, bold text, or a link to /terms or /privacy. */
export type ConsentPart = { t: string; b?: boolean; link?: LegalKey };

const terms: ConsentPart = { t: "Terms of Use", link: "terms" };
const privacy: ConsentPart = { t: "Privacy Policy", link: "privacy" };

/** Under the Google sign-in button. */
export const CONSENT_CONTINUE: ConsentPart[] = [
  { t: "By continuing, you agree to the " }, terms, { t: " and " }, privacy,
  { t: ". VolunteerFlows is for adults 18 and older." },
];
/** Under the registration form. */
export const CONSENT_ACCOUNT: ConsentPart[] = [
  { t: "By creating your account, you agree to the " }, terms, { t: " and " }, privacy, { t: "." },
];
/** Under the Join family button. */
export const CONSENT_JOIN: ConsentPart[] = [
  { t: "By continuing, you agree to the " }, terms, { t: " and " }, privacy, { t: "." },
];

/** "Ada", "Ada and Leo", "Ada, Leo and 1 more". */
export function childNamesText(names: string[]): string {
  const n = names.map((x) => x.trim()).filter(Boolean);
  if (n.length === 0) return "the children I add above";
  if (n.length === 1) return n[0];
  if (n.length === 2) return `${n[0]} and ${n[1]}`;
  return `${n[0]}, ${n[1]} and ${n.length - 2} more`;
}

/** Required checkbox for the parent who registers (and adds) the children. */
export function consentRegistration(p: { childNames: string[]; school: string }): ConsentPart[] {
  const school = p.school.trim() || "your school";
  return [
    { t: "I am the parent or legal guardian of " }, { t: childNamesText(p.childNames), b: true },
    { t: ". I agree to share their " }, { t: CONSENT_FIELDS, b: true }, { t: " with " }, { t: school, b: true },
    { t: " for its volunteer program. " },
    { t: `${school}'s volunteer administrators and the other adults in my family can see and change this information.`, b: true },
    { t: ` ${CONSENT_COMPANY} stores it for ${school} and does not use it for advertising or sell it. See the ` }, privacy, { t: "." },
  ];
}

/** Required checkbox for an invited parent joining an existing family. */
export function consentJoin(p: { family: string; school: string }): ConsentPart[] {
  const school = p.school.trim() || "your school";
  // Family names are stored as "Okafor-Reyes family"; the sentence adds the word itself.
  const family = p.family.trim().replace(/\s+family$/i, "") || "this";
  return [
    { t: "I am a parent or guardian in the " }, { t: family, b: true }, { t: " family at " }, { t: school, b: true },
    { t: ". I understand I will be able to see and change this family's children's information (" },
    { t: CONSENT_FIELDS, b: true }, { t: ") and hours, and that " }, { t: `${school}'s volunteer administrators`, b: true },
    { t: " can see it too. I will use it only for this family's volunteering." },
  ];
}

/** Plain-text version of a wording (tests, logs, accessibility labels). */
export function consentPlain(parts: ConsentPart[]): string {
  return parts.map((x) => x.t).join("");
}

export const CONSENT_REQUIRED_MSG = "Please tick the box to agree before continuing.";
export const CONSENT_STALE_MSG = "The agreement wording was updated. Reload the page and tick the box again.";

/**
 * Server-side check. The checkbox submits CONSENT_VERSION as its value, so "ticked" and "ticked on the current wording"
 * are the same test. Anything else (missing, empty, an old version, a guess) is refused.
 */
export function consentAccepted(value: unknown): boolean {
  return typeof value === "string" && value === CONSENT_VERSION;
}

/** The right message when consentAccepted() is false. */
export function consentRefusal(value: unknown): string {
  return typeof value === "string" && value.trim() !== "" ? CONSENT_STALE_MSG : CONSENT_REQUIRED_MSG;
}
