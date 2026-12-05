/** The test site (Vercel preview) shares the live database, so resetting a calendar link there would break a real family's subscription. */
export const RESET_OFF_MESSAGE = "Resetting is turned off on the test site.";

/** A message when resetting must be refused in this environment, otherwise null. Production and local behave normally. */
export function resetBlockedMessage(env: string | undefined = process.env.VERCEL_ENV): string | null {
  return env === "preview" ? RESET_OFF_MESSAGE : null;
}
