/**
 * The BASELINE STORE: one committed file, `.testbud/baseline.json`, holding the
 * size each rule last ACCEPTED for each thing it measures. A rule stays
 * stateless — it measures, compares against a fixed limit and reports what is
 * over — and this module, applied AFTER the rule has produced its findings,
 * decides which of those findings the repository already accepted. The shape
 * of ESLint's bulk suppressions ("suppressions are applied after cache
 * retrieval"), betterer's results file and the `--update-baseline` flag of
 * several static analysers: the rule never reads the store, the store never
 * knows how a rule measures.
 *
 * WHY ONE FILE FOR EVERY RULE. A second rule that ratchets (a file length, a
 * per-file count) needs the same four things: a number per subject, a
 * direction, a measurement version and a reviewed diff when the number moves.
 * Keyed by rule id and then by subject, every such rule shares the reader, the
 * writer, the schema and the messages, and a re-record of one rule never
 * touches another's entries.
 *
 * ONE NUMBER PER HARNESS. Harnesses count the same folder differently (other
 * files, another unit), so a subject holds one entry per harness that reads it,
 * under that harness's name. A run is one harness's, and touches only its own
 * entries. Version 1 held one unnamed entry per subject; its harness is every
 * one that counts in the entry's unit ({@link UnitHarnesses}).
 *
 * WHAT AN ENTRY SAYS. `value` in `unit`, recorded by `measure` (bumped when a
 * release changes what counts, so a testbud change reads as "re-record", not
 * as growth the author made), and `direction`: `shrink-only` is the one
 * direction today — the number may hold or fall, never rise. `parts` is an
 * optional breakdown that sums to `value`, so a message can say which part
 * moved; each part may name its files for the same reason.
 *
 * THE VERDICT, per finding that carries a measurement:
 *
 *   - no entry for the rule at all → a NOTE naming the command: a repository
 *     over a limit starts green and is told how to accept its current size;
 *   - entries for the rule, none for this subject under this harness → a
 *     finding: weight that appeared after the baseline was recorded, or that
 *     only a harness added later counts, is weight nobody signed off on;
 *   - another unit or measure → a finding asking to re-record;
 *   - at the stored value → held; below it → a finding asking to record the
 *     lower number, because a baseline above the tree is headroom that can be
 *     regrown unseen (the stale-entry rule of PHPStan, Psalm, ESLint's unpruned
 *     suppressions and `betterer ci`);
 *     above it → a finding, with what moved.
 *
 * And per stored entry whose subject produced no such finding: a NOTE that the
 * entry can go (`--update-baseline` drops it), because the subject is now
 * under its limit or is no longer measured.
 *
 * Pure: parsing, comparison, recording and formatting. Reading and writing the
 * file is the caller's.
 */
import * as Result from "effect/Result";
import { z } from "zod";

/** Where the store lives, relative to the directory `.testbudrc.json` is read from. */
export const BASELINE_FILE = ".testbud/baseline.json";

/** The command that writes the store — named once, quoted by every message. */
export const UPDATE_BASELINE_COMMAND = "testbud lint --update-baseline";

/** The on-disk shape this release reads and writes. */
export const BASELINE_STORE_VERSION = 2;

const size = z.number().int().nonnegative();

const sumOf = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);

const partSchema = z
  .object({
    value: size,
    files: z.record(z.string(), size).optional(),
  })
  .strict()
  .refine(
    (p) => p.files === undefined || sumOf(Object.values(p.files)) === p.value,
    {
      message:
        "`value` is not the sum of `files`. It was edited by hand; re-record it",
    },
  );

const entrySchema = z
  .object({
    direction: z.literal("shrink-only"),
    unit: z.string().min(1),
    measure: z.number().int().nonnegative(),
    value: size,
    parts: z.record(z.string(), partSchema).optional(),
  })
  .strict()
  .refine(
    (e) =>
      e.parts === undefined ||
      sumOf(Object.values(e.parts).map((p) => p.value)) === e.value,
    {
      message:
        "`value` is not the sum of `parts`. It was edited by hand; re-record it",
    },
  );

