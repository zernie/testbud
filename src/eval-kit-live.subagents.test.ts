/**
 * `run.experimental_subagents` through the live run port (`./eval-kit-live.ts`)
 * on every registered harness: the adapter's own runner is replaced by one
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
  await port.begin?.(1);
  return port.run(
    { prompt: "review app.js" },
    (run) =>
      Promise.resolve({
        toolCalls: run.toolCalls,
        subagents: run.experimental_subagents,
      }),
    uncancelled(),
  );
}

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

suite("run.experimental_subagents through the live run port", {
  "claude-code": (adapter) => {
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
      expect(facts.items[0]?.output).toBe(SUBAGENT_RETURN);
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
  },
});
