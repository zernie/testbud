/**
 * Which model ids Claude Code's stream-json prints for one run, on the real
 * binary against the scripted mock model (no key, no cost), with a stand-in
 * endpoint that answers under another id than the one asked for
 * (`./served-id-proxy.test-support.ts`).
 *
 * The facts this pins, because the served-model rule is built on them:
 * - the `system`/`init` line's `model` is the REQUEST-side spelling (the id
 *   the CLI resolved the `--model` flag to), whatever the endpoint answers;
 * - each top-level `assistant` line's `message.model` is what the ENDPOINT
 *   answered, so a dated snapshot or another model shows up there and only
 *   there.
 * So the two are different spellings of different things: comparing them
 * would call a clean run with a dated snapshot "substituted".
 */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { describe, expect } from "vitest";

import { lostEvidenceIn } from "../../core/eval-report-failures.js";
import { type AgentRunArgs, type RunOut } from "../../eval.js";
import {
  buildAgentArgs,
  closedRun,
  resolveSpawnEnv,
} from "../../eval-agent-spawn.js";
import { runEvalWith } from "../../eval.test-support.js";
import { startMock } from "../../mock-model.js";
import { testWithBinary } from "../../testing/binaries.test-support.js";
import { claudeCodeRuntime } from "./runtime.js";
import {
  startServedIdProxy,
  type ServedIdFor,
} from "./served-id-proxy.test-support.js";
import { servedModelOf } from "./served-model.js";

/** One `claude -p` run against `baseUrl`, the way `spawnAgent` starts it. */
function runAgainst(baseUrl: string, a: AgentRunArgs): Promise<RunOut> {
  return new Promise<RunOut>((done) => {
    const env = {
      ...resolveSpawnEnv(a, process.env),
      ...claudeCodeRuntime.wireMock(baseUrl).env,
    };
    const child = spawn(claudeCodeRuntime.agentBinary, buildAgentArgs(a), {
      cwd: a.cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d: Buffer) => (stdout += d.toString()));
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
    child.on("close", (code, signal) => {
      done(closedRun({ code, signal, timedOut: false, stdout, stderr }));
    });
  });
}

/** A one-turn script: the model says "ok". */
const SAY_OK = Array.from({ length: 4 }, () => ({ text: "ok" }));

/**
 * Run "say ok" on `model` behind a proxy that answers as `served` says, the
 * mock answering by `script`.
 */
async function servedRun(
  model: string,
  served: ServedIdFor,
  script: Parameters<typeof startMock>[0] = SAY_OK,
): Promise<RunOut> {
  const mock = await startMock(script);
  const proxy = await startServedIdProxy(mock.url, served);
  const cwd = mkdtempSync(join(tmpdir(), "served-model-"));
  try {
    return await runAgainst(proxy.url, {
      task: "say ok",
      cwd,
      model,
      tools: ["Read"],
      timeoutMs: 120_000,
    });
  } finally {
    proxy.close();
    mock.close();
    rmSync(cwd, { recursive: true, force: true });
  }
}

/** The parts of a stream-json line these tests read. */
const LineSchema = Schema.Struct({
  type: Schema.optional(Schema.String),
  subtype: Schema.optional(Schema.String),
  model: Schema.optional(Schema.String),
  parent_tool_use_id: Schema.optional(Schema.NullOr(Schema.String)),
  message: Schema.optional(
    Schema.Struct({ model: Schema.optional(Schema.String) }),
  ),
});
const decodeLine = Schema.decodeUnknownOption(
  Schema.fromJsonString(LineSchema),
);

/** The init line's model and every top-level assistant line's `message.model`. */
function printedIds(stdout: string): {
  readonly init: string | undefined;
  readonly assistant: readonly (string | undefined)[];
} {
  const all = stdout.split("\n").flatMap((l) => Option.toArray(decodeLine(l)));
  const init = all.find((l) => l.type === "system" && l.subtype === "init");
  const assistant = all
    .filter(
      (l) => l.type === "assistant" && (l.parent_tool_use_id ?? null) === null,
    )
    .map((l) => l.message?.model);
  return { init: init?.model, assistant };
}

// Guards: testbud#984 — where CI requires claude, a missing or broken claude
// fails these tests by name instead of skipping them.
const gate = testWithBinary(claudeCodeRuntime.agentBinary);

const ECHO: ServedIdFor = (_n, asked) => asked;

