/**
 * What is loaded at session start, against the limits and the recorded baseline
 * (`RepoFacts.alwaysLoaded`): a comparison, so it only reads. Recording is
 * `--update-baseline`'s (`./always-loaded-lint.ts`).
 */
import {
  legacyFilesPresent,
  legacyLine,
  named,
  readBaselineStore,
  scopedRuns,
  type LoadedAtStart,
} from "./always-loaded-lint.js";
import {
  BASELINE_FILE,
  UPDATE_BASELINE_COMMAND,
  applyBaseline,
  hasEntries,
  type RuleRun,
  type StoreLine,
} from "./core/baseline-store.js";
import type { LoadLimits, RepoFacts } from "./core/repo-facts.js";

type Said = ReturnType<RepoFacts["alwaysLoaded"]>[number];

/** What the store makes of a line, in the words of the fact. */
const IS = {
  finding: "over",
  ok: "fine",
  note: "note",
} as const satisfies Record<StoreLine["status"], Said["is"]>;

/** One harness's lines against the store, naming it where the run has several. */
const linesOf = (
  runs: readonly RuleRun[],
  { files }: LoadedAtStart,
): readonly Said[] =>
  runs.flatMap((run) =>
    applyBaseline(run, readBaselineStore(files)).map((line) => ({
      is: IS[line.status],
      text: named(runs, run, line.text),
      harnesses: [run.harness],
    })),
  );

/** Something is over a limit, and there is no baseline that accepts it. */
const isUnrecorded = (
  runs: readonly RuleRun[],
  { files, ruleId }: LoadedAtStart,
): boolean =>
  !hasEntries(readBaselineStore(files), ruleId) &&
  runs.some((run) => run.findings.some((f) => f.measurement !== undefined));

/** What is loaded at session start, each harness against its own limits. */
export function alwaysLoaded(
  source: LoadedAtStart,
  limits: LoadLimits,
): readonly Said[] {
  const runs = scopedRuns(source, limits);
  const old = legacyFilesPresent(source.files, source.ruleId).map(
    (file) => legacyLine(file).text,
  );
  const reminders =
    old.length === 0 && isUnrecorded(runs, source)
      ? [
          `always-loaded context is over the harness's limit and no baseline is recorded. Run \`${UPDATE_BASELINE_COMMAND}\` and commit ${BASELINE_FILE}`,
        ]
      : old;
  return [
    ...linesOf(runs, source),
    ...old.map((text): Said => ({ is: "over", text })),
    ...reminders.map((text): Said => ({ is: "remind", text })),
  ];
}
