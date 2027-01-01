/**
 * What the rules said, as entries of the run's log: a heading per rule, a line
 * and an annotation per item. Pure, and the same for every rule; a rule that
 * needs other words says so as data (`printed`, `src/core/rule.ts`).
 */
import {
  groupBy,
  isDeepEqual,
  isNonNullish,
  partition,
  splitAt,
  truncate,
} from "remeda";

import { atPlace, findingText } from "./core/finding.js";
import type { GradedItem, PlacedFinding } from "./core/grade-answer.js";
import type { NonEmpty } from "./core/harness-evidence.js";
import type { RuleSpec } from "./core/rule.js";
import type { RuleRun } from "./core/rule-run.js";
import {
  findingTotals,
  findingsIn,
  kindOfSeverity,
  plain,
  type Annotation,
  type LogEntry,
  type PrintedFinding,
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
): Pick<Annotation, "file" | "line"> {
  if (rule.printed?.annotated === "no-file") return {};
  return { file: path, ...(line === undefined ? {} : { line }) };
}

/** What GitHub shows of it, unless the rule asks for nothing there, or for one line for all. */
const annotated = (
  { printed }: RuleSpec,
  ...annotations: readonly Annotation[]
): readonly Annotation[] =>
  printed?.annotated === undefined || printed.annotated === "no-file"
    ? annotations
    : [];

/** The entries of one rule, the first finding with the one annotation for them all. */
function withOneForAll<Id extends string>(
  { printed }: RuleSpec,
  entries: readonly LogEntry<Id>[],
): readonly LogEntry<Id>[] {
  if (typeof printed?.annotated !== "object") return entries;
  const { together } = printed.annotated;
  const { findings, errors } = findingTotals(findingsIn(entries));
  const first = entries.findIndex((e) => findingsIn([e]).length > 0);
  const level = errors > 0 ? "error" : "warning";
  const message = `${String(findings)} ${together}`;
  return entries.map((e, i) =>
    i === first ? { ...e, annotations: [{ level, message }] } : e,
  );
}

/** An entry that counts, or that could not be checked. */
const entry = <Id extends string>(
  rule: RuleOf<Id>,
  said: Omit<PrintedFinding<Id>, "rule" | "count">,
  annotations: readonly Annotation[],
): Extract<LogEntry<Id>, { kind: "finding" }> => ({
  kind: "finding",
  finding: {
    ...said,
    rule: rule.id,
    message: `[${rule.id}] ${said.message}`,
    count: 1,
  },
  annotations,
});

/** What GitHub shows of a finding; the plugin is named where no file is. */
const noticeOf = (rule: RuleSpec, words: string, label: Label): string =>
  rule.printed?.annotated === "no-file" ? label(words) : words;

/** A finding in a file. */
function findingEntry<Id extends string>(
  rule: RuleOf<Id>,
  { found, sev }: Item<"finding">,
  label: Label,
): LogEntry<Id> {
  const level = kindOfSeverity(sev);
  const { harnesses } = found;
  const tag = `[${rule.id}] `;
  return {
    ...entry(
      rule,
      { kind: level, message: findingLine(found), harnesses },
      annotated(rule, {
        level,
        message: noticeOf(rule, `${tag}${findingText(found)}`, label),
        ...placeOf(rule, found),
      }),
    ),
    shown: `${tag}${shownLine(rule, found)}`,
  };
}

/** A finding about the repository. */
function repositoryEntry<Id extends string>(
  rule: RuleOf<Id>,
  { message, harnesses, sev }: Item<"repository">,
  label: Label,
): LogEntry<Id> {
  const level = kindOfSeverity(sev);
  const held = harnesses === undefined ? {} : { harnesses };
  return entry(
    rule,
    { kind: level, message: label(message), ...held },
    annotated(rule, { level, message: label(`[${rule.id}] ${message}`) }),
  );
}

/**
 * A finding that is printed and counted by nobody. One the rule makes a note of
 * only at `warn` is still its finding there: it names the rule, and GitHub
 * shows it as a warning.
 */
function noteEntry(rule: RuleSpec, { found }: Item<"note">): LogEntry<never> {
  const [tag, level] =
    rule.atWarn === "note"
      ? ([`[${rule.id}] `, "warning"] as const)
      : (["", "notice"] as const);
  const message = `${tag}${findingText(found)}`;
  return {
    ...plain(`  ℹ ${tag}${shownLine(rule, found)}`),
    annotations: annotated(rule, { level, message, ...placeOf(rule, found) }),
  };
}

/** What is to be run, for the end of the run. */
const reminderEntry = (message: string): LogEntry<never> => ({
  kind: "reminder",
  message,
  annotations: [{ level: "notice", message }],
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
    case "not-checked": {
      const message = atPlace(item, item.message);
      return entry(rule, { kind: "unchecked", message, file: item.path }, []);
    }
    case "reminder":
      return reminderEntry(item.message);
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

/** The findings past the cap as one line that holds them all. */
function theRest<Id extends string>(
  entries: readonly LogEntry<Id>[],
): readonly LogEntry<Id>[] {
  const annotations = entries
    .map((e) => e.annotations)
    .filter(isNonNullish)
    .flat();
  const text = `  … and ${String(entries.length)} more`;
  return entries.length === 0
    ? []
    : [{ kind: "block", text, findings: findingsIn(entries), annotations }];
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
