/** An agent the project's settings start the session as is judged as one (#1651). */
import { afterAll, expect, it } from "vitest";

import { cleanupTmpDir, makeTmpDir } from "../../core/test-utils.js";
import { diskView } from "../../host/disk-view.io.js";
import { layDown } from "../../testing/mcp-repositories.test-support.js";
import { scanOne } from "../../testing/scan-one.test-support.js";
import { claudeCodeAdapter } from "./adapter.js";

const tmp = makeTmpDir("session-agent");
afterAll(() => {
  cleanupTmpDir(tmp);
});

const agent = (name: string): string =>
  `---\nname: ${name}\ndescription: d\ntools: Read, Workflow\n---\nBody\n`;

// Guards: "never available to a subagent" said of an agent that is none.
it("only the agent that is a subagent is told what a subagent loses", () => {
  layDown(tmp, {
    ".claude/settings.json": '{"agent": "lead"}',
    ".claude/agents/lead.md": agent("lead"),
    ".claude/agents/helper.md": agent("helper"),
  });
  const flagged = scanOne(diskView(tmp), claudeCodeAdapter)
    .agents.filter((a) => a.toolIssues.length > 0)
    .map((a) => a.name);
  expect(flagged).toEqual(["helper"]);
});
