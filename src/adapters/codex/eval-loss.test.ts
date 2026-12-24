/**
 * `codexRunLoss` and `codexRunOut` (`./eval-loss.ts`): a Codex run is lost to
 * a rate limit only when its turn failed or it exited non-zero with the
 * harness's own limit wording; an `error` the turn recovered from is no loss;
 * and a spawn that failed says whether the process ever started.
 */
import { describe, expect, it } from "vitest";

import type { RunOut } from "../../entries/harness/kit.js";
import { codexRunLoss, codexRunOut, type CodexSpawn } from "./eval-loss.js";

const STRAIGHT =
  "You've hit your usage limit. Upgrade or try again at 8:37 AM.";
const CURLY =
  "You\u2019ve hit your usage limit. Upgrade or try again at 8:37 AM.";

const error = (message: string): string =>
  JSON.stringify({ type: "error", message });
const failed = (message: string): string =>
  JSON.stringify({ type: "turn.failed", error: { message } });
const COMPLETED = JSON.stringify({ type: "turn.completed", usage: {} });

const run = (code: number, ...lines: string[]): RunOut => ({
  code,
  stdout: lines.join("\n"),
});

// Verbatim from `codex exec --json` (codex-cli 0.153.0) run with an empty
// CODEX_HOME and no key: retries, then a failed turn, then exit 1.
const UNAUTH_RETRY =
  "Reconnecting... 2/5 (unexpected status 401 Unauthorized: Missing bearer or basic authentication in header, url: wss://api.openai.com/v1/responses, cf-ray: a6c5210e3d883cb4-IAD)";
const UNAUTH =
  "unexpected status 401 Unauthorized: Missing bearer or basic authentication in header, url: https://api.openai.com/v1/responses, cf-ray: a6c521684ef056c8-IAD, request id: req_88c682ccda6146dea0bf7100afd947db";

const ROWS: readonly [string, RunOut, string | null][] = [
  [
    "a logged-out codex: retries, then the turn fails on a 401",
    run(1, error(UNAUTH_RETRY), error(UNAUTH), failed(UNAUTH)),
    "setup-failed",
  ],
  [
    "a 401 retried past, then the turn fails on something else",
    run(1, error(UNAUTH_RETRY), failed("stream disconnected")),
    "harness-error",
  ],
  [
    "a usage limit (straight apostrophe), turn failed",
    run(1, error(STRAIGHT), failed(STRAIGHT)),
    "rate-limited",
  ],
  [
    "a usage limit (curly apostrophe), turn failed",
    run(1, error(CURLY), failed(CURLY)),
    "rate-limited",
  ],
  [
    "retries that gave up on a 429",
    run(1, failed("exceeded retry limit, last status: 429 Too Many Requests")),
    "rate-limited",
  ],
  [
    "a limit refusal",
    run(1, error("Rate limit exceeded: try again in 20s")),
    "rate-limited",
  ],
  [
    "a usage limit on exit 1 with no turn.failed",
    run(1, error(STRAIGHT)),
    "rate-limited",
  ],
  [
    "another error on a failed turn",
    run(1, failed("stream disconnected")),
    "harness-error",
  ],
  [
    "a 429 named in other words",
    run(1, failed("stream error: 429 Too Many Requests")),
    "harness-error",
  ],
  [
    "an error the turn recovered from, exit 0",
    run(0, error(STRAIGHT), COMPLETED),
    null,
  ],
  [
    "an error with no completion, exit 0",
    run(0, error(STRAIGHT)),
    "harness-error",
  ],
  ["a clean turn", run(0, COMPLETED), null],
  ["no events", run(0), null],
  [
    "the limit wording inside an agent message",
    run(
      0,
      JSON.stringify({
        type: "item.completed",
        item: { type: "agent_message", text: STRAIGHT },
      }),
      COMPLETED,
    ),
    null,
  ],
];

