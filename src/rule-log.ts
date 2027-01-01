/**
 * What the rules said, as entries of the run's log: a heading per rule, a line
 * and an annotation per item. Pure, and the same for every rule; a rule that
 * needs other words says so as data (`printed`, `src/core/rule.ts`).
 */
import { groupBy, isDeepEqual, partition, splitAt, truncate } from "remeda";

import { atPlace, findingText } from "./core/finding.js";
import type { GradedItem, PlacedFinding } from "./core/grade-answer.js";
import { nonEmpty, type NonEmpty } from "./core/harness-evidence.js";
import type { RuleSpec } from "./core/rule.js";
import type { RuleRun } from "./core/rule-run.js";
import {
  kindOfSeverity,
  plain,
  type Counted,
  type FindingEntry,
  type LogEntry,
  type NoteEntry,
  type OnGitHub,
} from "./lint-findings.js";

/**
 * `words`, naming the plugin they are about when a run scores several: for what
 * names no file.
 */
export type Label = (words: string) => string;

/** A rule of the set, with its id's type kept. */
type RuleOf<Id extends string> = RuleSpec & { readonly id: Id };

/** One kind of item. */
type Item<K extends GradedItem["kind"]> = Extract<
  GradedItem,
  { readonly kind: K }
>;

/** `path:line: subject: message`, and the other files that explain it. */
function findingLine(f: PlacedFinding, words = findingText(f)): string {
  const related = (f.related ?? []).map((r) => r.path).join(", ");
  const line = atPlace(f, words);
  return related === "" ? line : `${line} (see also ${related})`;
}

/** The same line in the log, its words no longer than the rule asks. */
const shownLine = ({ printed }: RuleSpec, f: PlacedFinding): string =>
  findingLine(
    f,
    truncate(findingText(f), printed?.longest ?? Infinity, { omission: "…" }),
  );

/** Where GitHub shows a finding: at its file, unless the rule says at none. */
function placeOf(
  rule: RuleSpec,
  { path, line }: PlacedFinding,
): Pick<OnGitHub, "file" | "line"> {
  if (rule.printed?.annotated === "no-file") return {};
  return { file: path, ...(line === undefined ? {} : { line }) };
}

/** What GitHub shows of it, unless the rule asks for nothing there, or for one line for all. */
const shownThere = <T extends OnGitHub>(
  { printed }: RuleSpec,
  github: T,
): { readonly github?: T } =>
  printed?.annotated === undefined || printed.annotated === "no-file"
    ? { github }
    : {};

/** The entries of one rule, and after the first finding the one annotation for them all. */
function withOneForAll<Id extends string>(
  { printed }: RuleSpec,
  entries: readonly LogEntry<Id>[],
): readonly LogEntry<Id>[] {
  if (typeof printed?.annotated !== "object") return entries;
  const counted = entries.map(countedIn);
  const findings = nonEmpty(counted.flat());
  if (findings === undefined) return entries;
  const first = counted.findIndex((found) => found.length > 0) + 1;
  const { together: what } = printed.annotated;
  return [
    ...entries.slice(0, first),
    { kind: "together", findings, what },
    ...entries.slice(first),
  ];
}

/** The findings of an entry that count. */
const countedIn = <Id extends string>(
  e: LogEntry<Id>,
): readonly Counted<Id>[] => {
  if (e.kind === "more") return e.left.flatMap(countedIn);
  return e.kind === "finding" ? [e.finding] : [];
};

/** A finding as every output has it. */
const counted = <Id extends string>(
  rule: RuleOf<Id>,
  said: Pick<Counted, "kind" | "message" | "harnesses">,
): Counted<Id> => ({
  ...said,
  rule: rule.id,
  message: `[${rule.id}] ${said.message}`,
  count: 1,
});

/** What GitHub shows of a finding; the plugin is named where no file is. */
const noticeOf = (rule: RuleSpec, words: string, label: Label): string =>
  rule.printed?.annotated === "no-file" ? label(words) : words;

/** A finding in a file. */
function findingEntry<Id extends string>(
  rule: RuleOf<Id>,
  { found, sev }: Item<"finding">,
  label: Label,
): FindingEntry<Id> {
  const { harnesses } = found;
  const kind = kindOfSeverity(sev);
  const tag = `[${rule.id}] `;
  return {
    kind: "finding",
    finding: counted(rule, { kind, message: findingLine(found), harnesses }),
    shown: `${tag}${shownLine(rule, found)}`,
    ...shownThere(rule, {
      message: noticeOf(rule, `${tag}${findingText(found)}`, label),
      ...placeOf(rule, found),
    }),
  };
}

/** A finding about the repository. */
function repositoryEntry<Id extends string>(
  rule: RuleOf<Id>,
  { message, harnesses, sev }: Item<"repository">,
  label: Label,
): FindingEntry<Id> {
  const held = harnesses === undefined ? {} : { harnesses };
  const said = { kind: kindOfSeverity(sev), message: label(message), ...held };
  return {
    kind: "finding",
    finding: counted(rule, said),
    ...shownThere(rule, { message: label(`[${rule.id}] ${message}`) }),
  };
}

