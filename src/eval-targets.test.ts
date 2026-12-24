/**
 * An eval on several `targets` (`./eval-targets.ts`): every target is planned
 * before the first run of any, each ends on its own and keeps its own lock.
 * The CLI cases run the built CLI on fake agent binaries, one per harness, and
 * call no model.
 */
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import {
  EvalProjects,
  evalText,
  IMPORTS,
  projectHarnesses,
  type EvalText,
  type ProjectHarness,
  type Ran,
} from "./eval-project.test-support.js";

const projects = new EvalProjects();
afterAll(() => {
  projects.remove();
});

let harnesses: readonly ProjectHarness[] = [];
beforeAll(async () => {
  harnesses = await projectHarnesses();
  // Guards: every case below compares one agent with another.
  expect(harnesses.length).toBeGreaterThan(1);
});

/** One target per harness, each named by its binary, with `more` in those `more` names. */
const targetsText = (more: Readonly<Record<string, string>> = {}): string =>
  `{ ${harnesses
    .map((h) => `${h.binary}: { harness: ${h.call} ${more[h.binary] ?? ""} }`)
    .join(", ")} }`;

const binaries = (): readonly string[] => harnesses.map((h) => h.binary);
const first = (): string => binaries()[0] ?? "";
const last = (): string => binaries().at(-1) ?? "";

const importsText = (): string =>
  IMPORTS + harnesses.map((h) => h.imports).join("");

/** An eval file of named evals, each by the source of its expression. */
const fileOf = (evals: Readonly<Record<string, string>>): string =>
  `${importsText()}export default {\n${Object.entries(evals)
    .map(([k, e]) => `${k}: ${e},\n`)
    .join("")}};\n`;

/** An eval on every harness, `more` in the targets it names. */
const onAll = (more: Readonly<Record<string, string>> = {}, t: EvalText = {}) =>
  evalText({ ...t, targets: targetsText(more) });

const LOCKS = ".testbud/eval-locks";
const NAMED = `${LOCKS}/x.eval.mjs`;

const ends = (r: Ran, code: number): string => {
  expect(r.code, r.out).toBe(code);
  return r.out;
};

describe("a file with two evals, one of them on targets", () => {
  test("each target runs, ends and is locked on its own, and --check starts nothing", async () => {
    const p = projects.project({
      "x.eval.mjs": fileOf({ tdd: onAll(), fires: evalText() }),
    });
    projects.agentRuns();
    const out = ends(await p.run("eval", "--update", "x.eval.mjs"), 0);
    expect(projects.agentsRun()).toHaveLength(harnesses.length + 1);
    for (const b of binaries()) {
      expect(out).toContain(`✓ passed: x.eval.mjs::tdd::${b}`);
      const lock = p.read(`${NAMED}/tdd.${b}.lock.json`);
      // Guards (P0): a lock says which target and which agent it measured.
      expect(lock).toContain(`"name": "x.eval.mjs::tdd::${b}"`);
    }
    expect(p.has(`${NAMED}/tdd.lock.json`)).toBe(false);
    expect(p.has(`${NAMED}/fires.lock.json`)).toBe(true);
    ends(await p.run("eval", "--check", "x.eval.mjs"), 0);
    expect(projects.agentRuns()).toBe(0);
  });
});

describe("the locks of an eval on targets", () => {
  test("editing one target, or adding one, leaves the other targets' locks fresh", async () => {
    const p = projects.project({ "x.eval.mjs": fileOf({ tdd: onAll() }) });
    ends(await p.run("eval", "--update", "x.eval.mjs"), 0);
    const extra = harnesses[0]?.call ?? "";
    const edited = projects.copy(p, {
      "x.eval.mjs": fileOf({
        tdd: onAll({
          [last()]: `, model: "other-model" }, extra: { harness: ${extra}`,
        }),
      }),
    });
    projects.agentRuns();
    const out = ends(await edited.run("eval", "--check", "x.eval.mjs"), 1);
    // Guards (P0): only what changed is measured again, and nothing changed passes as measured.
    expect(out).toContain(`✓ passed: x.eval.mjs::tdd::${first()}`);
    expect(out).toContain(`✗ failed: x.eval.mjs::tdd::${last()}`);
    expect(out).toContain('eval lock missing for "x.eval.mjs::tdd::extra"');
    expect(projects.agentRuns()).toBe(0);
  });

  test("editing the task makes every target's lock stale", async () => {
    const p = projects.project({ "x.eval.mjs": fileOf({ tdd: onAll() }) });
    ends(await p.run("eval", "--update", "x.eval.mjs"), 0);
    const edited = projects.copy(p, {
      "x.eval.mjs": fileOf({
        tdd: onAll({}, { score: `(run) => (run.output === "ok" ? 1.0 : 0)` }),
      }),
    });
    const out = ends(await edited.run("eval", "--check", "x.eval.mjs"), 1);
    // Guards (P0): code the targets share is in each one's lock.
    for (const b of binaries())
      expect(out).toContain(`✗ failed: x.eval.mjs::tdd::${b}`);
  });
});

