/**
 * Every priced problem, and two that must stay free, against every agent (testbud#1126): one problem is planted
 * in a healthy repository, and each agent's cell says what the audit answers.
 *
 * A row or an agent without a cell does not compile. A gap is a cell too, and
 * it still runs: when the audit changes its answer the test fails until the
 * cell says so, so a note about a gap cannot outlive the gap.
 *
 * `caught` says the audit charges the row. That the agent itself breaks on
 * such a file is held by the `*.real-agent.test.ts` files, not here, and a kind of
 * problem nobody planted is not seen at all.
 */
import { afterEach, expect, it } from "vitest";
import * as Schema from "effect/Schema";
import { keys } from "remeda";

import type { HarnessAdapter } from "./core/adapter.js";
import { cleanupTmpDir } from "./core/test-utils.js";
import type { IssueRef } from "./harness-suite.js";
import { runCliInProcess } from "./host/cli-in-process.io.js";
import type { PriceId } from "./rules/prices.js";
import type { Deduction } from "./score-core.js";
import { reportDeductions } from "./testing/graded.test-support.js";
import {
  agentSuite,
  sharedAgentSuite,
  sharedSuite,
} from "./testing/harnesses.test-support.js";
import {
  healthyRepo,
  PLANTS,
  type Plant,
  type Row,
} from "./testing/planted-problems.test-support.js";
import {
  readBy,
  repoOnDisk,
  scanUnder,
} from "./testing/shared-repo.test-support.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) cleanupTmpDir(dir);
});

/** The healthy repository, with the plant in it. */
function planted(adapter: HarnessAdapter, plant: Plant): string {
  const dir = repoOnDisk({
    files: { ...healthyRepo(adapter), ...plant(adapter) },
  });
  dirs.push(dir);
  return dir;
}

/** The charged rows of the repository, read as `adapter`'s agent. */
const charged = (adapter: HarnessAdapter, plant: Plant): readonly Deduction[] =>
  reportDeductions(scanUnder(planted(adapter, plant), [readBy(adapter)]));

const chargedFor = (adapter: HarnessAdapter, plant: Plant): readonly string[] =>
  charged(adapter, plant).map(({ id }) => id);

/** Every place the charged rows name. */
const placesNamed = (
  adapter: HarnessAdapter,
  plant: Plant,
): readonly string[] =>
  charged(adapter, plant).flatMap((row) =>
    row.found.flatMap(({ finding }) => [
      finding.path,
      ...(finding.related ?? []).map((r) => r.path),
    ]),
  );

/** `place` is one of `files`, or a folder that holds one. */
const holdsOne = (files: readonly string[]) => (place: string) =>
  files.some((file) => file === place || file.startsWith(`${place}/`));

const NOTHING: Plant = () => ({});

/** What the audit answers one agent for one row's plant. */
type Answer = (row: Row) => (adapter: HarnessAdapter) => void;

/** Charged once, on the row `as` names, for the planted file: the plant's own row unless said otherwise. */
const charges =
  (title: string, as?: PriceId): Answer =>
  (row) =>
  (adapter) => {
    it(title, () => {
      expect(chargedFor(adapter, PLANTS[row])).toEqual([as ?? row]);
    });
    // Guards: points lost over a file the plant did not touch, or over none.
    it("and names the planted file", () => {
      const files = keys(PLANTS[row](adapter));
      const named = placesNamed(adapter, PLANTS[row]);
      expect(named).not.toEqual([]);
      expect(named.filter((place) => !holdsOne(files)(place))).toEqual([]);
    });
  };

const staysSilent =
  (title: string): Answer =>
  (row) =>
  (adapter) => {
    it(title, () => {
      // Guards: a plant that writes no file for this agent, silent forever.
      expect(keys(PLANTS[row](adapter))).not.toEqual([]);
      expect(chargedFor(adapter, PLANTS[row])).not.toContain(row);
    });
  };

/** The audit finds it. */
const caught = charges("is charged");

/** The same file breaks this agent in another way, and that row charges it. */
const caughtAs = (other: PriceId): Answer =>
  charges(`is charged as ${other}`, other);

/** The audit charges for what this agent does not mind: a false alarm to fix. */
const falseAlarm = (issue: IssueRef): Answer =>
  charges(`is charged and should not be — ${issue}; silent now? say so here`);

/** The audit is right to say nothing. */
const silent = (why: string): Answer => staysSilent(`is not charged: ${why}`);

/** The audit says nothing and should, or nobody knows yet whether it should. */
const missing = (issue: IssueRef): Answer =>
  staysSilent(`is missed — ${issue}; charged now? say \`caught\` here`);

/** Reported or not, the problem never costs a point: a fuzzy match nobody measured. */
const free = (issue: IssueRef): Answer =>
  staysSilent(`costs nothing — ${issue}`);

/** Copilot and Cursor have a prototype and no release: their gaps wait for one. */
const COPILOT = "#1432";
const CURSOR = "#1594";

