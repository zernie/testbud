/**
 * `lint`'s side of the always-loaded check: measure each scored bundle, let
 * the detector (`core/always-loaded-limits.ts`) say which parts are over the
 * harness's limits, then apply the baseline store (`core/baseline-store.ts`)
 * to those findings — and, only under the explicit `--update-baseline`, write
 * the store.
 *
 * This module decides what is read, written and deleted — the store, and the
 * file earlier releases wrote — and turns lines into lint counters and
 * annotations. The bytes go through {@link BaselineFiles}, a port the
 * composition root fills with the file system, so this module does no I/O of
 * its own.
 *
 * WHY THE STORE IS COMMITTED, unlike `.testbud/coverage.json`. Coverage records
 * what tests ran on THIS machine. The store records a property of the COMMIT:
 * every number in it is built from `committedTotal` and committed settings,
 * which leave out per-machine files, so two clones of one commit compute
 * byte-identical files. That is what lets CI compare against it.
 *
 * WHO WRITES. `lint` never does on its own — every default lint path is a read.
 * `--update-baseline` writes the store while some bundle is over a limit and
 * deletes it once nothing is; `init` writes it once on a repository that is
 * over a limit and has none (`recordIfMissing`).
 */
import type {
  HarnessBundles,
  MeasuredBundle,
} from "./always-loaded-measure.js";
import { markFor, recordFinding } from "./lint-findings.js";
import { pluralizeLabel } from "./score-core.js";
import * as Result from "effect/Result";

import {
  BASELINE_FILE,
  UPDATE_BASELINE_COMMAND,
  applyBaseline,
  entriesFor,
  entriesOf,
  hasEntries,
  parseBaselineStore,
  refusalOf,
  storeOf,
  unmeasuredRecorded,
  serializeBaselineStore,
  withEntries,
  type BaselineEntries,
  type BaselineStore,
  type EntriesOwner,
  type RuleFinding,
  type RuleRun,
  type StoreLine,
  type StoreOnDisk,
  type UnitHarnesses,
} from "./core/baseline-store.js";
import {
  alwaysLoadedMeasurement,
  checkAlwaysLoadedLimits,
  checkCeiling,
  formatCeiling,
  formatOverLimit,
  formatRefusal,
  type LimitCheck,
  type LimitOverrides,
} from "./core/always-loaded-limits.js";
import {
  convertLegacyEntry,
  legacyBaselineFiles,
  parseLegacyBaseline,
  type LegacyBaseline,
  type LegacyFile,
} from "./core/legacy-baseline.js";
import { MOVE_OUT_OF_ALWAYS_LOADED } from "./core/instruction-remedies.js";
import type { AlwaysLoadedContext } from "./core/always-loaded.js";
import type { InstructionWeight } from "./core/instruction-weight.js";
import type { RuleSeverity } from "./core/types.js";

/**
 * The repository's files, by path relative to the config root. The root fills
 * it with the file system; a test can fill it with a map.
 */
export interface BaselineFiles {
  /** The file's text, or `undefined` when it does not exist. */
  readonly read: (path: string) => string | undefined;
  /** Write the file, creating its folder. */
  readonly write: (path: string, text: string) => void;
  /** Delete the file; nothing when it does not exist. */
  readonly remove: (path: string) => void;
  /** Whether a directory (a bundle) exists. */
  readonly exists: (path: string) => boolean;
  /** The harnesses that count in a unit: whose an old, unnamed number is. */
  readonly harnessesOf: UnitHarnesses;
}

/** The rule's options that change what is measured against. */
export interface ContextCreepLimits {
  /** Per-part limits from `.testbudrc.json`; each one missing keeps the harness's. */
  readonly limits?: LimitOverrides;
  /** The opt-in absolute ceiling on the scored instructions; no baseline lifts it. */
  readonly max?: number;
}

export function readBaselineStore(files: BaselineFiles): StoreOnDisk {
  const text = files.read(BASELINE_FILE);
  return text === undefined
    ? { kind: "absent" }
    : {
        kind: "read",
        result: parseBaselineStore(text, files.harnessesOf),
      };
}

/** Write the store, or delete the file when there is nothing left in it. */
function writeBaselineStore(
  files: BaselineFiles,
  store: Readonly<BaselineStore> | undefined,
): void {
  if (store === undefined) files.remove(BASELINE_FILE);
  else files.write(BASELINE_FILE, serializeBaselineStore(store));
}

