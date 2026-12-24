/**
 * `classifyRun` (`./run-loss.ts`): a run that did not complete is lost, with
 * what ended it as a type, whatever the driver says; the driver can only add a
 * reason to a run that completed; a completed run whose hook the shell never
 * launched, or whose declared hooks the harness did not report, is lost too;
 * and only a finished run comes out as the `FinishedOut` a scorer reads.
 */
import { describe, expect, it } from "vitest";
import type { ParsedModelRun, RunOut } from "./eval-driver.js";
import type { HookFacts, HookFire } from "./harness-driver.js";
import { billedUsageOf } from "./parsed-model-run.js";
import { reported } from "./reported.js";
import {
  classifyRun,
  lossScope,
  emptyWorld,
  type FinishedOut,
  type LossCause,
  type LossReader,
  type LossScope,
  type RunWorld,
} from "./run-loss.js";
import { NOTHING_ASKED } from "./started-with.js";
import { noWatch } from "./served-model.js";

/** A run in an empty world, read alone: no eval watches its served model. */
const ALONE: RunWorld = emptyWorld(
  noWatch("a unit test's one run"),
  NOTHING_ASKED,
);

/** A parse whose run reported `hooks`, and nothing else. */
const parsedWith = (hooks: HookFacts): ParsedModelRun => ({
  turns: 1,
  output: "ok",
  toolCalls: [],
  hooks,
  subagents: [],
  replies: { observable: true, items: [] },
  usage: {
    costUsd: 0,
    durationMs: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheCreationTokens: 0,
    cacheReadTokens: 0,
  },
});

const NONE_FIRED: HookFacts = { observable: true, declared: [], fired: [] };

/** A driver whose parser reads `hooks` from every run. */
const reading = (
  hooks: HookFacts = NONE_FIRED,
  runError: LossReader["runError"] = () => null,
): LossReader => ({ parse: () => parsedWith(hooks), runError });

const clean = reading();
const failing = reading(NONE_FIRED, () => "turn failed");

const fire = (code: number, blocked = false): HookFire => ({
  name: "PreToolUse:Bash",
  event: "PreToolUse",
  exit: { reported: true, code },
  blocked,
  output: code === 126 ? "/bin/sh: 1: ./hooks/gate.sh: Permission denied" : "",
});

const firedHooks = (...fired: HookFire[]): HookFacts => ({
  observable: true,
  declared: [],
  fired,
});

const unobservable: HookFacts = {
  observable: false,
  declared: [],
  harness: "blind-harness",
  why: "no hook status lines",
};

const done: RunOut = { code: 0, stdout: "ok" };
const lossOf = (out: RunOut, reader: LossReader) => {
  const c = classifyRun(out, reader, ALONE);
  return c.kind === "lost" ? c.loss : null;
};

describe("classifyRun: the process and the driver", () => {
  it.each([
    [{ code: 0, stdout: "", timedOut: true }, "timed-out"],
    [{ code: 3, stdout: "" }, "exited"],
    [{ code: -1, stdout: "", signal: "SIGKILL" }, "signal"],
  ] satisfies [RunOut, string][])(
    "a run that did not complete is lost as %j even when the driver calls it clean",
    (out, kind) => {
      // Guards (P0): the process facts decide first; a driver cannot clear them.
      expect(lossOf(out, clean)?.cause.kind).toBe(kind);
    },
  );

  it("a completed run is lost only when the driver says its turn failed", () => {
    // Guards: a clean exit with no driver reason is evidence.
    expect(lossOf(done, clean)).toBeNull();
    expect(lossOf(done, { parse: clean.parse })).toBeNull();
    // Guards: the driver's reason is kept as the harness's own error.
    expect(lossOf(done, failing)?.cause.kind).toBe("harness-error");
  });

  it("names the exit code it saw", () => {
    // Guards: the cause carries the code, not only a sentence holding it.
    expect(lossOf({ code: 7, stdout: "" }, clean)?.cause).toEqual({
      kind: "exited",
      code: 7,
    });
  });

  it("a parser that throws on a completed run loses it as parse-failed", () => {
    const throwing: LossReader = {
      parse: () => {
        throw new Error("not JSON");
      },
    };
    const loss = lossOf(done, throwing);
    // Guards: a parser throw is a typed loss, not a crash inside the one seam.
    expect(loss?.cause).toEqual({ kind: "parse-failed" });
    expect(loss?.why).toContain("not JSON");
  });
});

