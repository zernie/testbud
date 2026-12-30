/**
 * Type-level constraint: a lethal-trifecta finding can carry an edit only where
 * the edit takes no tool away (testbud#1686).
 *
 * Compiled with `tsc --noEmit` (npm run test:types); never executed.
 * `// @ts-expect-error` marks must-NOT-compile cases.
 */
import type {
  Said,
  TrifectaFixFields,
  TrifectaFixOf,
} from "../../dist/core/trifecta-fix.js";

const problem = "p";

export const broken: Said<"fix-yaml"> = { problem, edit: "fix the YAML" };
export const fork: Said<"fork-agent-open"> = { problem, edit: null };
export const plain: Said<"add-fence"> = { problem, edit: null };

// Guards: "remove Bash", "drop the pre-approval" and "add a deny list" in the words of a finding.
// @ts-expect-error — no edit on a kind that holds only a fact
export const shell: Said<"remove-shell"> = { problem, edit: "remove Bash" };
// @ts-expect-error — nor on a skill with no fence
export const fence: Said<"add-fence"> = { problem, edit: "deny Bash" };
// @ts-expect-error — nor on a pre-approval
export const approval: Said<"drop-pre-approval"> = { problem, edit: "drop it" };

/** The kinds that may carry an edit; adding one is a decision, so it is spelled here too. */
type MayEdit = {
  [K in keyof TrifectaFixFields]: string extends Said<K>["edit"] ? K : never;
}[keyof TrifectaFixFields];
export const mayEdit: Record<MayEdit, true> = {
  "fix-yaml": true,
  "fork-agent-open": true,
};

export const denyList: TrifectaFixOf<"extend-fence"> = {
  kind: "extend-fence",
  declared: [],
  ignored: [],
  // @ts-expect-error — no list of tools to deny reaches a renderer
  deny: ["Bash"],
};