/** The old baseline files present in this repository, newest name first. */
export function legacyFilesPresent(
  files: BaselineFiles,
  ruleId: string,
): readonly string[] {
  return legacyBaselineFiles(ruleId).filter((f) => files.read(f) !== undefined);
}

/** One bundle's check against its limits, or nothing to weigh. */
function limitCheck(
  m: MeasuredBundle,
  limits: ContextCreepLimits,
): LimitCheck | undefined {
  return m[1] === null
    ? undefined
    : checkAlwaysLoadedLimits(m[1], m[2], limits.limits);
}

/**
 * An import named and not read is weight this number lacks. Said on the
 * finding itself, because the comparison is only as true as the sum.
 */
function unfollowedNote(weight: InstructionWeight): string {
  return weight.unreadImports.length > 0
    ? ` (${String(weight.unreadImports.length)} ${pluralizeLabel(weight.unreadImports.length, "import(s)")} of an imported file not followed: ${weight.unreadImports.join(", ")}; their size is not in this number)`
    : "";
}

/** The over-limit finding for a bundle, carrying what the store records. */
function overLimitFinding(
  at: string,
  weight: InstructionWeight,
  loaded: AlwaysLoadedContext,
  check: LimitCheck,
): readonly RuleFinding[] {
  return check.over.length === 0
    ? []
    : [
        {
          subject: at,
          text: `${formatOverLimit(check, at)}${unfollowedNote(weight)}`,
          measurement: alwaysLoadedMeasurement(weight, loaded),
        },
      ];
}

/** The findings one bundle produces: over a limit (acceptable), over the ceiling (never). */
function bundleFindings(
  m: MeasuredBundle,
  limits: ContextCreepLimits,
): readonly RuleFinding[] {
  if (m[1] === null) return [];
  const [at, weight, loaded] = m;
  const check = checkAlwaysLoadedLimits(weight, loaded, limits.limits);
  const ceiling = checkCeiling(weight, limits.max);
  return [
    ...overLimitFinding(at, weight, loaded, check),
    ...(ceiling === undefined
      ? []
      : [
          {
            subject: at,
            text: formatCeiling(ceiling, at, MOVE_OUT_OF_ALWAYS_LOADED),
          },
        ]),
  ];
}

/** What the stateless rule reports for the store to act on. */
export function contextCreepRun(
  { ruleId, harness }: EntriesOwner,
  measured: readonly MeasuredBundle[],
  limits: ContextCreepLimits,
): RuleRun {
  return {
    ruleId,
    harness,
    findings: measured.flatMap((m) => bundleFindings(m, limits)),
    measured: measured.flatMap((m) => (m[1] === null ? [] : [m[0]])),
    gone: measured.flatMap((m) => (m[1] === null ? [m[0]] : [])),
    unmeasured: Object.fromEntries(measured.flatMap(unmeasuredParts)),
    remedy: MOVE_OUT_OF_ALWAYS_LOADED,
  };
}

/** A measured bundle's parts this run could not measure, when it has any. */
function unmeasuredParts(
  m: MeasuredBundle,
): readonly (readonly [string, readonly string[]])[] {
  if (m[1] === null) return [];
  const parts = Object.entries(alwaysLoadedMeasurement(m[1], m[2]).parts ?? {})
    .filter(([, p]) => p.value === null)
    .map(([name]) => name);
  return parts.length === 0 ? [] : [[m[0], parts]];
}

/** Whether a bundle path is the scanned one or inside it (`.` covers every bundle). */
const inScope = (subject: string, scope: string): boolean =>
  scope === "." || subject === scope || subject.startsWith(`${scope}/`);

/**
 * The run with every recorded bundle inside the scan's scope whose directory
 * no longer exists added as gone — the one way an entry the scan did not
 * measure may be dropped. Outside the scope nothing is touched.
 */
function withGoneBundles(
  run: RuleRun,
  onDisk: StoreOnDisk,
  files: BaselineFiles,
  scope: string,
): RuleRun {
  const seen = new Set([...run.measured, ...(run.gone ?? [])]);
  const vanished = Object.keys(entriesOf(onDisk, run) ?? {}).filter(
    (s) => !seen.has(s) && inScope(s, scope) && !files.exists(s),
  );
  return vanished.length === 0
    ? run
    : { ...run, gone: [...(run.gone ?? []), ...vanished] };
}