const storeSchema = z
  .object({
    version: z.literal(BASELINE_STORE_VERSION),
    /** Rule id → subject → harness → entry. */
    rules: z.record(
      z.string(),
      z.record(z.string(), z.record(z.string(), entrySchema)),
    ),
  })
  .strict();

/** The shape before a number named its harness: rule id → subject → entry. */
const unnamedSchema = z
  .object({
    version: z.literal(1),
    rules: z.record(z.string(), z.record(z.string(), entrySchema)),
  })
  .strict();

const anyStoreSchema = z.discriminatedUnion("version", [
  storeSchema,
  unnamedSchema,
]);

/** One accepted size. */
export type BaselineEntry = Readonly<z.infer<typeof entrySchema>>;
/** One harness's entries for one rule, by subject. */
export type BaselineEntries = Readonly<Record<string, BaselineEntry>>;
/** The whole committed file. */
export type BaselineStore = z.infer<typeof storeSchema>;

/** The harnesses that count in `unit`: whose an entry with no name on it is. */
export type UnitHarnesses = (unit: string) => readonly string[];

/** The file, read once at the boundary: absent, parsed, or refused. */
export type StoreOnDisk =
  | { readonly kind: "absent" }
  | {
      readonly kind: "read";
      /** The store, or the message saying why it was refused. */
      readonly result: Result.Result<Readonly<BaselineStore>, string>;
    };

/** JSON text as a value, or a failure — never throws. */
// eslint-disable-next-line functional/prefer-immutable-types -- effect/Result is a library class instance; its shape is not ours to freeze.
export function readJson(text: string): Result.Result<unknown, void> {
  try {
    const value: unknown = JSON.parse(text);
    return Result.succeed(value);
  } catch {
    return Result.failVoid;
  }
}

type AnyStore = Readonly<z.infer<typeof anyStoreSchema>>;

/** `store` with every entry under its harness; an unnamed one is every counter of its unit's. */
function named(
  store: AnyStore,
  harnessesOf: UnitHarnesses,
): Readonly<BaselineStore> {
  if (store.version === BASELINE_STORE_VERSION) return store;
  const owned = (entry: BaselineEntry) =>
    Object.fromEntries(harnessesOf(entry.unit).map((h) => [h, entry]));
  return {
    version: BASELINE_STORE_VERSION,
    rules: Object.fromEntries(
      Object.entries(store.rules).map(([id, subjects]) => [
        id,
        Object.fromEntries(
          Object.entries(subjects).map(([s, e]) => [s, owned(e)]),
        ),
      ]),
    ),
  };
}

/** The units of unnamed entries that no harness counts in: whose they are is unknown. */
const unownedUnits = (
  store: AnyStore,
  harnessesOf: UnitHarnesses,
): readonly string[] =>
  store.version === BASELINE_STORE_VERSION
    ? []
    : Object.values(store.rules)
        .flatMap((subjects) => Object.values(subjects).map((e) => e.unit))
        .filter((unit) => harnessesOf(unit).length === 0);

/** Every entry named, or the message for an entry whose harness is unknown. */
function namedOrRefused(
  store: AnyStore,
  harnessesOf: UnitHarnesses,
  // eslint-disable-next-line functional/prefer-immutable-types -- effect/Result is a library class instance; its shape is not ours to freeze.
): Result.Result<Readonly<BaselineStore>, string> {
  const unowned = unownedUnits(store, harnessesOf);
  return unowned.length > 0
    ? Result.fail(`no harness counts in ${[...new Set(unowned)].join(", ")}`)
    : Result.succeed(named(store, harnessesOf));
}

/** Parse the file's text into the store, or the message for why not; never throws. */
export function parseBaselineStore(
  text: string,
  harnessesOf: UnitHarnesses,
  // eslint-disable-next-line functional/prefer-immutable-types -- effect/Result is a library class instance; its shape is not ours to freeze.
): Result.Result<Readonly<BaselineStore>, string> {
  const json = readJson(text);
  if (Result.isFailure(json)) return Result.fail("not valid JSON");
  const parsed = anyStoreSchema.safeParse(json.success);
  return parsed.success
    ? namedOrRefused(parsed.data, harnessesOf)
    : Result.fail(
        parsed.error.issues
          .map((i) => `${i.path.join(".") || "(top level)"}: ${i.message}`)
          .join("; "),
      );
}