/** Each row registers its four cells. */
const GRID: Readonly<Record<Row, (row: Row) => void>> = {
  trifecta: (row) => {
    agentSuite(row, {
      "claude-code": free("#1696")(row),
      codex: silent("a skill's file grants no tool there")(row),
      copilot: missing(COPILOT)(row),
      cursor: missing(CURSOR)(row),
    });
  },
  "missing-hook": (row) => {
    agentSuite(row, {
      "claude-code": caught(row),
      codex: caught(row),
      copilot: caught(row),
      cursor: caught(row),
    });
  },
  "hook-event": (row) => {
    agentSuite(row, {
      "claude-code": caught(row),
      codex: caught(row),
      copilot: caught(row),
      cursor: caught(row),
    });
  },
  import: (row) => {
    agentSuite(row, {
      "claude-code": caught(row),
      codex: silent("the line reaches the model as text, run on 0.153.0")(row),
      copilot: missing(COPILOT)(row),
      cursor: missing(CURSOR)(row),
    });
  },
  "skill-ref": (row) => {
    agentSuite(row, {
      "claude-code": free("#1106")(row),
      codex: free("#1106")(row),
      copilot: free("#1106")(row),
      cursor: free("#1106")(row),
    });
  },
  "skill-left-out": (row) => {
    agentSuite(row, {
      "claude-code": silent("the skill is offered without a header")(row),
      codex: caught(row),
      copilot: caught(row),
      cursor: caught(row),
    });
  },
  overlap: (row) => {
    agentSuite(row, {
      "claude-code": free("#1453")(row),
      codex: free("#1453")(row),
      copilot: free("#1453")(row),
      cursor: free("#1453")(row),
    });
  },
  "dead-tool": (row) => {
    agentSuite(row, {
      "claude-code": caught(row),
      codex: missing("#1638")(row),
      copilot: missing(COPILOT)(row),
      cursor: missing(CURSOR)(row),
    });
  },
  // Neither prototype's agent has the field: not in Copilot's documentation,
  // and nowhere in cursor-agent 2026.12.23.
  "disallowed-typo": (row) => {
    agentSuite(row, {
      "claude-code": caught(row),
      codex: missing("#1638")(row),
      copilot: falseAlarm(COPILOT)(row),
      cursor: falseAlarm(CURSOR)(row),
    });
  },
  "allowed-tools-typo": (row) => {
    agentSuite(row, {
      "claude-code": caught(row),
      codex: silent("a skill's file grants no tool there")(row),
      copilot: missing(COPILOT)(row),
      cursor: missing(CURSOR)(row),
    });
  },
  frontmatter: (row) => {
    // Nobody ran these two on such a file, so their dialects do not say.
    const unmeasured = silent("said, and nobody measured that it is lost");
    agentSuite(row, {
      "claude-code": caught(row),
      codex: missing("#1638")(row),
      copilot: unmeasured(row),
      cursor: unmeasured(row),
    });
  },
  "frontmatter-value": (row) => {
    agentSuite(row, {
      "claude-code": caught(row),
      codex: missing("#1638")(row),
      copilot: caught(row),
      cursor: caught(row),
    });
  },
  "mcp-server": (row) => {
    agentSuite(row, {
      "claude-code": caught(row),
      codex: caught(row),
      copilot: missing(COPILOT)(row),
      cursor: caught(row),
    });
  },
  "mcp-hook": (row) => {
    agentSuite(row, {
      "claude-code": caught(row),
      codex: caught(row),
      copilot: caught(row),
      cursor: caught(row),
    });
  },
  fence: (row) => {
    agentSuite(row, {
      "claude-code": caught(row),
      codex: caughtAs("skill-left-out")(row),
      copilot: caughtAs("skill-left-out")(row),
      cursor: caughtAs("skill-left-out")(row),
    });
  },
  "plugin-layout": (row) => {
    agentSuite(row, {
      "claude-code": caught(row),
      codex: caught(row),
      copilot: caught(row),
      cursor: caught(row),
    });
  },
  "hook-block": (row) => {
    agentSuite(row, {
      "claude-code": caught(row),
      codex: caught(row),
      copilot: missing(COPILOT)(row),
      cursor: missing(CURSOR)(row),
    });
  },
  "late-block": (row) => {
    agentSuite(row, {
      "claude-code": free("#1768")(row),
      codex: missing("#1639")(row),
      copilot: missing(COPILOT)(row),
      cursor: missing(CURSOR)(row),
    });
  },
  "dead-matcher": (row) => {
    agentSuite(row, {
      "claude-code": caught(row),
      codex: caught(row),
      copilot: caught(row),
      cursor: caught(row),
    });
  },
};

for (const row of keys(GRID)) GRID[row](row);

sharedAgentSuite("a healthy repository", (adapter) => {
  // Guards: a cell green because the row is charged for everybody.
  it("is charged for nothing", () => {
    expect(chargedFor(adapter, NOTHING)).toEqual([]);
  });
});

const Audited = Schema.Struct({
  score: Schema.Struct({ overall: Schema.NullOr(Schema.Number) }),
});
const parseAudited = Schema.decodeUnknownSync(Schema.fromJsonString(Audited));

sharedSuite("the grade the command prints", (adapter) => {
  const graded = async (plant: Plant): Promise<number | null> => {
    const args = ["audit", planted(adapter, plant)];
    const run = await runCliInProcess(
      [...args, `--harness=${adapter.name}`, "--json"],
      {},
    );
    return parseAudited(run.stdout).score.overall;
  };

  it("is 100 for the healthy repository", async () => {
    expect(await graded(NOTHING)).toBe(100);
  });

  // Guards: a charge the scan makes and the command loses on the way.
  it.each(keys(PLANTS))("falls for %s when the row is charged", async (row) => {
    const charged = chargedFor(adapter, PLANTS[row]);
    const grade = await graded(PLANTS[row]);
    expect(grade === 100).toBe(charged.length === 0);
  });
});
