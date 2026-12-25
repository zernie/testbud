/**
 * Folders of skills no harness of the run reads, through the built CLI on a
 * real disk: `lint` and `audit` name the folder once, count only the skills
 * nothing loads, and stay quiet about every folder that is accounted for.
 * Harness names and paths come from the registry, never spelled
 * (`local/no-harness-names`).
 */
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import * as Schema from "effect/Schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { runCliInProcess } from "./host/cli-in-process.io.js";
import { RULES } from "./rules/index.js";
import { readerOf } from "./third-harness.test-support.js";
import { projectHome } from "./core/layout-lists.js";

const homeOf = ({ name, layout }: HarnessAdapter): string => {
  const home = projectHome(layout, "skill");
  if (home === null) throw new Error(`${name} reads no skills folder`);
  return home;
};
const owning = readerOf("CLAUDE.md");
const sharing = readerOf("AGENTS.md");
/** A folder one harness owns, and one the other only shares with other tools. */
const OWNED = homeOf(owning);
const SHARED = homeOf(sharing);
/** A folder no registered harness knows. */
const UNKNOWN = ".ai/skills";
const RULE =
  RULES.find((r) => r.detector === "unclaimedSurfaceFindings")?.id ?? "";

let dir = "";
beforeEach(() => {
  dir = makeTmpDir("unread");
  write(owning.layout.instructionFile, "# Rules\n\nBe brief.\n");
  write(sharing.layout.instructionFile, "# Rules\n\nBe brief.\n");
});
afterEach(() => {
  cleanupTmpDir(dir);
});

const write = (rel: string, text: string): void => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
};
/** A relative link, as a repository commits it. */
const link = (from: string, to: string): void => {
  mkdirSync(dirname(join(dir, from)), { recursive: true });
  symlinkSync(relative(dirname(from), to), join(dir, from));
};
const skills = (home: string, names: readonly string[]): void => {
  names.forEach((name) => {
    write(
      `${home}/${name}/SKILL.md`,
      `---\nname: ${name}\ndescription: Use when the user asks for the ${name} step of a release.\n---\n\n# ${name}\n\nDo it.\n`,
    );
  });
};
const declare = (
  harnesses: readonly HarnessAdapter[],
  config: Readonly<Record<string, unknown>> = {},
): void => {
  write(
    ".testbudrc.json",
    JSON.stringify({
      harnesses: Object.fromEntries(harnesses.map((h) => [h.name, {}])),
      ...config,
    }),
  );
};

const LintJson = Schema.Struct({
  findings: Schema.Array(
    Schema.Struct({ rule: Schema.String, message: Schema.String }),
  ),
});
const AuditJson = Schema.Struct({
  findings: Schema.Array(
    Schema.Struct({
      rule: Schema.String,
      findings: Schema.Array(Schema.Struct({ path: Schema.String })),
    }),
  ),
});
const run = (args: readonly string[]) => runCliInProcess(args, { cwd: dir });

/** What `lint --json` says about unread folders. */
const linted = async (): Promise<readonly string[]> => {
  const { stdout } = await run(["lint", "--json"]);
  return Schema.decodeUnknownSync(LintJson)(JSON.parse(stdout))
    .findings.filter((f) => f.rule === RULE)
    .map((f) => f.message);
};
/** The lines of `text` that are about `folder` being unread. */
const linesAbout = (text: string, folder: string): readonly string[] =>
  text.split("\n").filter((l) => l.includes(`${folder}:`));

