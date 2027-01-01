/**
 * What `lint` says beside the surfaces with no test: what the ones that pass
 * rest on, what was not measured, and how else a test can be found. Said as
 * remarks, so they count as nothing.
 */
import type { Remark } from "./core/finding.js";
import { formatEvidence, unmeasuredHooksNote } from "./coverage-evidence.js";
import {
  coverageCaveats,
  coverageEvidenceCounts,
  type UntestedReport,
} from "./test-coverage.js";

const HINT =
  'Testing these another way (promptfoo / a home-grown eval loop)? Either put the file NEXT TO the surface and name it after it (`<surface>/<surface>.eval.mjs`), or, for a centralized layout, point `include` at it USING THE `{surface}` placeholder, e.g. `"tests/{surface}/evals/promptfooconfig*.yaml"`. An `include` entry WITHOUT `{surface}` widens what counts as a test file but never says which surface it covers, so it credits nothing on its own. See the docs/rules/ page of the rule.';

/** How a test that is not beside its surface is found. */
export const ANOTHER_WAY: Remark = {
  kind: "plain",
  message: HINT,
  beside: "findings",
};

/** What a tested surface rests on, and every caveat on the count. */
const qualifiers = (report: UntestedReport): readonly string[] =>
  [
    formatEvidence(coverageEvidenceCounts(report)),
    ...unmeasuredHooksNote(report.unmeasuredHookLines),
    ...coverageCaveats(report),
  ]
    .map((line) => line.trim())
    .filter((line) => line !== "");

/** The two gaps apart: they lead to different work at very different cost. */
const twoGaps = ({ harness, evals }: UntestedReport): string =>
  `Two gaps, two costs: ${String(harness.untested.length)} with no deterministic harness (free, every push) · ${String(evals.untested.length)} never measured with a real model (paid, run on a schedule).`;

/** Every surface has a test; that is not yet "every skill fires". */
function allTested(report: UntestedReport): readonly Remark[] {
  const { total, exempt, evals } = report;
  const tail = exempt > 0 ? ` (${String(exempt)} exempt)` : "";
  const noEval = evals.untested.length;
  const unasked =
    noEval === 0
      ? []
      : [
          `…but ${String(noEval)} of them have no \`*.eval.mjs\`, so nothing has measured whether they actually fire (a harness can't tell you that).`,
        ];
  return [
    {
      kind: "holds",
      message: `all ${String(total)} surface(s) have a test or eval${tail}`,
    },
    ...[...qualifiers(report), ...unasked].map(
      (message): Remark => ({ kind: "plain", message }),
    ),
  ];
}

/** What to say of `report`, the surfaces themselves aside. */
export const coverageRemarks = (report: UntestedReport): readonly Remark[] =>
  report.untested.length === 0
    ? allTested(report)
    : [twoGaps(report), ...qualifiers(report)].map(
        (message): Remark => ({ kind: "plain", message, beside: "findings" }),
      );
