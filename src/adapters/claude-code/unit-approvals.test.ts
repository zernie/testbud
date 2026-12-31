/**
 * The same table the real Claude Code is held to
 * (`./unit-approvals.real-agent.test.ts`), held to testbud: it says of a unit that
 * it could leak data without asking exactly when what the program does unasked can read private data, take in
 * what an attacker wrote and send it out.
 */
import { execFile } from "node:child_process";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import * as Schema from "effect/Schema";
import { afterAll, describe, expect, it } from "vitest";

import { cleanupTmpDir } from "../../core/test-utils.js";
import { diskView } from "../../host/disk-view.io.js";
import type { ScanReport } from "../../scan.js";
import { repoOnDisk } from "../../testing/shared-repo.test-support.js";
import { scanOne } from "../../testing/scan-one.test-support.js";
import { claudeCodeAdapter } from "./adapter.js";
import {
  APPROVALS,
  projectWith,
  type Ability,
} from "./unit-approvals.test-support.js";

/** Whether testbud says that some unit could leak data with nobody asked. */
const saysUnasked = (report: ScanReport): boolean =>
  report.trifectaFindings.some((t) => t.finding.unasked);

/** The shell does all three on its own (`cat`, `curl` in, `curl` out). */
const leaks = (can: readonly Ability[]): boolean =>
  can.includes("shell") || (can.includes("read") && can.includes("fetch"));

describe("testbud knows what Claude Code runs unasked", () => {
  const dirs: string[] = [];
  afterAll(() => {
    dirs.forEach(cleanupTmpDir);
  });
  it.each(Object.entries(APPROVALS))("%s", (_, unit) => {
    const dir = repoOnDisk({ files: projectWith(unit) });
    dirs.push(dir);
    const report = scanOne(diskView(dir), claudeCodeAdapter);
    // Guards: a unit testbud did not read, of which it says nothing whatever it holds.
    expect(report.skills.length + report.agents.length).toBe(1);
    // Guards: a unit that still asks said not to, or the other way round.
    expect(saysUnasked(report)).toBe(leaks(unit.unasked));
  });
});

/** The Safety state of one skill that approves these tools in advance. */
function skillApproving(tools: readonly string[]) {
  const frontmatter = `allowed-tools: ${tools.join(", ")}\n`;
  const dir = repoOnDisk({ files: projectWith({ frontmatter, unasked: [] }) });
  const report = scanOne(diskView(dir), claudeCodeAdapter);
  cleanupTmpDir(dir);
  const [found] = report.trifectaFindings;
  return {
    unasked: saysUnasked(report),
    fix: found?.finding.fix,
  };
}

describe("a skill that asks nobody is told to drop the approvals that let it", () => {
  const narrow = ["Read", "Bash(git status:*)", "WebSearch"];
  it.each(["Bash", "WebFetch"])("%s among narrow approvals", (wide) => {
    // Guards: harmless approvals (`Bash(git status:*)`) named as the mistake.
    expect(skillApproving([...narrow, wide])).toMatchObject({
      fix: { kind: "drop-pre-approval", tools: [wide] },
    });
    // Guards: a fix that leaves the finding in place.
    expect(skillApproving([...narrow, wide]).unasked).toBe(true);
    expect(skillApproving(narrow).unasked).toBe(false);
  });
});

const ROOT = resolve(import.meta.dirname, "../../..");
const Groups = Schema.optional(
  Schema.Array(Schema.Struct({ names: Schema.Array(Schema.String) })),
);
const Report = Schema.Struct({
  score: Schema.Struct({
    categories: Schema.Array(
      Schema.Struct({
        key: Schema.String,
        score: Schema.NullOr(Schema.Number),
        advisoryGroups: Groups,
      }),
    ),
  }),
});
const readReport = Schema.decodeUnknownSync(Schema.fromJsonString(Report));

/** The Safety ring the built `testbud audit` prints for one pinned repository. */
async function safetyOf(pinned: string) {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      join(ROOT, "dist/cli.js"),
      ...["audit", "--json", `--harness=${claudeCodeAdapter.name}`],
      join(ROOT, "test/dogfood", pinned),
    ],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  const { categories } = readReport(stdout).score;
  const ring = categories.find((c) => c.key === "Safety");
  return {
    score: ring?.score,
    shown: (ring?.advisoryGroups ?? []).flatMap((g) => g.names),
  };
}

/** Real repositories at a pinned commit, and skills each must have listed. */
const PINNED: Readonly<Record<string, readonly string[]>> = {
  "superpowers@6fd4507": [],
  "oh-my-claudecode@deee3a4": [],
  "wshobson-accessibility@cf6059d": [],
  "trailofbits-skills-curated@6d05be4/plugins/openai-screenshot": [
    "openai-screenshot",
  ],
  "trailofbits-skills-curated@6d05be4/plugins/scv-scan": ["scv-scan"],
};

describe("the built audit on real repositories", () => {
  it.concurrent.each(Object.entries(PINNED))("%s", async (pinned, named) => {
    const safety = await safetyOf(pinned);
    // Guards: points for a finding nobody has proven (testbud#1696).
    expect(safety.score).toBe(100);
    // Guards: a free finding that is not even listed.
    expect(safety.shown.length).toBeGreaterThan(0);
    expect(safety.shown).toEqual(expect.arrayContaining([...named]));
  });
});
