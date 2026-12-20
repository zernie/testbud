/**
 * `./served-model.ts`: a parser's served model passes through as it reported
 * it, and silence reads as `unreported`; a run is substituted when two ids
 * answered it or its id is not the eval's first under the same request, and
 * served ids are never compared with the requested name.
 */
import * as R from "remeda";
import { describe, expect, test } from "vitest";

import type { ServedModel } from "./eval-driver.js";
import { reported, unreported } from "./reported.js";
import {
  keptRun,
  NO_SERVED_FIELD,
  noWatch,
  servedOf,
  servedWatch,
  substitution,
  type KeptRun,
  type ServedCheck,
} from "./served-model.js";

const by = (...answered: [string, ...string[]]) =>
  reported<ServedModel>({
    asked: { model: "sonnet" },
    answered: R.map(answered, (model) => ({ model })),
  });

describe("servedOf", () => {
  test("a reported served model passes through as the parser wrote it", () => {
    const served = by("a-1");
    // Guards: the served ids reach the reader unchanged.
    expect(servedOf({ experimental_servedModel: served }, "h")).toBe(served);
  });

  test("a parser that left the field out reads as unreported for this harness", () => {
    // Guards (P0): silence from a parser is never read as "served what it asked".
    expect(servedOf({}, "h")).toEqual(unreported("h", NO_SERVED_FIELD));
  });
});

/** A run in no eval: only the run itself is read. */
const ALONE = noWatch("a unit test's one run");

/** A run in an eval asking for "sonnet", live, on a fresh watch unless `over` says. */
const check = (over: Partial<ServedCheck> = {}): ServedCheck => ({
  kind: "watched",
  watch: servedWatch(),
  requested: "sonnet",
  source: "live",
  ...over,
});

describe("substitution", () => {
  test("an id other than the requested name is not a substitution", () => {
    const c = check();
    // Guards (P0): an alias or a dated snapshot never trips the rule.
    expect(substitution(by("claude-sonnet-5-5-20261001"), c)).toBeNull();
    expect(substitution(by("claude-sonnet-5-5-20261001"), c)).toBeNull();
  });

  test("two ids in one run are a substitution, with or without a watch", () => {
    // Guards (P0): a run that switched models mid-run measured neither.
    expect(substitution(by("a", "b"), ALONE)).toMatch(/a, b/);
    expect(substitution(by("a", "b"), check())).toMatch(/a, b/);
    // Guards: one id and no eval to compare with is no substitution.
    expect(substitution(by("a"), ALONE)).toBeNull();
  });
});

describe("substitution across an eval", () => {
  test("a caller names a watch or why it has none", () => {
    // Guards (P0): leaving the scope out does not compile, so a new producer
    // cannot silently skip the drift check.
    // @ts-expect-error -- `substitution` takes a ServedScope, never nothing.
    const forgot = (): unknown => substitution(by("a"));
    expect(typeof forgot).toBe("function");
  });

  test("an id that moved off the eval's first under one request is a substitution", () => {
    const c = check();
    expect(substitution(by("opus"), c)).toBeNull();
    // Guards (P0): the usage-cap case: Opus, then Sonnet, mid-eval.
    expect(substitution(by("sonnet-x"), c)).toMatch(/sonnet-x.*opus.*"sonnet"/);
  });

  test("each requested model keeps its own first id", () => {
    const watch = servedWatch();
    expect(substitution(by("a"), check({ watch, requested: "x" }))).toBeNull();
    // Guards: per-arm models are two requests, never a drift between them.
    expect(substitution(by("b"), check({ watch, requested: "y" }))).toBeNull();
    expect(
      substitution(by("c"), check({ watch, requested: undefined })),
    ).toBeNull();
    expect(
      substitution(by("d"), check({ watch, requested: undefined })),
    ).toMatch(/the harness's default model/);
  });

  test("a cached run and a live run that disagree name the cache as the cure", () => {
    const watch = servedWatch();
    expect(
      substitution(by("a"), check({ watch, source: "cached" })),
    ).toBeNull();
    // Guards (P1): a substitution replayed from the cache is named, with its cure.
    expect(substitution(by("b"), check({ watch, source: "live" }))).toMatch(
      /cached runs served a, live runs b.*clear the run cache/,
    );
  });

  test("an unreported served model is never a substitution, and records nothing", () => {
    const c = check();
    expect(substitution(unreported("h", "no id"), c)).toBeNull();
    // Guards: the first REPORTED id is the eval's, not a placeholder.
    expect(substitution(by("a"), c)).toBeNull();
  });
});

describe("keptRun", () => {
  test("a run lost as model-substituted is never kept for the cache", () => {
    // Guards (P0): a substituted run never replays into a later eval.
    expect(
      keptRun({ kind: "lost", cause: { kind: "model-substituted" } }),
    ).toBeNull();
    expect(keptRun({ kind: "finished" })).not.toBeNull();
    // Guards: any other loss is the cache's to keep, as before.
    expect(keptRun({ kind: "lost", cause: { kind: "exited" } })).not.toBeNull();
  });

  test("only keptRun makes a KeptRun", () => {
    // Guards (P0): a caller cannot hand the cache a run the rule did not keep.
    // @ts-expect-error -- the brand's key is private to served-model.ts.
    const forged: KeptRun = { kept: "kept" };
    expect(forged).toBeDefined();
  });
});
