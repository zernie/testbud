/** One skill kept for several harnesses is one probe target; two skills are two. */
import { describe, expect, it } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import { skillsHome } from "./core/layout.js";
import { mirroredSurface } from "./mirrored-surface.js";
import type { Surface } from "./test-coverage.js";
import { readerOf } from "./third-harness.test-support.js";

const skillAt = (dir: string): Surface => ({
  kind: "skill",
  path: `${dir}/s/SKILL.md`,
  name: "s",
  tokens: [],
  ignored: false,
});
const home = (a: HarnessAdapter) => skillsHome(a.layout) ?? "";
const one = skillAt(home(readerOf("CLAUDE.md")));
const two = skillAt(home(readerOf("AGENTS.md")));
const nested = skillAt(`packages/a/${home(readerOf("AGENTS.md"))}`);

const same = (
  texts: Readonly<Record<string, string>>,
  bundles: readonly string[] = [""],
) => mirroredSurface({ bundles, read: (path) => texts[path] ?? null });

describe("mirroredSurface", () => {
  it("the same text under two harnesses of one bundle is one skill", () => {
    const texts = { [one.path]: "text", [two.path]: "text" };
    expect(same(texts)(one, two)).toBe(true);
  });

  it("different text under one name is two skills", () => {
    const texts = { [one.path]: "text", [two.path]: "other" };
    // Guards: a run of one skill credited to its untested namesake.
    expect(same(texts)(one, two)).toBe(false);
  });

  it("the same text in two bundles is two skills", () => {
    const texts = { [one.path]: "text", [nested.path]: "text" };
    expect(same(texts, ["", "packages/a"])(one, nested)).toBe(false);
    expect(same(texts)(one, nested)).toBe(true);
  });

  it("two files nobody can read are not the same", () => {
    expect(same({})(one, two)).toBe(false);
  });
});
