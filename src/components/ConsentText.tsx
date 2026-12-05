import { LEGAL_PATHS, type ConsentPart } from "@/lib/consent";

/** Renders a wording from lib/consent.ts. Links open in a new tab so a half-filled form is never lost. */
export function ConsentText({ parts }: { parts: ConsentPart[] }) {
  return (
    <>
      {parts.map((p, i) =>
        p.link ? (
          <a key={i} href={LEGAL_PATHS[p.link]} target="_blank" rel="noopener noreferrer">{p.t}</a>
        ) : p.b ? (
          <b key={i}>{p.t}</b>
        ) : (
          <span key={i}>{p.t}</span>
        ),
      )}
    </>
  );
}
