/**
 * Which folders are read, which files a plugin alone moves, and when the
 * two-level warning speaks. Over an invented layout, so a folder name written
 * into the module cannot pass, and over every harness for what holds for all.
 */
import { describe, expect, test } from "vitest";

import { THREE, thirdHarness } from "../third-harness.test-support.js";
import { keyOf } from "./layout-lists.js";
import type { PluginLayout } from "./layout.js";
import {
  folderReads,
  multiScopeWarning,
  normalizeSurfaceRoots,
  relocates,
  type FolderRead,
} from "./surface-scopes.js";

const layout: PluginLayout = {
  ...thirdHarness.layout,
  surfaces: {
    skill: [
      { dir: "pack/skills", scope: "plugin" },
      { dir: ".one/skills", scope: "project" },
      { dir: ".two/skills", scope: "project" },
    ],
    agent: [{ dir: "pack/agents", scope: "plugin" }],
  },
  rules: [{ dir: ".one/rules", scope: "project" }],
};

const dirsOf = (reads: readonly FolderRead[]) => reads.map((r) => r.folder.dir);

/** The reads of `layout` whose folder is one of `dirs`. */
const holding = (...dirs: readonly string[]) =>
  folderReads(layout, [".ai"]).filter((r) => dirs.includes(r.folder.dir));

describe("folderReads", () => {
  test("reads every declared folder, the project's before the plugin's", () => {
    // Guards: one level chosen over the other, or the first folder of a kind read alone.
    expect(dirsOf(folderReads(layout, []))).toEqual([
      ".one/skills",
      ".two/skills",
      ".one/rules",
      "pack/skills",
      "pack/agents",
    ]);
  });

  test("a declared root adds every folder of both scopes, after the harness's own", () => {
    const own = folderReads(layout, []);
    const all = folderReads(layout, [".ai"]);
    expect(all.slice(0, own.length)).toEqual(own);
    // Guards: a root read under one folder of the kind, or marked as the harness's own.
    expect(all.slice(own.length)).toMatchObject([
      { kind: "skill", declared: true, folder: { dir: ".ai/pack/skills" } },
      { kind: "skill", declared: true, folder: { dir: ".ai/.one/skills" } },
      { kind: "skill", declared: true, folder: { dir: ".ai/.two/skills" } },
      { kind: "agent", declared: true, folder: { dir: ".ai/pack/agents" } },
    ]);
  });

  test("a folder the layout lists twice, or a root reaches again, is read once", () => {
    const twice: PluginLayout = {
      ...layout,
      surfaces: {
        skill: [
          { dir: ".one/skills", scope: "project" },
          { dir: "skills", scope: "plugin" },
          { dir: "skills", scope: "project" },
        ],
      },
    };
    const dirs = dirsOf(folderReads(twice, [".one"]));
    // Guards: declaring the folder the harness already reads doubling every count.
    expect(dirs.filter((d) => d === ".one/skills")).toHaveLength(1);
    expect(dirs.filter((d) => d === "skills")).toHaveLength(1);
  });

  test.each(THREE)("$name: no folder is read twice for one kind", (adapter) => {
    const reads = folderReads(adapter.layout, [".ai"]);
    const ids = reads.map((r) => `${r.kind} ${r.folder.dir}`);
    expect(reads).not.toEqual([]);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("relocates", () => {
  test("a plugin alone moves; a project folder of any kind holds it in place", () => {
    expect(relocates([], "skill")).toBe(true);
    expect(relocates(holding("pack/skills"), "skill")).toBe(true);
    expect(relocates(holding("pack/agents", ".two/skills"), "agent")).toBe(
      false,
    );
  });

  test("a root the owner declared is no project of the harness", () => {
    // Guards: naming a root moving files that were already read.
    expect(relocates(holding("pack/skills", ".ai/.one/skills"), "skill")).toBe(
      true,
    );
  });

  test("project rules leave a plugin's skills moving, and rules in place", () => {
    const loaded = holding("pack/skills", ".one/rules");
    expect(relocates(loaded, "skill")).toBe(true);
    expect(relocates(loaded, "rule")).toBe(false);
  });

  test("files of one name in a project and a plugin folder keep two keys", () => {
    const loaded = holding("pack/skills", ".one/skills");
    const relocate = relocates(loaded, "skill");
    const keys = loaded.map(({ folder }) =>
      keyOf({ layout, kind: "skill", folder, relocate }, "dup/SKILL.md"),
    );
    // Guards: one of two `dup` skills shadowing the other, reported clean unread.
    expect(keys).toEqual([
      ".one/skills/dup/SKILL.md",
      "pack/skills/dup/SKILL.md",
    ]);
  });
});

describe("multiScopeWarning", () => {
  test("names both levels and the count when both hold surfaces", () => {
    const warning = multiScopeWarning(holding("pack/skills", ".one/skills"), 4);
    expect(warning).toContain("TWO discovery levels");
    expect(warning).toContain("project → .one/");
    expect(warning).toContain("plugin → pack/");
    expect(warning).toContain("4 file(s)");
  });

  test.each([
    { what: "nothing", dirs: [] },
    { what: "a plugin alone", dirs: ["pack/skills", "pack/agents"] },
    { what: "two project folders", dirs: [".one/skills", ".two/skills"] },
    {
      what: "a project and a declared root",
      dirs: [".one/skills", ".ai/pack/skills"],
    },
    {
      what: "a plugin beside project rules",
      dirs: ["pack/skills", ".one/rules"],
    },
  ])("is silent for $what", ({ dirs }) => {
    expect(multiScopeWarning(holding(...dirs), 3)).toBeUndefined();
  });
});

test("normalizeSurfaceRoots drops escapes and keeps ordinary roots", () => {
  // Guards: `..`, the one entry that reaches outside the audited repository.
  expect(
    normalizeSurfaceRoots([
      ".ai",
      "./tools/",
      "nested/skills-home",
      ".ai",
      "",
      ".",
      "/etc",
      "../outside",
      "a/../../b",
    ]),
  ).toEqual([".ai", "tools", "nested/skills-home", "."]);
  // Every spelling of the repository's own root is one root.
  expect(normalizeSurfaceRoots([".", "./", ".\\"])).toEqual(["."]);
  expect(normalizeSurfaceRoots(undefined)).toEqual([]);
});
