/**
 * Deployment-specific details, all read from environment variables so the code carries none of them.
 * Set the NEXT_PUBLIC_* values at build time (they appear in the Privacy Policy, Terms, consent text and email footers).
 * The defaults are obvious placeholders: replace every one before you run this for real people.
 */
const clean = (v: string | undefined, fallback: string) => (v ?? "").trim() || fallback;

/** Legal name of whoever runs this deployment (the "operator"). */
export const OPERATOR_NAME = clean(process.env.NEXT_PUBLIC_OPERATOR_NAME, "Your Organization");
/** Postal mailing address of the operator. Shown in the legal pages and at the bottom of every email. */
export const OPERATOR_ADDRESS = clean(process.env.NEXT_PUBLIC_OPERATOR_ADDRESS, "[Your mailing address]");
/** Where people write about privacy, deletion requests and account problems. */
export const CONTACT_EMAIL = clean(process.env.NEXT_PUBLIC_CONTACT_EMAIL, "contact@example.com");
/** Law and courts named in the Terms and Privacy Policy, for example "the State of Ohio". */
export const GOVERNING_LAW = clean(process.env.NEXT_PUBLIC_GOVERNING_LAW, "[your state or country]");
/** Effective date printed on the Privacy Policy and Terms, for example "January 1, 2027". */
export const LEGAL_EFFECTIVE_DATE = clean(process.env.NEXT_PUBLIC_LEGAL_EFFECTIVE_DATE, "[effective date]");

/**
 * True while any operator legal field still has a known placeholder: the code fallbacks in this file, or the
 * values in `.env.example` (including the earlier street-address / date examples). Used to show a template
 * banner on /privacy and /terms. Once every field is replaced with a real value, the banner goes away.
 */
const PLACEHOLDER_OPERATOR_VALUES = new Set([
  "Your Organization",
  "[Your mailing address]",
  "123 Example Street, Your Town, ST 00000",
  "contact@example.com",
  "[your state or country]",
  "the State of Example",
  "[effective date]",
  "January 1, 2027",
]);

export function usesPlaceholderOperatorDetails(): boolean {
  return [OPERATOR_NAME, OPERATOR_ADDRESS, CONTACT_EMAIL, GOVERNING_LAW, LEGAL_EFFECTIVE_DATE]
    .some((v) => PLACEHOLDER_OPERATOR_VALUES.has(v));
}
