/**
 * A ranked directory is read as the harnesses it is for: all that have files in
 * it, all that may when none does, and only the one whose marketplace lists it.
 */
import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { HarnessAdapter } from "./core/adapter.js";
import { projectHome, settingsTarget } from "./core/layout-lists.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { diskView } from "./host/disk-view.io.js";
import { rankPlugins } from "./leaderboard.js";
import { readerOf } from "./third-harness.test-support.js";

const md = readerOf("CLAUDE.md");
const agents = readerOf("AGENTS.md");

const dirs: string[] = [];
afterEach(() => {
  dirs.splice(0).forEach(cleanupTmpDir);
});

const skillOf = (a: HarnessAdapter, name: string) => ({
  [`${projectHome(a.layout, "skill") ?? ""}/${name}/SKILL.md`]: `---\nname: ${name}\ndescription: Use when ${name} is asked for by name.\n---\n`,
});

/** The skills the ranking saw in a directory of these files. */
function skillsIn(
  files: Readonly<Record<string, string>>,
  listedBy?: HarnessAdapter,
): readonly string[] {
  const dir = makeTmpDir("lb-harnesses");
  dirs.push(dir);
  Object.entries(files).forEach(([rel, text]) => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  });
  return rankPlugins([dir], diskView, listedBy)
    .flatMap((r) => r.report.skills.map((s) => s.name))
    .sort((a, b) => a.localeCompare(b));
}

const BOTH = { ...skillOf(md, "one"), ...skillOf(agents, "two") };

describe("rankPlugins", () => {
  it("a directory with only a shared file is not empty", () => {
    const files = { "AGENTS.md": "# Rules\n", ...skillOf(agents, "two") };
    // Guards: read as the default harness, it has no skill and ranks as empty.
    expect(skillsIn(files)).toEqual(["two"]);
  });

  it("skills of several harnesses are all read", () => {
    const settings = { [settingsTarget(agents.layout)?.path ?? ""]: "" };
    expect(
      skillsIn({ "CLAUDE.md": "# Rules\n", ...settings, ...BOTH }),
    ).toEqual(["one", "two"]);
  });

  it.each([
    { name: md.name, a: md, only: ["one"] },
    { name: agents.name, a: agents, only: ["two"] },
  ])("listed by $name: read as that harness alone", ({ a, only }) => {
    expect(skillsIn(BOTH, a)).toEqual(only);
  });
});