/** Why the file was refused, or `undefined` when it is absent or accepted. */
export const refusalOf = (onDisk: StoreOnDisk): string | undefined =>
  onDisk.kind === "read" && Result.isFailure(onDisk.result)
    ? onDisk.result.failure
    : undefined;

/** The parsed store when the file was read and accepted, else `undefined`. */
export const storeOf = (
  onDisk: StoreOnDisk,
): Readonly<BaselineStore> | undefined =>
  onDisk.kind === "read" ? Result.getOrUndefined(onDisk.result) : undefined;

/** Stable text: two-space indent, trailing newline, no timestamp. */
export function serializeBaselineStore(store: Readonly<BaselineStore>): string {
  return `${JSON.stringify(store, null, 2)}\n`;
}

/**
 * One part of a measurement. `value: null` = this run could not measure it
 * (the adapter does not model it, or a selection names nothing readable): NOT
 * zero, so the stored value is carried instead of being read as a cut.
 */
export interface MeasuredPart {
  readonly value: number | null;
  readonly files?: Readonly<Record<string, number>>;
}

/** What a rule measured for one subject, in the shape the store records. */
export interface Measurement {
  readonly unit: string;
  readonly measure: number;
  /** Absent: the measurement is a single number, `value`. */
  readonly parts?: Readonly<Record<string, MeasuredPart>>;
  /** The whole number; with parts, the sum of the parts this run measured. */
  readonly value: number;
}

/** One finding a rule produced. Only one that carries a measurement can be accepted. */
export interface RuleFinding {
  readonly subject: string;
  readonly text: string;
  readonly measurement?: Measurement;
}

/** One rule as one harness counts it: the only entries a run may read or write. */
export interface EntriesOwner {
  readonly ruleId: string;
  /** The harness's name. */
  readonly harness: string;
}

/** Everything one rule reports, for one harness, for the store to act on. */
export interface RuleRun extends EntriesOwner {
  readonly findings: readonly RuleFinding[];
  /** Every subject the rule measured this run, over its limit or not. */
  readonly measured: readonly string[];
  /**
   * Subjects the run looked for and found nothing to measure — the file is
   * gone. With {@link measured}, these are the only subjects a run may drop:
   * an entry the run never looked at (another bundle, outside a scoped run)
   * is kept byte-identical and is not mentioned.
   */
  readonly gone?: readonly string[];
  /**
   * Per measured subject, the parts this run could not measure (unresolved,
   * not supported, not modelled). A run proves a subject under its limits only
   * if it measured EVERY part the subject's entry recorded: while a recorded
   * part is unmeasurable, the entry is kept and that part's recorded value is
   * carried forward — never dropped or shrunk because of it.
   */
  readonly unmeasured?: Readonly<Record<string, readonly string[]>>;
  /** What a reader does about growth — the rule's own cure, printed once per growth. */
  readonly remedy?: string;
}

/** One line of lint output. `finding` counts toward the exit code; `note` never does. */
export interface StoreLine {
  readonly subject: string;
  readonly status: "finding" | "ok" | "note";
  readonly text: string;
}

type Subjects = Readonly<
  Record<string, Readonly<Record<string, BaselineEntry>>>
>;

/** One rule's subjects, each with every harness's entry; none when nothing is recorded. */
const subjectsOf = (store: StoreOnDisk, ruleId: string): Subjects => {
  const rules = storeOf(store)?.rules ?? {};
  return Object.hasOwn(rules, ruleId) ? rules[ruleId] : {};
};

/** One harness's entry of a subject, as a list of none or one. */
const entryUnder = (
  harness: string,
  [subject, entries]: readonly [
    string,
    Readonly<Record<string, BaselineEntry>>,
  ],
): readonly (readonly [string, BaselineEntry])[] =>
  Object.hasOwn(entries, harness) ? [[subject, entries[harness]]] : [];

