/** The lines that say what was checked and what was skipped. */
import { describe, expect, it } from "vitest";

import { coverageLines, skippedMarkdown } from "./coverage-lines.js";

describe("coverageLines", () => {
  it("gives every reason its own count", () => {
    const lines = coverageLines({
      checked: 3,
      skipped: [
        { path: "a", reason: "unsupported-tool", tool: "Quill" },
        { path: "b", reason: "unsupported-tool", tool: "Quill" },
        { path: "c", reason: "unsupported-tool", tool: "Pen" },
        { path: "d", reason: "unreadable" },
        { path: "e", reason: "unread-folder" },
        { path: "f", reason: "unread-folder", unknownFolder: ".x/skills" },
        { path: "g", reason: "unread-folder", unknownFolder: ".x/skills" },
      ],
    });
    // Guards: two tools, or two reasons, added up under one name.
    expect(lines).toEqual([
      "ℹ checked 3 files, skipped 7:",
      "  2 Quill files: not supported yet",
      "  1 Pen file: not supported yet",
      "  1 could not be opened",
      "  1 file: in folders none of your agents reads",
      "  2 files in .x/skills: testbud does not know which agent reads them",
    ]);
  });

  it("names a folder no known agent reads, one file or many", () => {
    const skipped = [
      { path: "a", reason: "unread-folder", unknownFolder: ".x/skills" },
    ] as const;
    expect(coverageLines({ checked: 1, skipped }).at(-1)).toBe(
      "  1 file in .x/skills: testbud does not know which agent reads it",
    );
    // Guards: the pull request comment silent about a folder the terminal names.
    expect(skippedMarkdown({ checked: 1, skipped }).join("")).toContain(
      ".x/skills",
    );
  });
});
