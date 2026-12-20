/**
 * `tallyServed` (`./served-tally.ts`): an eval's evidence runs grouped by
 * requested model, each group naming one served model or none; two models
 * under one request are `mixed`, never a group.
 */
import { describe, expect, test } from "vitest";
import * as R from "remeda";

import { reported, unreported } from "./reported.js";
import {
  requestedName,
  servedIn,
  servedRuns,
  tallyServed,
  type ServedRun,
} from "./served-tally.js";

const by = (
  requested: string | undefined,
  ...answered: [string, ...string[]]
): ServedRun => ({
  requested,
  served: reported({ answered: R.map(answered, (model) => ({ model })) }),
});
const blind = (requested: string | undefined, why = "no id"): ServedRun => ({
  requested,
  served: unreported("h", why),
});

describe("tallyServed", () => {
  test("one group per requested model, counting every run", () => {
    const tally = tallyServed([
      by("opus", "x"),
      by("sonnet", "y"),
      by("opus", "x"),
    ]);
    // Guards (P1): the lock records each request beside the model that served it, with every run counted.
    expect(tally).toEqual({
      kind: "recorded",
      groups: [
        {
          requested: { kind: "passed", model: "opus" },
          runs: 2,
          served: { kind: "reported", model: "x", unreportedRuns: 0 },
        },
        {
          requested: { kind: "passed", model: "sonnet" },
          runs: 1,
          served: { kind: "reported", model: "y", unreportedRuns: 0 },
        },
      ],
    });
  });

  test("two models under one request are mixed, naming both", () => {
    const tally = tallyServed([by("opus", "x"), by("opus", "y")]);
    // Guards (P0): an average over two models is never recorded as one.
    expect(tally.kind).toBe("mixed");
    expect(tally.kind === "mixed" && tally.why).toMatch(/"opus".*x, y/);
  });
});

describe("tallyServed: runs that report no model", () => {
  test("unreported runs are counted beside a reported model, or explain a group with none", () => {
    const tally = tallyServed([
      by(undefined, "x"),
      blind(undefined),
      blind("m", "a"),
      blind("m", "b"),
    ]);
    // Guards: a group says how many of its runs named the model, and why none did.
    expect(tally).toEqual({
      kind: "recorded",
      groups: [
        {
          requested: { kind: "harness-picks" },
          runs: 2,
          served: { kind: "reported", model: "x", unreportedRuns: 1 },
        },
        {
          requested: { kind: "passed", model: "m" },
          runs: 2,
          served: { kind: "unreported", why: "a; b" },
        },
      ],
    });
  });

  test("no runs is an empty record", () => {
    expect(tallyServed([])).toEqual({ kind: "recorded", groups: [] });
  });
});

describe("the readers around it", () => {
  test("servedIn reads a report's tally, or an empty record", () => {
    const mixed = { kind: "mixed", why: "w" } as const;
    expect(servedIn({ experimental_served: mixed })).toBe(mixed);
    expect(servedIn({})).toEqual({ kind: "recorded", groups: [] });
  });

  test("servedRuns keeps the items that carry a run", () => {
    const run = by("m", "x");
    expect(servedRuns([{ served: run }, {}])).toEqual([run]);
  });

  test("requestedName reads a request in a sentence", () => {
    expect(requestedName({ kind: "passed", model: "m" })).toBe('"m"');
    expect(requestedName({ kind: "harness-picks" })).toMatch(/default/);
  });
});