/**
 * The harness's entries for the rule: empty when only another harness has any,
 * `undefined` when the rule has none at all, so a harness added to a repository
 * with a baseline owes its number.
 */
export const entriesOf = (
  store: StoreOnDisk,
  { ruleId, harness }: EntriesOwner,
): BaselineEntries | undefined => {
  const subjects = Object.entries(subjectsOf(store, ruleId));
  return subjects.some(([, entries]) => Object.keys(entries).length > 0)
    ? Object.fromEntries(subjects.flatMap((s) => entryUnder(harness, s)))
    : undefined;
};

const entryAt = (
  entries: BaselineEntries | undefined,
  subject: string,
): BaselineEntry | undefined =>
  entries !== undefined && Object.hasOwn(entries, subject)
    ? entries[subject]
    : undefined;

/**
 * The measurement as it would be recorded: every part this run could not
 * measure takes its stored value (or is left out when there is none), and
 * zero parts are dropped.
 */
/** One recorded part, as the schema holds it. */
type StoredPart = NonNullable<BaselineEntry["parts"]>[string];

/** One measured part as recorded: carried when unmeasured, dropped when zero. */
function recordedPart(
  name: string,
  p: MeasuredPart,
  stored: BaselineEntry | undefined,
): readonly (readonly [string, StoredPart])[] {
  const carried = p.value === null ? stored?.parts?.[name] : undefined;
  if (carried !== undefined) return [[name, carried]];
  if (p.value === null || p.value === 0) return [];
  return [
    [
      name,
      p.files === undefined
        ? { value: p.value }
        : { value: p.value, files: { ...p.files } },
    ],
  ];
}

export function toEntry(
  m: Measurement,
  stored: BaselineEntry | undefined,
): BaselineEntry {
  const head = {
    direction: "shrink-only",
    unit: m.unit,
    measure: m.measure,
  } as const;
  if (m.parts === undefined) return { ...head, value: m.value };
  const parts = Object.entries(m.parts)
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([name, p]) => recordedPart(name, p, stored));
  return {
    ...head,
    value: sumOf(parts.map(([, p]) => p.value)),
    parts: Object.fromEntries(parts),
  };
}

const n = (x: number): string => x.toLocaleString("en-US");
const signed = (x: number): string => (x > 0 ? `+${n(x)}` : n(x));

/** Each part's stored and current value, where either side has one. */
function partMoves(current: BaselineEntry, stored: BaselineEntry): string {
  const names = [
    ...new Set([
      ...Object.keys(stored.parts ?? {}),
      ...Object.keys(current.parts ?? {}),
    ]),
  ].sort();
  return names
    .map((name) => {
      const from = stored.parts?.[name]?.value ?? 0;
      const to = current.parts?.[name]?.value ?? 0;
      return `${name} ${n(to)}${from === to ? "" : ` (${signed(to - from)})`}`;
    })
    .join(" · ");
}

/** Every file of every part, named with its part. */
const flatFiles = (e: BaselineEntry): Readonly<Record<string, number>> =>
  Object.fromEntries(
    Object.entries(e.parts ?? {}).flatMap(([name, p]) =>
      Object.entries(p.files ?? {}).map(
        ([file, s]) => [`${file} (${name})`, s] as const,
      ),
    ),
  );

