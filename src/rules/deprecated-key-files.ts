/**
 * `deprecated-key-files` — an instruction spec that still uses `keyFiles`. The
 * spec is parsed, never run. A warning by default, so that upgrading testbud
 * turns nobody's CI red. See docs/rules/deprecated-key-files.md.
 */
import { sortBy } from "remeda";

import { findKeyFilesInSpecSource } from "../core/keyfiles-source.js";
import {
  instructionFileOfSpec,
  keyFilesDeprecationMessage,
} from "../core/keyfiles.js";
import { defineRule, type Answer, type RepoFacts } from "../core/rule.js";

type Spec = ReturnType<RepoFacts["specs"]>[number];

const usedIn = ({ path, source }: Spec): Answer => {
  const usage = findKeyFilesInSpecSource(source());
  return usage === null
    ? []
    : [
        {
          kind: "finding",
          path,
          subject: path,
          message: keyFilesDeprecationMessage(
            usage,
            instructionFileOfSpec(path),
          ),
        },
      ];
};

export const deprecatedKeyFiles = defineRule({
  id: "deprecated-key-files",
  runs: "once",
  printed: { heading: "Deprecated-key-files check" },
  // A deprecation notice: it must never gate, or upgrading testbud would turn
  // a consumer's CI red — the very thing the one-major window exists to avoid.
  group: "nudge",
  bucket: "structural-closed",
  surface: ["instruction"],
  defaultSeverity: "warn",
  cure: "edit",
  summary:
    "An instruction spec doesn't use the deprecated keyFiles (always-loaded file map).",
  detector: "findDeprecatedKeyFiles",
  upstreamPrevention:
    "the @deprecated keyFiles field is removed in a future major",
  weights: "free",
  findings: (repo: Pick<RepoFacts, "specs">) =>
    sortBy(
      repo.specs().filter(({ path }) => path.endsWith(".md.spec.ts")),
      ({ path }) => path,
    ).flatMap(usedIn),
});
