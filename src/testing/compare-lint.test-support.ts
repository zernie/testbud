/**
 * What two builds of `lint` said, compared. Pure: `lint-runs.test-support.ts`
 * runs them, `tools/compare-lint.ts` prints the answer.
 *
 * COMPARED: the exit code, and of every finding its rule, its severity, the files
 * it is about and how many there are. A finding's files are the files of the
 * repository its message names, since some rules name theirs nowhere else. NOT
 * COMPARED: the other words of a message, and the rest of the log.
 */
import * as Schema from "effect/Schema";
import { countBy, entries, groupBy, pipe, sortBy } from "remeda";

import type { Ask, Trial } from "./lint-cases.test-support.js";

/** What one command of a build printed, and how it ended. */
export interface Printed {
  readonly exit: number;
  readonly out: string;
}

/** What a build answered. */
export type Answer =
  | {
      readonly by: "lint";
      /** `lint --json`. */
      readonly report: Printed;
      /** The same run as on GitHub, where each finding names its file. */
      readonly annotated: Printed;
    }
  /** What the edit hook said of each file. */
  | { readonly by: "edit-hook"; readonly said: readonly Printed[] };

/** What a build said, as sorted facts; or that it gave no report to read. */
export type Said =
  | { readonly kind: "facts"; readonly facts: readonly string[] }
  | { readonly kind: "no-report"; readonly printed: string };

const Report = Schema.Struct({
  findings: Schema.Array(
    Schema.Struct({
      rule: Schema.optional(Schema.NullOr(Schema.String)),
      kind: Schema.String,
      message: Schema.String,
      count: Schema.optional(Schema.Number),
    }),
  ),
  fatal: Schema.Array(Schema.Unknown),
});
const readReport = Schema.decodeUnknownResult(Schema.fromJsonString(Report));

/** The document `--json` prints, after any note printed before it. */
const documentIn = (out: string): string =>
  out.startsWith("{") ? out : out.slice(out.indexOf("\n{\n") + 1);

/** The repository a build was run in: where it is, and every file put there. */
export interface Repo {
  readonly at: string;
  readonly files: readonly string[];
}

