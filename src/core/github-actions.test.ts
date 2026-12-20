/**
 * The CI door (`./github-actions.ts`): which environments are GitHub Actions,
 * and the workflow command written there.
 */
import { expect, test } from "vitest";

import {
  annotationsOf,
  onGitHubActions,
  workflowCommand,
} from "./github-actions.js";

test.each([
  [{ GITHUB_ACTIONS: "true" }, true],
  [{ GITHUB_ACTIONS: "1" }, false],
  [{ GITHUB_ACTIONS: "false" }, false],
  [{ GITHUB_ACTIONS: "" }, false],
  [{}, false],
])("%o is GitHub Actions: %s", (env, on) => {
  // Guards: only the value Actions sets ("true") counts, as the CLI decides it.
  expect(onGitHubActions(env)).toBe(on);
  // Guards: the reader is shown annotations exactly where Actions runs.
  expect(annotationsOf(env)).toBe(on ? "github" : "none");
});

test("a workflow command is the level and the text, written as is", () => {
  // Guards: the text is not escaped, so a multi-line note prints as it always did.
  expect(workflowCommand("notice", "a %\nb")).toBe("::notice::a %\nb");
});