/** The bundles `--update-baseline` must not record: each one over the ceiling. */
export function updateRefusals(
  measured: readonly MeasuredBundle[],
  max: number | undefined,
): readonly string[] {
  const text = {
    file: BASELINE_FILE,
    command: UPDATE_BASELINE_COMMAND,
    remedy: MOVE_OUT_OF_ALWAYS_LOADED,
  };
  return measured.flatMap(([at, weight]) => {
    const over = weight === null ? undefined : checkCeiling(weight, max);
    return over === undefined ? [] : [formatRefusal(over, at, text)];
  });
}

/** The line a repository with an old baseline file gets: a finding, naming the command. */
export function legacyLine(file: string): StoreLine {
  return {
    subject: ".",
    status: "finding",
    text:
      `${file} is no longer read: the always-loaded baseline moved to ${BASELINE_FILE}. ` +
      `Migrate it with \`${UPDATE_BASELINE_COMMAND}\`. It carries every recorded bundle over with its recorded numbers (dropping only a bundle the run finds under its limits or gone) and deletes ${file}.`,
  };
}

/** `file` with only the bundles whose number is in a unit `counts` accepts. */
const inUnits = (
  file: Readonly<LegacyFile>,
  counts: (unit: string) => boolean,
): Readonly<LegacyFile> => ({
  ...file,
  bundles: Object.fromEntries(
    Object.entries(file.bundles).filter(([, b]) => counts(b.unit)),
  ),
});

/** One harness's run, and the units its numbers are in: an old file names no harness. */
interface CountedRun {
  readonly run: RuleRun;
  readonly counts: (unit: string) => boolean;
}

/**
 * The bundles one old file hands the store for one harness: those in the unit it
 * counts. A bundle this run measured follows
 * the normal rule — kept only while still over a limit — and keeps its
 * RECORDED numbers, never a re-measure. A bundle this run did not look at (a
 * scoped run, another bundle), or whose old entry recorded a part this run
 * could not measure, is converted as recorded. A bundle the run measured under
 * its limits — every recorded part measured — or found gone, is not carried.
 */
function legacyEntries(
  file: Readonly<LegacyFile>,
  { run, counts }: CountedRun,
): BaselineEntries {
  const legacy = inUnits(file, counts);
  const looked = new Set([...run.measured, ...(run.gone ?? [])]);
  const scanned = run.findings.flatMap((f) =>
    f.measurement === undefined ? [] : [{ at: f.subject, now: f.measurement }],
  );
  const asked = new Set(scanned.map(({ at }) => at));
  const unproven = Object.keys(legacy.bundles)
    .filter((at) => !asked.has(at))
    .map((at) => ({ at, now: undefined }));
  return Object.fromEntries(
    [...scanned, ...unproven].flatMap(({ at, now }) => {
      const entry = convertLegacyEntry(legacy, at, now);
      const proven =
        now === undefined &&
        looked.has(at) &&
        unmeasuredRecorded(run, at, entry).length === 0;
      return entry === undefined || proven ? [] : [[at, entry] as const];
    }),
  );
}

/** What the readable old files carry, the first file listed winning a bundle. */
const carriedEntries = (
  olds: readonly LegacyBaseline[],
  run: CountedRun,
): BaselineEntries =>
  olds.reduceRight<BaselineEntries>(
    (acc, old) =>
      Result.isSuccess(old)
        ? { ...acc, ...legacyEntries(old.success, run) }
        : acc,
    {},
  );

/** Every old baseline file, read. */
type ParsedLegacy = readonly {
  readonly file: string;
  readonly old: LegacyBaseline;
}[];

/**
 * One harness's entries after recording, with every old file folded in: the
 * run's own entries ({@link entriesFor}), then each old file's bundles the
 * store does not already hold, the newest file winning a bundle two of them
 * record. Every entry of every readable old file is therefore either in the
 * result or deliberately dropped (measured under its limits, or gone), which
 * is what lets the caller delete the old files after writing.
 */
function recordedEntries(
  counted: CountedRun,
  onDisk: StoreOnDisk,
  legacy: ParsedLegacy,
): BaselineEntries {
  const { run } = counted;
  const stored = entriesOf(onDisk, run) ?? {};
  const carried = carriedEntries(
    legacy.map((p) => p.old),
    counted,
  );
  const unstored = Object.entries(carried).filter(
    ([s]) => !Object.hasOwn(stored, s),
  );
  return { ...entriesFor(onDisk, run), ...Object.fromEntries(unstored) };
}