/** Every file whose size moved, largest movement first. */
function fileMoves(current: BaselineEntry, stored: BaselineEntry): string {
  const before = flatFiles(stored);
  const after = flatFiles(current);
  const moves = [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .map((file) => ({
      file,
      from: before[file] ?? 0,
      to: after[file] ?? 0,
      had: Object.hasOwn(before, file),
      has: Object.hasOwn(after, file),
    }))
    .filter((c) => c.from !== c.to || c.had !== c.has)
    .sort(
      (a, b) =>
        Math.abs(b.to - b.from) - Math.abs(a.to - a.from) ||
        a.file.localeCompare(b.file),
    );
  return moves
    .map((c) => {
      if (!c.had) return `${c.file} +${n(c.to)} (new)`;
      if (!c.has) return `${c.file} -${n(c.from)} (gone)`;
      return `${c.file} ${signed(c.to - c.from)}`;
    })
    .join(", ");
}

/** A finding with the store's verdict appended. */
const withVerdict =
  (f: RuleFinding) =>
  (status: StoreLine["status"], text: string): StoreLine => ({
    subject: f.subject,
    status,
    text: `${f.text}\n  ${text}`,
  });

/** Why an entry cannot be compared: another unit or measurement, or nothing. */
function incomparable(
  stored: BaselineEntry,
  m: Measurement,
): string | undefined {
  if (stored.unit !== m.unit) {
    return `The baseline is in ${stored.unit}, this harness counts ${m.unit}. Re-record it with \`${UPDATE_BASELINE_COMMAND}\`.`;
  }
  if (stored.measure !== m.measure) {
    return `The baseline was recorded by measurement ${String(stored.measure)}, this testbud uses ${String(m.measure)}. What counts changed in testbud, not in your files. Re-record it with \`${UPDATE_BASELINE_COMMAND}\`.`;
  }
  return undefined;
}

/** "15 → 17 chars (+2)", and each part's size with its move. */
function movement(
  unit: string,
  current: BaselineEntry,
  stored: BaselineEntry,
): { readonly head: string; readonly parts: string } {
  const delta = current.value - stored.value;
  return {
    head: `${n(stored.value)} → ${n(current.value)} ${unit} (${signed(delta)})`,
    parts:
      current.parts === undefined ? "" : `\n  ${partMoves(current, stored)}`,
  };
}

/** Growth: by how much, which files and parts moved, and both ways out. */
function grewText(
  unit: string,
  current: BaselineEntry,
  stored: BaselineEntry,
  remedy: string | undefined,
): string {
  const { head, parts } = movement(unit, current, stored);
  const files = fileMoves(current, stored);
  const changed = files === "" ? "" : ` Changed: ${files}.`;
  const cure = remedy === undefined ? "" : ` If it is not:\n${remedy}`;
  return (
    `Grew ${head} over the recorded baseline.${changed}${parts}\n  ` +
    `If the growth is intended, record it with \`${UPDATE_BASELINE_COMMAND}\`; the diff of ${BASELINE_FILE} is the review.${cure}`
  );
}

/** The comparison of a measurement with its comparable stored entry. */
function compared(
  f: RuleFinding,
  m: Measurement,
  stored: BaselineEntry,
  remedy: string | undefined,
): StoreLine {
  const at = withVerdict(f);
  const current = toEntry(m, stored);
  if (current.value === stored.value) {
    return at(
      "ok",
      `Held at the recorded baseline (${n(stored.value)} ${m.unit}).`,
    );
  }
  if (current.value > stored.value) {
    return at("finding", grewText(m.unit, current, stored, remedy));
  }
  const { head, parts } = movement(m.unit, current, stored);
  return at(
    "finding",
    `The size went down: ${head}, below the recorded baseline, which still allows the old size. That headroom can be regrown without a finding. ` +
      `Record the new, lower number with \`${UPDATE_BASELINE_COMMAND}\`.${parts}`,
  );
}

/** The verdict for one finding that carries a measurement. */
function verdictFor(
  f: RuleFinding,
  m: Measurement,
  entries: BaselineEntries | undefined,
  { remedy, harness }: RuleRun,
): StoreLine {
  const at = withVerdict(f);
  if (entries === undefined) {
    return at(
      "note",
      `No baseline is recorded, so this is not a finding. To fail CI only if it grows, run \`${UPDATE_BASELINE_COMMAND}\` and commit ${BASELINE_FILE}.`,
    );
  }
  const stored = entryAt(entries, f.subject);
  if (stored === undefined) {
    return at(
      "finding",
      `${BASELINE_FILE} has no entry for this under ${harness}, so nobody accepted this size. Record it with \`${UPDATE_BASELINE_COMMAND}\` (the diff is the review), or get under the limit.`,
    );
  }
  const why = incomparable(stored, m);
  return why === undefined
    ? compared(f, m, stored, remedy)
    : at("finding", why);
}

/** The parts a subject's entry recorded that this run could not measure, sorted. */
export function unmeasuredRecorded(
  run: RuleRun,
  subject: string,
  entry: BaselineEntry | undefined,
): readonly string[] {
  const missing = new Set(
    run.unmeasured !== undefined && Object.hasOwn(run.unmeasured, subject)
      ? run.unmeasured[subject]
      : [],
  );
  return Object.keys(entry?.parts ?? {})
    .filter((part) => missing.has(part))
    .sort();
}

/** "output style not measured this run; recorded 20 chars kept", per such part. */
function unmeasuredLine(
  subject: string,
  entry: BaselineEntry,
  parts: readonly string[],
): StoreLine {
  const where = subject === "." ? "" : `${subject}: `;
  const said = parts
    .map(
      (p) =>
        `${p.replaceAll("-", " ")} not measured this run; recorded ${n(entry.parts?.[p]?.value ?? 0)} ${entry.unit} kept`,
    )
    .join("; ");
  return {
    subject,
    status: "note",
    text: `${where}${said}. ${BASELINE_FILE} keeps the entry until a run measures every part it recorded.`,
  };
}

/** A stored entry no finding asked for: the subject is under its limit, or gone. */
function staleLine(subject: string, measured: boolean): StoreLine {
  const where = subject === "." ? "" : `${subject}: `;
  return {
    subject,
    status: "note",
    text: measured
      ? `${where}under the limit, so ${BASELINE_FILE} no longer needs its entry; \`${UPDATE_BASELINE_COMMAND}\` drops it (and deletes the file once it is empty).`
      : `${where}nothing to measure any more, so its entry in ${BASELINE_FILE} is stale; \`${UPDATE_BASELINE_COMMAND}\` drops it.`,
  };
}

/** A finding the store does not touch. */
const asIs = (f: RuleFinding): StoreLine => ({
  subject: f.subject,
  status: "finding",
  text: f.text,
});

/** An unreadable store: one finding for it, and every finding stays a finding. */
const unreadable = (run: RuleRun, message: string): readonly StoreLine[] => [
  {
    subject: ".",
    status: "finding",
    text: `${BASELINE_FILE} cannot be read (${message}); re-record it with \`${UPDATE_BASELINE_COMMAND}\``,
  },
  ...run.findings.map(asIs),
];

/** Apply the store to one rule's run: the lines lint prints, in subject order. */
export function applyBaseline(
  run: RuleRun,
  store: StoreOnDisk,
): readonly StoreLine[] {
  const refusal = refusalOf(store);
  if (refusal !== undefined) return unreadable(run, refusal);
  const entries = entriesOf(store, run);
  const lines = run.findings.map((f) =>
    f.measurement === undefined
      ? asIs(f)
      : verdictFor(f, f.measurement, entries, run),
  );
  const asked = new Set(
    run.findings
      .filter((f) => f.measurement !== undefined)
      .map((f) => f.subject),
  );
  return [...lines, ...storeNotes(run, entries ?? {}, asked)];
}

/**
 * The notes for stored entries: a recorded part this run could not measure
 * (the entry is kept), else — when no finding asked for the subject — under
 * its limit or gone. Entries the run did not look at are silent.
 */
function storeNotes(
  run: RuleRun,
  entries: BaselineEntries,
  asked: ReadonlySet<string>,
): readonly StoreLine[] {
  const gone = new Set(run.gone ?? []);
  const measured = new Set(run.measured);
  return Object.entries(entries)
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([s, e]) => {
      const unmeasured = measured.has(s) ? unmeasuredRecorded(run, s, e) : [];
      if (unmeasured.length > 0) return [unmeasuredLine(s, e, unmeasured)];
      return !asked.has(s) && (measured.has(s) || gone.has(s))
        ? [staleLine(s, measured.has(s))]
        : [];
    });
}