describe("classifyRun: a hook the shell never launched (testbud#651)", () => {
  it.each([126, 127] as const)(
    "a zero-exit run whose hook exited %i with no decision is lost, naming the hook",
    (code) => {
      const loss = lossOf(done, reading(firedHooks(fire(0), fire(code))));
      // Guards (P0): a run that measured a harness without its hook is never a score.
      expect(loss?.cause).toEqual({
        kind: "hook-not-launched",
        hook: "PreToolUse:Bash",
        event: "PreToolUse",
        exit: code,
      });
      // Guards: the line names the hook it is about.
      expect(loss?.why).toContain("PreToolUse:Bash");
    },
  );

  it("names chmod +x as one cure for 126 and the sandbox as the other", () => {
    const why = lossOf(done, reading(firedHooks(fire(126))))?.why ?? "";
    // Guards: the cure is named, without claiming the exec bit is the only cause.
    expect(why).toContain("chmod +x the file the shell names");
    expect(why).toContain("sandbox");
    expect(why).toContain("Permission denied");
  });

  it.each([
    ["a hook that blocked", fire(2, true)],
    ["a hook that passed", fire(0)],
    ["a hook that decided, then hit 127", fire(127, true)],
    ["a hook that crashed", fire(1)],
  ])("%s keeps the run finished", (_, f) => {
    // Guards (P0): a hook that ran (or decided) is evidence, whatever it returned.
    expect(classifyRun(done, reading(firedHooks(f)), ALONE).kind).toBe(
      "finished",
    );
  });

  it("an earlier loss wins: a run the timeout killed stays timed-out", () => {
    const killed: RunOut = { code: -1, stdout: "", timedOut: true };
    // Guards: the hook rule only reads a run that completed.
    expect(lossOf(killed, reading(firedHooks(fire(126))))?.cause.kind).toBe(
      "timed-out",
    );
  });

  it("unreported hooks lose a run only when its world registers some", () => {
    const declared = [{ event: "PreToolUse", source: "./hooks/gate.sh" }];
    const blind = reading(unobservable);
    // Guards (P0): a harness that cannot report hooks is not read as "they all ran".
    const lost = classifyRun(done, blind, { ...ALONE, declared });
    expect(lost.kind === "lost" && lost.loss.cause).toEqual({
      kind: "hook-launch-unknown",
    });
    // Guards: with no hook to launch, an unreported hook list is no loss.
    expect(classifyRun(done, blind, ALONE).kind).toBe("finished");
    // Guards: hooks the parse itself declares count as the world's.
    const own = reading({ ...unobservable, declared });
    expect(classifyRun(done, own, ALONE).kind).toBe("lost");
  });
});

describe("classifyRun: the finished branch", () => {
  it("hands out a finished run only for evidence, with its parse, and a lost one with its loss", () => {
    const killed: RunOut = { code: -1, stdout: "", timedOut: true };
    // Guards (P0): a finished run carries the same output, now as a FinishedOut, and the read the loss rule made.
    expect(classifyRun(done, clean, ALONE)).toMatchObject({
      kind: "finished",
      out: done,
      parsed: { output: "ok", turns: reported(1), hooks: NONE_FIRED },
    });
    // Guards (P0): a lost run is never finished, whatever the driver says.
    expect(classifyRun(killed, clean, ALONE)).toMatchObject({
      kind: "lost",
      loss: { cause: { kind: "timed-out" } },
    });
  });

  it("a raw run is not a FinishedOut: only classifyRun makes one", () => {
    const read = (out: FinishedOut): string => out.stdout;
    const raw: RunOut = { code: -1, stdout: "", timedOut: true };
    // @ts-expect-error -- Guards (P0): a scorer's input cannot be a raw, possibly lost run.
    expect(read(raw)).toBe("");
  });

  it("a reader without the driver's parser does not compile", () => {
    // @ts-expect-error -- Guards (P1): the loss rule reads the scorer's own parser, so a reader must carry it.
    expect(classifyRun(done, { runError: () => null }, ALONE).kind).toBe(
      "lost",
    );
  });
});

/** A driver whose parser returns `result`, whatever its type says. */
const returning = (result: unknown): LossReader => ({
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- what a JavaScript parser hands back, which the type would refuse.
  parse: () => result as ParsedModelRun,
  harness: "js-harness",
});

/** A parser's result in the current spelling, with `patch` laid over it. */
const resultWith = (patch: Record<string, unknown>): unknown => ({
  ...parsedWith(NONE_FIRED),
  ...patch,
});

