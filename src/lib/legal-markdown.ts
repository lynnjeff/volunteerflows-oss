/**
 * Tiny, safe Markdown subset for the legal pages. It produces plain data (no HTML strings): React renders every
 * string as text, so nothing typed in the Markdown can inject markup or script. Supported: # title, ## headings,
 * paragraphs (single line breaks kept), "- " lists, simple pipe tables, **bold**, *italic*, `code`, [text](link).
 * Link targets are limited to this site's own paths ("/privacy") and https:// addresses; anything else is shown as text.
 */
export type Inline =
  | { t: "text"; v: string }
  | { t: "strong" | "em"; c: Inline[] }
  | { t: "code"; v: string }
  | { t: "link"; href: string; c: Inline[] };
export type Block =
  | { t: "h2"; c: Inline[] }
  | { t: "p"; lines: Inline[][] }
  | { t: "ul"; items: Inline[][] }
  | { t: "table"; head: Inline[][]; rows: Inline[][][] };
export type ParsedDoc = { title: string; blocks: Block[] };

export function safeHref(href: string): string | null {
  const h = href.trim();
  if (/^\/(?!\/)[A-Za-z0-9\-_/#?=&.%]*$/.test(h)) return h;
  if (/^https:\/\/[A-Za-z0-9.\-]+(:\d+)?(\/[^\s"'<>`]*)?$/.test(h)) return h;
  return null;
}

export function parseInline(s: string): Inline[] {
  const out: Inline[] = [];
  let buf = "";
  const flush = () => { if (buf) { out.push({ t: "text", v: buf }); buf = ""; } };
  let i = 0;
  while (i < s.length) {
    const rest = s.slice(i);
    let m: RegExpMatchArray | null;
    if ((m = rest.match(/^\*\*([^*]+?)\*\*/))) { flush(); out.push({ t: "strong", c: parseInline(m[1]) }); i += m[0].length; continue; }
    if ((m = rest.match(/^\*([^*\s][^*]*?)\*/))) { flush(); out.push({ t: "em", c: parseInline(m[1]) }); i += m[0].length; continue; }
    if ((m = rest.match(/^`([^`]+)`/))) { flush(); out.push({ t: "code", v: m[1] }); i += m[0].length; continue; }
    if ((m = rest.match(/^\[([^\]]+)\]\(([^)\s]+)\)/))) {
      const href = safeHref(m[2]);
      flush();
      if (href) out.push({ t: "link", href, c: parseInline(m[1]) }); else out.push({ t: "text", v: m[1] });
      i += m[0].length; continue;
    }
    buf += s[i]; i += 1;
  }
  flush();
  return out;
}

const cells = (line: string) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());

export function parseMarkdown(md: string): ParsedDoc {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  let title = "";
  const blocks: Block[] = [];
  let i = 0;
  const isStart = (l: string) => /^(#{1,6}\s|- |\|)/.test(l);
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === "") { i++; continue; }
    let m: RegExpMatchArray | null;
    if ((m = line.match(/^#\s+(.+)$/))) { if (!title) title = m[1].trim(); i++; continue; }
    if ((m = line.match(/^#{2,6}\s+(.+)$/))) { blocks.push({ t: "h2", c: parseInline(m[1].trim()) }); i++; continue; }
    if (line.startsWith("- ")) {
      const items: Inline[][] = [];
      while (i < lines.length && lines[i].startsWith("- ")) { items.push(parseInline(lines[i].slice(2).trim())); i++; }
      blocks.push({ t: "ul", items }); continue;
    }
    if (line.startsWith("|")) {
      const rows: string[] = [];
      while (i < lines.length && lines[i].startsWith("|")) { rows.push(lines[i]); i++; }
      const body = rows.filter((r) => !/^\|\s*:?-{3,}/.test(r));
      if (body.length) blocks.push({ t: "table", head: cells(body[0]).map(parseInline), rows: body.slice(1).map((r) => cells(r).map(parseInline)) });
      continue;
    }
    const ls: Inline[][] = [];
    while (i < lines.length && lines[i].trim() !== "" && !isStart(lines[i])) { ls.push(parseInline(lines[i].trim())); i++; }
    if (ls.length) blocks.push({ t: "p", lines: ls });
  }
  return { title, blocks };
}
