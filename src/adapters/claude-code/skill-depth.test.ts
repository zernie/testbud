/**
 * Which skills below `.claude/skills/` are reported as too deep to load, through
 * a whole scan. That Claude Code really leaves them is held by
 * `../../loading-oracle.binary.test.ts`.
 */
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { auditScore } from "../../audit-score.js";
import { cleanupTmpDir, makeTmpDir } from "../../core/test-utils.js";
import { diskView } from "../../host/disk-view.io.js";
import type { ScanReport } from "../../scan.js";
import { scanOne } from "../../testing/scan-one.test-support.js";
import { claudeCodeAdapter } from "./adapter.js";

const SKILLS = ".claude/skills";
const GOOD = `${SKILLS}/good/SKILL.md`;

const made: string[] = [];
afterEach(() => {
  made.splice(0).forEach((dir) => {
    cleanupTmpDir(dir);
  });
});

const skillText = (path: string): string =>
  `---\nname: ${dirname(path).split("/").at(-1) ?? ""}\ndescription: Use when the person asks for the thing this skill does.\n---\n\nDo it.\n`;

/** A repository holding a `SKILL.md` at each of `skills`, and `others` as empty JSON. */
function repo(
  skills: readonly string[],
  others: readonly string[] = [],
): string {
  const dir = makeTmpDir("skill-depth");
  made.push(dir);
  const files = [
    ...skills.map((path) => [path, skillText(path)] as const),
    ...others.map((path) => [path, '{"name":"p"}'] as const),
  ];
  files.forEach(([path, text]) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  });
  return dir;
}

const scan = (dir: string): ScanReport =>
  scanOne(diskView(dir), claudeCodeAdapter);

const read = (r: ScanReport): readonly string[] => r.skills.map((s) => s.path);
const left = (r: ScanReport): readonly string[] =>
  (r.notLoadedSurfaces ?? []).map((s) => s.entry.path);

describe("a skill one folder too deep", () => {
  it.each([
    ["in a group", `${SKILLS}/group/deep/SKILL.md`],
    ["two groups down", `${SKILLS}/a/b/deep/SKILL.md`],
    ["in a plugin's folders with no manifest", `${SKILLS}/p/skills/x/SKILL.md`],
  ])("%s is reported, not read", (_, path) => {
    const r = scan(repo([GOOD, path]));
    // Guards: a skill nobody is ever offered, passed over in silence or graded.
    expect(read(r)).toEqual([GOOD]);
    expect(left(r)).toEqual([path]);
  });

  it("costs no points", () => {
    const alone = auditScore(scan(repo([GOOD])));
    const beside = auditScore(
      scan(repo([GOOD, `${SKILLS}/group/deep/SKILL.md`])),
    );
    // Guards: an advisory report that moves the grade.
    expect(beside.overall).toBe(alone.overall);
  });

  it("is found through a skills folder that is a link", () => {
    const dir = repo(["shared/good/SKILL.md", "shared/group/deep/SKILL.md"]);
    mkdirSync(join(dir, ".claude"));
    symlinkSync("../shared", join(dir, SKILLS));
    expect(left(scan(dir))).toHaveLength(1);
  });
});

describe("a deep SKILL.md that is not a misplaced skill", () => {
  it("a plugin put whole into the skills folder keeps its skills", () => {
    const own = `${SKILLS}/p/skills/x/SKILL.md`;
    const r = scan(
      repo([GOOD, own], [`${SKILLS}/p/.claude-plugin/plugin.json`]),
    );
    // Guards (P0): a skill that does load called dead.
    expect(read(r)).toEqual(expect.arrayContaining([GOOD, own]));
    expect(left(r)).toEqual([]);
  });

  it("a skill's own material is not reported", () => {
    const r = scan(repo([GOOD, `${SKILLS}/good/examples/x/SKILL.md`]));
    // Guards: a template inside a working skill reported as a broken one.
    expect(left(r)).toEqual([]);
  });
});