/**
 * Results today's port reads as a run: the lenient fields (turns, usage,
 * costObserved) map what no reader understands to "unreported", and the older
 * spellings still decode.
 */
const STAYS_FINISHED: readonly (readonly [string, Record<string, unknown>])[] =
  [
    ["usage.costUsd: null", { usage: { costUsd: null } }],
    ['usage.costUsd: "0.5"', { usage: { costUsd: "0.5" } }],
    [
      "an unreported turn count that names no harness",
      { turns: { state: "unreported", why: "x" } },
    ],
    ["turns: NaN", { turns: Number.NaN }],
    [
      "explicit undefined on optional keys",
      { skills: undefined, usage: { costUsd: undefined } },
    ],
    ["usage: null", { usage: null }],
    ["usage left out", { usage: undefined }],
    ["turns left out", { turns: undefined }],
    ["costObserved: null", { costObserved: null }],
    [
      "a Reported cost whose value is a string",
      { usage: { costUsd: { state: "reported", value: "1" } } },
    ],
    ["the pre-HookFacts hook list", { hooks: [] }],
    [
      "a pre-HookFacts list in its oldest spelling",
      {
        hooks: [
          {
            name: "Stop",
            event: "Stop",
            exitCode: 0,
            blocked: false,
            output: "",
          },
        ],
      },
    ],
    ["the pre-Facts reply list", { replies: ["a", "b"] }],
    ["replies left out", { replies: undefined }],
    ["an extra key of the adapter's own", { vendor: { trace: 7 } }],
  ];

/** One malformed strict field per row, named by the field. */
const MALFORMED: readonly (readonly [string, Record<string, unknown>])[] = [
  ["hooks", { hooks: "x" }],
  ["toolCalls", { toolCalls: 5 }],
  ["output", { output: null }],
  ["subagents", { subagents: [{ name: 1 }] }],
  ["replies", { replies: 5 }],
  ["skills", { skills: { observable: "yes" } }],
  ["toolCallsNotCaptured", { toolCallsNotCaptured: "x" }],
  ["experimental_servedModel", { experimental_servedModel: "claude-other" }],
  [
    // A JavaScript adapter written for the flag that `outcome` replaced.
    "it replaced `isError`, so send `outcome: { state }`",
    { toolCalls: [{ name: "a", input: 1, resultText: "", isError: true }] },
  ],
  [
    "`outcome` is missing",
    {
      skills: {
        observable: true,
        fired: [{ id: "a", resultText: "", isError: false }],
      },
    },
  ],
  [
    "outcome",
    { toolCalls: [{ name: "a", input: 1, resultText: "", outcome: "no" }] },
  ],
];

describe("classifyRun: a parser's result that the port reads", () => {
  it.each(STAYS_FINISHED)("%s: the run stays finished", (_, patch) => {
    // Guards (P0): a correct or older-spelled parser's run is never lost as parse-failed.
    expect(classifyRun(done, returning(resultWith(patch)), ALONE).kind).toBe(
      "finished",
    );
  });

  it("the JavaScript fake the eval entry test drives stays finished", () => {
    const none = { state: "unreported", harness: "fake", why: "a fake run" };
    const fake = {
      turns: { state: "reported", value: 1 },
      output: "OK",
      toolCalls: [
        {
          name: "Skill",
          input: {},
          resultText: "",
          outcome: { state: "succeeded" },
        },
      ],
      hooks: [],
      subagents: [],
      usage: { costUsd: none, tokens: none, cacheTokens: none },
    };
    // Guards (P0): the legacy spelling the published entry test uses keeps working.
    expect(classifyRun(done, returning(fake), ALONE).kind).toBe("finished");
  });
});

describe("classifyRun: a parser's result that the port refuses", () => {
  it.each(MALFORMED)(
    "a malformed %s loses the run as parse-failed, naming the field",
    (field, patch) => {
      const reader = returning(resultWith(patch));
      const c = classifyRun(done, reader, ALONE);
      // Guards (P0): a malformed strict field is never scored.
      expect(c.kind === "lost" && c.loss.cause).toEqual({
        kind: "parse-failed",
      });
      // Guards: the reason names the field it is about.
      expect(c.kind === "lost" && c.loss.why).toContain(field);
      // Guards: billing a malformed run never throws, and reads nothing as spent.
      const bill = billedUsageOf(reader.parse, done, "js-harness");
      expect(bill.costUsd.state).toBe("unreported");
    },
  );
});