describe("the model ids Claude Code's stream-json prints, on the real binary", () => {
  gate(
    "an endpoint that echoes the request: init and assistant agree",
    async () => {
      const out = await servedRun("claude-sonnet-5-5", ECHO);
      expect(out.code).toBe(0);
      const ids = printedIds(out.stdout);
      expect(ids.init).toBe("claude-sonnet-5-5");
      expect(ids.assistant.length).toBeGreaterThan(0);
      expect(new Set(ids.assistant)).toEqual(new Set(["claude-sonnet-5-5"]));
    },
  );

  gate(
    "an endpoint that answers with a dated snapshot: init keeps the request's spelling, assistant prints the snapshot",
    async () => {
      const out = await servedRun(
        "claude-sonnet-5-5",
        (_n, asked) => `${asked}-20261001`,
      );
      expect(out.code).toBe(0);
      const ids = printedIds(out.stdout);
      // Guards: init.model is the request-side spelling, so it can never be
      // compared with what answered.
      expect(ids.init).toBe("claude-sonnet-5-5");
      expect(new Set(ids.assistant)).toEqual(
        new Set(["claude-sonnet-5-5-20261001"]),
      );
    },
  );

  gate(
    "an endpoint that answers as another model: only the assistant line shows it",
    async () => {
      const out = await servedRun("claude-sonnet-5-5", () => "claude-other");
      expect(out.code).toBe(0);
      const ids = printedIds(out.stdout);
      expect(ids.init).toBe("claude-sonnet-5-5");
      // Guards: the served id reaches stream-json on the assistant line, the
      // one place the served-model reader looks.
      expect(new Set(ids.assistant)).toEqual(new Set(["claude-other"]));
    },
  );
});

describe("the served-model reader, on the real binary's stream", () => {
  gate("asked from init, answered from the turns", async () => {
    // Two printed turns: a Read, then "ok". Claude Code's first main-loop
    // request (n = 0) prints no assistant line, so the tool turn is n = 1
    // and the answer n = 2; the endpoint switches models between them.
    const out = await servedRun(
      "claude-sonnet-5-5",
      (n, asked) => (n <= 1 ? asked : "claude-other"),
      [
        { tool: "Read", input: { file_path: "a.txt" } },
        { text: "ok" },
        { text: "ok" },
        { text: "ok" },
      ],
    );
    expect(out.code).toBe(0);
    // Guards (P0): a run whose turns two models answered reports both, off
    // the binary's real output rather than a hand-written stream.
    expect(servedModelOf(out.stdout)).toEqual({
      state: "reported",
      value: {
        asked: { model: "claude-sonnet-5-5" },
        answered: [{ model: "claude-sonnet-5-5" }, { model: "claude-other" }],
      },
    });
  });
});

/**
 * A three-trial eval on `claude-sonnet-5-5` against one mock behind a proxy
 * that answers as `served` says, its request count running across trials.
 */
async function evalThrough(served: ServedIdFor) {
  const mock = await startMock(
    Array.from({ length: 12 }, () => ({ text: "ok" })),
  );
  const proxy = await startServedIdProxy(mock.url, served);
  let runs = 0;
  try {
    const report = await runEvalWith(
      {
        name: "served",
        arms: { only: {} },
        task: "say ok",
        model: "claude-sonnet-5-5",
        measure: () => ({ ran: true }),
        trials: 3,
        spacingSec: 0,
        env: { kind: "local", inherit: "none" },
        sandbox: {
          dangerouslyUnsandboxed: "a stand-in runner against a mock model",
        },
      },
      (a) => {
        runs++;
        return runAgainst(proxy.url, a);
      },
    );
    return { report, runs };
  } finally {
    proxy.close();
    mock.close();
  }
}

describe("model-substituted, on the real binary", () => {
  gate(
    "a dated snapshot answering every trial is the same model: the eval completes",
    async () => {
      const { report, runs } = await evalThrough(
        (_n, asked) => `${asked}-20261001`,
      );
      // Guards (P0): the request's spelling is never compared with the
      // endpoint's, so a clean eval on a dated snapshot never stops.
      expect(lostEvidenceIn(report)).toBeUndefined();
      expect(runs).toBe(3);
    },
    120_000,
  );

  gate(
    "an endpoint that switches models after the first trial stops the eval",
    async () => {
      // Each trial makes two main-loop requests and prints the second, so
      // requests 0 and 1 are the first trial's.
      const { report, runs } = await evalThrough((n, asked) =>
        n <= 1 ? asked : "claude-other",
      );
      // Guards (P0): the usage-cap case: the second trial is lost, the third
      // never starts, and the eval is incomplete.
      expect(runs).toBe(2);
      expect(lostEvidenceIn(report)).toBeDefined();
      const lost = Object.values(report.arms).flatMap((a) => a?.lost ?? []);
      expect(lost.map((l) => l.why).join("\n")).toMatch(/claude-other/);
    },
    120_000,
  );
});
