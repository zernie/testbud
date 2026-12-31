/**
 * What `audit` charges for a skill with no header or no description, through
 * the real command, under each harness (testbud#1600). What each program does
 * with these files is held by `skill-load.real-agent.test.ts`.
 */
import { afterEach, describe, expect, it } from "vitest";
import * as Schema from "effect/Schema";
import { entries, keys, mapValues, pickBy } from "remeda";

import { auditScore } from "./testing/graded.test-support.js";
import type { HarnessAdapter } from "./core/adapter.js";
import type { SkillLoadRules } from "./core/skill-load-rules.js";
import { cleanupTmpDir } from "./core/test-utils.js";
import { runCliInProcess } from "./host/cli-in-process.io.js";
import {
  agentSuite,
  sharedAgentSuite,
} from "./testing/harnesses.test-support.js";
import {
  madeUp,
  REGISTERED,
  repoOnDisk,
  scanUnder,
  skillAt,
  type RepoOnDisk,
} from "./testing/shared-repo.test-support.js";
import {
  SKILL_FILES,
  type SkillFile,
} from "./testing/skill-lacks.test-support.js";

const FILES: Readonly<Record<string, SkillFile>> = SKILL_FILES;
type CaseName = keyof typeof SKILL_FILES;

const Audited = Schema.Struct({
  score: Schema.Struct({ overall: Schema.NullOr(Schema.Number) }),
});
const parseAudited = Schema.decodeUnknownSync(Schema.fromJsonString(Audited));

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) cleanupTmpDir(dir);
});

function written(repo: RepoOnDisk): string {
  const dir = repoOnDisk(repo);
  dirs.push(dir);
  return dir;
}

/** The grade number of a repository whose one skill is `text`. */
async function graded(
  { layout, name }: HarnessAdapter,
  text: string,
): Promise<number | null> {
  const dir = written({ files: { [skillAt({ layout }, "s").file]: text } });
  const run = await runCliInProcess(
    ["audit", dir, `--harness=${name}`, "--json"],
    {},
  );
  return parseAudited(run.stdout).score.overall;
}

/** Every case not named keeps the full grade: that half is the false alarms. */
const charges =
  (charged: Partial<Record<CaseName, number>>) =>
  (adapter: HarnessAdapter): void => {
    it(`${adapter.name} is charged for these files and no other`, async () => {
      // One at a time: the command's output is caught from the one process.
      const grades: (readonly [string, number | null])[] = [];
      for (const [name, { text }] of entries(FILES))
        grades.push([name, await graded(adapter, text)]);
      expect(
        pickBy(Object.fromEntries(grades), (grade) => grade !== 100),
      ).toEqual(charged);
    });
  };

/** The same for an agent with no `audit` yet: what its prototype would be charged for. */
const wouldCharge =
  (charged: readonly CaseName[]) =>
  (prototype: HarnessAdapter): void => {
    it(`${prototype.name} would be charged for these files and no other`, () => {
      const agent = { ...prototype, answerEffect: undefined, roots: [] };
      const { file } = skillAt(agent, "s");
      const grades = mapValues(
        FILES,
        ({ text }) =>
          auditScore(scanUnder(written({ files: { [file]: text } }), [agent]))
            .overall,
      );
      expect(keys(pickBy(grades, (grade) => grade !== 100))).toEqual(charged);
    });
  };

agentSuite("a skill that lacks a header or a description", {
  // The skill is offered, and every field its header sets is ignored.
  "claude-code": charges({ "no-opening": 90, "no-lines": 90 }),
  // Never offered: a confident breakage, so the grade stops at 89.
  codex: charges({
    "no-opening": 89,
    "no-lines": 89,
    "no-header": 89,
    "no-description": 89,
    "null-description": 89,
    "empty-description": 89,
    "blank-description": 89,
  }),
  // Neither is charged for a description that is no text, though each leaves
  // one out: no agent with an audit does, so nothing proves that charge.
  copilot: wouldCharge([
    "no-opening",
    "no-lines",
    "no-header",
    "null-description",
  ]),
  cursor: wouldCharge([
    "no-opening",
    "no-lines",
    "no-header",
    "no-description",
    "null-description",
    "empty-description",
  ]),
});

sharedAgentSuite("what becomes of a skill with a gap", ({ dialect }) => {
  // Guards: a check that says nothing on one harness, and nobody is told.
  it("is measured for every gap", () => {
    const load: unknown = expect.stringMatching(/^(?:listed|left-out)$/);
    expect(dialect.experimental_skillLoad?.byGap).toEqual({
      "no-header": load,
      "no-description": load,
      "null-description": load,
      "empty-description": load,
      "blank-description": load,
      "date-description": load,
      "non-text-description": load,
    });
  });
});

const LISTS: SkillLoadRules = {
  byGap: { "no-header": "listed" },
  capturedFrom: "this test",
};
const OMITS: SkillLoadRules = { ...LISTS, byGap: { "no-header": "left-out" } };

describe("one skill file two harnesses read", () => {
  it("is charged once, and held by the harness that leaves it out", () => {
    const [{ layout, dialect }] = REGISTERED;
    const as = (name: string, experimental_skillLoad: SkillLoadRules) =>
      madeUp({ layout, dialect: { ...dialect, experimental_skillLoad } }, name);
    const lists = as("lister", LISTS);
    const omits = as("omitter", OMITS);
    const own = skillAt(omits, "s");
    const dir = written({
      files: { [own.file]: SKILL_FILES["no-opening"].text },
      links: { [skillAt(lists, "s").dir]: own.dir },
    });
    const report = scanUnder(dir, [lists, omits]);
    // Guards: one file charged once per harness that reads it.
    expect(auditScore(report).overall).toBe(89);
    // Guards: a dead skill passed as healthy because another harness lists it.
    expect(report.skills.map((s) => s.leftOut)).toEqual([
      { lacks: "opening-line", harnesses: ["omitter"] },
    ]);
  });
});
