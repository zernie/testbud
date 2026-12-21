/**
 * Type-level constraint: a stub rule's `rest` can only close the pattern, and
 * a stub has at least one rule. `experimental_stub` is what lays a fake tool
 * on PATH, so a rule that could never match is refused where it is written.
 *
 * Compiled with `tsc --noEmit` (npm run test:types); never executed.
 * `// @ts-expect-error` marks must-NOT-compile cases.
 */
import { experimental_stub } from "../../dist/entries/fixtures.js";

const { rest } = experimental_stub;

// Guards: `rest` as the last token compiles.
experimental_stub("gh", [
  { argv: ["issue", "create", rest], reply: { kind: "always", stdout: "u" } },
]);
// Guards: `rest` before another token does not.
experimental_stub("gh", [
  // @ts-expect-error `rest` before another token
  { argv: [rest, "x"], reply: { kind: "always" } },
]);
// Guards: nor does a stub with no rules.
// @ts-expect-error a stub with no rules
experimental_stub("gh", []);
