/**
 * `hooks-switched-off`: a hook the repository declares and another of its
 * committed settings switches off. The guard reads as one in the file and never
 * runs. One finding per hook file and the setting that switches it off,
 * reported at the hook file, by `lint` and `audit` alike.
 *
 * Which switch reaches which hook is core's to say, once, when the
 * declared hooks are read. A hook no committed file switches off is not called running: a user's own settings may still stop it.
 * `experimental`: off by default, since a repository may switch its hooks off
 * on purpose. See docs/rules/hooks-switched-off.md.
 */
import { defineRule, type Finding, type ScanInput } from "../core/rule.js";
import {
  switchedOffCount,
  switchedOffHooks,
  switchedOffReason,
} from "../core/switched-off-hooks.js";

const findings = ({ declaredHooks }: ScanInput): readonly Finding[] =>
  switchedOffHooks(declaredHooks).map((lost) => ({
    kind: "finding",
    path: lost.file,
    subject: switchedOffCount(lost),
    message: switchedOffReason(lost),
    harnesses: [lost.harness],
  }));

export const hooksSwitchedOff = defineRule({
  id: "hooks-switched-off",
  runs: "per-plugin",
  needs: "shellHooks",
  group: "experimental",
  bucket: "external-decidable",
  surface: ["hook"],
  defaultSeverity: "off",
  cure: "edit",
  summary: "No committed setting switches off a hook the repository declares.",
  detector: "switchedOffHooks",
  weights: "free",
  findings,
});
