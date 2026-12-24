/** The line that says what was checked and what was skipped. */
import { describe, expect, it } from "vitest";

import {
  checkedCoverage,
  coverageLines,
  runCoverage,
} from "./checked-files.js";
import { oneHarnessReport } from "./testing/one-harness-report.test-support.js";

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
      ],
    });
    // Guards: two tools, or two reasons, added up under one name.
    expect(lines).toEqual([
      "ℹ checked 3 files, skipped 5:",
      "  2 Quill files: not supported yet",
      "  1 Pen file: not supported yet",
      "  1 file: could not be read",
      "  1 file: in folders none of your agents reads",
    ]);
  });
});

describe("checkedCoverage", () => {
  it("counts the files of an unread folder, and names each skipped file", () => {
    const report = oneHarnessReport({
      checkedFiles: [{ path: "R.md" }],
      skippedFiles: [{ path: "x", reason: "unreadable" }],
      unclaimedSurfaces: [
        {
          kind: "skill",
          dir: ".ai/skills",
          files: [".ai/skills/cut/SKILL.md"],
          readBy: [],
          homes: [],
        },
      ],
    });
    // Guards: a folder nobody reads left out of what was not checked.
    expect(checkedCoverage(report)).toEqual({
      checked: 1,
      skipped: [
        { path: "x", reason: "unreadable" },
        { path: ".ai/skills/cut/SKILL.md", reason: "unread-folder" },
      ],
    });
  });
});

describe("runCoverage", () => {
  it("counts a file once, and as checked when one bundle checked it", () => {
    const bundle = (
      at: string,
      over: Parameters<typeof oneHarnessReport>[0],
    ) => ({
      report: oneHarnessReport(over),
      real: (path: string) => `/r/${at}${path}`,
      shown: (path: string) => `${at}${path}`,
    });
    const lost = (path: string) => ({ path, reason: "unreadable" }) as const;
    const coverage = runCoverage(
      ["/r/R.md"],
      [
        bundle("", {
          checkedFiles: [{ path: "R.md" }],
          skippedFiles: [lost("in/a"), lost("in/b")],
        }),
        bundle("in/", {
          checkedFiles: [{ path: "a" }],
          skippedFiles: [lost("b")],
        }),
      ],
    );
    // Guards: a nested bundle's file counted twice, or on both sides.
    expect(coverage).toEqual({ checked: 2, skipped: [lost("in/b")] });
  });
});