describe("a folder of skills the declared harness does not read", () => {
  it("is named by lint, with who reads it and every way out", async () => {
    declare([owning]);
    skills(SHARED, ["cut", "tag"]);
    const [found, ...more] = await linted();
    // Guards: skills that never load passed over without a word.
    expect(found).toContain(`${SHARED}: `);
    expect(found).toContain("2 skills");
    // Guards: a reader told nobody reads them, but not which agents were asked.
    expect(found).toContain(`(${owning.name})`);
    // Guards: the harness that does read the folder left out of the way out.
    expect(found).toContain(
      `${sharing.name} beside ${owning.name} to \`harnesses\``,
    );
    expect(found).toContain(`\`${OWNED}/\``);
    // Guards: one folder reported once per skill.
    expect(more).toEqual([]);
  });

  it("is named by audit once, in the report and in the JSON", async () => {
    declare([owning]);
    skills(SHARED, ["cut", "tag"]);
    const { stdout } = await run(["audit", "--verbose"]);
    // Guards: one folder printed by a section of its own and by the rule.
    expect(linesAbout(stdout, SHARED)).toHaveLength(1);
    const { findings } = Schema.decodeUnknownSync(AuditJson)(
      JSON.parse((await run(["audit", "--json"])).stdout),
    );
    // Guards: the HTML report, drawn from this list, saying it twice or never.
    expect(findings.filter((f) => f.rule === RULE)).toEqual([
      { rule: RULE, findings: [{ path: SHARED }] },
    ]);
  });

  it("goes quiet once the harness that reads it is declared", async () => {
    skills(SHARED, ["cut"]);
    declare([owning]);
    expect(await linted()).toHaveLength(1);
    declare([owning, sharing]);
    // Guards: the suggested fix followed, and the finding still there.
    expect(await linted()).toEqual([]);
  });

  it.each([
    ["audit", ["audit", "--verbose"]],
    ["lint", ["lint"]],
  ])("is not mentioned by %s when the rule is off", async (_verb, args) => {
    declare([owning], { rules: { [RULE]: "off" } });
    skills(SHARED, ["cut"]);
    skills(OWNED, ["read"]);
    // Guards: an off rule still speaking through another line of the report.
    expect((await run(args)).stdout).not.toContain(SHARED);
  });
});

describe("skills a harness of the run already loads", () => {
  const NAMES = ["cut", "tag"];
  it.each([
    [
      "the folder is a link",
      () => {
        link(OWNED, SHARED);
      },
    ],
    [
      "each skill is a link",
      () => {
        NAMES.forEach((n) => {
          link(`${OWNED}/${n}`, `${SHARED}/${n}`);
        });
      },
    ],
    [
      "each skill is a copy",
      () => {
        skills(OWNED, NAMES);
      },
    ],
  ])("are not unread: %s", async (_how, share) => {
    declare([owning]);
    skills(SHARED, NAMES);
    share();
    // Guards: a repository that shares its skills told they are not read.
    expect(await linted()).toEqual([]);
  });
});

describe("a folder only partly loaded", () => {
  it("counts the skills no link reaches", async () => {
    declare([owning]);
    skills(SHARED, ["cut", "tag", "ship"]);
    link(`${OWNED}/cut`, `${SHARED}/cut`);
    // Guards: a partial link hiding the rest, or the linked one counted too.
    expect(await linted()).toEqual([
      expect.stringContaining(`${SHARED}: 2 skills`),
    ]);
  });

  it("leaves out a skill one harness of several loads a copy of", async () => {
    declare([owning, sharing]);
    skills(OWNED, ["cut"]);
    skills(UNKNOWN, ["cut", "tag"]);
    // Guards: the harness without the copy putting the skill back on the list.
    expect(await linted()).toEqual([
      expect.stringContaining(`${UNKNOWN}: 1 skill`),
    ]);
  });

  it("a link under another name is the same skill", async () => {
    declare([owning]);
    skills(SHARED, ["cut"]);
    link(`${OWNED}/release-cut`, `${SHARED}/cut`);
    // Guards: only names compared, so a renamed link reads as an unread skill.
    expect(await linted()).toEqual([]);
  });
});

describe("folders of other tools", () => {
  it("one another harness owns is left to that harness", async () => {
    declare([sharing]);
    skills(OWNED, ["cut"]);
    // Guards: a harness's own folder reported as nobody's.
    expect(await linted()).toEqual([]);
  });

  it.each([
    ["one harness", [owning]],
    ["the other", [sharing]],
    ["both", [owning, sharing]],
  ])("one no harness knows is reported under %s", async (_who, harnesses) => {
    declare(harnesses);
    skills(UNKNOWN, ["cut"]);
    const [found, ...more] = await linted();
    // Guards: the answer depending on which harness the repository declares.
    expect(found).toContain(`${UNKNOWN}: 1 skill`);
    expect(found).toContain(`(${harnesses.map((h) => h.name).join(", ")})`);
    expect(more).toEqual([]);
  });
});

it("a nested plugin's unread folder is found in its own scan", async () => {
  declare([owning]);
  const bundle = "plugins/release";
  write(
    `${bundle}/${owning.layout.manifests.at(0)?.path ?? ""}`,
    JSON.stringify({ name: "release", version: "1.0.0", description: "d" }),
  );
  skills(`${bundle}/${SHARED}`, ["cut"]);
  const { stdout } = await run(["lint", "--bundles=all"]);
  // Guards: the run's harnesses reaching the root scan and not the bundles'.
  expect(linesAbout(stdout, SHARED)).toHaveLength(1);
});
