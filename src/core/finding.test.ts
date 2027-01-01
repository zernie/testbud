import { describe, expect, it } from "vitest";

import { atPlace, findingText } from "./finding.js";

describe("the subject of a finding, in the line that opens with its file", () => {
  it.each([
    { path: "agents/a.md", subject: "a.md", message: "no name", said: false },
    { path: "h.json", subject: "ghost", message: 'no "ghost"', said: false },
    { path: "h.json", subject: "Stop", message: "no hook", said: true },
    { path: "ab.md", subject: "b.md", message: "no name", said: true },
  ])("$path, $subject, $message: $said", ({ said, ...finding }) => {
    const text = findingText({
      kind: "finding",
      harnesses: ["any"],
      ...finding,
    });
    const { subject, message } = finding;
    expect(text).toBe(said ? `${subject}: ${message}` : message);
  });
});

describe("the place of a finding, before its sentence", () => {
  const at = { path: "docs/CLAUDE.md", line: 4 };

  it("is the file, and the line when it is known", () => {
    expect(atPlace(at, "two words")).toBe("docs/CLAUDE.md:4: two words");
    expect(atPlace({ path: at.path }, "two words")).toBe(
      "docs/CLAUDE.md: two words",
    );
  });

  it("is not said twice where the sentence opens with its own file", () => {
    for (const own of ["docs/CLAUDE.md is long", "docs/CLAUDE.md: long"])
      expect(atPlace(at, own)).toBe(own);
  });
});
