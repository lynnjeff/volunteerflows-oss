import Link from "next/link";
import { COPYRIGHT_LINE } from "@/lib/legal-paths";
import { PoweredByCredit } from "@/components/PoweredByCredit";

/** "Privacy · Terms" (and, on entry screens, the © line). */
export function LegalFooter({
  copyright = false,
  credit = true,
}: {
  copyright?: boolean;
  /** Set false when a parent shell already shows the credit. */
  credit?: boolean;
}) {
  return (
    <footer className="legal-links" aria-label="Legal">
      <div>
        <Link href="/privacy">Privacy</Link>
        <span className="legal-sep" aria-hidden="true">·</span>
        <Link href="/terms">Terms</Link>
      </div>
      {copyright ? <div className="legal-copy">{COPYRIGHT_LINE}</div> : null}
      {credit ? <PoweredByCredit /> : null}
    </footer>
  );
}
