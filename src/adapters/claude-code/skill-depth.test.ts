/**
 * Which skills are reported as sitting where Claude Code never loads them,
 * through a whole scan. That Claude Code really leaves them is held by
 * `../../loading-oracle.real-agent.test.ts`.
 */
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { auditScore } from "../../testing/graded.test-support.js";
import { cleanupTmpDir, makeTmpDir } from "../../core/test-utils.js";
import { diskView } from "../../host/disk-view.io.js";
import type { ScanReport } from "../../scan.js";
import { scanOne } from "../../testing/scan-one.test-support.js";
import { claudeCodeAdapter } from "./adapter.js";

const SKILLS = ".claude/skills";
const GOOD = `${SKILLS}/good/SKILL.md`;

const MANIFEST = ".claude-plugin/plugin.json";
const MARKETPLACE = ".claude-plugin/marketplace.json";
const DEEP = "skills/group/deep/SKILL.md";

const made: string[] = [];
afterEach(() => {
  made.splice(0).forEach((dir) => {
    cleanupTmpDir(dir);
  });
});

const skillText = (path: string): string =>
  `---\nname: ${dirname(path).split("/").at(-1) ?? ""}\ndescription: Use when the person asks for the thing this skill does.\n---\n\nDo it.\n`;

/** The other files of a repository, by path. */
type Others = Readonly<Record<string, unknown>>;

