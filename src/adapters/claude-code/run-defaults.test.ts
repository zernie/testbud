/**
 * What Claude Code's eval runs approve when nobody says: every built-in tool a
 * task edits files or runs commands with, so a run is not refused its own work.
 */
import { expect, it } from "vitest";

import { claudeCodeAdapter } from "./adapter.js";

it("approves each tool that changes a file or runs a command", async () => {
  const { runDefaults } = await claudeCodeAdapter.liveDriver();
  const by = runDefaults?.allowedTools;
  const approved = by?.kind === "passed" ? by.tools : [];
  // Guards (#1401): with no mode that accepts edits, an edit tool left out of
  // this list is refused in the run, and a notebook task reads as a failure.
  expect(approved).toEqual(
    expect.arrayContaining(["Edit", "Write", "NotebookEdit", "Bash", "Skill"]),
  );
});
