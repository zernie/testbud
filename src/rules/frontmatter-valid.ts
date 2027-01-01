/**
 * `frontmatter-valid` — a skill, subagent or rule file whose `---` block is not
 * valid YAML. What that costs depends on the harness (#1108): one that drops the
 * block runs the file without its name, description or tools; one that reads it
 * anyway loses nothing, and only other tools that parse the file do.
 *
 * The second is a warning whatever the rule is set to (`UNSURE`): the file works
 * where it runs. See docs/rules/frontmatter-valid.md.
 */
import {
  UNCHARGED,
  UNSURE,
  type WeightByKind,
} from "../core/weight-by-kind.js";
import { defineRule, type ScanInput } from "../core/rule.js";

type Malformed = ScanInput["malformedFrontmatter"][number]["kind"];

const WEIGHTS = {
  dropped: UNCHARGED,
  "loaded-lenient": UNSURE,
} as const satisfies WeightByKind<Malformed, never>;

/**
 * The detector's sentence opens with the unit's name, or with its path when it
 * has none: that path is said from the directory the run started in.
 */
const sentence = (scan: ScanInput, path: string, message: string): string =>
  message.startsWith(`${path}: `)
    ? `${scan.spokenPath(path)}${message.slice(path.length)}`
    : message;

export const frontmatterValid = defineRule({
  id: "frontmatter-valid",
  runs: "per-plugin",
  inAudit: false,
  printed: { heading: "Frontmatter-validity check" },
  group: "nudge",
  bucket: "heuristic-behavioral",
  surface: ["skill", "subagent"],
  defaultSeverity: "warn",
  cure: "edit",
  summary:
    "A --- block parses as YAML (js-yaml is stricter than some loaders).",
  detector: "malformedFrontmatterFor",
  upstreamPrevention: "the spec compiler emits valid frontmatter",
  weights: WEIGHTS,
  findings: (scan) =>
    scan.malformedFrontmatter.map(({ path, id, kind, message, harnesses }) => ({
      kind: "finding",
      path,
      ...(id === undefined ? {} : { id }),
      subject: path,
      message: sentence(scan, path, message),
      weighedAs: kind,
      harnesses,
    })),
});
