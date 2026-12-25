/**
 * Tests for agent-files.ts — which markdown files under an agents directory a
 * harness registers as subagents, by scope, as the dialect records it (#1123).
 */
import { test } from "vitest";
import assert from "node:assert/strict";
import {
  agentFileRuleProblems,
  agentFileVerdict,
  type AgentFileRules,
} from "./agent-files.js";
import type { PluginLayout } from "./layout.js";
import { thirdHarness } from "../third-harness.test-support.js";

const RULES: AgentFileRules = {
  unnamed: { project: "documentation", plugin: "agent" },
  capturedFrom: "a probe",
};
const dialect = { experimental_agentFiles: RULES };
const layout: PluginLayout = {
  ...thirdHarness.layout,
  surfaces: { agent: [{ dir: ".home/agents", scope: "project" }] },
};
const agentless: PluginLayout = { ...layout, surfaces: {} };
const pluginOnly: PluginLayout = {
  ...layout,
  surfaces: { agent: [{ dir: "agents", scope: "plugin" }] },
};

test("project scope: a file with no `name` is documentation", () => {
  const unnamed = [
    "# Agents in this folder\n\nprose\n",
    "---\ndescription: only a description\n---\nbody\n",
    "---\ntitle: other keys\n---\nbody\n",
    "---\n---\nbody\n",
    "---\nname:\ndescription: a blank name\n---\nbody\n",
    "\n---\nname: late\ndescription: frontmatter not on line one\n---\n",
  ];
  unnamed.forEach((md) => {
    assert.deepEqual(
      agentFileVerdict(md, "project", dialect),
      { kind: "documentation", scope: "project" },
      md,
    );
  });
});

test("project scope: a named file, or one whose frontmatter is dropped, is an agent", () => {
  const agents = [
    "---\nname: real-one\ndescription: reviews a diff\n---\nbody\n",
    // A name with no description is skipped by the harness, not read as
    // documentation: the missing-field charge is the true finding.
    "---\nname: name-only\n---\nbody\n",
  ];
  agents.forEach((md) => {
    assert.deepEqual(agentFileVerdict(md, "project", dialect), {
      kind: "agent",
    });
  });
});

test("plugin scope, or a dialect without the rules: every file is an agent", () => {
  const prose = "# README\n\nprose\n";
  assert.deepEqual(agentFileVerdict(prose, "plugin", dialect), {
    kind: "agent",
  });
  assert.deepEqual(agentFileVerdict(prose, "project", {}), { kind: "agent" });
});

test("rule problems: an agent-less layout, no project folder, no capturedFrom", () => {
  assert.deepEqual(agentFileRuleProblems(RULES, layout), []);
  assert.deepEqual(agentFileRuleProblems(undefined, agentless), []);
  assert.equal(agentFileRuleProblems(RULES, agentless).length, 2);
  assert.equal(agentFileRuleProblems(RULES, pluginOnly).length, 1);
  assert.equal(
    agentFileRuleProblems({ ...RULES, capturedFrom: " " }, layout).length,
    1,
  );
});