/** What `record` says about the store it wrote or removed. */
function wroteLine(
  next: Readonly<BaselineStore> | undefined,
  onDisk: StoreOnDisk,
): string {
  if (next !== undefined) return `✓ recorded ${BASELINE_FILE}`;
  return storeOf(onDisk) !== undefined
    ? `✓ nothing is over a limit, removed ${BASELINE_FILE}`
    : "✓ nothing is over a limit, so there is no baseline to record";
}

/** What `record` says about one old file it folded in. */
function migratedLine(
  { file, old }: ParsedLegacy[number],
  next: Readonly<BaselineStore> | undefined,
): string {
  if (Result.isFailure(old))
    return `✓ ${file} could not be read, so the current size was recorded instead`;
  return next === undefined
    ? `✓ nothing is over a limit, so nothing in ${file} needed carrying over`
    : `✓ migrated ${file} into ${BASELINE_FILE}, keeping its recorded numbers; run \`${UPDATE_BASELINE_COMMAND}\` again to accept the current size`;
}

/** The harnesses an old file's numbers are in the unit of, that this run did not count. */
function uncountedOwners(
  files: BaselineFiles,
  legacy: ParsedLegacy,
  runs: readonly RuleRun[],
): readonly string[] {
  const units = legacy.flatMap(({ old }) =>
    Result.isSuccess(old)
      ? Object.values(old.success.bundles).map((b) => b.unit)
      : [],
  );
  const counted = new Set(runs.map((r) => r.harness));
  const owners = new Set(units.flatMap((u) => files.harnessesOf(u)));
  return [...owners].filter((h) => !counted.has(h));
}

/** A run that looked at nothing: it carries an old file's entries as recorded. */
const nothingLookedAt = (ruleId: string, harness: string): RuleRun => ({
  ruleId,
  harness,
  findings: [],
  measured: [],
});

/** What `--update-baseline` says after recording every harness's run. */
interface Recording {
  readonly ruleId: string;
  readonly files: BaselineFiles;
  readonly runs: readonly RuleRun[];
}

/**
 * Record every harness's run, folding in every old baseline file (the old
 * numbers carry over for each bundle the store does not hold yet). The store is
 * written first and the old files deleted after, so an old file goes only once
 * each of its entries is in the store or was dropped by the normal rule.
 * Returns what to print.
 */
function record({ ruleId, files, runs }: Recording): readonly string[] {
  const onDisk = readBaselineStore(files);
  const legacy = legacyFilesPresent(files, ruleId).map((file) => ({
    file,
    old: parseLegacyBaseline(files.read(file) ?? ""),
  }));
  const carriers = uncountedOwners(files, legacy, runs).map((h) =>
    nothingLookedAt(ruleId, h),
  );
  const next = [...runs, ...carriers].reduce(
    (store, run) => withRun(files, store, { run, legacy }),
    onDisk,
  );
  writeBaselineStore(files, storeOf(next));
  legacy.forEach(({ file }) => {
    files.remove(file);
  });
  return [
    wroteLine(storeOf(next), onDisk),
    ...legacy.map((l) => migratedLine(l, storeOf(next))),
    ...legacy.map((l) => `✓ deleted ${l.file}`),
  ];
}

/** `store` after one harness's run is recorded in it. */
function withRun(
  files: BaselineFiles,
  store: StoreOnDisk,
  { run, legacy }: { readonly run: RuleRun; readonly legacy: ParsedLegacy },
): StoreOnDisk {
  const counts = (unit: string): boolean =>
    files.harnessesOf(unit).includes(run.harness);
  return onDiskAs(
    withEntries(store, run, recordedEntries({ run, counts }, store, legacy)),
  );
}

/** A store in memory, as the next harness's run reads it. */
const onDiskAs = (store: Readonly<BaselineStore> | undefined): StoreOnDisk =>
  store === undefined
    ? { kind: "absent" }
    : { kind: "read", result: Result.succeed(store) };

