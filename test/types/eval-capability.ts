/**
 * Type-level constraint: a piece's `requires` takes testbud's capability
 * names, or a `<vendor>:<name>` a third party defines, and nothing else. A
 * misspelt built-in fails to compile instead of being refused at plan time,
 * and the `~future` arm cannot be named.
 *
 * Compiled with `tsc --noEmit` (npm run test:types); never executed.
 * `// @ts-expect-error` marks must-NOT-compile cases.
 */
import { scorer, type EvalCapability } from "../../dist/entries/eval.js";

// Guards: the built-in names and a vendor's name compile.
const builtIn = scorer(
  { id: "t:a", requires: ["skillFiring", "skillFiringInferred"] },
  () => 1,
);
const vendor = scorer({ id: "acme:b", requires: ["acme:sandboxed"] }, () => 1);

// Guards: a misspelt built-in is a type error, not a refusal after build.
// @ts-expect-error -- "skilFiring" is neither a built-in nor a vendor name.
const typo = scorer({ id: "t:c", requires: ["skilFiring"] }, () => 1);

// Guards: the arm that stands for later capabilities cannot be named.
// @ts-expect-error -- a plain "~future" string is not the arm.
const later: EvalCapability = "~future";

// Guards: a switch over today's capabilities without a default fails.
// @ts-expect-error -- the vendor and ~future arms leave a path with no return.
function closed(c: EvalCapability): string {
  switch (c) {
    case "skillFiring":
    case "skillFiringInferred":
      return c;
  }
}

export { builtIn, vendor, typo, later, closed };
