/**
 * The eval file's hashed text: an edit to `assert` or `skipIf` inside
 * `defineEval({ … })` leaves it alone, any other edit moves it, and an
 * `assert` defined elsewhere and passed as a shorthand still moves it, toward
 * a re-run rather than a wrong replay.
 */
import { describe, it } from "vitest";
import assert from "node:assert/strict";

import { withoutHooks } from "./eval-hook-cut.js";

describe("withoutHooks", () => {
  const file = (assertBody: string, scored = "true"): string =>
    `import { defineEval } from "testbud/eval";\n` +
    `export default defineEval({\n` +
    `  score: () => ${scored},\n` +
    `  assert: (r) => { ${assertBody} },\n` +
    `  "skipIf": () => false,\n` +
    `});\n`;

  it("an assert or skipIf edit leaves the hashed text alone", () => {
    // Guards: a threshold edit replays (assert re-runs on the replayed report).
    assert.equal(
      withoutHooks("x.eval.mjs", file("if (r.n < 1) throw 0;")),
      withoutHooks("x.eval.mjs", file("if (r.n < 9) throw 0;")),
    );
  });

  it("any other edit moves it", () => {
    assert.notEqual(
      withoutHooks("x.eval.mjs", file("x")),
      withoutHooks("x.eval.mjs", file("x", "false")),
    );
  });

  it("a shorthand `assert` is cut, its definition elsewhere is not", () => {
    const at = (n: number): string =>
      `const assert = (r) => r.n < ${n};\ndefineEval({ a: 1, assert });\n`;
    // Guards: the documented gap fails toward stale, never toward a replay.
    assert.notEqual(
      withoutHooks("x.eval.mjs", at(1)),
      withoutHooks("x.eval.mjs", at(9)),
    );
  });

  it("finds `defineEval` called on a namespace too, and leaves other calls alone", () => {
    const ns = `export default t.defineEval({ assert: () => 1, a: 2 });\nother({ assert: 3 });\n`;
    assert.equal(
      withoutHooks("x.eval.mjs", ns),
      `export default t.defineEval({ , a: 2 });\nother({ assert: 3 });\n`,
    );
    assert.equal(
      withoutHooks("x.eval.mjs", "defineEval(spec);"),
      "defineEval(spec);",
    );
  });
});
