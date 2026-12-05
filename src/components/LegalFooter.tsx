import Link from "next/link";
import { COPYRIGHT_LINE } from "@/lib/legal-paths";

/** "Privacy · Terms" (and, on entry screens, the © line). */
export function LegalFooter({ copyright = false }: { copyright?: boolean }) {
  return (
    <footer className="legal-links" aria-label="Legal">
      <div>
        <Link href="/privacy">Privacy</Link>
        <span className="legal-sep" aria-hidden="true">·</span>
        <Link href="/terms">Terms</Link>
      </div>
      {copyright ? <div className="legal-copy">{COPYRIGHT_LINE}</div> : null}
    </footer>
  );
}
