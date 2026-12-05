import {
  POWERED_BY_CREDIT,
  POWERED_BY_LICENSE_URL,
  POWERED_BY_REPO_URL,
} from "@/lib/legal-paths";

const CREDIT_PARTS = /^(.*)VolunteerFlows · (.*)$/;

/** Unobtrusive license credit shown on every page. Part of the Required Notice; please keep it. */
export function PoweredByCredit() {
  const match = POWERED_BY_CREDIT.match(CREDIT_PARTS);
  const lead = match?.[1] ?? "Powered by ";
  const license = match?.[2] ?? "Noncommercial license";

  return (
    <p className="powered-by">
      {lead}
      <a href={POWERED_BY_REPO_URL} rel="noreferrer">
        VolunteerFlows
      </a>
      {" · "}
      <a href={POWERED_BY_LICENSE_URL} rel="noreferrer">
        {license}
      </a>
    </p>
  );
}