/** A repository holding a `SKILL.md` at each of `skills`, and `others` as JSON. */
function repo(skills: readonly string[], others: Others = {}): string {
  const dir = makeTmpDir("skill-depth");
  made.push(dir);
  const files = [
    ...skills.map((path) => [path, skillText(path)] as const),
    ...Object.entries(others).map(
      ([path, value]) => [path, JSON.stringify(value)] as const,
    ),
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

describe("a skill where a project does not load one", () => {
  it.each([
    ["in a group", `${SKILLS}/group/deep/SKILL.md`],
    ["two groups down", `${SKILLS}/a/b/deep/SKILL.md`],
    ["in a plugin's folders with no manifest", `${SKILLS}/p/skills/x/SKILL.md`],
    ["directly in the skills folder", `${SKILLS}/SKILL.md`],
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

describe("a skills folder that is a link out of the repository", () => {
  // Its manifests are out of sight here, so whether they are there is unknown.
  it.each([
    [
      "of a plugin",
      "p/skills/x/SKILL.md",
      { [`p/${MANIFEST}`]: { name: "p" } },
    ],
    ["in a group", "group/deep/SKILL.md", {}],
  ])("a skill %s stays as it was listed", (_, path, others) => {
    const dir = repo([]);
    mkdirSync(join(dir, ".claude"));
    symlinkSync(repo(["good/SKILL.md", path], others), join(dir, SKILLS));
    // Guards (P0): what cannot be read taken for what is not there.
    expect(left(scan(dir))).toEqual([]);
  });

  it("the plugin's skill is still read", () => {
    const dir = repo([]);
    const shared = repo(["p/skills/x/SKILL.md"], {
      [`p/${MANIFEST}`]: { name: "p" },
    });
    mkdirSync(join(dir, ".claude"));
    symlinkSync(shared, join(dir, SKILLS));
    expect(read(scan(dir))).toEqual([`${SKILLS}/p/skills/x/SKILL.md`]);
  });
});

describe("a deep SKILL.md that is not a misplaced skill", () => {
  it("a plugin in the skills folder cannot name a folder outside itself", () => {
    const beside = `${SKILLS}/group/deep/SKILL.md`;
    const r = scan(
      repo([GOOD, beside], {
        [`${SKILLS}/p/${MANIFEST}`]: { name: "p", skills: ["./../group"] },
      }),
    );
    // Guards: a path the harness refuses making a dead skill look loaded.
    expect(read(r)).toEqual([GOOD]);
    expect(left(r)).toEqual([beside]);
  });

  it("a plugin put whole into the skills folder keeps its skills", () => {
    const own = `${SKILLS}/p/skills/x/SKILL.md`;
    const r = scan(
      repo([GOOD, own], { [`${SKILLS}/p/${MANIFEST}`]: { name: "p" } }),
    );
    // Guards (P0): a skill that does load called dead.
    expect(read(r)).toEqual(expect.arrayContaining([GOOD, own]));
    expect(left(r)).toEqual([]);
  });

  it.each(["examples/x", "examples/skills/x", "skills/x"])(
    "a skill's own material in %s is neither read nor reported",
    (inside) => {
      const r = scan(repo([GOOD, `${SKILLS}/good/${inside}/SKILL.md`]));
      // Guards: a template inside a working skill reported as a broken one,
      // also where its folders look like a place skills are listed from.
      expect(read(r)).toEqual([GOOD]);
      expect(left(r)).toEqual([]);
    },
  );
});

/** The scan of a plugin with this manifest. */
const plugin = (
  skills: readonly string[],
  manifest: Others = {},
  others: Others = {},
): ScanReport =>
  scan(repo(skills, { [MANIFEST]: { name: "p", ...manifest }, ...others }));

describe("a plugin's own skills", () => {
  it.each([
    ["no skills key", {}],
    ["the default folder named", { skills: "./skills/" }],
    ["another folder named", { skills: ["./more"] }],
    ["a path it refuses", { skills: ["../skills/group"] }],
    ["a key of another shape", { skills: 1 }],
  ])("a grouped one is reported with %s", (_, manifest) => {
    const r = plugin(["skills/good/SKILL.md", DEEP], manifest);
    // Guards: a skill of a published plugin that nobody is ever offered.
    expect(left(r)).toEqual([DEEP]);
    expect(read(r)).toEqual(["skills/good/SKILL.md"]);
  });

  it.each([
    ["its group", { skills: ["./skills/group"] }],
    ["its group as one string", { skills: "./skills/group/" }],
    ["the skill itself", { skills: ["./skills/group/deep"] }],
  ])("a grouped one is read when the manifest names %s", (_, manifest) => {
    const r = plugin(["skills/good/SKILL.md", DEEP], manifest);
    // Guards (P0): a skill that does load called dead.
    expect(left(r)).toEqual([]);
    expect(read(r)).toContain(DEEP);
  });
});

describe("a plugin's folders and who names them", () => {
  it("one too deep in a folder the manifest names is reported", () => {
    const r = plugin(["more/x/SKILL.md", "more/g/y/SKILL.md"], {
      skills: "./more",
    });
    expect(read(r)).toEqual(["more/x/SKILL.md"]);
    expect(left(r)).toEqual(["more/g/y/SKILL.md"]);
  });

  it.each([
    ["its skill", { source: "./", skills: ["./skills/group/deep"] }],
    ["its group", { source: "./", skills: ["./skills/group"] }],
    ["it as a plugin", { source: "./skills/group/deep" }],
  ])("is not reported when a marketplace names %s", (_, entry) => {
    const r = plugin([DEEP], {}, { [MARKETPLACE]: { plugins: [entry] } });
    // Guards (P0): a skill people install from the marketplace called dead.
    expect(left(r)).toEqual([]);
  });

  it("a plugin inside the skills folder keeps its own", () => {
    const r = plugin(
      ["skills/p/skills/x/SKILL.md"],
      {},
      {
        [`skills/p/${MANIFEST}`]: { name: "inner" },
      },
    );
    expect(left(r)).toEqual([]);
  });
});

describe("a skills folder read as a whole", () => {
  // Claude Code loads it as the skill `skills`, and none of its neighbours.
  it("a SKILL.md directly in the folder is not reported", () => {
    const r = plugin(["skills/SKILL.md", DEEP]);
    expect(left(r)).toEqual([]);
  });

  it("belongs to a plugin a marketplace names, with no manifest", () => {
    const market = { plugins: [{ name: "p", source: "./" }] };
    expect(left(scan(repo([DEEP], { [MARKETPLACE]: market })))).toEqual([DEEP]);
  });

  it("says nothing of a skills folder that is no plugin's", () => {
    // Guards: a collection people copy skills from, told each one is broken.
    expect(left(scan(repo([DEEP])))).toEqual([]);
  });

  it("inside a project's skills folder are read where its manifest names them", () => {
    const at = `${SKILLS}/p`;
    const named = `${at}/more/x/SKILL.md`;
    const r = scan(
      repo([named, `${at}/${DEEP}`], {
        [`${at}/${MANIFEST}`]: { name: "p", skills: "./more" },
      }),
    );
    expect(read(r)).toEqual([named]);
    expect(left(r)).toEqual([`${at}/${DEEP}`]);
  });
});
