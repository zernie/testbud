/**
 * What the rules said, as entries of the run's log: a heading per rule, a line
 * and an annotation per item. Pure, and the same for every rule; a rule that
 * needs other words says so as data (`printed`, `src/core/rule.ts`).
 */

import { atPlace, findingText } from "./core/finding.js";
import type { GradedItem, PlacedFinding } from "./core/grade-answer.js";
import type { RuleSpec } from "./core/rule.js";
import type { RuleRun } from "./core/rule-run.js";
import {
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
function findingLine(f: PlacedFinding): string {
  const related = (f.related ?? []).map((r) => r.path).join(", ");
  const line = atPlace(f, findingText(f));
  return related === "" ? line : `${line} (see also ${related})`;
}

/** Where GitHub shows a finding: at its file, unless the rule says at none. */
function placeOf(
  rule: RuleSpec,
  { path, line }: PlacedFinding,
): Pick<Annotation, "file" | "line"> {
  if (rule.printed?.annotated === "no-file") return {};
  return { file: path, ...(line === undefined ? {} : { line }) };
}

/** An entry that counts, or that could not be checked. */
const entry = <Id extends string>(
  rule: RuleOf<Id>,
  said: Omit<PrintedFinding<Id>, "rule" | "count">,
  annotations: readonly Annotation[],
): LogEntry<Id> => ({
  kind: "finding",
  finding: {
    ...said,
    rule: rule.id,
    message: `[${rule.id}] ${said.message}`,
    count: 1,
  },
  annotations,
});

/** A finding in a file. */
function findingEntry<Id extends string>(
  rule: RuleOf<Id>,
  { found, sev }: Item<"finding">,
): LogEntry<Id> {
  const level = kindOfSeverity(sev);
  const message = `[${rule.id}] ${findingText(found)}`;
  return entry(
    rule,
    { kind: level, message: findingLine(found), harnesses: found.harnesses },
    [{ level, message, ...placeOf(rule, found) }],
  );
}

/** A finding about the repository. */
function repositoryEntry<Id extends string>(
  rule: RuleOf<Id>,
  { message, harnesses, sev }: Item<"repository">,
  label: Label,
): LogEntry<Id> {
  const level = kindOfSeverity(sev);
  const held = harnesses === undefined ? {} : { harnesses };
  return entry(rule, { kind: level, message: label(message), ...held }, [
    { level, message: label(`[${rule.id}] ${message}`) },
  ]);
}

/** A finding that is printed and counted by nobody. */
const noteEntry = (
  rule: RuleSpec,
  { found }: Item<"note">,
): LogEntry<never> => ({
  ...plain(`  ℹ ${findingLine(found)}`),
  annotations: [
    { level: "notice", message: findingText(found), ...placeOf(rule, found) },
  ],
});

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
      return findingEntry(rule, item);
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
  plain: "",
} as const;

/** What one rule said, under its heading; nothing when it said nothing. */
export function ruleLog<Id extends string>(
  { rule, said }: RuleRun<RuleOf<Id>>,
  label: Label = (words) => words,
): readonly LogEntry<Id>[] {
  const entries = said.map((item) => entryOf(rule, item, label));
  return entries.every((e) => e.kind === "reminder")
    ? entries
    : [plain(`\n${rule.printed?.heading ?? rule.id}:\n`), ...entries];
}
