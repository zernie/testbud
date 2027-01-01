/** The surfaces with no test, over plugins made of literals. */
import { mapKeys } from "remeda";
import { describe, expect, it } from "vitest";

import { ADAPTERS } from "./adapter-registry.js";
import { projectHome } from "./core/layout-lists.js";
import { RULES } from "./rules/index.js";
import { PLUGIN_MANIFEST } from "./testing/plugin-dir.test-support.js";
import { repoSource } from "./testing/repo-source.test-support.js";
import { surfacesAsked, untestedSurfaces } from "./untested-surfaces.js";

const SKILL_TEXT = "---\nname: a\ndescription: Use when a.\n---\nDo it.\n";

/** A plugin at `at` with one skill, and `files` beside it. */
const withSkill = (files: Readonly<Record<string, string>> = {}, at = "") =>
  repoSource({
    ...mapKeys(PLUGIN_MANIFEST, (path) => `${at}${path}`),
    [`${at}skills/a/SKILL.md`]: SKILL_TEXT,
    ...files,
  });

describe("untestedSurfaces", () => {
  it("names each surface, where its test goes and who loads it", () => {
    const source = withSkill();
    const { untested, notes } = untestedSurfaces(source, {});
    expect(untested).toMatchObject([
      {
        path: "skills/a/SKILL.md",
        surface: "skill",
        suggestedTest: "skills/a/a.eval.mjs",
      },
    ]);
    expect(untested[0]?.harnesses.length).toBeGreaterThan(0);
    expect(notes[0]?.message).toMatch(/^Two gaps/);
  });

  it("looks for tests where the options say", () => {
    const source = withSkill({
      "checks/a/it.check.mjs": "// a test\n",
    });
    const include = ["checks/{surface}/*.check.mjs"];
    expect(untestedSurfaces(source, { include }).untested).toEqual([]);
  });

  it("names a nested plugin in what is said of its count", () => {
    const source = withSkill({}, "plugins/p/");
    const plugins = source.plugins.map((p) => ({
      ...p,
      root: `${p.root}/plugins/p`,
      label: (words: string) => `[plugins/p] ${words}`,
    }));
    const { untested, notes } = untestedSurfaces({ ...source, plugins }, {});
    expect(untested.map((u) => u.path)).toEqual([
      "plugins/p/skills/a/SKILL.md",
    ]);
    expect(notes[0]?.message).toMatch(/^\[plugins\/p\] Two gaps/);
  });

  // Guards: a note about copies reads as a finding of its own.
  it("says where the test of a copied skill belongs", () => {
    const homes = ADAPTERS.flatMap(
      ({ layout }) => projectHome(layout, "skill") ?? [],
    );
    const copies = homes.map(
      (dir) => [`${dir}/a/SKILL.md`, SKILL_TEXT] as const,
    );
    const source = repoSource(Object.fromEntries(copies));
    const { untested, notes } = untestedSurfaces(source, {});
    expect(untested).toHaveLength(1);
    expect(notes.at(-2)).toMatchObject({ kind: "info", beside: "findings" });
  });
});

describe("surfacesAsked", () => {
  it("asks for a test of the kinds whose rule is on", () => {
    const skillsOnly = RULES.filter(({ surface }) => surface[0] === "skill");
    expect(surfacesAsked(skillsOnly)).toEqual({
      skills: true,
      agents: false,
      hooks: false,
      outputStyles: false,
    });
    expect(surfacesAsked([])).toMatchObject({ skills: false });
  });
});
