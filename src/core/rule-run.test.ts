/**
 * Any rule of any set runs by the same step: these are made up, and nothing
 * here knows a shipped one.
 */
import { omit } from "remeda";
import { describe, expect, it, vi } from "vitest";

import { repoFacts, unasked } from "../testing/repo-facts.test-support.js";
import { ruleInput } from "../testing/rule-input.test-support.js";
import {
  finding,
  onceRule,
  pluginRule,
  POLICY,
  repoPath,
  settings,
} from "../testing/rule-set.test-support.js";
import { RuleFailedError } from "./apply-rules.js";
import { testDiscoveryOptions } from "./config-schema.js";
import { defineRule, type RuleSpec } from "./rule.js";
import {
  askEdit,
  askPlugin,
  askRepository,
  type PluginRead,
} from "./rule-run.js";

const plugin: PluginRead = {
  scan: () => ruleInput(),
  harnesses: ["one", "two"],
  has: () => true,
  at: repoPath,
};
const facts = repoFacts({ docs: () => ({ kind: "off" }) });
const repository = { facts, at: repoPath, loading: () => ["one"] as const };
const edited = {
  ...repository,
  facts: {
    path: "a.md",
    text: "words",
    symbols: unasked,
    unmarked: () => [{ line: 1, text: "x" }],
  },
};
const perPlugin = pluginRule({ findings: () => [finding("p.md")] });
const once = onceRule({
  id: "once",
  findings: ({ docs }) => Promise.resolve([finding(`${docs().kind}.md`)]),
});
const onEdit = defineRule({
  ...POLICY,
  id: "on-edit",
  runs: "on-edit",
  findings: ({ path }) => [finding(path)],
});
const ALL: readonly RuleSpec[] = [perPlugin, once, onEdit];
const on = { rules: ALL, settings: settings("warn") };

describe("each moment asks its own rules", () => {
  it("per plugin, once and on an edit", async () => {
    const ran = [
      askPlugin(on, plugin),
      await askRepository(on, repository),
      await askEdit(on, edited),
    ];
    expect(ran).toMatchObject([
      [{ rule: { id: "fixture" }, said: [{ found: { path: "p.md" } }] }],
      [{ rule: { id: "once" }, said: [{ found: { path: "off.md" } }] }],
      [{ rule: { id: "on-edit" }, said: [{ found: { path: "a.md" } }] }],
    ]);
  });

  it("gives a finding that names no harness those the plugin was read as", () => {
    const unnamed = omit(finding("p.md"), ["harnesses"]);
    const rules = [pluginRule({ findings: () => [unnamed] })];
    expect(askPlugin({ ...on, rules }, plugin)[0]?.said).toMatchObject([
      { found: { harnesses: ruleInput().harnesses.map((h) => h.name) } },
    ]);
  });

  it("asks nothing of a rule that is off", async () => {
    const findings = vi.fn(() => []);
    const rules = [onceRule({ findings })];
    await askRepository({ rules, settings: settings(false) }, repository);
    expect(findings).not.toHaveBeenCalled();
  });
});

describe("a rule that is off for one file", () => {
  const off = settings("warn", { "off.md": false });
  const text = (path: string) => ({
    path,
    surface: "instruction" as const,
    text: "",
    compiledFrom: undefined,
    spec: { kind: "not-owed" as const },
    marks: () => [],
    symbols: () => Promise.resolve([]),
    mcpTools: () => [],
  });

  it("does not see it among the instruction files", async () => {
    const rules = [
      onceRule({
        findings: ({ instructionFiles }) =>
          instructionFiles().map(({ path }) => finding(path)),
      }),
    ];
    const instructionFiles = () => [text("off.md"), text("on.md")];
    const ran = await askRepository(
      { rules, settings: off },
      { ...repository, facts: { ...facts, instructionFiles } },
    );
    expect(ran[0]?.said).toMatchObject([{ found: { path: "on.md" } }]);
  });

  it("is not asked when that file is edited", async () => {
    const facts = { ...edited.facts, path: "off.md" };
    expect(
      await askEdit({ rules: [onEdit], settings: off }, { ...edited, facts }),
    ).toEqual([]);
  });
});

describe("a rule that cannot be broken here", () => {
  it("says so, and is not asked", () => {
    const needy = pluginRule({ needs: "subagents", findings: unasked });
    const ran = askPlugin(
      { ...on, rules: [needy] },
      { ...plugin, has: () => false },
    );
    expect(ran[0]?.said).toEqual([
      {
        kind: "n/a",
        message: "n/a: no selected agent has subagents (one, two)",
      },
    ]);
  });
});

describe("a rule that throws", () => {
  // Guards: a rule that could not look reading as a repository that is clean.
  it("ends the run under its own name, whenever it runs", async () => {
    const broken = [
      pluginRule({ findings: unasked }),
      onceRule({ findings: unasked }),
    ];
    const run = { rules: broken, settings: on.settings };
    expect(() => askPlugin(run, plugin)).toThrow(RuleFailedError);
    await expect(askRepository(run, repository)).rejects.toThrow(
      RuleFailedError,
    );
  });
});

describe("options", () => {
  const seen = vi.fn();
  const reading = (id: string, schema = testDiscoveryOptions) =>
    defineRule({
      ...POLICY,
      id,
      options: schema,
      runs: "once",
      findings: (_, given) => {
        seen(id, given);
        return [];
      },
    });

  it("are one value for the rules that share one schema", async () => {
    const rules = [
      reading("first"),
      reading("second"),
      reading("alone", testDiscoveryOptions.strict()),
    ];
    const given = {
      first: { include: "a", testExtension: ".one" },
      second: { testExtension: ".two" },
    };
    await askRepository(
      { rules, settings: settings("warn", {}, given) },
      repository,
    );
    const merged = { include: ["a"], testExtension: ".two" };
    expect(seen.mock.calls).toEqual([
      ["first", merged],
      ["second", merged],
      ["alone", {}],
    ]);
  });
});