/** The options {@link checkContextCreep} takes. */
export interface ContextCreepOptions extends ContextCreepLimits {
  readonly ruleId: string;
  readonly files: BaselineFiles;
  /** The scanned bundle (`.` = the whole repository); entries outside it are never touched. */
  readonly scope: string;
  readonly severity: RuleSeverity;
  readonly update: boolean;
  readonly silent: boolean;
  /** Called only when the rule is on or an update was asked for. */
  readonly measure: () => readonly HarnessBundles[];
  readonly annotate: (
    level: "error" | "warning" | "notice",
    message: string,
  ) => void;
}

/** What {@link checkContextCreep} hands back to `lint`. */
export interface ContextCreepResult {
  readonly issues: number;
  readonly errors: number;
  /**
   * One-line notes `--summary` prints (the session-start hook injects them):
   * over a limit with no baseline, and an old baseline file to migrate.
   */
  readonly notes: readonly string[];
}

/** The `--summary` notes: what the agent working in the repository should run. */
function summaryNotes(
  runs: readonly RuleRun[],
  { ruleId, files }: ContextCreepOptions,
  legacy: readonly string[],
): readonly string[] {
  const unrecorded =
    !hasEntries(readBaselineStore(files), ruleId) &&
    legacy.length === 0 &&
    runs.some((run) => run.findings.some((f) => f.measurement !== undefined));
  return [
    ...(unrecorded
      ? [
          `always-loaded context is over the harness's limit and no baseline is recorded. Run \`${UPDATE_BASELINE_COMMAND}\` and commit ${BASELINE_FILE}`,
        ]
      : []),
    ...legacy.map((f) => legacyLine(f).text),
  ];
}

const MARKS = { ok: "✓", note: "ℹ" } as const;

function printReport(
  lines: readonly StoreLine[],
  recorded: readonly string[],
  finding: string,
): void {
  console.log("\nContext creep (always-loaded context):\n");
  recorded.forEach((r) => {
    console.log(`  ${r}`);
  });
  lines.forEach((l) => {
    const mark = l.status === "finding" ? finding : MARKS[l.status];
    console.log(`  ${mark} ${l.text}`);
  });
}

/** `--update-baseline`: refuse over the ceiling, else record. Returns what it printed and refused. */
function update(
  opts: ContextCreepOptions,
  counted: readonly HarnessBundles[],
  runs: readonly RuleRun[],
): { readonly recorded: readonly string[]; readonly refusals: number } {
  if (!opts.update) return { recorded: [], refusals: 0 };
  const refusals = counted.flatMap((c) =>
    updateRefusals(c.measured, opts.max).map((m) => ({
      message: named(counted, c, m),
      harnesses: [c.harness],
    })),
  );
  refusals.forEach(({ message, harnesses }) => {
    recordFinding({ rule: opts.ruleId, kind: "error", message, harnesses });
    console.error(`${markFor("error")} ${message}`);
    opts.annotate("error", message);
  });
  return refusals.length > 0
    ? { recorded: [], refusals: refusals.length }
    : { recorded: record({ ...opts, runs }), refusals: 0 };
}

/** `text` under its harness's name, when the run counts for several. */
const named = (
  counted: readonly unknown[],
  { harness }: Pick<HarnessBundles, "harness">,
  text: string,
): string => (counted.length > 1 ? `${harness}: ${text}` : text);

/** A line, and the harness whose size it is about; an old file's line names none. */
interface CheckedLine extends StoreLine {
  readonly harnesses?: readonly string[];
}

/** Every harness's lines against the store, each naming its harness when several do. */
const linesOf = (
  runs: readonly RuleRun[],
  onDisk: StoreOnDisk,
): readonly CheckedLine[] =>
  runs.flatMap((run) =>
    applyBaseline(run, onDisk).map((l) => ({
      ...l,
      harnesses: [run.harness],
      text: named(runs, run, l.text),
    })),
  );

/** Annotate every finding at the rule's level and every summary note as a notice. */
function annotateAll(
  opts: ContextCreepOptions,
  findings: readonly StoreLine[],
  notes: readonly string[],
): void {
  const level = opts.severity === "error" ? "error" : "warning";
  findings.forEach((l) => {
    opts.annotate(level, `[${opts.ruleId}] ${l.text}`);
  });
  notes.forEach((note) => {
    opts.annotate("notice", note);
  });
}

