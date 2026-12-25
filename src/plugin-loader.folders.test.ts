/**
 * The loader over the folders a layout lists (src/plugin-loader.ts): which are
 * read, which files count there, and that none is read twice. The layout is
 * invented, so a folder name written into the loader reads nothing here.
 */
import { sortBy } from "remeda";
import { describe, expect, test } from "vitest";

import { SESSION_SKILL_FILE, type PluginLayout } from "./core/layout.js";
import { mapView } from "./core/map-view.js";
import { loadPlugin } from "./plugin-loader.js";
import { thirdHarness } from "./third-harness.test-support.js";

const layout: PluginLayout = {
  ...thirdHarness.layout,
  instructionFile: "ACME.md",
  surfaces: {
    skill: [
      { dir: ".one/skills", scope: "project" },
      { dir: ".two/skills", scope: "project" },
      { dir: "pack/skills", scope: "plugin" },
      { dir: "more/skills", scope: "plugin" },
    ],
    agent: [
      {
        dir: ".one/helpers",
        scope: "project",
        suffixes: [".md", ".agent.md"],
      },
      { dir: "pack/helpers", scope: "plugin" },
    ],
    command: [{ dir: "pack/verbs", scope: "plugin" }],
  },
  rules: [
    { dir: ".one/rules", scope: "project", suffixes: [".mdc"] },
    { dir: ".two/rules", scope: "project", suffixes: [".instructions.md"] },
  ],
  manifests: [],
  manifestSurfaces: undefined,
};

const skill = (dir: string, name: string): string =>
  `${dir}/${name}/${SESSION_SKILL_FILE}`;

const sorted = (paths: readonly string[]): readonly string[] =>
  sortBy(paths, (path) => path);

const treeOf = (paths: readonly string[]): Record<string, string> =>
  Object.fromEntries(
    paths.map((p) => [p, `---\nname: ${p}\ndescription: d\n---\nbody\n`]),
  );

const load = (
  files: Readonly<Record<string, string>>,
  roots: readonly string[] = [],
) => loadPlugin(mapView(files, "/repo"), layout, undefined, roots);

const keysOf = (paths: readonly string[], roots?: readonly string[]) =>
  sorted(Object.keys(load(treeOf(paths), roots).files));

const EVERY = sorted([
  skill(".one/skills", "a"),
  skill(".two/skills", "b"),
  skill("pack/skills", "c"),
  skill("more/skills", "d"),
  ".one/helpers/e.md",
  "pack/helpers/f.md",
  "pack/verbs/g.md",
  ".one/rules/h.mdc",
  ".two/rules/i.instructions.md",
]);

describe("which folders are read", () => {
  test("every folder of every kind, each file once under its real path", () => {
    const { files, sources } = load(treeOf(EVERY));
    // Guards: the first folder of a kind read alone, or a file under two keys.
    expect(sorted(Object.keys(files))).toEqual(EVERY);
    expect(new Set(Object.values(sources)).size).toBe(EVERY.length);
  });

  test("a declared root holds every surface folder, project and plugin", () => {
    const under = EVERY.filter((p) => !p.includes("/rules/")).map(
      (p) => `.ai/${p}`,
    );
    // Guards: a root read as one folder per kind.
    expect(keysOf(under, [".ai"])).toEqual(under);
    expect(keysOf(under)).toEqual([]);
  });

  test("one name in two folders stays two files under two keys", () => {
    const same = [
      skill(".one/skills", "x"),
      skill(".two/skills", "x"),
      skill("pack/skills", "x"),
    ];
    expect(keysOf(same)).toEqual(sorted(same));
  });

  test("a plugin alone moves its first folder where a project keeps the kind", () => {
    const plugin = [
      skill("pack/skills", "x"),
      skill("more/skills", "x"),
      "pack/verbs/run.md",
    ];
    // Guards: two folders moved onto one key, and a kind with no project
    // folder moved into an invented one.
    expect(keysOf(plugin)).toEqual([
      skill(".one/skills", "x"),
      skill("more/skills", "x"),
      "pack/verbs/run.md",
    ]);
  });
});

describe("which files of a folder count", () => {
  test("a folder with no loadable file contributes nothing", () => {
    const kept = skill("pack/skills", "c");
    const stray = [".one/skills/notes/README.md", ".two/skills/README.md"];
    const { files, warnings } = load(treeOf([kept, ...stray]));
    // Guards: a stray file making a project of a plugin alone, so its skills
    // are no longer where a sandbox runs them.
    expect(Object.keys(files)).toEqual([skill(".one/skills", "c")]);
    expect(warnings.join("\n")).not.toContain("TWO discovery levels");
  });

  test("the suffix is the folder's: a plain .md in a rules folder is unread", () => {
    const paths = [".one/rules/a.mdc", ".two/rules/b.instructions.md"];
    const plain = [".one/rules/a.md", ".two/rules/b.md"];
    // Guards: a note reported as a rule the harness follows.
    expect(keysOf([...paths, ...plain])).toEqual(paths);
  });

  test("one folder may hold two spellings, both read", () => {
    const both = [".one/helpers/a.agent.md", ".one/helpers/b.md"];
    expect(keysOf(both)).toEqual(both);
  });
});

describe("what the warnings say", () => {
  test("agents and commands are counted by kind, whatever their folder is called", () => {
    const text = load(
      treeOf([".one/helpers/e.md", "pack/helpers/f.md", "pack/verbs/g.md"]),
    ).warnings.join("\n");
    // Guards: counts kept under a folder's name, silent for any other name.
    expect(text).toContain("2 subagent file(s) under helpers/");
    expect(text).toContain("1 slash-command file(s) under verbs/");
  });

  test.each([
    {
      what: "servers under the key",
      text: '{"mcpServers":{"a":{}}}',
      says: true,
    },
    { what: "a file without the key", text: '{"other":1}', says: false },
  ])("MCP: $what", ({ text, says }) => {
    const { warnings } = load({ ".mcp.json": text });
    // Guards: a file that declares no server counted as MCP.
    expect(warnings.some((w) => w.includes("MCP server(s)"))).toBe(says);
  });
});