describe("classifyRun: what a decoded result carries on", () => {
  it("the pre-HookFacts hook list is never read as every hook launched", () => {
    const declared = [{ event: "PreToolUse", source: "./hooks/gate.sh" }];
    const legacy = returning(resultWith({ hooks: [] }));
    const c = classifyRun(done, legacy, { ...ALONE, declared });
    // Guards (P0): a world with hooks and a parser that cannot say whether they ran is lost, never scored.
    expect(c.kind === "lost" && c.loss.cause).toEqual({
      kind: "hook-launch-unknown",
    });
    // Guards: the reason names the harness the reader runs.
    expect(c.kind === "lost" && c.loss.why).toContain("js-harness");
  });

  it("a key the port does not name on a tool call survives to the scorer", () => {
    const call = {
      name: "Bash",
      input: {},
      resultText: "",
      outcome: { state: "succeeded" },
      id: "call_7",
    };
    const c = classifyRun(
      done,
      returning(resultWith({ toolCalls: [call], vendor: { trace: 7 } })),
      ALONE,
    );
    // Guards (P1): decoding drops nothing an adapter's own reader wrote.
    expect(c.kind === "finished" && c.parsed.toolCalls[0]).toMatchObject({
      id: "call_7",
    });
  });
});

describe("lossScope", () => {
  it.each([
    [{ kind: "hook-not-launched", hook: "h", event: "e", exit: 127 }, "case"],
    [{ kind: "hook-launch-unknown" }, "case"],
    [{ kind: "not-started" }, "eval"],
    [{ kind: "setup-failed" }, "eval"],
    [{ kind: "rate-limited" }, "eval"],
    [{ kind: "model-substituted" }, "eval"],
    [{ kind: "timed-out" }, "run"],
    [{ kind: "exited", code: 1 }, "run"],
    [{ kind: "signal", signal: "SIGKILL" }, "run"],
    [{ kind: "harness-error" }, "run"],
    [{ kind: "parse-failed" }, "run"],
    [{ kind: "subagents-cut" }, "run"],
  ] satisfies [LossCause, LossScope][])("%j reaches %s", (cause, scope) => {
    // Guards (P0): only a fact every later run shares stops more than its run;
    // a signal, a crash or one odd output never stops the eval.
    expect(lossScope(cause)).toBe(scope);
  });

  it.each([
    ["ENOENT", "eval"],
    ["EACCES", "eval"],
    ["E2BIG", "case"],
    ["ENOBUFS", "run"],
    ["EAGAIN", "run"],
    ["EMFILE", "run"],
  ] as const)("a spawn that failed with %s reaches %s", (code, scope) => {
    // Guards (P0): a missing binary stops the eval, one case's oversized prompt
    // stops its case, and a process that started (ENOBUFS) or a passing
    // resource limit stops nothing else.
    expect(lossScope({ kind: "not-started", code })).toBe(scope);
  });
});

/** A driver whose verdict is `verdict`, reading no hooks. */
const judging = (
  verdict: NonNullable<LossReader["experimental_runLoss"]>,
): LossReader => ({ parse: clean.parse, experimental_runLoss: verdict });

const ENDS: readonly [string, RunOut][] = [
  ["exit 0", done],
  ["exit 1", { code: 1, stdout: "" }],
  ["timeout", { code: 0, stdout: "", timedOut: true }],
  ["signal", { code: -1, stdout: "", signal: "SIGKILL" }],
  [
    "not started",
    { code: -1, stdout: "", experimental_notStarted: { why: "ENOENT" } },
  ],
];
const VERDICTS: readonly [
  string,
  NonNullable<LossReader["experimental_runLoss"]>,
][] = [
  ["none", () => null],
  ["rate-limited", () => ({ kind: "rate-limited", why: "429" })],
  ["setup-failed", () => ({ kind: "setup-failed", why: "401" })],
  ["harness-error", () => ({ kind: "harness-error", why: "x" })],
  ["subagents-cut", () => ({ kind: "subagents-cut", why: "x" })],
];

describe("classifyRun: every end against every verdict", () => {
  it.each(
    ENDS.flatMap(([end, out]) =>
      VERDICTS.map(([verdict, judge]) => ({ end, verdict, out, judge })),
    ),
  )("an end of $end with a verdict of $verdict", (row) => {
    const loss = lossOf(row.out, judging(row.judge));
    // Guards (P0): a verdict never makes a lost run finished; only a clean
    // exit with no verdict is evidence.
    expect(loss === null).toBe(row.end === "exit 0" && row.verdict === "none");
  });
});

