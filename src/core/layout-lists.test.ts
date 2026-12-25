/** Reading the lists of a layout: the order, the defaults, and where a file is keyed. */
import { describe, expect, test } from "vitest";

import { thirdHarness } from "../third-harness.test-support.js";
import type { PluginLayout } from "./layout.js";
import {
  folderRuleFileRe,
  foldersOf,
  keyOf,
  projectHome,
  rootedFolders,
  ruleFileRe,
  settingsFiles,
  settingsTarget,
  stemIn,
  suffixesOf,
} from "./layout-lists.js";
import { jsonSettingsCodec as codec } from "./settings-codec.js";

const layout: PluginLayout = {
  ...thirdHarness.layout,
  surfaces: {
    skill: [
      { dir: "pack/skills", scope: "plugin" },
      { dir: ".one/skills", scope: "project" },
      { dir: "more/skills", scope: "plugin" },
      { dir: ".two/skills", scope: "project" },
    ],
    // A kind no project folder exists for.
    command: [{ dir: "commands", scope: "plugin" }],
  },
  rules: [{ dir: ".one/rules", scope: "project", suffixes: [".mdc"] }],
  settings: {
    repo: [
      { path: ".one/a.json", codec },
      { path: ".one/b.json", codec },
    ],
    local: [{ path: ".one/a.local.json", codec }],
  },
};

const dirs = (folders: readonly { readonly dir: string }[]) =>
  folders.map((f) => f.dir);

describe("foldersOf", () => {
  test("keeps the declared order, and filters by scope", () => {
    expect(dirs(foldersOf(layout, "skill"))).toEqual([
      "pack/skills",
      ".one/skills",
      "more/skills",
      ".two/skills",
    ]);
    expect(dirs(foldersOf(layout, "skill", "plugin"))).toEqual([
      "pack/skills",
      "more/skills",
    ]);
  });

  test("a kind the harness does not have has no folders and no home", () => {
    expect(foldersOf(layout, "agent")).toEqual([]);
    expect(projectHome(layout, "agent")).toBeNull();
    expect(projectHome(layout, "command")).toBeNull();
  });

  test("the home is the first PROJECT folder, wherever it stands in the list", () => {
    // Guards: a new skill written into the folder of a plugin.
    expect(projectHome(layout, "skill")).toBe(".one/skills");
  });

  test("a folder says its own suffixes, `.md` when it says none", () => {
    expect(foldersOf(layout, "rule").map(suffixesOf)).toEqual([[".mdc"]]);
    expect(foldersOf(layout, "command").map(suffixesOf)).toEqual([[".md"]]);
  });

  test.each([
    { suffixes: [".md", ".agent.md"] as const },
    { suffixes: [".agent.md", ".md"] as const },
  ])("a name loses the longest suffix it ends with: $suffixes", (listed) => {
    const folder = { dir: ".one/agents", scope: "project", ...listed } as const;
    // Guards: `one.agent.md` named `one.agent` when `.md` is written first.
    expect(stemIn(folder, "one.agent.md")).toBe("one");
    expect(stemIn(folder, "sub/two.md")).toBe("sub/two");
    expect(stemIn(folder, "notes.txt")).toBeNull();
  });
});

describe("keyOf", () => {
  const key = (
    kind: "skill" | "command",
    index: number,
    relocate: boolean,
  ): string =>
    keyOf(
      { layout, kind, folder: foldersOf(layout, kind)[index], relocate },
      "deploy/SKILL.md",
    );

  test("is the real path", () => {
    expect([0, 1, 2, 3].map((i) => key("skill", i, false))).toEqual([
      "pack/skills/deploy/SKILL.md",
      ".one/skills/deploy/SKILL.md",
      "more/skills/deploy/SKILL.md",
      ".two/skills/deploy/SKILL.md",
    ]);
  });

  test("moves the first plugin folder of a plugin alone, and no other", () => {
    // Guards: two files of one name sharing a key, the second never read.
    expect(key("skill", 0, true)).toBe(".one/skills/deploy/SKILL.md");
    expect(key("skill", 2, true)).toBe("more/skills/deploy/SKILL.md");
  });

  test("keeps a kind that has no project folder where it is", () => {
    expect(key("command", 0, true)).toBe("commands/deploy/SKILL.md");
  });
});

test("a declared root is read under every folder of the kind, both scopes", () => {
  // Guards: the root moving the day an adapter gains its first plugin folder.
  expect(dirs(rootedFolders(layout, "skill", ".ai"))).toEqual([
    ".ai/pack/skills",
    ".ai/.one/skills",
    ".ai/more/skills",
    ".ai/.two/skills",
  ]);
});

test("settings: the committed files first, each with its scope", () => {
  // Guards: a file of one machine scored as if a teammate had it.
  expect(settingsFiles(layout).map((f) => [f.path, f.scope])).toEqual([
    [".one/a.json", "repo"],
    [".one/b.json", "repo"],
    [".one/a.local.json", "local"],
  ]);
  expect(settingsFiles({ ...layout, settings: undefined })).toEqual([]);
});

test("testbud writes to the first committed settings file, and to no other", () => {
  // Guards: a write to a personal file, or to the second file of the list.
  expect(settingsTarget(layout)?.path).toBe(".one/a.json");
  expect(settingsTarget({ settings: undefined })).toBeUndefined();
});

describe("rule files", () => {
  const two: PluginLayout = {
    ...layout,
    rules: [
      { dir: ".one/rules", scope: "project", suffixes: [".mdc", ".rule.md"] },
      { dir: "two.d/rules", scope: "project" },
    ],
  };
  const read = [
    ".one/rules/a.mdc",
    ".one/rules/deep/b.rule.md",
    "two.d/rules/c.md",
  ];
  const unread = [
    ".one/rules/a.md",
    "two.d/rules/c.mdc",
    "twoxd/rules/c.md",
    ".one/rules/a.mdc.bak",
  ];

  test("at the root: every folder, each with its own suffixes", () => {
    const re = ruleFileRe(two);
    expect(read.filter((p) => re?.test(p))).toEqual(read);
    // Guards: one folder's suffix read in another, or `.` matching any letter.
    expect(unread.filter((p) => re?.test(p))).toEqual([]);
    // Guards: another tool's rules tree under a folder read as the root's.
    expect(read.filter((p) => re?.test(`pkg/${p}`))).toEqual([]);
  });

  test("in a folder: the same files, and group 1 is the folder", () => {
    const re = folderRuleFileRe(two);
    expect(read.map((p) => re?.exec(`pkg/sub/${p}`)?.[1])).toEqual(
      read.map(() => "pkg/sub"),
    );
    expect(unread.filter((p) => re?.test(`pkg/sub/${p}`))).toEqual([]);
    expect(read.filter((p) => re?.test(p))).toEqual([]);
  });

  test("a layout with no rules folder has no matcher", () => {
    const none = { ...layout, rules: undefined };
    expect([ruleFileRe(none), folderRuleFileRe(none)]).toEqual([null, null]);
  });
});
