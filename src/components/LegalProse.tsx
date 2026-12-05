import Link from "next/link";
import type { ReactNode } from "react";
import { type Block, type Inline } from "@/lib/legal-markdown";

function inline(nodes: Inline[]): ReactNode[] {
  return nodes.map((n, i) => {
    switch (n.t) {
      case "text": return n.v;
      case "strong": return <strong key={i}>{inline(n.c)}</strong>;
      case "em": return <em key={i}>{inline(n.c)}</em>;
      case "code": return <code key={i}>{n.v}</code>;
      case "link": return n.href.startsWith("/")
        ? <Link key={i} href={n.href}>{inline(n.c)}</Link>
        : <a key={i} href={n.href} rel="noopener noreferrer">{inline(n.c)}</a>;
    }
  });
}

/** Renders parsed legal Markdown as React elements. Text is always escaped by React; there is no HTML injection path. */
export function LegalProse({ blocks }: { blocks: Block[] }) {
  return (
    <div className="legal-prose">
      {blocks.map((b, i) => {
        if (b.t === "h2") return <h2 key={i}>{inline(b.c)}</h2>;
        if (b.t === "ul") return <ul key={i}>{b.items.map((it, j) => <li key={j}>{inline(it)}</li>)}</ul>;
        if (b.t === "table") return (
          <div key={i} className="legal-table-wrap" tabIndex={0} role="region" aria-label="Table, scrolls sideways">
            <table>
              <thead><tr>{b.head.map((c, j) => <th key={j} scope="col">{inline(c)}</th>)}</tr></thead>
              <tbody>{b.rows.map((r, j) => <tr key={j}>{r.map((c, k) => <td key={k}>{inline(c)}</td>)}</tr>)}</tbody>
            </table>
          </div>
        );
        return <p key={i}>{b.lines.map((l, j) => <span key={j}>{j > 0 ? <br /> : null}{inline(l)}</span>)}</p>;
      })}
    </div>
  );
}