describe("classifyRun: the driver's verdict", () => {
  it("refines a non-zero exit into the cause the driver names", () => {
    const loss = lossOf(
      { code: 1, stdout: "" },
      judging(() => ({ kind: "rate-limited", why: "429" })),
    );
    // Guards: a 429 and a crash both exit 1; the verdict tells them apart.
    expect(loss).toEqual({ cause: { kind: "rate-limited" }, why: "429" });
  });

  it("adds a loss to an exit 0", () => {
    expect(
      lossOf(
        done,
        judging(() => ({ kind: "setup-failed", why: "not logged in" })),
      )?.cause,
    ).toEqual({ kind: "setup-failed" });
  });

  it("a run that never started is not-started whatever the verdict says", () => {
    const out: RunOut = {
      code: -1,
      stdout: "",
      experimental_notStarted: { why: "no binary", code: "ENOENT" },
    };
    // Guards: the verdict is asked only of a run that started.
    expect(
      lossOf(
        out,
        judging(() => ({ kind: "rate-limited", why: "x" })),
      )?.cause,
    ).toEqual({ kind: "not-started", code: "ENOENT" });
  });

  it.each<[string, () => unknown]>([
    [
      "throws",
      (): never => {
        throw new Error("boom");
      },
    ],
    ["returns another kind", () => ({ kind: "finished", why: "" })],
    ["returns a string", () => "lost"],
  ])("a verdict that %s loses the run as harness-error", (_l, f) => {
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the malformed verdict a JavaScript driver can return.
    const loss = lossOf(done, judging(f as never));
    // Guards: a broken driver loses its run; it never crashes the seam or
    // passes a run off as evidence.
    expect(loss?.cause).toEqual({ kind: "harness-error" });
    expect(loss?.why).toMatch(/could not say whether the run was lost/);
  });
});

describe("classifyRun: a driver with only runError", () => {
  it("is asked about an exit 0 alone, as before the verdict existed", () => {
    let asked = 0;
    const legacy: LossReader = {
      parse: clean.parse,
      runError: () => {
        asked += 1;
        return "turn failed";
      },
    };
    // Guards: backwards compatibility: a non-zero exit stays `exited`.
    expect(lossOf({ code: 2, stdout: "" }, legacy)?.cause).toEqual({
      kind: "exited",
      code: 2,
    });
    expect(asked).toBe(0);
    expect(lossOf(done, legacy)).toEqual({
      cause: { kind: "harness-error" },
      why: "turn failed",
    });
  });

  it("is still asked about an exit 0 the verdict had no opinion on", () => {
    const overridden: LossReader = {
      parse: clean.parse,
      experimental_runLoss: () => null,
      runError: () => "my own reason",
    };
    // Guards (back-compat): a driver spread from a built-in one, with only
    // `runError` overridden, still has its reason read.
    expect(lossOf(done, overridden)).toEqual({
      cause: { kind: "harness-error" },
      why: "my own reason",
    });
    // Guards: a verdict that names a cause is kept over `runError`'s.
    expect(
      lossOf(done, {
        ...overridden,
        experimental_runLoss: () => ({ kind: "rate-limited", why: "429" }),
      })?.cause,
    ).toEqual({ kind: "rate-limited" });
  });

  it("a runError that throws loses the run as harness-error", () => {
    const loss = lossOf(done, {
      parse: clean.parse,
      runError: () => {
        throw new Error("bad");
      },
    });
    expect(loss?.cause).toEqual({ kind: "harness-error" });
  });
});

describe("classifyRun: what a runner written in JavaScript hands back", () => {
  it("a run marked not started beats its exit 0", () => {
    const loss = lossOf(
      { code: 0, stdout: "", experimental_notStarted: { why: "no binary" } },
      clean,
    );
    // Guards: a runner's "never started" is read first, whatever code it set.
    expect(loss?.cause).toEqual({ kind: "not-started" });
    expect(loss?.why).toContain("no binary");
  });

  it("a malformed not-started still reads as not started", () => {
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the shape a JavaScript runner can hand back.
    const out = { code: 0, stdout: "", experimental_notStarted: 1 } as never;
    expect(lossOf(out, clean)?.cause).toEqual({ kind: "not-started" });
  });

  it.each([null, -1, "1"])("a code of %j reads as a signal", (code) => {
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the shape a JavaScript runner can hand back.
    const out = { code, stdout: "" } as never;
    // Guards (P0): a killed process never reads as an exit; a signal stops
    // nothing beyond its own run.
    expect(lossOf(out, clean)?.cause.kind).toBe("signal");
  });
});