/** The files of `repo` that `message` names, or the words for none. */
function filesIn(message: string, { at, files }: Repo): string {
  const named = new Set(
    message
      .replaceAll(`${at}/`, "")
      .split(/[^\w./@-]+/)
      .map((word) => word.replace(/^\.\//, "").replace(/\.$/, "")),
  );
  return files.filter((file) => named.has(file)).join(" and ") || "no file";
}

/** One `::warning file=a.md::[rule] words` line, as GitHub reads it: what it is about. */
function annotationIn(line: string, { at }: Repo): readonly string[] {
  if (!line.startsWith("::")) return [];
  const [head = "", ...words] = line.slice(2).split("::");
  const [kind, file = "no file"] = head.split(" file=");
  const rule = /^\[([\w-]+)\]/.exec(words.join("::"))?.[1] ?? "no rule";
  const path = file.replace(`${at}/`, "").replace(/^\.\//, "");
  return [`${kind ?? ""} ${rule} in ${path}`];
}

/** Each fact with how often it was said: two alike are two findings. */
const counted = (facts: readonly string[]): readonly string[] =>
  pipe(
    countBy(facts, (fact) => fact),
    entries(),
    sortBy(([fact]) => fact),
  ).map(([fact, times]) => `${fact} ×${String(times)}`);

/** A build's answer as facts. */
export const saidIn = (answer: Answer, repo: Repo): Said =>
  answer.by === "lint"
    ? lintSaid(answer, repo)
    : {
        kind: "facts",
        facts: answer.said.map(({ exit, out }, n) => {
          const words = out === "" ? "" : `: ${out.replaceAll(repo.at, "")}`;
          return `exit ${String(exit)} for edit ${String(n + 1)}${words}`;
        }),
      };

function lintSaid(
  { report, annotated }: Extract<Answer, { by: "lint" }>,
  repo: Repo,
): Said {
  const read = readReport(documentIn(report.out));
  if (read._tag === "Failure")
    return {
      kind: "no-report",
      printed: report.out.replaceAll(repo.at, "").slice(0, 300),
    };
  const { findings, fatal } = read.success;
  const filed = annotated.out
    .split("\n")
    .flatMap((line) => annotationIn(line, repo));
  return {
    kind: "facts",
    facts: [
      `exit ${String(report.exit)}, annotated ${String(annotated.exit)}, fatal ${String(fatal.length)}`,
      ...counted(
        findings.flatMap(({ rule, kind, message, count = 1 }) =>
          Array.from(
            { length: count },
            () =>
              `${kind} ${rule ?? "no rule"} about ${filesIn(message, repo)}`,
          ),
        ),
      ),
      ...counted(filed),
    ],
  };
}

/** One question both builds answered, and how the file was named in it. */
export interface Asked {
  readonly trial: Trial;
  readonly ask: Ask;
  /** One per way the file was named; one alone for every other question. */
  readonly answers: readonly {
    readonly as: string;
    readonly old: Said;
    readonly new: Said;
  }[];
}

/** What a reader has to look at. */
export type Trouble =
  /** The builds differ. */
  | {
      readonly kind: "changed";
      readonly where: string;
      readonly gone: readonly string[];
      readonly come: readonly string[];
    }
  /** The new build answers one file differently by how it is named. */
  | {
      readonly kind: "spelling";
      readonly where: string;
      readonly said: readonly string[];
    }
  /** The case compares nothing: see `why`. */
  | { readonly kind: "no-case"; readonly where: string; readonly why: string };

const factsOf = (said: Said): readonly string[] =>
  said.kind === "facts" ? said.facts : [`no report: ${said.printed}`];

const without = (
  from: readonly string[],
  these: readonly string[],
): readonly string[] => from.filter((fact) => !these.includes(fact));

const nameOf = ({ trial: { of, setting }, ask }: Asked, as: string): string =>
  [
    of.rule,
    of.name,
    of.harness,
    setting,
    ...(ask.by === "lint-named" ? [as] : []),
    ...(ask.by === "lint" ? ask.args : []),
  ].join(" · ");

/** What changed, once for all the names of a file it changed for. */
function changes(asked: Asked): readonly Trouble[] {
  const changed = asked.answers.flatMap(({ as, old, new: now }) => {
    const [before, after] = [factsOf(old), factsOf(now)];
    const [gone, come] = [without(before, after), without(after, before)];
    return gone.length + come.length === 0 ? [] : [{ as, gone, come }];
  });
  const alike = groupBy(changed, ({ gone, come }) =>
    JSON.stringify([gone, come]),
  );
  return Object.values(alike).map((same) => ({
    kind: "changed",
    where: nameOf(asked, same.map(({ as }) => as).join(", ")),
    gone: same[0].gone,
    come: same[0].come,
  }));
}

function spellings(asked: Asked): readonly Trouble[] {
  const said = asked.answers.map(
    ({ as, new: now }) => `${as}: ${factsOf(now).join(", ")}`,
  );
  const different = new Set(
    asked.answers.map(({ new: now }) => factsOf(now).join("\n")),
  );
  return different.size > 1
    ? [{ kind: "spelling", where: nameOf(asked, "its three names"), said }]
    : [];
}

/** Whether the old build still does what the case was written for. */
function rotten(asked: Asked): readonly Trouble[] {
  const { trial, ask, answers } = asked;
  const { rule, expect } = trial.of;
  const no = (why: string): readonly Trouble[] => [
    { kind: "no-case", where: nameOf(asked, ""), why },
  ];
  const broken = answers.filter(({ old }) => old.kind === "no-report");
  if (broken.some(({ new: now }) => now.kind === "no-report"))
    return no("neither build printed a report");
  // The old build alone broke: that is a change, and is listed as one.
  if (broken.length > 0) return [];
  if (ask.by === "lint-named" || trial.setting !== "error") return [];
  const speaks = (fact: string): boolean =>
    ask.by === "lint" ? fact.split(" ")[1] === rule : fact.includes(": ");
  const fires = answers.some(({ old }) => factsOf(old).some(speaks));
  if (fires === (expect === "fires")) return [];
  return no(`the old build ${fires ? "fires" : "is silent"}`);
}

/** Everything that differs, and every case that no longer compares anything. */
export const troublesIn = (asked: readonly Asked[]): readonly Trouble[] =>
  asked.flatMap((one) => [...rotten(one), ...changes(one), ...spellings(one)]);

function linesOf(trouble: Trouble): readonly string[] {
  switch (trouble.kind) {
    case "changed":
      return [
        `✗ changed: ${trouble.where}`,
        ...trouble.gone.map((fact) => `    - ${fact}`),
        ...trouble.come.map((fact) => `    + ${fact}`),
      ];
    case "spelling":
      return [
        `✗ the answer depends on how the file is named: ${trouble.where}`,
        ...trouble.said.map((line) => `    ${line}`),
      ];
    case "no-case":
      return [`! compares nothing: ${trouble.where}: ${trouble.why}`];
  }
}

/** What to print, and the exit code: 0 the same, 1 different, 2 nothing proven. */
export interface Verdict {
  readonly lines: readonly string[];
  readonly exit: 0 | 1 | 2;
}

const exitOf = (
  pairs: number,
  troubles: readonly Trouble[],
): Verdict["exit"] => {
  if (pairs === 0 || troubles.some(({ kind }) => kind === "no-case")) return 2;
  return troubles.length > 0 ? 1 : 0;
};

export function verdictOf(asked: readonly Asked[]): Verdict {
  const troubles = troublesIn(asked);
  const pairs = asked.reduce((n, { answers }) => n + answers.length, 0);
  const rules = new Set(asked.map(({ trial }) => trial.of.rule)).size;
  return {
    lines: [
      ...troubles.flatMap(linesOf),
      `${String(pairs)} runs in each build, ${String(rules)} rules: ${String(troubles.length)} to look at`,
    ],
    exit: exitOf(pairs, troubles),
  };
}