/**
 * A finding that is printed and counted by nobody. One the rule makes a note of
 * only at `warn` is still its finding there: it names the rule, and GitHub
 * shows it as a warning.
 */
function noteEntry(rule: RuleSpec, { found }: Item<"note">): NoteEntry {
  const [tag, level] =
    rule.atWarn === "note"
      ? ([`[${rule.id}] `, "warning"] as const)
      : (["", "notice"] as const);
  const message = `${tag}${findingText(found)}`;
  return {
    kind: "note",
    message: `${tag}${shownLine(rule, found)}`,
    ...shownThere(rule, { level, message, ...placeOf(rule, found) }),
  };
}

/** What could not be looked at. */
const uncheckedEntry = <Id extends string>(
  { id }: RuleOf<Id>,
  item: Item<"not-checked">,
): LogEntry<Id> => ({
  kind: "unchecked",
  finding: {
    kind: "unchecked",
    rule: id,
    message: `[${id}] ${atPlace(item, item.message)}`,
    file: item.path,
    count: 1,
  },
});

/** One item as an entry of the log. */
function entryOf<Id extends string>(
  rule: RuleOf<Id>,
  item: GradedItem,
  label: Label,
): LogEntry<Id> {
  switch (item.kind) {
    case "finding":
      return findingEntry(rule, item, label);
    case "note":
      return noteEntry(rule, item);
    case "repository":
      return repositoryEntry(rule, item, label);
    case "not-checked":
      return uncheckedEntry(rule, item);
    case "reminder":
      return { kind: "reminder", message: item.message };
    case "n/a":
    case "holds":
    case "info":
    case "plain":
      return plain(`${MARKS[item.kind]}${item.message}`);
  }
}

/** What stands before a remark. */
const MARKS = {
  "n/a": "  – ",
  holds: "  ✓ ",
  info: "  ℹ ",
  plain: "  ",
} as const;

/** One thing said, and the rule that says it. */
interface SaidBy<Id extends string> {
  readonly rule: RuleOf<Id>;
  readonly item: GradedItem;
}

const isFinding = ({ item }: SaidBy<string>): boolean =>
  item.kind === "finding" || item.kind === "note";

/** Words of the log: no exit code and no total sees them. */
const isWords = ({ item }: SaidBy<string>): boolean =>
  Object.hasOwn(MARKS, item.kind);

/** One heading's items; the words several rules share, where the last one says them. */
const saidOnce = <Id extends string>(
  said: readonly SaidBy<Id>[],
): readonly SaidBy<Id>[] =>
  said.filter(
    (one, i) =>
      !isWords(one) ||
      !said.slice(i + 1).some(({ item }) => isDeepEqual(item, one.item)),
  );

/** What a rule found, as the log has it: both may be left out of a long list. */
const foundIn = <Id extends string>(
  entries: readonly LogEntry<Id>[],
): readonly (FindingEntry<Id> | NoteEntry)[] =>
  entries.flatMap((e) =>
    e.kind === "finding" || e.kind === "note" ? [e] : [],
  );

/** The findings past the cap as one line that holds them all. */
function theRest<Id extends string>(
  entries: readonly LogEntry<Id>[],
): readonly LogEntry<Id>[] {
  const left = nonEmpty(foundIn(entries));
  return left === undefined ? [] : [{ kind: "more", left }];
}

/** What one rule says under a heading, its findings no more than it asks to show. */
function entriesOf<Id extends string>(
  said: readonly SaidBy<Id>[],
  label: Label,
): readonly LogEntry<Id>[] {
  const atMost = said[0]?.rule.printed?.atMost ?? Infinity;
  const last = said.filter(isFinding).slice(0, atMost).at(-1);
  const end = last === undefined ? 0 : said.indexOf(last) + 1;
  const [shown, after] = splitAt([...said], end);
  const [hidden, words] = partition(after, isFinding);
  const printed = (some: readonly SaidBy<Id>[]) =>
    some.map(({ rule, item }) => entryOf(rule, item, label));
  return [...printed(shown), ...theRest(printed(hidden)), ...printed(words)];
}

const headingOf = (rule: RuleSpec): string => rule.printed?.heading ?? rule.id;

/** What the rules under one heading said; no heading over reminders alone. */
function section<Id extends string>(
  runs: NonEmpty<RuleRun<RuleOf<Id>>>,
  label: Label,
): readonly LogEntry<Id>[] {
  const said = saidOnce(
    runs.flatMap(({ rule, said: items }) =>
      items.map((item) => ({ rule, item })),
    ),
  );
  const entries = runs.flatMap(({ rule }) =>
    withOneForAll(
      rule,
      entriesOf(
        said.filter((one) => one.rule.id === rule.id),
        label,
      ),
    ),
  );
  return entries.every((e) => e.kind === "reminder")
    ? entries
    : [plain(`\n${headingOf(runs[0].rule)}:\n`), ...entries];
}

/** What the rules said, each heading once, in the order of the set. */
export const rulesLog = <Id extends string>(
  runs: readonly RuleRun<RuleOf<Id>>[],
  label: Label = (words) => words,
): readonly LogEntry<Id>[] =>
  Object.values(groupBy(runs, ({ rule }) => headingOf(rule))).flatMap((same) =>
    section(same, label),
  );
