import { describe, expect, it } from "vitest";

import { parseInline, parseReleaseNotes } from "./releaseNotes";

// The v0.1.7 release body, verbatim in shape: intro, bold group headings,
// bullets with inline code, a bare URL.
const V017 = [
  "Fixes, mostly to how reminders are read and timed.",
  "",
  "**AI Assist**",
  "- AI Assist works again in installed copies.",
  "",
  "**Reading what you type**",
  "- `call mom at 7pm` no longer keeps \"at\" in the title.",
  "- `1.5 jam lagi` is now 90 minutes.",
  "",
  "**Behind the scenes**",
  "- The website is now at https://linodea.app",
].join("\r\n");

describe("parseReleaseNotes", () => {
  it("reads the v0.1.7 body into intro, headings and bullet groups", () => {
    const blocks = parseReleaseNotes(V017);
    expect(blocks.map((b) => b.kind)).toEqual([
      "paragraph",
      "heading",
      "bullets",
      "heading",
      "bullets",
      "heading",
      "bullets",
    ]);
    const reading = blocks[4];
    expect(reading.kind === "bullets" && reading.items.length).toBe(2);
    expect(reading.kind === "bullets" && reading.items[0][0]).toEqual({
      kind: "code",
      text: "call mom at 7pm",
    });
  });

  it("treats # headings like bold headings", () => {
    expect(parseReleaseNotes("## What's new")).toEqual([
      { kind: "heading", spans: [{ kind: "text", text: "What's new" }] },
    ]);
  });

  it("joins wrapped lines into one paragraph", () => {
    expect(parseReleaseNotes("one\ntwo")).toEqual([
      { kind: "paragraph", spans: [{ kind: "text", text: "one two" }] },
    ]);
  });

  it("returns nothing for an empty body", () => {
    expect(parseReleaseNotes("  \n ")).toEqual([]);
  });
});

describe("parseInline", () => {
  it("splits code and bold out of text", () => {
    expect(parseInline("Use `/link` for **chains** now")).toEqual([
      { kind: "text", text: "Use " },
      { kind: "code", text: "/link" },
      { kind: "text", text: " for " },
      { kind: "bold", text: "chains" },
      { kind: "text", text: " now" },
    ]);
  });

  it("keeps a link's text and drops its URL", () => {
    expect(parseInline("See [the site](https://linodea.app).")).toEqual([
      { kind: "text", text: "See the site." },
    ]);
  });
});
