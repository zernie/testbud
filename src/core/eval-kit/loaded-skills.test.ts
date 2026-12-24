/**
 * A run's skills by the names their author gave them (`./loaded-skills.ts`),
 * for a harness that spells a fire with the plugin's name and for one that
 * uses the folder's name alone.
 */
import { omit } from "remeda";
import { describe, expect, it } from "vitest";

import {
  firesByName,
  loadedSkills,
  skillNamed,
  type FoundSkill,
} from "./loaded-skills.js";

/** A skill as a harness that fires `<plugin>:<name>` would find it. */
const prefixed = (name: string, plugin?: string): FoundSkill => ({
  name,
  ...(plugin === undefined ? {} : { plugin }),
  firesAs: plugin === undefined ? name : `${plugin}:${name}`,
  from: plugin ?? "the project",
});

/** The same skill on a harness that fires the folder's name. */
const bare = (name: string, plugin?: string): FoundSkill => ({
  ...prefixed(name, plugin),
  firesAs: name,
});

const idsOf = (found: readonly FoundSkill[]): readonly string[] =>
  loadedSkills(found, "h").map((s) => s.id);

const fired = (found: readonly FoundSkill[], id: string): unknown => {
  const fire = { id, outcome: { state: "succeeded" }, resultText: "" } as const;
  const facts = firesByName({ observable: true, fired: [fire] }, found);
  return facts.observable
    ? facts.fired.map((f) => omit(f, ["outcome", "resultText"]))
    : "not observable";
};

describe("the name of a loaded skill", () => {
  it.each([
    ["a harness that adds the plugin's name", prefixed],
    ["a harness that uses the folder's name", bare],
  ])("is its bare name on %s", (_what, on) => {
    const found = [on("tdd", "kit"), on("own")];
    // Guards (P0): one eval compared on two harnesses writes one name.
    expect(idsOf(found)).toEqual(["tdd", "own"]);
    expect(fired(found, found[0].firesAs)).toEqual([
      { id: "tdd", plugin: "kit" },
    ]);
    // Guards: a project's own skill has no plugin to report.
    expect(fired(found, "own")).toEqual([{ id: "own" }]);
  });

  it("holds the plugin only where two plugins share it", () => {
    const found = [
      prefixed("tdd", "a"),
      prefixed("tdd", "b"),
      prefixed("x", "a"),
    ];
    expect(idsOf(found)).toEqual(["a:tdd", "b:tdd", "x"]);
    // Guards (P0): two skills of one name are never counted as one.
    expect(fired(found, "b:tdd")).toEqual([{ id: "b:tdd", plugin: "b" }]);
  });

  it("stays bare for the project's own skill beside a plugin's of that name", () => {
    const found = [prefixed("tdd"), prefixed("tdd", "a")];
    expect(idsOf(found)).toEqual(["tdd", "a:tdd"]);
  });

  it("is refused where the harness would call two skills one name", () => {
    // Guards (P0): one of the two would replace the other, and its fires be read as the other's.
    expect(() => idsOf([bare("tdd", "a"), bare("tdd", "b")])).toThrow(
      /"tdd" comes from a and from b.*rename its folder/,
    );
  });

  it("leaves a fire of a skill the setup did not install as the harness spelled it", () => {
    // Guards: a skill built into the harness is still seen to fire.
    expect(fired([bare("tdd")], "init")).toEqual([{ id: "init" }]);
  });
});

describe("a word that names a skill", () => {
  const two = loadedSkills([prefixed("tdd", "a"), prefixed("tdd", "b")], "h");
  const one = loadedSkills([prefixed("tdd", "a")], "h");

  it.each([
    ["its bare name", "tdd", { loaded: one, id: "tdd" }],
    ["its plugin and name", "a:tdd", { loaded: one, id: "tdd" }],
    ["its id where two share a name", "b:tdd", { loaded: two, id: "b:tdd" }],
  ])("is %s", (_what, word, { loaded, id }) => {
    expect(skillNamed(word, loaded)).toMatchObject({
      kind: "one",
      skill: { id },
    });
  });

  it("is refused where it fits two, and names none where it fits none", () => {
    // Guards (P1): a word that fits two skills is never read as the first.
    expect(skillNamed("tdd", two)).toEqual({
      kind: "several",
      why: '"tdd" names a:tdd and b:tdd: write one of them',
    });
    expect(skillNamed("nope", two)).toEqual({ kind: "none" });
  });
});