describe("codexRunLoss", () => {
  it.each(ROWS)("%s reads as %s", (_name, out, kind) => {
    // Guards (P0): only a turn that failed, or a run that exited non-zero, is
    // read as a limit, so an eval stops only on a limit the run did not
    // survive; what the agent wrote never decides it.
    expect(codexRunLoss(out)?.kind ?? null).toBe(kind);
  });

  it("keeps Codex's own words", () => {
    expect(codexRunLoss(run(1, failed(STRAIGHT)))?.why).toContain(
      "usage limit",
    );
  });
});

const spawnError = (code: string): Error =>
  Object.assign(new Error(`spawnSync codex ${code}`), { code });
const spawn = (patch: Partial<CodexSpawn>): CodexSpawn => ({
  status: null,
  signal: null,
  stdout: "",
  stderr: "",
  ...patch,
});

describe("codexRunOut", () => {
  it.each(["ENOENT", "EACCES", "E2BIG", "EAGAIN"])(
    "a spawn that failed with %s never started, and carries its code",
    (code) => {
      const out = codexRunOut(spawn({ error: spawnError(code) }));
      // Guards: the code decides the reach (`lossScope`), so it is kept.
      expect(out.experimental_notStarted?.code).toBe(code);
      expect(out.experimental_notStarted?.why).toContain(
        "codex could not start",
      );
    },
  );

  it("ENOBUFS is a run that started, ended by a signal", () => {
    const out = codexRunOut(
      spawn({ signal: "SIGTERM", stdout: "{}", error: spawnError("ENOBUFS") }),
    );
    // Guards (P0): the process ran and was billed; it is one lost run, never
    // a failed start that stops the eval.
    expect(out.experimental_notStarted).toBeUndefined();
    expect(out.signal).toBe("SIGTERM");
    expect(out.stderr).toContain("ENOBUFS");
  });

  it("ETIMEDOUT is the timeout's kill", () => {
    const out = codexRunOut(
      spawn({ signal: "SIGKILL", error: spawnError("ETIMEDOUT") }),
    );
    expect(out.timedOut).toBe(true);
    expect(out.experimental_notStarted).toBeUndefined();
  });

  it("an exit keeps its code; a kill is -1 with its signal", () => {
    expect(codexRunOut(spawn({ status: 0, stdout: COMPLETED }))).toEqual({
      code: 0,
      stdout: COMPLETED,
      stderr: "",
    });
    expect(codexRunOut(spawn({ signal: "SIGKILL" }))).toMatchObject({
      code: -1,
      signal: "SIGKILL",
    });
  });

  it("a spawn error with no code still never started", () => {
    const out = codexRunOut(spawn({ error: new Error("odd") }));
    expect(out.experimental_notStarted).toEqual({
      why: "codex could not start: odd",
    });
  });
});

// Verbatim stderr of a `codex exec` that would not start on its config: an
// unknown key on 0.153.0 and on 0.180.0, and a value of the wrong type.
it.each([
  [
    "WARNING: proceeding\nError loading config.toml: unknown configuration field `nope` in -c/--config override\n",
    "codex: unknown configuration field `nope` in -c/--config override",
  ],
  [
    "Error: unknown configuration field `nope` for -c/--config. Use a dedicated flag or set the key in config.toml.",
    "codex: unknown configuration field `nope` for -c/--config. Use a dedicated flag or set the key in config.toml.",
  ],
  [
    "Error loading config.toml: invalid type: integer `5`, expected a string\nin `model_reasoning_effort`\n\n",
    "codex: invalid type: integer `5`, expected a string in `model_reasoning_effort`",
  ],
])(
  "a config codex refuses stops the eval, in its own words: %j",
  (stderr, why) => {
    // Guards: every trial was lost to it, one by one, with nothing said of why.
    expect(codexRunLoss({ code: 1, stdout: "", stderr })).toEqual({
      kind: "setup-failed",
      why,
    });
    // Guards: silent on a run that started, or that failed on something else.
    expect(codexRunLoss({ code: 0, stdout: "", stderr })).toBeNull();
    expect(
      codexRunLoss({ code: 1, stdout: "", stderr: "Error: broken pipe" }),
    ).toBeNull();
  },
);
