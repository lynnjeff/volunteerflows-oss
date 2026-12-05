import { BackLink } from "@/components/BackLink";
import { LegalFooter } from "@/components/LegalFooter";
import { LegalProse } from "@/components/LegalProse";
import { type LegalDoc } from "@/lib/legal-content";
import { usesPlaceholderOperatorDetails } from "@/lib/config";

const TEMPLATE_BANNER =
  "This is template text, not a finished privacy policy or terms, and not legal advice. The operator named on this page must have a lawyer review and adapt it, and is responsible for complying with the laws that apply to this deployment, including COPPA, FERPA, state student-privacy laws, and CAN-SPAM.";

export function LegalPage({ doc }: { doc: LegalDoc }) {
  return (
    <div className="app-frame no-tabs">
      <header className="appbar">
        <span className="school">VolunteerFlows</span>
      </header>
      <main id="main" className="content legal-policy" tabIndex={-1}>
        <BackLink />
        {usesPlaceholderOperatorDetails() ? (
          <p className="banner warn" role="status">
            {TEMPLATE_BANNER}
          </p>
        ) : null}
        <h1>{doc.title}</h1>
        <LegalProse blocks={doc.blocks} />
        <LegalFooter copyright />
      </main>
    </div>
  );
}
