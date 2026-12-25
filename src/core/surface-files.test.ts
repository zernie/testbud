/** Which files of a listed folder a harness loads, and which folder a path is in. */
import { describe, expect, test } from "vitest";

import { thirdHarness } from "../third-harness.test-support.js";
import { SESSION_SKILL_FILE, type PluginLayout } from "./layout.js";
import {
  agentNameIn,
  folderHolding,
  isFileOf,
  isLoadable,
  isRefusedMarkdown,
  isRuleFile,
} from "./surface-files.js";

const agents = {
  dir: ".one/helpers",
  scope: "project",
  suffixes: [".md", ".agent.md"],
} as const;
const rules = {
  dir: ".one/rules",
  scope: "project",
  suffixes: [".mdc"],
} as const;

const layout: PluginLayout = {
  ...thirdHarness.layout,
  surfaces: {
    skill: [{ dir: "skills", scope: "plugin" }],
    agent: [agents, { dir: "helpers", scope: "plugin" }],
    command: [{ dir: "verbs", scope: "plugin" }],
  },
  rules: [rules],
};

describe("isLoadable", () => {
  test("a skill is its marker file at any depth; the rest of a folder is not", () => {
    const folder = { dir: "skills", scope: "plugin" } as const;
    expect(isLoadable("skill", folder, `a/${SESSION_SKILL_FILE}`)).toBe(true);
    expect(isLoadable("skill", folder, "a/README.md")).toBe(false);
  });

  test("a rules folder read by another suffix refuses a plain .md, not a script", () => {
    expect(isLoadable("rule", rules, "a.mdc")).toBe(true);
    // Guards: a note in a `.mdc` folder judged as a rule the harness follows.
    expect(isRefusedMarkdown("rule", rules, "a.md")).toBe(true);
    expect(isRefusedMarkdown("rule", rules, "a.mdc")).toBe(false);
    expect(isRefusedMarkdown("rule", rules, "check.sh")).toBe(false);
  });
});

describe("folderHolding", () => {
  test("finds a folder under a declared root, and never by a name's tail", () => {
    expect(folderHolding(layout, "command", ".ai/verbs/a.md")?.rel).toBe(
      "a.md",
    );
    // Guards: `proverbs/` taken for `verbs/`.
    expect(folderHolding(layout, "command", "proverbs/a.md")).toBeNull();
  });

  test("the outermost folder wins, then the longer of two that end together", () => {
    const at = (path: string) => folderHolding(layout, "agent", path);
    expect(at("helpers/x/helpers/a.md")?.rel).toBe("x/helpers/a.md");
    const nested: PluginLayout = {
      ...layout,
      surfaces: {
        agent: [{ dir: "helpers", scope: "plugin" }, agents],
      },
    };
    const found = folderHolding(nested, "agent", ".one/helpers/a.agent.md");
    // Guards: the short folder's suffixes used for a file of the longer one.
    expect(found?.folder.dir).toBe(".one/helpers");
  });
});

test("a rule file is in the harness's own folder, never a nested or a foreign one", () => {
  expect(isRuleFile(layout, ".one/rules/deep/a.mdc")).toBe(true);
  expect(isRuleFile(layout, "pkg/.one/rules/a.mdc")).toBe(false);
  expect(isRuleFile(layout, "rules/a.mdc")).toBe(false);
});

test("an agent is named by its path under the folder, without the longest suffix", () => {
  const names = [
    ".one/helpers/one.agent.md",
    ".one/helpers/two.md",
    "helpers/review/security.md",
  ].map((path) => agentNameIn(layout, path));
  expect(names).toEqual(["one", "two", "review:security"]);
  expect(agentNameIn(layout, "docs/a.md")).toBeNull();
  expect(isFileOf(layout, "agent", ".one/helpers/run.sh")).toBe(false);
});
