/**
 * `classifyRun` (`./run-loss.ts`) on the model that served a run: a run two
 * models answered, or one whose model is not the eval's first under the same
 * request, is lost as `model-substituted` and stops the eval; a served model
 * the harness did not report never loses a run. The malformed field is a row
 * of the parse-failed table in `./run-loss.test.ts`.
 */
import { describe, expect, it } from "vitest";
import * as R from "remeda";

import type { ParsedModelRun, RunOut } from "./eval-driver.js";
import { reported, unreported } from "./reported.js";
import {
  classifyRun,
  lossScope,
  emptyWorld,
  type LossReader,
  type RunWorld,
} from "./run-loss.js";
import { NOTHING_ASKED } from "./started-with.js";
import { liveCheck, noWatch, servedWatch } from "./served-model.js";

const done: RunOut = { code: 0, stdout: "ok" };

/** A driver whose parser reports `served` as the run's served model. */
const servedBy = (
  served?: ParsedModelRun["experimental_servedModel"],
): LossReader => ({
  harness: "h",
  parse: () => ({
    turns: 1,
    output: "ok",
    toolCalls: [],
    hooks: { observable: true, declared: [], fired: [] },
    subagents: [],
    replies: { observable: true, items: [] },
    usage: {
      costUsd: 0,
      durationMs: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
    },
    ...(served === undefined ? {} : { experimental_servedModel: served }),
  }),
});

const answeredBy = (...ids: [string, ...string[]]) =>
  servedBy(reported({ answered: R.map(ids, (model) => ({ model })) }));

/** A world that places its run in one eval, under `requested`. */
const inEval = (requested = "m"): RunWorld =>
  emptyWorld(liveCheck(servedWatch(), requested), NOTHING_ASKED);

/** A world with no eval around its run: only the run itself is read. */
const ALONE: RunWorld = emptyWorld(
  noWatch("a unit test's one run"),
  NOTHING_ASKED,
);

describe("classifyRun: the model that served the run", () => {
  it("a run two models answered is lost as model-substituted, and stops the eval", () => {
    const c = classifyRun(done, answeredBy("m", "other"), ALONE);
    // Guards (P0): a run answered by two models never reaches a scorer.
    expect(c.kind === "lost" && c.loss.cause).toEqual({
      kind: "model-substituted",
    });
    expect(c.kind === "lost" && c.loss.why).toMatch(/m, other/);
    // Guards (P0): a usage cap repeats on every later run, so no later run starts.
    expect(lossScope({ kind: "model-substituted" })).toBe("eval");
  });

  it("an unreported or absent served model never loses a run", () => {
    const world = inEval();
    const blind = servedBy(unreported("h", "prints no model id"));
    // Guards (P0): a harness that cannot tell is never read as a substitution.
    expect(classifyRun(done, blind, world).kind).toBe("finished");
    expect(classifyRun(done, servedBy(), world).kind).toBe("finished");
  });

  it("a later run answered by another model than the eval's first is lost", () => {
    const world = inEval();
    const first = classifyRun(done, answeredBy("m-1"), world);
    const same = classifyRun(done, answeredBy("m-1"), world);
    const moved = classifyRun(done, answeredBy("m-2"), world);
    expect([first.kind, same.kind]).toEqual(["finished", "finished"]);
    // Guards (P0): a served model that changed mid-eval loses the run, naming both ids.
    expect(moved.kind === "lost" && moved.loss.cause.kind).toBe(
      "model-substituted",
    );
    expect(moved.kind === "lost" && moved.loss.why).toMatch(/m-2.*m-1/);
  });

  it("an earlier loss wins: a run that exited 1 stays exited", () => {
    const c = classifyRun(
      { code: 1, stdout: "" },
      answeredBy("m", "other"),
      ALONE,
    );
    expect(c.kind === "lost" && c.loss.cause).toEqual({
      kind: "exited",
      code: 1,
    });
  });

  it("a caller cannot leave out where its run sits", () => {
    // Guards (P0): a new producer that forgets the watch does not compile; it
    // names a watch or why it has none (`noWatch`).
    const forgot = (): unknown =>
      // @ts-expect-error -- a world without `served` is not a RunWorld.
      classifyRun(done, answeredBy("m"), { declared: [] });
    // @ts-expect-error -- nor is an empty one that does not say.
    const bare = (): unknown => emptyWorld();
    expect([typeof forgot, typeof bare]).toEqual(["function", "function"]);
  });
});