/** The rule's run over the measured bundles, with vanished in-scope bundles marked gone. */
const scopedRun = (
  opts: ContextCreepOptions,
  { harness, measured }: HarnessBundles,
): RuleRun =>
  withGoneBundles(
    contextCreepRun({ ruleId: opts.ruleId, harness }, measured, opts),
    readBaselineStore(opts.files),
    opts.files,
    opts.scope,
  );

const NOTHING_CHECKED: ContextCreepResult = { issues: 0, errors: 0, notes: [] };

/** Run the check for `lint`: record if asked, then print, annotate, count. */
export function checkContextCreep(
  opts: ContextCreepOptions,
): ContextCreepResult {
  const { severity, files, ruleId } = opts;
  if (!severity && !opts.update) return NOTHING_CHECKED;
  const counted = opts.measure();
  const runs = counted.map((c) => scopedRun(opts, c));
  const { recorded, refusals } = update(opts, counted, runs);
  const onDisk = readBaselineStore(files);
  const legacy = legacyFilesPresent(files, ruleId);
  const lines: readonly CheckedLine[] = severity
    ? [...linesOf(runs, onDisk), ...legacy.map(legacyLine)]
    : [];
  const kind = severity === "error" ? "error" : "warning";
  const findings = lines.filter((l) => l.status === "finding");
  // Recorded whether or not printed, so `--json` counts what the log shows.
  findings.forEach((l) => {
    recordFinding({
      rule: ruleId,
      kind,
      message: `[${ruleId}] ${l.text}`,
      harnesses: l.harnesses,
    });
  });
  if (!opts.silent && (opts.update || lines.length > 0)) {
    printReport(lines, recorded, `${markFor(kind)} [${ruleId}]`);
  }
  const notes = severity ? summaryNotes(runs, opts, legacy) : [];
  annotateAll(opts, findings, notes);
  return {
    issues: findings.length + refusals,
    errors: (severity === "error" ? findings.length : 0) + refusals,
    notes,
  };
}

/** What `init` did about the baseline, for its summary. */
export type InitBaseline =
  | { readonly kind: "under-limits" }
  | { readonly kind: "kept"; readonly file: string }
  | { readonly kind: "legacy"; readonly file: string; readonly command: string }
  | {
      readonly kind: "recorded";
      readonly file: string;
      readonly over: readonly string[];
    };

/** "skill-listing is 7,530 chars, over the limit of 6,000", per over part. */
function overParts(
  measured: readonly MeasuredBundle[],
  limits: ContextCreepLimits,
): readonly string[] {
  const g = (x: number): string => x.toLocaleString("en-US");
  return measured.flatMap((m) => {
    const check = limitCheck(m, limits);
    const where = m[0] === "." ? "" : `${m[0]}: `;
    return (check?.over ?? []).map(
      (p) =>
        `${where}${p.part} is ${g(p.size)} ${check?.unit ?? ""}, over the limit of ${g(p.limit)}`,
    );
  });
}

/** The entries a fresh run over one harness's bundles would write that the store lacks. */
function missingEntries(
  ruleId: string,
  { harness, measured }: HarnessBundles,
  { limits, onDisk }: MissingFrom,
): BaselineEntries {
  const owner = { ruleId, harness };
  const existing = entriesOf(onDisk, owner) ?? {};
  const fresh = entriesFor(
    { kind: "absent" },
    contextCreepRun(owner, measured, limits),
  );
  return Object.fromEntries(
    Object.entries(fresh).filter(([s]) => !Object.hasOwn(existing, s)),
  );
}

interface MissingFrom {
  readonly limits: ContextCreepLimits;
  readonly onDisk: StoreOnDisk;
}

/** One harness's bundles, and the entries `init` adds for it. */
interface Added {
  readonly counted: HarnessBundles;
  readonly entries: BaselineEntries;
}

/** What `init` adds: each harness with an entry the store lacks. */
const addedEntries = (
  ruleId: string,
  measured: readonly HarnessBundles[],
  from: MissingFrom,
): readonly Added[] =>
  measured
    .map((counted) => ({
      counted,
      entries: missingEntries(ruleId, counted, from),
    }))
    .filter((a) => Object.keys(a.entries).length > 0);

/** `init`'s summary for the bundles it just added: each over-limit part of those only. */
const overAdded = (
  { counted, entries }: Added,
  limits: ContextCreepLimits,
): readonly string[] =>
  overParts(
    counted.measured.filter((m) => Object.hasOwn(entries, m[0])),
    limits,
  );

