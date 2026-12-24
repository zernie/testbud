/**
 * What a lock's rows are for: the report of a paid eval, built again from the
 * rows of its lock alone, with no run. The eval is an `abTest` on a fake agent
 * whose runs cost different amounts, some of them lost, some of unknown cost.
 */
import * as R from "remeda";
import { describe, expect, it } from "vitest";

import { seal } from "../future.js";
import {
  reported,
  reportedOr,
  unreported,
  type Reported,
} from "../reported.js";
import { abTest } from "./ab-test.js";
import { billOf } from "./bill.js";
import { cannotTell } from "./cannot-tell.js";
import { runKitEval, type KitLock } from "./engine.js";
import { LostRun } from "./execute.js";
import {
  fakeIo,
  fakePort,
  fakeRun,
  paidUsage,
  silentUsage,
} from "./fake-run.test-support.js";
import { plan } from "./plan.js";
import { lockEntryOf, recordOfEntry, type KitRecord } from "./record.js";
import { rowsOf, type RunRow } from "./rows.js";
import type { Run } from "./run.js";
import type { ReduceInput, Samples } from "./samples.js";
import { samplesOf, type Sound } from "./sound.js";
import { stat } from "./stat-build.js";

const parts = abTest({
  cases: () => [{ prompt: "a" }, { prompt: "b" }],
  arms: { before: {}, after: { model: "opus" } },
  task: (c) => ({ prompt: c.prompt }),
  score: (run, ctx) =>
    run.output === "unclear"
      ? ctx.cannotTell("the fake said nothing clear")
      : { tested: run.output !== "no", length: run.output.length / 7 },
  baseline: "before",
  treatment: "after",
  better: { tested: "higher", length: "lower" },
});
type Case = ReturnType<typeof parts.cases>[number];
type Score =
  Parameters<typeof parts.report>[0] extends Samples<Case, infer V> ? V : never;

/** The mean tokens a scored run read and wrote: what an author's own statistic reads. */
const tokens = stat<Score, number, Case>({ id: "t:tokens" }, (xs) =>
  R.meanBy(xs, (x) => {
    const { input, output } = reportedOr(x.usage.tokens, (r) => {
      throw new Error(r.why);
    });
    return input + output / 3;
  }),
);

const def = {
  ...parts,
  trials: 5,
  missing: 0.9,
  report: (s: Samples<Case, Score>, i: ReduceInput) => ({
    ab: parts.report(s, i),
    tokens: tokens(s, i),
    bill: i.usage,
  }),
};

/** The fake agent's nth run: each spends its own amount, and some are lost. */
function answer(n: number): Run {
  const usage = {
    ...paidUsage(0.1 * n + 0.01, 7.3 * n),
    tokens: reported({ input: 100 + n, output: 3 * n }),
  };
  if (n % 7 === 3) throw new LostRun("it broke", usage);
  if (n % 7 === 5) return fakeRun("unclear", usage);
  if (n % 7 === 6)
    return fakeRun("no", { ...usage, costUsd: unreported("fake", "unknown") });
  return fakeRun(n % 2 === 0 ? "yes" : "no", usage);
}

/** The record `--update` writes for a run of the eval, read back from its JSON. */
async function recordedOf(answerTo: (n: number) => Run): Promise<KitRecord> {
  const written: string[] = [];
  const lock: KitLock = async (_planned, go) => {
    const ran = await go();
    written.push(JSON.stringify(ran.entry));
    return { kind: "ran", outcome: ran.outcome };
  };
  const port = fakePort(() => answerTo(port.ran.length));
  await runKitEval(def, { port, io: fakeIo(), lock });
  return recordOfEntry(JSON.parse(written.join("")));
}

const factOf = <T>(
  f:
    | { readonly state: "reported"; readonly value: T }
    | { readonly state: "unreported" },
): Reported<T> =>
  f.state === "reported"
    ? reported(f.value)
    : unreported("fake", "the lock keeps no reason");

/** A row as the outcome it records. */
function outcomeOf(row: RunRow, index: number): Sound {
  const { usage: u, trial } = row;
  const at = {
    index,
    trial,
    agent: [],
    usage:
      u === undefined
        ? silentUsage()
        : {
            costUsd: factOf(u.costUsd),
            durationMs: u.durationMs,
            tokens: factOf(u.tokens),
            cacheTokens: factOf(u.cacheTokens),
          },
    ...(u?.turns === undefined ? {} : { turns: factOf(u.turns) }),
  };
  const why = "the lock keeps no reason";
  if ("value" in row) return { ...at, kind: "scored", value: row.value };
  return "lost" in row && row.lost === "cannot-tell"
    ? { ...at, kind: "cannot-tell", why }
    : { ...at, kind: "errored", cause: { kind: "run-failed" }, why };
}

/** The record as the rows alone give it: the eval's plan and its report, and no run. */
function rebuilt(rows: readonly RunRow[]): KitRecord {
  const planned = plan(
    def,
    fakeIo(),
    fakePort(() => answer(1)),
  );
  if ("why" in planned) throw new Error(planned.why);
  const p = planned.plan;
  // Rows are in case order; the engine ran, and sums, trial by trial.
  const outcomes = R.sortBy(
    rows.map((r, i) => outcomeOf(r, Math.floor(i / p.trials))),
    (o) => o.trial,
    (o) => o.index,
  );
  const root = {};
  const bill = billOf(outcomes.map((o) => o.usage));
  const info = { trials: p.trials, usage: bill, io: fakeIo(), cannotTell };
  const report = def.report(
    samplesOf<Case, Score>(outcomes, p, root),
    seal<ReduceInput>(info),
  );
  const entry = lockEntryOf(
    { kind: "measured", run: { bill, report } },
    { root, rows: rowsOf(outcomes, p.cases) },
  );
  return recordOfEntry(JSON.parse(JSON.stringify(entry)));
}

describe("a report built again from the rows of its lock", () => {
  it("is the stored report: scores, deltas, cost, duration and tokens", async () => {
    const stored = await recordedOf(answer);
    // Lost runs and runs of unknown cost are among them, or this shows little.
    expect(new Set(stored.rows.map((r) => r.usage?.costUsd.state)).size).toBe(
      2,
    );
    expect(stored.rows.some((r) => "lost" in r)).toBe(true);
    // Guards: what a paid run measured can be read again, never bought again.
    expect(rebuilt(stored.rows)).toEqual(stored);
  });

  it("differs only in the words of why a statistic has no value", async () => {
    const stored = await recordedOf((n) =>
      fakeRun("yes", {
        ...paidUsage(0, n),
        costUsd: unreported("fake", "this harness prices nothing"),
      }),
    );
    const again = rebuilt(stored.rows);
    // Guards: the one part of an A/B's report that rows, which hold no text, cannot give.
    expect(again).not.toEqual(stored);
    expect(JSON.stringify(again)).toBe(
      JSON.stringify(stored).replaceAll(
        "this harness prices nothing",
        "the lock keeps no reason",
      ),
    );
  });
});
