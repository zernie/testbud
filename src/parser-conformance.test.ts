/**
 * The parser check fires on a result the parser port does not describe and on
 * a fact invented from a silent run, and stays silent on each registered
 * harness's own parser.
 */
import { it } from "vitest";
import assert from "node:assert/strict";

import type { ModelOutputParser } from "./core/eval-driver.js";
import type { TestableAdapter } from "./core/harness-test-spec.js";
import { parserVerdict } from "./parser-conformance.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";

/** `base`'s live eval driver with its parser's result patched by `patch`. */
async function wrapped(base: TestableAdapter, patch: Record<string, unknown>) {
  const live = await base.liveDriver();
  const own = live.evalDriver.parse;
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- what a JavaScript wrapper hands back, which the type would refuse.
  const parse = ((out) => ({ ...own(out), ...patch })) as ModelOutputParser;
  return { ...live.evalDriver, parse };
}

const parserChecks = (base: TestableAdapter): void => {
  it("the harness's own parser decodes and invents nothing", async () => {
    const live = await base.liveDriver();
    // Guards: silent on correct, before any "fails on broken" below.
    assert.deepEqual(parserVerdict(live.evalDriver), {
      kind: "decodes",
      problems: [],
    });
  });

  it("a result outside the parser port is undecodable, naming the field", async () => {
    const v = parserVerdict(await wrapped(base, { toolCalls: 5 }));
    // Guards (P0): a result the loss rule would lose as parse-failed is a finding.
    assert.equal(v.kind, "undecodable");
    // Guards: the finding names the field it is about.
    assert.ok(v.kind === "undecodable" && v.problem.includes("toolCalls"));
  });

  it("a turn count invented from a silent run is a problem", async () => {
    const v = parserVerdict(await wrapped(base, { turns: 3 }));
    // Guards: a fact the harness did not report is never a number.
    assert.ok(
      v.kind === "decodes" && v.problems.some((p) => p.includes("turns")),
    );
  });

  it("a served model invented from a silent run is a problem", async () => {
    const v = parserVerdict(
      await wrapped(base, {
        experimental_servedModel: {
          state: "reported",
          value: { answered: [{ model: "m" }] },
        },
      }),
    );
    // Guards (P0): a run that printed nothing names no model, so no drift check reads a made-up one.
    assert.ok(
      v.kind === "decodes" &&
        v.problems.some((p) => p.includes("experimental_servedModel")),
    );
  });
};

sharedSuite("parser conformance on a silent run", parserChecks);