/** Why `init` records nothing whatever was measured: a refused store, or an old file. */
function heldBack(
  files: BaselineFiles,
  ruleId: string,
): InitBaseline | undefined {
  if (refusalOf(readBaselineStore(files)) !== undefined)
    return { kind: "kept", file: BASELINE_FILE };
  const legacy = legacyFilesPresent(files, ruleId).at(0);
  return legacy === undefined
    ? undefined
    : { kind: "legacy", file: legacy, command: UPDATE_BASELINE_COMMAND };
}

/** The store with one harness's missing entries added to those it has. */
const withAdded =
  (ruleId: string) =>
  (store: StoreOnDisk, { counted, entries }: Added): StoreOnDisk => {
    const owner = { ruleId, harness: counted.harness };
    return onDiskAs(
      withEntries(store, owner, {
        ...(entriesOf(store, owner) ?? {}),
        ...entries,
      }),
    );
  };

/**
 * `init`'s step: record every bundle over a limit that has no entry yet under
 * each harness, so the gate starts from today's size. An existing entry is never
 * overwritten (a rerun adds only what is missing), and nothing is measured over
 * an old file — that is what migrating is for, and re-measuring would accept
 * unseen growth.
 */
export function recordIfMissing(
  files: BaselineFiles,
  ruleId: string,
  measured: readonly HarnessBundles[],
  limits: ContextCreepLimits,
): InitBaseline {
  const held = heldBack(files, ruleId);
  if (held !== undefined) return held;
  const onDisk = readBaselineStore(files);
  const added = addedEntries(ruleId, measured, { limits, onDisk });
  if (added.length === 0)
    return hasEntries(onDisk, ruleId)
      ? { kind: "kept", file: BASELINE_FILE }
      : { kind: "under-limits" };
  writeBaselineStore(files, storeOf(added.reduce(withAdded(ruleId), onDisk)));
  return {
    kind: "recorded",
    file: BASELINE_FILE,
    over: added.flatMap((a) =>
      overAdded(a, limits).map((t) => named(measured, a.counted, t)),
    ),
  };
}

/** Where the size stands against the store, in a few words, for `compile`. */
function compileStatus(line: StoreLine | undefined): string {
  if (line?.status === "ok") return "held at the baseline";
  if (line?.status === "finding")
    return "grew past the baseline (`testbud lint` fails)";
  return "not a finding (`testbud lint` says why)";
}

/**
 * The line `compile` prints per harness after writing instruction files: the
 * size now, against each limit, and against the baseline when over one.
 * Report-only — `lint` stays the single gate. None when there is nothing to
 * weigh.
 */
export function compileWeightLines(
  files: BaselineFiles,
  ruleId: string,
  measured: readonly HarnessBundles[],
  limits: ContextCreepLimits,
): readonly string[] {
  return measured.flatMap((counted) =>
    counted.measured
      .flatMap((m) => weightLine(files, { ruleId, counted, m }, limits))
      .map((line) => named(measured, counted, line)),
  );
}

/** One bundle, counted by one harness, for one rule. */
interface Weighed {
  readonly ruleId: string;
  readonly counted: HarnessBundles;
  readonly m: MeasuredBundle;
}

/** "always-loaded context: 7,578 chars (instructions 48/40,000 · …)". */
function weightHead(check: LimitCheck, total: number): string {
  const g = (x: number): string => x.toLocaleString("en-US");
  const parts = check.parts
    .map((p) => `${p.part} ${g(p.size)}/${g(p.limit)}`)
    .join(" · ");
  return `always-loaded context: ${g(total)} ${check.unit} (${parts})`;
}

/** One bundle's size under one harness, against each limit and the baseline. */
function weightLine(
  files: BaselineFiles,
  { ruleId, counted: { harness }, m }: Weighed,
  limits: ContextCreepLimits,
): readonly string[] {
  const check = limitCheck(m, limits);
  if (check === undefined || m[1] === null) return [];
  const head = weightHead(check, m[2].total);
  if (check.over.length === 0) return [`${head} (under every limit)`];
  const line = applyBaseline(
    contextCreepRun({ ruleId, harness }, [m], limits),
    readBaselineStore(files),
  ).find((l) => l.subject === m[0]);
  return [`${head} (over a limit; ${compileStatus(line)})`];
}
