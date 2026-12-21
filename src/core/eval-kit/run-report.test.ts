/**
 * Tests for the author test kit (./run-report.ts): the report
 * rule at run time and the bill counted from the samples' own usage.
 */
import { seal } from "../future.js";
import { test } from "vitest";
import assert from "node:assert/strict";

import { aggregator } from "./def.js";
import { stat } from "./stat-build.js";
import { field } from "./recorded.test-support.js";
import { runReport } from "./run-report.js";
import type { RunUsage } from "../eval-driver.js";
import { reported as told, unreported } from "../reported.js";

const reported: RunUsage = {
  costUsd: told(0.25),
  durationMs: 100,
  tokens: told({ input: 3, output: 4 }),
  cacheTokens: told({ creation: 0, read: 0 }),
};
const silent: RunUsage = {
  costUsd: unreported("h", "no result event"),
  durationMs: 50,
  tokens: unreported("h", "no result event"),
  cacheTokens: unreported("h", "no result event"),
};

test("a bare number or boolean in a report is refused, naming its path", () => {
  const bare = aggregator<number, { rate: number }>({ id: "me:bare" }, (s) => ({
    rate: s.scored.length,
  }));
  assert.throws(
    () =>
      runReport(
        bare,
        [seal({ case: {}, index: 0, trial: 0, value: 1, usage: reported })],
        [],
      ),
    /report.rate is a number outside a Stat/,
  );
  const flag = aggregator<number, { ok: boolean[] }>({ id: "me:flag" }, () => ({
    ok: [true],
  }));
  assert.throws(
    () => runReport(flag, [], []),
    /report.ok\[\] is a number outside a Stat/,
  );
});

test("a Stat, a label and the engine's bill pass the report rule", () => {
  const n = stat<number, number>({ id: "t:n" }, (s) => s.length);
  const r = runReport(
    aggregator<number, object>({ id: "me:ok" }, (s, info) => ({
      n: n(s, info),
      label: "x",
      bill: info.usage,
    })),
    [seal({ case: {}, index: 0, trial: 0, value: 1, usage: reported })],
    [],
  );
  assert.ok(r);
});

test("runReport hands the aggregator the bill of its samples and drops: totals of what was reported, a dropped run reported nothing", () => {
  let seen: unknown;
  const spy = aggregator<number, string>({ id: "me:spy" }, (_s, info) => {
    seen = info.usage;
    return "x";
  });
  runReport(
    spy,
    [
      seal({ case: {}, index: 0, trial: 0, value: 1, usage: reported }),
      seal({ case: {}, index: 1, trial: 0, value: 1, usage: silent }),
    ],
    [
      {
        case: {},
        index: 2,
        trial: 0,
        reason: "errored",
        cause: { kind: "harness-error" },
        why: "x",
      },
    ],
  );
  // Guards: a dropped run reported nothing, so it is unreported, never a 0 cost.
  assert.deepEqual(
    [
      "runs",
      "totalCostUsd",
      "costUnreportedRuns",
      "tokensUnreportedRuns",
      "totalDurationMs",
      "totalInputTokens",
    ].map((k) => field(seen, k)),
    [3, 0.25, 2, 2, 150, 3],
  );
});
