/** Reading the lists of a layout: the order, the defaults, and where a file is keyed. */
import { describe, expect, test } from "vitest";

import { ADAPTERS } from "../adapter-registry.js";
import { thirdHarness } from "../third-harness.test-support.js";
import type { PluginLayout } from "./layout.js";
import {
  foldersOf,
  keyOf,
  projectHome,
  rootedFolders,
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

describe.each(ADAPTERS)("$name", ({ layout: shipped }) => {
  test("the lists name what the old fields name", () => {
    const { userSurfaceRoot: root, settingsPath } = shipped;
    const old = shipped.legacySurfaces.skill ?? "";
    // Guards: a reader moved to the lists starting to read another folder.
    expect(projectHome(shipped, "skill")).toBe(
      root === undefined ? old : `${root}/${old}`,
    );
    expect(settingsFiles(shipped)[0].path).toBe(settingsPath);
  });
});
