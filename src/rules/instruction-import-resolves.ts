/**
 * `instruction-import-resolves` — an `@path` import in an instruction file the
 * harness loads (`CLAUDE.md`, `AGENTS.md`, a rules file) names a file that is
 * not in the repository: the harness tries to load it and gets nothing.
 * Reported where it is written — the file and the 1-based line of the token —
 * by `lint` and `audit` alike.
 *
 * The DETECTOR is core's `unresolvedImports`, run once by each scan engine over
 * the ADAPTER's resolved import paths (`InstructionChain.imports`), so the
 * harness decides what is a pointer and what it is relative to; this module is
 * the POLICY around it. `external-decidable`: whether the path exists is a fact
 * of the file system. A file that exists only under another letter case is its
 * own finding, free because it opens on macOS and fails only on Linux and in
 * CI; and so is a
 * name that is there but is not a file (a directory, a dangling symlink).
 *
 * Priced from the COMMITTED view, a teammate's checkout: see {@link findings}
 * and docs/rules/instruction-import-resolves.md.
 */
import { defineRule, type Finding, type ScanInput } from "../core/rule.js";
import {
  isScoredImport,
  isShownImport,
  type ImportVerdict,
  type UnresolvedImport,
} from "../core/instruction-imports.js";
import {
  UNCHARGED,
  UNSURE,
  type WeightByKind,
} from "../core/weight-by-kind.js";

type Kind = ImportVerdict["kind"] | "directory" | "this-copy-only";
type Said = Finding<Kind>;
type Brief = NonNullable<Said["brief"]>;

/** Said of an import only a teammate's checkout reads, after what is wrong. */
const NOT_LOADED_HERE =
  " This copy of the repository does not load the file; a fresh checkout does.";

/** What each kind weighs: points only for an import that is provably wrong. */
const WEIGHTS = {
  missing: { price: "import" },
  // Whether it loads is up to the machine's file system.
  "case-mismatch": UNSURE,
  "not-a-file": { price: "import" },
  "not-checked": UNSURE,
  directory: { price: "import" },
  // Written in a git-ignored file, or read through one: not everybody's.
  "this-copy-only": UNCHARGED,
} as const satisfies WeightByKind<Kind, "import">;

type NotCheckedBecause = Extract<
  ImportVerdict,
  { readonly kind: "not-checked" }
>["because"];

/** Why nobody can tell, after "not checked: ". */
const NOT_CHECKED: Readonly<Record<NotCheckedBecause, string>> = {
  "git-ignored": "git ignores this file, so a fresh checkout does not have it",
  "package-not-installed": "its package is not installed here",
};

/** What is wrong with one import, in the words a report prints. */
function messageOf(issue: UnresolvedImport): string {
  switch (issue.resolution.kind) {
    case "missing":
      return `imports ${issue.path}, which does not exist, so the harness loads nothing for it.`;
    case "case-mismatch":
      return `imports ${issue.path}, but the file is ${issue.resolution.actual}; it loads on a case-insensitive file system (macOS) and not on Linux or in CI.`;
    case "not-a-file":
      return issue.resolution.is === "dir"
        ? `imports ${issue.path}, which is a directory, not a file, so the harness loads nothing for it.`
        : `imports ${issue.path}, which is not a readable file (a broken symlink, or a special file), so the harness loads nothing for it.`;
    case "not-checked":
      return `imports ${issue.path}, not checked: ${NOT_CHECKED[issue.resolution.because]}.`;
  }
}

/** The same in a few words, for the first screen. */
function briefOf(issue: UnresolvedImport): Brief {
  const { from, token } = issue;
  switch (issue.resolution.kind) {
    case "missing":
      return {
        problem: `${from} imports a file that is not there: ${token}`,
        edit: null,
      };
    case "case-mismatch":
      return {
        problem: `${from} imports ${token} in the wrong letter case`,
        edit: `spell it as the file is: ${issue.resolution.actual}`,
      };
    case "not-a-file":
      return {
        problem: `${from} imports ${token}, which is ${issue.resolution.is === "dir" ? "a directory" : "not a readable file"}`,
        edit: null,
      };
    case "not-checked":
      return {
        problem: `${from} imports ${token}, not checked: ${NOT_CHECKED[issue.resolution.because]}`,
        edit: null,
      };
  }
}

const isDirectory = ({ resolution }: UnresolvedImport): boolean =>
  resolution.kind === "not-a-file" && resolution.is === "dir";

/** The kind it is weighed as; a cost is only for what a fresh checkout reads. */
function kindOf(issue: UnresolvedImport): Kind {
  const kind = isDirectory(issue) ? "directory" : issue.resolution.kind;
  return WEIGHTS[kind].price === undefined || isScoredImport(issue)
    ? kind
    : "this-copy-only";
}

/**
 * Every unresolved import, located at the line its token is written on. Priced
 * from the COMMITTED view (`isScoredImport`): a gitignored file can neither add
 * a cost (an import in `CLAUDE.local.md`) nor remove one (a `CLAUDE.local.md`
 * that stops this copy reading `AGENTS.md`), so one only a fresh checkout reads
 * is reported too.
 */
const findings = (scan: ScanInput): readonly Said[] =>
  scan.instructionImportIssues.map((issue) => ({
    kind: "finding",
    path: issue.from,
    line: issue.line,
    subject: issue.token,
    message: `${messageOf(issue)}${isShownImport(issue) ? "" : NOT_LOADED_HERE}`,
    weighedAs: kindOf(issue),
    brief: briefOf(issue),
    harnesses: issue.harnesses,
  }));

export const instructionImportResolves = defineRule({
  id: "instruction-import-resolves",
  runs: "per-plugin",
  group: "structural",
  bucket: "external-decidable",
  surface: ["instruction"],
  defaultSeverity: "warn",
  cure: "edit",
  summary:
    "An @path import in a loaded instruction file names a file that exists, in the same letter case.",
  detector: "unresolvedImports",
  weights: WEIGHTS,
  findings,
});
