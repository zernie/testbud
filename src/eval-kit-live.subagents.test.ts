/**
 * A run that starts subagents, through the live run port
 * (`./eval-kit-live.ts`) on every registered harness: what the scorer reads of
 * them, and what the run answered and spent: the adapter's own runner is replaced by one
 * that prints a recorded transcript, so the harness's real parser and the
 * port's real `Run` builder read it, and no model is called.
 */
import { expect, it } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import type { RunOut } from "./core/eval-driver.js";
import type { Facts } from "./core/harness-driver.js";
import type { Run, RunSubagent } from "./core/eval-kit/run.js";
import { liveRunPort, type LivePortOptions } from "./eval-kit-live.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";
import { suite } from "./testing/harnesses.test-support.js";
import { servedLedger } from "./core/served-model.js";
import { testProc } from "./eval.test-support.js";
import { uncancelled } from "./core/eval-kit/fake-run.test-support.js";
import {
  SUBAGENT_RETURN,
  backgroundStream,
  subagentStream,
} from "./subagent-stream.test-support.js";

type Live = LivePortOptions["live"];

/** `live` with a runner that prints `stdout` and exits 0. */
const printing = (live: Live, stdout: string): Live => ({
  ...live,
  evalDriver: {
    ...live.evalDriver,
    runner: (): Promise<RunOut> => Promise.resolve({ code: 0, stdout }),
  },
});

/** What a scorer reads of one run of `adapter` whose output is `stdout`. */
interface Read {
  readonly toolCalls: Run["toolCalls"];
  readonly subagents: Facts<RunSubagent>;
  readonly output: string;
  readonly tokens: Run["usage"]["tokens"];
}

/** The tool calls and subagents of one run of `adapter` whose output is `stdout`. */
async function readOf(adapter: HarnessAdapter, stdout: string): Promise<Read> {
  if (!adapter.harnessTesting) throw new Error("not a live adapter");
  const live = printing(await adapter.liveDriver(), stdout);
  const port = liveRunPort({
    runtime: adapter.runtime,
    live,
    place: { sandbox: { dangerouslyUnsandboxed: "unit test: a fake runner" } },
    host: undefined,
    proc: testProc(),
    machine: evalKitMachine,
    declaredHooks: () => [],
    served: servedLedger(),
  });
  await port.begin?.(1, []);
  return port.run(
    { prompt: "review app.js" },
    (run) =>
      Promise.resolve({
        toolCalls: run.toolCalls,
        subagents: run.experimental_subagents,
        output: run.output,
        tokens: run.usage.tokens,
      }),
    uncancelled(),
  );
}

/** A streamed run that answered while its subagent worked, then again, ended as `killed` says. */
const twiceAnswered = (killed: object): string =>
  ["working", "LAST"]
    .map((result) =>
      JSON.stringify({
        type: "result",
        num_turns: 1,
        result,
        usage: { input_tokens: 10, output_tokens: 5 },
        modelUsage: {
          m: {
            inputTokens: 40,
            outputTokens: 20,
            cacheCreationInputTokens: 0,
            cacheReadInputTokens: 0,
          },
        },
        subagent_stats: { spawned: 1, killed },
      }),
    )
    .join("\n");

/** A streamed run whose agent answered and started no subagent. */
const QUIET_STREAM = [
  { type: "assistant", message: { content: [{ type: "text", text: "ok" }] } },
  { type: "result", num_turns: 1, result: "ok" },
]
  .map((e) => JSON.stringify(e))
  .join("\n");

/** The same run on the other harness: one reply, one completed turn. */
const QUIET_JSONL = [
  {
    type: "item.completed",
    item: { id: "i1", type: "agent_message", text: "ok" },
  },
  { type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } },
]
  .map((e) => JSON.stringify(e))
  .join("\n");

/** The same harness's run that handed work to a subagent, then answered. */
const COLLAB_JSONL = [
  { type: "item.completed", item: { type: "agent_message", text: "working" } },
  { type: "item.completed", item: { type: "collab_tool_call", tool: "wait" } },
  { type: "item.completed", item: { type: "agent_message", text: "LAST" } },
  {
    type: "turn.completed",
    usage: { input_tokens: 9, cached_input_tokens: 2, output_tokens: 1 },
  },
]
  .map((e) => JSON.stringify(e))
  .join("\n");

suite("a run that starts subagents, through the live run port", {
  "claude-code": (adapter) => {
    it("the scorer reads the last answer and every agent's tokens", async () => {
      const read = await readOf(adapter, twiceAnswered({ system: 0 }));
      // Guards (P0): a scorer never grades what the agent said while waiting.
      expect(read.output).toBe("LAST");
      expect(read.tokens).toEqual({
        state: "reported",
        value: { input: 40, output: 20 },
      });
    });
    it("a run whose subagent the harness cut is lost, by name", async () => {
      // Guards (P0): an answer given without its helpers never reaches a scorer.
      await expect(
        readOf(adapter, twiceAnswered({ system: 1 })),
      ).rejects.toMatchObject({ cause: { kind: "subagents-cut" } });
    });
    it("lists the subagent the run started: its name, its own calls, its return", async () => {
      const facts = (await readOf(adapter, subagentStream())).subagents;
      // Guards: a subagent the transcript shows reaches the scorer whole.
      expect(facts.observable).toBe(true);
      if (!facts.observable) return;
      expect(facts.items.map((s) => s.name)).toEqual(["reviewer"]);
      expect(facts.items[0]?.toolCalls.map((c) => c.name)).toEqual([
        "Read",
        "Bash",
      ]);
      expect(facts.items[0]?.output).toEqual({
        state: "reported",
        value: SUBAGENT_RETURN,
      });
    });
    it("a background subagent's return is its report, or a reason, never the receipt", async () => {
      const outputOf = async (end: object) => {
        const stream = backgroundStream(end);
        const facts = (await readOf(adapter, stream)).subagents;
        return facts.observable ? facts.items.map((s) => s.output) : facts;
      };
      const report = { status: "completed", summary: SUBAGENT_RETURN };
      // Guards (P0): a scorer never grades the launch receipt as the answer.
      expect(await outputOf({ ...report, summary_is_report: true })).toEqual([
        { state: "reported", value: SUBAGENT_RETURN },
      ]);
      // Guards (P0): a summary that is no report (the task's description) is
      // not handed out as one.
      expect(await outputOf(report)).toMatchObject([
        { state: "unreported", harness: adapter.name },
      ]);
    });
    it("says no subagent ran, as an observable empty list, when none did", async () => {
      const facts = (await readOf(adapter, QUIET_STREAM)).subagents;
      // Guards: "none ran" on a harness that reads subagents is a list, not a gap.
      expect(facts).toEqual({ observable: true, items: [] });
    });
  },
  codex: (adapter) => {
    it("cannot tell, rather than an empty list that reads as none ran", async () => {
      const read = await readOf(adapter, QUIET_JSONL);
      // Guards: the run's tool calls were captured, so the subagent gap is
      // the parser's own and not the absent-stream gap.
      expect(read.toolCalls.observable).toBe(true);
      // Guards: a harness testbud reads no subagent from never reports "none ran".
      expect(read.subagents).toMatchObject({
        observable: false,
        harness: adapter.name,
      });
    });
    it("the scorer reads the last answer, and no token count that leaves a subagent out", async () => {
      const read = await readOf(adapter, COLLAB_JSONL);
      // Guards (P0): a scorer never grades what the agent said while waiting.
      expect(read.output).toBe("LAST");
      // Guards (P1): the run's own agent's tokens are never shown as the run's.
      expect(read.tokens.state).toBe("unreported");
    });
  },
});
