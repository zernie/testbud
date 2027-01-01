/**
 * `subagent-frontmatter` — two defects of one block: a subagent with no `name`
 * or no `description`, and a `model:`/`color:` value one slip from a real one.
 * A mistyped model fails only when the agent is started, so it costs less; a
 * mistyped colour costs nothing, nor does a field the harness loads without.
 * See docs/rules/subagent-frontmatter.md.
 */
import { UNSURE, type WeightByKind } from "../core/weight-by-kind.js";
import {
  defineRule,
  type Finding,
  type FindingPlace,
  type ScanInput,
} from "../core/rule.js";

type Issue = ScanInput["frontmatterIssues"][number];
type Kind =
  | `no-${Issue["missing"][number]}`
  | Exclude<Issue["load"], "left-out">
  | ScanInput["frontmatterValueIssues"][number]["field"];
type Said = Finding<Kind>;

/** The file, and which entry of it. */
const labelOf = ({ path, id }: FindingPlace): string =>
  id === undefined ? path : `${path}#${id}`;

/** Its entry's name, or the file's own: a missing name is the defect here. */
const subjectOf = ({ path, id }: FindingPlace): string =>
  id ?? path.split("/").at(-1) ?? path;

/**
 * What each kind weighs: a lacking field by what the harness does without it. A
 * wrong colour shows only on a person's screen, which no test can read: said,
 * and free.
 */
const WEIGHTS = {
  // A project's file without a name is a page to the agent, reported elsewhere;
  // no program was run on the rest (a name that is a list, say).
  "no-name": UNSURE,
  // The `name` is what makes the file an agent to the harness: without one it is
  // a page. So an agent it leaves out is broken, whatever else reads the file.
  "no-description": { price: "frontmatter" },
  loads: UNSURE,
  unknown: UNSURE,
  model: { price: "frontmatter-value" },
  color: UNSURE,
} as const satisfies WeightByKind<Kind, "frontmatter" | "frontmatter-value">;

function kindOf({ load, missing }: Issue): Kind {
  if (load !== "left-out") return load;
  return missing.includes("name") ? "no-name" : "no-description";
}

/**
 * The fix for an agent that will not register. Any other has nothing to
 * recommend beyond the finding: it may well dispatch (#1101).
 */
function fixOf(f: Issue): Pick<Said, "fix"> {
  if (kindOf(f) !== "no-description") return {};
  return {
    fix: {
      surface: f.path,
      cause: `agent ${labelOf(f)} is ${f.message}`,
      edit: `Add the missing ${f.missing.join(" + ")} to "${f.path}". Without it the file is no agent of the session. If it was never meant to be one, remove its \`name\`.`,
      confidence: "likely",
    },
  };
}

const findings = (scan: ScanInput): readonly Said[] => [
  ...scan.frontmatterIssues.map(
    (f): Said => ({
      kind: "finding",
      path: f.path,
      ...(f.id === undefined ? {} : { id: f.id }),
      subject: subjectOf(f),
      message: f.message,
      weighedAs: kindOf(f),
      ...fixOf(f),
      harnesses: f.harnesses,
    }),
  ),
  ...scan.frontmatterValueIssues.map(
    (f): Said => ({
      kind: "finding",
      path: f.path,
      ...(f.id === undefined ? {} : { id: f.id }),
      subject: subjectOf(f),
      message: f.message,
      weighedAs: f.field,
      harnesses: f.harnesses,
    }),
  ),
];

export const subagentFrontmatter = defineRule({
  id: "subagent-frontmatter",
  runs: "per-plugin",
  needs: "subagents",
  group: "structural",
  bucket: "structural-closed",
  surface: ["subagent"],
  defaultSeverity: "warn",
  cure: "edit",
  summary: "A subagent has required name/description + valid model/color.",
  detector: "frontmatterIssuesFor",
  upstreamPrevention: "compileAgent emits the required frontmatter",
  weights: WEIGHTS,
  findings,
});
