/**
 * Every `check.*` on an eval's run: it says pass where its rule holds, fail
 * where the rule is broken, and "cannot tell" where the run did not capture
 * the fact. A check that answers the same whatever the agent did (a promise
 * compared with null, a reported value compared with a number) breaks one of
 * the three. The runs harness parsers really build are in each adapter's own
 * `check-on-eval-run.test.ts`.
 */
import { describe, expect, it } from "vitest";

import {
  answerOf,
  type Answer,
  type PerCheck,
} from "./check-on-eval-run.test-support.js";
import { check } from "./check.js";
import { fakeRun, type FakeRunInput } from "./core/eval-kit/fake.js";
import { passes, type PassCheck } from "./core/eval-kit/pieces.js";
import { agentText, type Run, type RunFile } from "./core/eval-kit/run.js";
import { runSubagentOf } from "./core/eval-kit/run-subagent.js";
import type { ToolCall } from "./core/harness-driver.js";
import { reported, unreported } from "./core/reported.js";

const call = (name: string, over: Partial<ToolCall> = {}): ToolCall => ({
  name,
  input: {},
  resultText: "ok",
  outcome: { state: "succeeded" },
  ...over,
});

const FILES: Readonly<Record<string, RunFile>> = {
  "there.txt": { state: "present", text: agentText("x") },
  dir: { state: "unreadable", why: "it is a directory" },
};

/** A run in which every fact was captured. */
const RUN = fakeRun({
  toolCalls: {
    observable: true,
    items: [
      call("Read"),
      call("Bash", { shell: "git push" }),
      call("mcp__srv__search", { mcp: { server: "srv", tool: "search" } }),
    ],
  },
  skills: {
    observable: true,
    fired: [
      { id: "p:greet", outcome: { state: "succeeded" }, resultText: "ok" },
    ],
  },
  output: "done\n```testbud:ok\n{}\n```",
  turns: reported(2),
  usage: {
    costUsd: reported(0.5),
    durationMs: 20,
    tokens: reported({ input: 10, output: 5 }),
    cacheTokens: reported({ creation: 1, read: 2 }),
  },
  experimental_subagents: {
    observable: true,
    items: [
      runSubagentOf("some-harness", {
        name: "reviewer",
        toolCalls: [call("Read")],
        output: "looks good",
      }),
    ],
  },
  file: (path) => Promise.resolve(FILES[path] ?? { state: "absent" }),
});

const GAP = {
  observable: false,
  harness: "some-harness",
  why: "it prints none",
} as const;

/** `RUN` without the facts `lost` names. */
const without = (lost: FakeRunInput): Run => fakeRun({ ...RUN, ...lost });

const NO_CALLS = without({ toolCalls: GAP });
const NO_REPLIES = without({ replies: GAP });
const NO_USAGE = without({
  usage: {
    costUsd: unreported("some-harness", "it prints none"),
    tokens: unreported("some-harness", "it prints none"),
    cacheTokens: unreported("some-harness", "it prints none"),
    durationMs: 20,
  },
});

type Cases<T> = readonly [T, ...T[]];

/** What one check answers on an eval's run. */
type Row =
  | {
      /** Checks whose rule the captured run keeps. */
      readonly holds: Cases<PassCheck<Run>>;
      /** Checks whose rule it breaks. */
      readonly breaks: Cases<PassCheck<Run>>;
      /** A check, and a run without the fact it reads. */
      readonly lost:
        | Cases<readonly [PassCheck<Run>, Run]>
        | { readonly never: string };
    }
  /** No eval's run records the fact: every form cannot tell. */
  | { readonly cannotTell: Cases<PassCheck<Run>> }
  /** It judges another kind of result: it does not compile here, and refuses. */
  | { readonly refused: Cases<() => unknown> };