/** Keys in one order, so the file is the same whoever wrote it first. */
const sorted = <T>(
  entries: readonly (readonly [string, T])[],
): Readonly<Record<string, T>> =>
  Object.fromEntries([...entries].sort(([a], [b]) => a.localeCompare(b)));

/** One subject's entries with `harness`'s replaced by `entry`, or dropped. */
function subjectWith(
  before: Readonly<Record<string, BaselineEntry>>,
  harness: string,
  entry: BaselineEntry | undefined,
): Readonly<Record<string, BaselineEntry>> {
  const others = Object.entries(before).filter(([h]) => h !== harness);
  return sorted(
    entry === undefined ? others : [...others, [harness, entry] as const],
  );
}

/** One rule's subjects with `harness`'s entries replaced; an empty subject goes. */
function subjectsWith(
  before: Subjects,
  harness: string,
  entries: BaselineEntries,
): Subjects {
  const subjects = [
    ...new Set([...Object.keys(before), ...Object.keys(entries)]),
  ];
  return sorted(
    subjects
      .map(
        (s) =>
          [
            s,
            subjectWith(
              Object.hasOwn(before, s) ? before[s] : {},
              harness,
              entryAt(entries, s),
            ),
          ] as const,
      )
      .filter(([, e]) => Object.keys(e).length > 0),
  );
}

