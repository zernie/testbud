/**
 * Is each charge on a real repository right? `test/real-repos/answers.json`
 * holds one answer per charge, and this compares the two: a charge nobody
 * answered is a failure, and so is an answer whose charge is gone.
 *
 * Nothing here writes `right`: `updated` adds a new charge as a question.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import * as Schema from "effect/Schema";
import { countBy, filter, flatMap, map, pipe, sortBy } from "remeda";

import {
  type Place,
  placeKey,
  placeName,
  PlaceShape,
  REAL_REPOS,
  TESTBUD,
  written,
} from "./real-repos-list.test-support.js";

const ANSWERS_FILE = join(REAL_REPOS, "answers.json");
const ANSWERS = "test/real-repos/answers.json";

/** One priced finding, as the audit reports it. No line number: it moves with every edit above it. */
const ChargeShape = Schema.Struct({
  ...PlaceShape.fields,
  rule: Schema.String,
  path: Schema.String,
  subject: Schema.String,
  agents: Schema.Array(Schema.String),
  /** How many findings of one audit are alike in all of the above. */
  count: Schema.Number,
});
export type Charge = typeof ChargeShape.Type;

const Verdict = Schema.Union([
  Schema.Struct({
    is: Schema.Literal("right"),
    by: Schema.Literal("program"),
    /** The test that runs the real agent on this kind of mistake. */
    test: Schema.String.check(
      Schema.isPattern(/^src\/.+\.real-agent\.test\.ts$/),
    ),
  }),
  /** A person read this file. Never written by an agent or by the update. */
  Schema.Struct({
    is: Schema.Literal("right"),
    by: Schema.Literal("person"),
  }),
  /** A false alarm we know of. */
  Schema.Struct({
    is: Schema.Literal("wrong"),
    issue: Schema.String.check(Schema.isPattern(/^#\d+$/)),
  }),
  Schema.Struct({
    is: Schema.Literal("undecided"),
    question: Schema.String.check(Schema.isMinLength(1)),
  }),
]);

const AnswerShape = Schema.Struct({ ...ChargeShape.fields, answer: Verdict });
export type Answer = typeof AnswerShape.Type;

const AnswersFileShape = Schema.Struct({
  /** How many answers are `undecided`. It may only go down. */
  undecided: Schema.Number,
  answers: Schema.Array(AnswerShape),
});
export type AnswersFile = typeof AnswersFileShape.Type;

const parse = Schema.decodeUnknownSync(Schema.fromJsonString(AnswersFileShape));

export const readAnswers = (file: string = ANSWERS_FILE): AnswersFile =>
  parse(readFileSync(file, "utf-8"));

/** Two charges are the same one when this is. */
const chargeKey = (c: Charge): string =>
  JSON.stringify([placeKey(c), c.rule, c.path, c.subject, c.agents, c.count]);

const without = (
  charges: readonly Charge[],
  others: readonly Charge[],
): ReadonlySet<string> => {
  const taken = new Set(others.map(chargeKey));
  return new Set(charges.map(chargeKey).filter((key) => !taken.has(key)));
};

const asked = (charge: Charge): Answer => ({
  ...charge,
  answer: { is: "undecided", question: "Nobody has looked yet." },
});

const nameOf = (c: Charge): string =>
  `${placeName(c)}: ${c.rule} at ${c.path} (${c.subject}, ${c.agents.join(" and ")}, ${String(c.count)}x)`;

/** The answers about one of `places`: a run that did not audit a place says nothing about it. */
const about = (
  answers: readonly Answer[],
  places: readonly Place[],
): readonly Answer[] => {
  const audited = new Set(places.map(placeKey));
  return answers.filter((a) => audited.has(placeKey(a)));
};

/** What one run found: the places it audited, and every charge there. */
export interface Audited {
  readonly places: readonly Place[];
  readonly charges: readonly Charge[];
}

/** Every charge without an answer and every answer without a charge, one message each. */
export function disagreements(
  answers: readonly Answer[],
  { places, charges }: Audited,
): readonly string[] {
  const here = about(answers, places);
  const unanswered = without(charges, here);
  const gone = without(here, charges);
  return [
    ...charges
      .filter((c) => unanswered.has(chargeKey(c)))
      .map(
        (c) =>
          `charged, and ${ANSWERS} has no answer: ${nameOf(c)}. Add this line and answer it:\n    ${JSON.stringify(asked(c))},`,
      ),
    ...here
      .filter((a) => gone.has(chargeKey(a)))
      .map(
        (a) =>
          `no longer charged: ${nameOf(a)}. Remove its line from ${ANSWERS}.`,
      ),
  ];
}

const undecidedIn = (answers: readonly Answer[]): number =>
  answers.filter((a) => a.answer.is === "undecided").length;

/** What is wrong with the file itself, whatever the audit says. */
export const fileProblems = ({
  undecided,
  answers,
}: AnswersFile): readonly string[] => [
  ...pipe(
    countBy(answers, chargeKey),
    (counts) => Object.entries(counts),
    filter(([, n]) => n > 1),
    map(([key]) => `answered twice: ${key}`),
  ),
  ...flatMap(answers, (a) =>
    "test" in a.answer && !existsSync(join(TESTBUD, a.answer.test))
      ? [`${nameOf(a)}: there is no ${a.answer.test}`]
      : [],
  ),
  ...(undecidedIn(answers) === undecided
    ? []
    : [
        `${String(undecidedIn(answers))} answers are undecided and "undecided" says ${String(undecided)}. Fewer: lower it. More: answer them, it only goes down.`,
      ]),
];

const byPlace = (answers: readonly Answer[]): readonly Answer[] =>
  sortBy(answers, chargeKey);

/** The answers after a run: a new charge is a question, a gone one is out, the rest is as it was. */
export function updated(
  { answers }: AnswersFile,
  { places, charges }: Audited,
): AnswersFile {
  const gone = without(about(answers, places), charges);
  const fresh = without(charges, answers);
  const all = [
    ...answers.filter((a) => !gone.has(chargeKey(a))),
    ...charges.filter((c) => fresh.has(chargeKey(c))).map(asked),
  ];
  return { undecided: undecidedIn(all), answers: byPlace(all) };
}

export const writeAnswers = (
  { undecided, answers }: AnswersFile,
  file: string = ANSWERS_FILE,
): void => {
  writeFileSync(file, written({ undecided, answers }));
};