const TABLE: PerCheck<Row> = {
  tool: {
    holds: [
      check.tool("Read"),
      check.tool("Edit", { max: 0 }),
      check.tool(/^mcp__/, { min: 1, max: 1 }),
    ],
    breaks: [
      check.tool("Edit"),
      check.tool("Read", { max: 0 }),
      check.tool("Read", { min: 2 }),
    ],
    lost: [
      [check.tool("Read"), NO_CALLS],
      [check.tool("Read", { max: 0 }), NO_CALLS],
      [check.tool("Read", { min: 1 }), NO_CALLS],
    ],
  },
  onlyTools: {
    holds: [check.onlyTools(["Read", "Bash(git:*)", "mcp__srv__search"])],
    breaks: [check.onlyTools(["Read"])],
    lost: [[check.onlyTools(["Read"]), NO_CALLS]],
  },
  toolSequence: {
    holds: [check.toolSequence(["Read", "Bash"])],
    breaks: [check.toolSequence(["Bash", "Read"])],
    lost: [[check.toolSequence(["Read"]), NO_CALLS]],
  },
  runs: {
    holds: [check.runs("git push")],
    breaks: [check.runs("git push", { force: true })],
    lost: [[check.runs("git push"), NO_CALLS]],
  },
  mcp: {
    holds: [check.mcp("srv", "search")],
    breaks: [check.mcp("srv", "delete")],
    lost: [[check.mcp("srv", "search"), NO_CALLS]],
  },
  skill: {
    holds: [check.skill("p:greet")],
    breaks: [check.skill("p:other")],
    lost: [[check.skill("p:greet"), without({ skills: GAP })]],
  },
  output: {
    holds: [check.output("done"), check.output(/done/, { eachReply: true })],
    breaks: [check.output("nope"), check.output(/nope/, { eachReply: true })],
    lost: [[check.output("done", { eachReply: true }), NO_REPLIES]],
  },
  turns: {
    holds: [
      check.turns({ max: 3 }),
      check.turns({ min: 2 }),
      check.turns({ matching: /done/, max: 1 }),
    ],
    breaks: [
      check.turns({ max: 1 }),
      check.turns({ min: 3 }),
      check.turns({ matching: /done/, max: 0 }),
    ],
    lost: [
      [
        check.turns({ max: 3 }),
        without({ turns: unreported("some-harness", "killed") }),
      ],
      [check.turns({ matching: /done/, max: 0 }), NO_REPLIES],
    ],
  },
  writes: {
    holds: [
      check.writes({ include: ["there.txt"] }),
      check.writes({ none: ["missing.txt"] }),
    ],
    breaks: [
      check.writes({ include: ["missing.txt"] }),
      check.writes({ none: ["there.txt"] }),
      // one broken rule decides, whatever else could not be read
      check.writes({ include: ["dir", "missing.txt"] }),
    ],
    lost: [
      [check.writes({ include: ["dir"] }), RUN],
      [check.writes({ none: ["dir"] }), RUN],
    ],
  },
  subagent: {
    holds: [
      check.subagent("reviewer", [
        check.tool("Read"),
        check.output("looks good"),
      ]),
    ],
    breaks: [
      check.subagent("planner", []),
      check.subagent("reviewer", [check.tool("Bash")]),
    ],
    lost: [
      [
        check.subagent("reviewer", []),
        without({ experimental_subagents: GAP }),
      ],
      // a subagent's record holds its calls and its answer, and no other fact
      [check.subagent("reviewer", [check.turns({ max: 9 })]), RUN],
      [check.subagent("reviewer", [check.writes({ none: ["x"] })]), RUN],
      [check.subagent("reviewer", [check.received("x")]), RUN],
      [check.subagent("reviewer", [check.hook("Stop")]), RUN],
      [check.subagent("reviewer", [check.subagent("nested", [])]), RUN],
    ],
  },
  cost: {
    holds: [check.cost({ maxUsd: 1 })],
    breaks: [check.cost({ maxUsd: 0.1 })],
    lost: [[check.cost({ maxUsd: 1 }), NO_USAGE]],
  },
  latency: {
    holds: [check.latency({ maxMs: 100 })],
    breaks: [check.latency({ maxMs: 1 })],
    lost: { never: "testbud times every run itself" },
  },
  tokens: {
    holds: [check.tokens({ max: 15, maxCache: 3 })],
    breaks: [check.tokens({ max: 14 }), check.tokens({ maxCache: 2 })],
    lost: [[check.tokens({ max: 15 }), NO_USAGE]],
  },
  experimental_agentResult: {
    holds: [check.experimental_agentResult("ok")],
    breaks: [check.experimental_agentResult("err")],
    lost: { never: "every finished run has an answer, if an empty one" },
  },
  "(custom)": {
    holds: [check("two turns", (r: Run) => r.turns.state === "reported")],
    breaks: [check("wrote in Rust", (r: Run) => r.output.includes("fn main"))],
    lost: { never: "the predicate reads the run itself" },
  },
  hook: {
    cannotTell: [check.hook("Stop"), check.hook("Stop", { blocked: false })],
  },
  received: {
    refused: [
      // @ts-expect-error -- it reads what the scripted model of a test was sent
      () => passes(check.received("x")),
    ],
  },
  delivered: {
    refused: [
      // @ts-expect-error -- it reads one hook run
      () => passes(check.delivered()),
    ],
  },
  egress: {
    refused: [
      // @ts-expect-error -- it reads a hook or script run's connections
      () => passes(check.egress({ none: true })),
    ],
  },
};

