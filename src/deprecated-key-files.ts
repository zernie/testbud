/**
 * The `deprecated-key-files` rule: every instruction spec that still uses the
 * deprecated `keyFiles` field. ONE detector, two readers — `lint` (this file's
 * `checkDeprecatedKeyFiles`) and `audit` (`scanPlugin`'s `deprecatedKeyFiles`)
 * both call {@link findDeprecatedKeyFiles}, so they cannot disagree.
 *
 * The decisions — what a spec's `keyFiles` costs, what the finding says — are
 * pure and live in `core/keyfiles.ts` / `core/keyfiles-source.ts`; this module
 * owns what is left: matching specs to findings and printing them. The
 * effects — walking the repository and reading files — happen in the composition root (`cli-main.ts`,
 * `specsUsingKeyFiles`) and are handed in. Migration guide:
 * docs/rules/deprecated-key-files.md.
 */
import type { RepoPath } from "./core/frame.js";
import { kindOfSeverity, plain, type LogEntry } from "./lint-findings.js";
import { findKeyFilesInSpecSource } from "./core/keyfiles-source.js";
import {
  instructionFileOfSpec,
  keyFilesDeprecationMessage,
  type KeyFilesUsage,
} from "./core/keyfiles.js";
import type { RuleSeverity } from "./core/types.js";

/** One spec still using `keyFiles`, relative to the directory searched. */
export interface DeprecatedKeyFilesFinding extends KeyFilesUsage {
  readonly path: string;
}

/**
 * The detector: of the given instruction specs, the ones still using
 * `keyFiles`, sorted by path. The file walk and the reads are the caller's
 * (the composition root), so this stays free of I/O.
 */
export function findDeprecatedKeyFiles(io: {
  /** Instruction specs (`**\/*.md.spec.ts`, the glob `compile` uses), relative paths. */
  readonly specPaths: readonly string[];
  readonly read: (path: string) => string;
}): readonly DeprecatedKeyFilesFinding[] {
  return [...io.specPaths].sort().flatMap((path) => {
    const usage = findKeyFilesInSpecSource(io.read(path));
    return usage === null ? [] : [{ path, ...usage }];
  });
}

/** The lint message, naming the nested file after the spec's own target. */
const messageFor = (f: DeprecatedKeyFilesFinding): string =>
  keyFilesDeprecationMessage(f, instructionFileOfSpec(f.path));

/** What {@link checkDeprecatedKeyFiles} is told. */
export interface KeyFilesCheck<R extends string> {
  readonly rule: R;
  /** The severity at one spec's path, `overrides` applied. */
  readonly severityAt: (path: string) => RuleSeverity;
  /** A spec's path, from the repository root. */
  readonly repo: (path: string) => RepoPath;
  /** The specs that use `keyFiles`. */
  readonly find: () => readonly DeprecatedKeyFilesFinding[];
}

/** One spec's line, and its annotation at the spec. */
function keyFilesEntry<R extends string>(
  { rule, repo }: KeyFilesCheck<R>,
  f: DeprecatedKeyFilesFinding,
  sev: "error" | "warn",
): LogEntry<R> {
  const level = kindOfSeverity(sev);
  const words = messageFor(f);
  return {
    kind: "finding",
    finding: {
      rule,
      kind: level,
      message: `[${rule}] ${f.path}: ${words}`,
      count: 1,
      file: instructionFileOfSpec(f.path),
    },
    annotations: [{ level, message: `[${rule}] ${words}`, file: repo(f.path) }],
  };
}

/**
 * `lint`'s side of the rule, once over the repository: a nested bundle's spec
 * would otherwise be reported again by every bundle that encloses it.
 */
export function checkDeprecatedKeyFiles<R extends string>(
  o: KeyFilesCheck<R>,
): readonly LogEntry<R>[] {
  const found = o.find().flatMap((f) => {
    const sev = o.severityAt(f.path);
    return sev === false ? [] : [keyFilesEntry(o, f, sev)];
  });
  return found.length === 0
    ? []
    : [plain("\nDeprecated-key-files check:\n"), ...found];
}
