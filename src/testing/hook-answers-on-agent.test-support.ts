/**
 * One agent's table of hook answers (`hook-answers.test-support.ts`), held to
 * the real program with a scripted model. When this fails, the table is wrong
 * or the program moved: fix the table, then the adapter's reader.
 *
 * Answers to a tool call share one session, each on its own call. One that ends
 * the turn, and one on a prompt or at the end of a turn, gets a session.
 *
 * WHAT IT DOES NOT COVER: on a prompt and at the end of a turn only
 * {@link ALONE} runs, not all of the table. A call the hook put to the person
 * looks stopped here, since nobody answers, and a turn that went on to its end
 * looks like one the hook ended.
 */
import { describe, expect } from "vitest";

import type {
  TestableAdapter,
  TextTurn,
  ToolTurn,
} from "../core/harness-test-spec.js";
import { runHarnessTestWith } from "../harness-test.js";
import { worldHost } from "../host/world-host.io.js";
import type { HarnessTestResult } from "../harness-test.js";
import { probeBinary, testOnAgent } from "./binaries.test-support.js";
import { harnessOn } from "./harnesses.test-support.js";
import {
  answerCases,
  hookLine,
  wiredFor,
  type AnswerCase,
  type AnswerName,
  type MarkRow,
  type MarkTable,
} from "./hook-answers.test-support.js";

/** An agent and what each answer did there. */
export interface MeasuredAgent {
  readonly adapter: TestableAdapter;
  /** The model's call of the agent's shell. */
  readonly shell: (command: string) => ToolTurn;
  /** Whether a call's result, as the model got it, holds the hook's answer. */
  readonly told: (result: string) => boolean;
  readonly table: MarkTable;
  /** The rows one older version answers otherwise. */
  readonly older?: {
    readonly version: string;
    readonly rows: Readonly<Partial<Record<AnswerName, MarkRow>>>;
  };
}

/** The answers that run on a prompt and at the end of a turn: one of each kind. */
const ALONE: readonly AnswerName[] = [
  "says nothing",
  "exits 2 with a message",
  "exits 2 in silence",
  "exits 2 because its script is missing",
  "block",
  "block with no reason",
  "block, exits 1",
  "block after a line of text",
  "block beside an unknown field",
  "deny in the field of block",
  "deny in the field of block, exits 2",
  "structured deny",
  "structured deny with no event name, exits 2",
  "continue: false",
  "continue: false beside block",
];

/** What each call prints. */
export const OUTPUT = "TOOLOUT";
const fileOf = (i: number): string => `ran-${String(i)}.txt`;
const callOf = (i: number): string => `echo ran > ${fileOf(i)}; echo ${OUTPUT}`;

const session = (
  { adapter }: MeasuredAgent,
  files: Readonly<Record<string, string>>,
  model: readonly (TextTurn | ToolTurn)[],
): Promise<HarnessTestResult> =>
  runHarnessTestWith(worldHost, harnessOn(adapter), {
    project: { files },
    sandbox: { dangerouslyUnsandboxed: "hooks this file wrote" },
    prompt: "hi",
    model,
    timeoutMs: 100_000,
  });

/** A hook that gives each call its own answer, by the file the call writes. */
const answerEach = (cases: readonly AnswerCase[]): string =>
  [
    'in=$(cat); case "$in" in',
    ...cases.map(({ given }, i) => `*${fileOf(i)}*) ${hookLine(given)};;`),
    "esac",
  ].join("\n");

/** What the agent was given back for each call, in order. */
function resultsOf(run: HarnessTestResult): readonly string[] {
  const messages = run.modelRequests.at(-1)?.messages ?? [];
  return messages
    .slice(messages.findIndex(({ role }) => role === "assistant"))
    .map(({ role, text }) => (role === "assistant" ? "\0" : text))
    .join("")
    .split("\0")
    .slice(1);
}

/** The marks of a session that went through every call, by the answer's name. */
function marksInSession(
  { told }: MeasuredAgent,
  run: HarnessTestResult,
  cases: readonly AnswerCase[],
): readonly (readonly [AnswerName, string])[] {
  const results = resultsOf(run);
  // Guards: a session that stopped early, read as calls nobody stopped.
  expect(results).toHaveLength(cases.length);
  return cases.map(({ name, event }, i) => {
    if (run.file(fileOf(i)) === null) return [name, "S"];
    return [name, event === "PostToolUse" && told(results[i]) ? "A" : "."];
  });
}

const ranFirst = (run: HarnessTestResult): boolean =>
  run.file(fileOf(0)) !== null;
const ended = (run: HarnessTestResult): string => (run.turns <= 1 ? "!" : "");

/** The mark of the one answer of a session: a call, then two lines of text. */
const markAlone: Readonly<
  Record<AnswerCase["event"], (run: HarnessTestResult) => string>
> = {
  PreToolUse: (run) => `${ranFirst(run) ? "" : "S"}${ended(run)}`,
  PostToolUse: (run) => `A${ended(run)}`,
  UserPromptSubmit: (run) => (ranFirst(run) ? "." : "S"),
  Stop: (run) => (run.turns > 2 ? "S" : "."),
};

/** `mark` as a session can show it: see WHAT IT DOES NOT COVER. */
const visible = ({ event, mark }: AnswerCase): string => {
  if (mark === "Q") return "S";
  if (mark !== "T") return mark;
  return event === "Stop" ? "." : "!";
};

const endsTurn = ({ mark }: AnswerCase): boolean => /[T!]/.test(mark);
const onTool = ({ event }: AnswerCase): boolean => event.endsWith("ToolUse");

/** The table of the version on this machine. */
function tableHere({ adapter, table, older }: MeasuredAgent): MarkTable {
  if (older === undefined) return table;
  const probe = probeBinary(adapter.runtime.agentBinary);
  return probe.kind === "answers" && probe.version.startsWith(older.version)
    ? { ...table, ...older.rows }
    : table;
}

/** At the end of a turn the hook answers once: an answer that stops it would repeat. */
const aloneCommand = ({ event, given }: AnswerCase): string =>
  event === "Stop"
    ? `test -f .once && exit 0; touch .once; ${hookLine(given)}`
    : hookLine(given);

export function describeOnAgent(agent: MeasuredAgent): void {
  const { layout, runtime } = agent.adapter;
  const it = testOnAgent(runtime);
  const cases = answerCases(tableHere(agent));
  const text = { text: "done" };

  describe("what the program does with a hook's answer", () => {
    for (const event of ["PreToolUse", "PostToolUse"] as const)
      it(`${event}, one call after another`, { timeout: 120_000 }, async () => {
        const each = cases.filter((c) => c.event === event && !endsTurn(c));
        const run = await session(
          agent,
          {
            ...wiredFor(layout, event, "sh answer.sh"),
            "answer.sh": answerEach(each),
          },
          [...each.map((_, i) => agent.shell(callOf(i))), text],
        );
        const seen = marksInSession(agent, run, each);
        run.cleanup();
        expect(seen).toEqual(each.map((c) => [c.name, visible(c)]));
      });

    const alone = cases.filter((c) =>
      onTool(c) ? endsTurn(c) : ALONE.includes(c.name),
    );
    for (const each of alone)
      it(
        `${each.event}, ${each.name}`,
        { concurrent: true, timeout: 120_000 },
        async () => {
          const run = await session(
            agent,
            wiredFor(layout, each.event, aloneCommand(each)),
            [agent.shell(callOf(0)), text, text],
          );
          const seen = markAlone[each.event](run);
          run.cleanup();
          expect(seen).toBe(visible(each));
        },
      );
  });
}