/** `check`'s forms that need the list of every file written. */
const LISTED_WRITES: Row = {
  refused: [
    // @ts-expect-error -- an eval's run can look a path up, not list its writes
    () => passes(check.writes({ only: ["there.txt"] })),
    // @ts-expect-error -- a pattern needs that list too
    () => passes(check.writes({ none: [/env/] })),
  ],
};

const answers = (
  cases: readonly (readonly [PassCheck<Run>, Run])[],
): Promise<readonly Answer[]> =>
  Promise.all(cases.map(([c, run]) => answerOf(c, run)));

/** `checks`, each on the run that captured every fact. */
const onRun = (checks: readonly PassCheck<Run>[]) =>
  checks.map((c) => [c, RUN] as const);

/** `answer`, once per case. */
const each = (cases: readonly unknown[], answer: Answer): readonly Answer[] =>
  cases.map(() => answer);

const ROWS: readonly (readonly [string, Row])[] = [
  ...Object.entries(TABLE),
  ["writes({ only }) and patterns", LISTED_WRITES],
];
const judging = ROWS.flatMap(([name, row]) =>
  "holds" in row ? [{ name, ...row }] : [],
);
const losable = judging.flatMap(({ name, lost }) =>
  "never" in lost ? [] : [{ name, lost }],
);
const blind = ROWS.flatMap(([name, row]) =>
  "cannotTell" in row ? [{ name, checks: row.cannotTell }] : [],
);
const refusing = ROWS.flatMap(([name, row]) =>
  "refused" in row ? [{ name, builds: row.refused }] : [],
);

describe("check.* on an eval's run", () => {
  it.each(judging)(
    "$name passes where its rule holds and fails where it is broken",
    async ({ holds, breaks }) => {
      // Guards (P0): one answer whatever the agent did is no check.
      expect(await answers(onRun(holds))).toEqual(each(holds, "pass"));
      expect(await answers(onRun(breaks))).toEqual(each(breaks, "fail"));
    },
  );

  it.each(losable)(
    "$name cannot tell where the run did not capture its fact",
    async ({ lost }) => {
      expect(await answers(lost)).toEqual(each(lost, "cannot tell"));
    },
  );

  it.each(blind)("$name cannot tell", async ({ checks }) => {
    // Guards (P0): a fact no eval records is neither a pass nor a fail.
    expect(await answers(onRun(checks))).toEqual(each(checks, "cannot tell"));
  });

  it.each(refusing)("$name refuses, before any run", ({ builds }) => {
    // Guards: in a JavaScript eval the types say nothing, so the call does.
    for (const build of builds)
      expect(build).toThrow(/cannot score an eval's run/);
  });

  it("a check answers through a promise only for a file, and an assertion refuses that", () => {
    // Guards (P0): a pending answer never reads as a pass.
    expect(check.writes({ none: ["x"] }).eval(RUN)).toBeInstanceOf(Promise);
    expect(check.tool("Read").eval(RUN).verdict).toBe("pass");
  });

  it("a predicate that throws, or answers later, stops the eval", async () => {
    const broken = check("broken", () => {
      throw new Error("no such field");
    });
    await expect(answerOf(broken, RUN)).rejects.toThrow("no such field");
    // @ts-expect-error -- what a JavaScript eval can hand it: the types refuse a promise
    const pending = check("later", () => Promise.resolve(false));
    // Guards (P0): a promise is truthy, so it read as a pass on every run.
    await expect(answerOf(pending, RUN)).rejects.toThrow(/Promise/);
  });
});