/**
 * The store with one harness's entries for one rule replaced by `entries`:
 * every other rule's and every other harness's are kept. `undefined` when
 * nothing is left to store, so the caller deletes the file rather than
 * committing an empty one.
 */
export function withEntries(
  previous: StoreOnDisk,
  { ruleId, harness }: EntriesOwner,
  entries: BaselineEntries,
): Readonly<BaselineStore> | undefined {
  const before = storeOf(previous)?.rules ?? {};
  const mine = subjectsWith(subjectsOf(previous, ruleId), harness, entries);
  const others = Object.entries(before).filter(([id]) => id !== ruleId);
  const rules = sorted<Subjects>(
    Object.keys(mine).length === 0
      ? others
      : [...others, [ruleId, mine] as const],
  );
  return Object.keys(rules).length === 0
    ? undefined
    : { version: BASELINE_STORE_VERSION, rules };
}

/**
 * The harness's entries for the rule after recording one run: every subject the run measured
 * or found gone becomes exactly its finding's measurement (or nothing, when it
 * is under its limit or gone), with any part this run could not measure
 * carried over. Every subject the run did not look at keeps its entry as is,
 * so a scoped run never deletes another bundle's baseline — and so does one
 * whose entry recorded a part this run could not measure, since no finding
 * there proves nothing about that part.
 */
export function entriesFor(
  previous: StoreOnDisk,
  run: RuleRun,
): BaselineEntries {
  const old = entriesOf(previous, run);
  const looked = new Set([...run.measured, ...(run.gone ?? [])]);
  const asked = new Set(
    run.findings.flatMap((f) =>
      f.measurement === undefined ? [] : [f.subject],
    ),
  );
  const kept = Object.entries(old ?? {}).filter(
    ([s, e]) =>
      !looked.has(s) ||
      (!asked.has(s) && unmeasuredRecorded(run, s, e).length > 0),
  );
  const fresh = run.findings.flatMap((f) =>
    f.measurement === undefined
      ? []
      : [[f.subject, toEntry(f.measurement, entryAt(old, f.subject))] as const],
  );
  return Object.fromEntries([...kept, ...fresh]);
}

/** The store after recording one rule's run ({@link withEntries} of {@link entriesFor}). */
export const recordRun = (
  previous: StoreOnDisk,
  run: RuleRun,
): Readonly<BaselineStore> | undefined =>
  withEntries(previous, run, entriesFor(previous, run));

/** Whether the store holds entries for a rule, whichever harness's — `init` never overwrites them. */
export const hasEntries = (store: StoreOnDisk, ruleId: string): boolean =>
  Object.values(subjectsOf(store, ruleId)).some(
    (entries) => Object.keys(entries).length > 0,
  );
