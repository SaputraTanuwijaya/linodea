/**
 * Release notes → blocks the Updates panel can render without a Markdown
 * library.
 *
 * GitHub release bodies are Markdown, but Linodea's are written in a small,
 * known subset: a plain intro line, `**Group**` headings, `- ` bullets, and
 * inline `code` / **bold**. This reads that subset and degrades anything else
 * to plain text, so an unexpected construct shows as text rather than breaking
 * the panel. Links keep their text and drop the URL (nothing here is
 * clickable; the panel has its own "open on GitHub" button).
 */

export type InlineSpan = { kind: "text" | "code" | "bold"; text: string };

export type NotesBlock =
  | { kind: "heading"; spans: InlineSpan[] }
  | { kind: "paragraph"; spans: InlineSpan[] }
  | { kind: "bullets"; items: InlineSpan[][] };

export function parseReleaseNotes(markdown: string): NotesBlock[] {
  const blocks: NotesBlock[] = [];
  let paragraph: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length > 0) {
      blocks.push({ kind: "paragraph", spans: parseInline(paragraph.join(" ")) });
      paragraph = [];
    }
  };

  for (const rawLine of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    const line = rawLine.trim();

    if (line === "") {
      flushParagraph();
      continue;
    }

    const bullet = /^[-*+]\s+(.*)$/.exec(line);
    if (bullet) {
      flushParagraph();
      const last = blocks[blocks.length - 1];
      const item = parseInline(bullet[1]);
      if (last?.kind === "bullets") last.items.push(item);
      else blocks.push({ kind: "bullets", items: [item] });
      continue;
    }

    const hashHeading = /^#{1,6}\s+(.*)$/.exec(line);
    const boldHeading = /^\*\*([^*]+)\*\*:?$/.exec(line);
    if (hashHeading || boldHeading) {
      flushParagraph();
      const text = (hashHeading?.[1] ?? boldHeading?.[1] ?? "").replace(/\*\*/g, "");
      blocks.push({ kind: "heading", spans: parseInline(text) });
      continue;
    }

    paragraph.push(line);
  }
  flushParagraph();
  return blocks;
}

export function parseInline(text: string): InlineSpan[] {
  // Links and images: keep the visible text only.
  const plain = text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");

  const spans: InlineSpan[] = [];
  const pattern = /`([^`]+)`|\*\*([^*]+)\*\*/g;
  let cursor = 0;
  for (let match = pattern.exec(plain); match; match = pattern.exec(plain)) {
    if (match.index > cursor) {
      spans.push({ kind: "text", text: plain.slice(cursor, match.index) });
    }
    if (match[1] !== undefined) spans.push({ kind: "code", text: match[1] });
    else spans.push({ kind: "bold", text: match[2] });
    cursor = match.index + match[0].length;
  }
  if (cursor < plain.length) spans.push({ kind: "text", text: plain.slice(cursor) });
  return spans;
}