describe("choosing a target", () => {
  test("file::key::target runs that target alone, and a wrong one says what there is", async () => {
    const p = projects.project({
      "x.eval.mjs": fileOf({ tdd: onAll(), fires: evalText() }),
    });
    projects.agentRuns();
    ends(await p.run("eval", `x.eval.mjs::tdd::${last()}`), 0);
    expect(projects.agentsRun()).toEqual([last()]);
    const wrong = ends(await p.run("eval", "x.eval.mjs::tdd::nope"), 1);
    expect(wrong).toContain(
      `"tdd" has no target "nope": it has ${binaries().join(", ")}`,
    );
    const none = ends(await p.run("eval", "x.eval.mjs::fires::nope"), 1);
    expect(none).toContain('"fires" has no targets');
    expect(projects.agentRuns()).toBe(0);
  });
});

describe("the one eval of a file, on targets", () => {
  const lone = (more: Readonly<Record<string, string>> = {}): string =>
    `${importsText()}export default ${onAll(more)};\n`;

  test("keeps a lock per target, and file::target picks one", async () => {
    const p = projects.project({ "x.eval.mjs": lone() });
    ends(await p.run("eval", "--update", "x.eval.mjs"), 0);
    for (const b of binaries())
      expect(p.has(`${LOCKS}/x-eval-mjs.${b}.lock.json`)).toBe(true);
    projects.agentRuns();
    ends(await p.run("eval", `x.eval.mjs::${first()}`), 0);
    expect(projects.agentsRun()).toEqual([first()]);
    expect(ends(await p.run("eval", "x.eval.mjs::nope"), 1)).toContain(
      'the file\'s one eval has no target "nope"',
    );
  });

  test("editing one target leaves the others' locks fresh", async () => {
    const p = projects.project({ "x.eval.mjs": lone() });
    ends(await p.run("eval", "--update", "x.eval.mjs"), 0);
    const edited = projects.copy(p, {
      "x.eval.mjs": lone({ [last()]: `, model: "other-model"` }),
    });
    const out = ends(await edited.run("eval", "--check", "x.eval.mjs"), 1);
    expect(out).toContain(`✓ passed: x.eval.mjs::${first()}`);
    expect(out).toContain(`✗ failed: x.eval.mjs::${last()}`);
  });
});

describe("a target that cannot run", () => {
  test("keeps every other from starting, wherever it stands in the list", async () => {
    // A cap can hold only where runs report a cost, so one target is refused.
    const p = projects.project({
      "x.eval.mjs": fileOf({ tdd: onAll({}, { more: "maxCostUsd: 5," }) }),
    });
    projects.agentRuns();
    const out = ends(await p.run("eval", "x.eval.mjs"), 1);
    const refused = harnesses.filter((h) => !h.reportsCost);
    expect(refused).not.toEqual([]);
    // Guards (P0): a refusal on one target spends nothing on another.
    expect(projects.agentRuns()).toBe(0);
    for (const h of harnesses)
      expect(out).toMatch(
        h.reportsCost
          ? new RegExp(
              `::${h.binary}: not started: the target "${refused[0]?.binary ?? ""}" could not run`,
              "u",
            )
          : /maxCostUsd/u,
      );
  });

  test("a harness that refuses this machine is met before the others spend", async () => {
    const p = projects.project({ "x.eval.mjs": fileOf({ tdd: onAll() }) });
    projects.agentRuns();
    // CI's promise of a sandbox refuses a harness that has none here.
    const r = await p.runWith(
      { TESTBUD_EXPECT_SANDBOX: "1" },
      "eval",
      "x.eval.mjs",
    );
    // Guards (P0): the refusal a runner would throw at its first run is asked for before any run.
    expect(ends(r, 1)).toContain("not started: the target");
    expect(projects.agentRuns()).toBe(0);
  });

  test("a harness chosen on the command line is refused, not dropped", async () => {
    const p = projects.project({
      "x.eval.mjs": fileOf({ tdd: onAll(), fires: evalText() }),
    });
    projects.agentRuns();
    const flag = `--harness=${harnesses[0]?.name ?? ""}`;
    const out = ends(await p.run("eval", flag, "x.eval.mjs"), 1);
    // Guards (P1): the flag changes nothing for targets, so it says so and spends nothing on them.
    expect(out).toContain(
      `the eval names its harnesses in targets, so ${flag} would change nothing`,
    );
    expect(out).toContain("✓ passed: x.eval.mjs::fires");
    expect(projects.agentRuns()).toBe(1);
  });
});
