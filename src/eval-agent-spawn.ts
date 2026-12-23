/**
 * The real agent spawn of the eval tier, and the environment it runs in: the
 * harness the tier drives (`EVAL_RUNTIME`), the `claude` argv, the effort and
 * start guards around the spawn, the scrubbed env and throwaway HOME a trial
 * runs with, and the harness binary's version. Shared by the audit's
 * trigger rate (`./eval.ts`) and the eval kit's placed runs (`./eval-probe-place.ts`),
 * so neither reaches into the other for it.
 */
import { execSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";

import {
  claudeCodeRuntime,
  claudeToolFlags,
} from "./adapters/claude-code/runtime.js";
import type { ChildRun } from "./core/child-run.js";
import type { AgentRunArgs, AgentRunner, RunOut } from "./core/eval-driver.js";
import { refuseOutsideRunner } from "./core/eval-load-phase.js";
import { refuseUnderForeignRunner } from "./core/foreign-runner.js";
import {
  keptHomeCopy,
  keptHomePaths,
  scrubbedRunEnv,
  withoutSessionIdentity,
  type HomeFiles,
  type HomeSeed,
  type LocalRunEnv,
} from "./core/run-env.js";
import type { HarnessRuntime, KeptHomeFile } from "./core/runtime.js";
import { StartFailure } from "./core/start-failure.js";
import { claudeResultOf, claudeRunLoss } from "./eval-run-loss.js";
import { HOOK_EVENTS_FLAG, reachedModel } from "./harness-test.js";
import { worldHost } from "./host/world-host.io.js";

/**
 * The harness the eval tier spawns. ONE binding on purpose: the paid tier is
 * still wired to the Claude Code runner rather than chosen through the adapter's
 * eval driver (#325), and every fact this file needs about that harness — its
 * binary, its version key, which env a child may inherit — is read off this
 * runtime's port fields, never spelled here.
 */
export const EVAL_RUNTIME: HarnessRuntime = claudeCodeRuntime;

/**
 * Resolve the environment a trial's subprocess actually runs with — the
 * SECURITY-CRITICAL decision behind `env: { kind: "local", inherit: "none" }`. When `replaceEnv` is set, the
 * scrubbed `env` is the COMPLETE environment, so the real `$HOME` and inherited
 * secrets are DROPPED; otherwise `env` is an overlay on `base`. In BOTH, the
 * harness's declared session identity (`runEnv.sessionIdentity`) is removed: a
 * run started from inside a live session must not run as that session, scrubbed
 * or not. Extracted from the `v8 ignore`d `spawnAgent` so the one line that
 * enforces the scrub is both unit- and behaviourally-tested — a regression to an
 * always-merge would otherwise silently defeat ephemerality and leak the host
 * environment into an untrusted, model-driven run.
 */
export function resolveSpawnEnv(
  a: Pick<AgentRunArgs, "env" | "replaceEnv" | "effort" | "timeoutMs">,
  base: Readonly<NodeJS.ProcessEnv>,
): NodeJS.ProcessEnv {
  const resolved = a.replaceEnv ? (a.env ?? {}) : { ...base, ...a.env };
  return {
    ...pinEffortEnv(
      withoutSessionIdentity(resolved, EVAL_RUNTIME.runEnv),
      a.effort,
    ),
    [SUBAGENT_WAIT_ENV_VAR]: String(Math.ceil(a.timeoutMs)),
  };
}

/**
 * How long, in ms after the agent's last turn, `claude -p` waits for the
 * subagents still working in the background before it stops them and exits 0.
 * Pinned to the run's own time limit, over whatever the shell or the eval's
 * env says: `timeoutMs` is then the one limit a run has, and a run that
 * exceeds it is lost as `timed-out` rather than answered without its helpers.
 */
export const SUBAGENT_WAIT_ENV_VAR = "CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS";

/**
 * The env var name the harness reads for the reasoning budget. It sits ABOVE the
 * `--effort` flag in the CLI's own precedence chain, so passing the flag alone
 * does NOT pin the level.
 */
export const EFFORT_ENV_VAR = "CLAUDE_CODE_EFFORT_LEVEL";

/**
 * Pin the effort the run actually gets, so the recorded effort is the effort
 * that ran.
 *
 * WHY THIS EXISTS AND WHY IT IS NOT OPTIONAL. Effort has THREE inputs — the
 * `--effort` flag, the `effortLevel` settings key, and `CLAUDE_CODE_EFFORT_LEVEL`
 * — and the env var wins over the flag. The default (inherited) spawn env
 * carries the caller's whole environment, so an ambient
 * `CLAUDE_CODE_EFFORT_LEVEL=max` in the author's shell reaches the run unless
 * something removes it. Without this pin,
 * hashing effort into the lock would make the lock CONFIDENTLY WRONG: it would
 * record `low` over a run that executed at `max` — the exact defect the feature
 * exists to prevent, reintroduced by the fix for it.
 *
 * Both directions matter, so both are handled:
 *  - effort DECLARED  → set the var, overriding whatever the shell had.
 *  - effort OMITTED   → DELETE an inherited var, so "omit" means the harness
 *                       default rather than "whatever this machine happened to
 *                       export". An omitted effort must not be a hidden input.
 */
export function pinEffortEnv(
  env: NodeJS.ProcessEnv,
  effort: string | number | undefined,
): NodeJS.ProcessEnv {
  // Rebuilt WITHOUT the key rather than deleting or assigning `undefined`:
  // omission has to be provable here, and whether a spawn drops an
  // `undefined`-valued env entry is a Node-version detail we should not lean on.
  const { [EFFORT_ENV_VAR]: _inherited, ...rest } = env;
  return effort === undefined
    ? rest
    : { ...rest, [EFFORT_ENV_VAR]: String(effort) };
}

/**
 * The harness's own rejection of an `--effort` value, or null. Pure.
 *
 * The CLI does NOT fail on a bad level — it prints this to stderr and silently
 * runs at its default. That silent substitution is precisely the bug class this
 * feature addresses (a number produced by a configuration nobody asked for), so
 * a rejected value must never become a sample. Matched on the binary's own
 * wording: the CLI prints no structure for it.
 */
export function effortRejection(out: RunOut): string | null {
  const text = `${out.stderr ?? ""}\n${out.stdout}`;
  const m = /Unknown --effort value[^\n]*/.exec(text);
  return m ? m[0].trim() : null;
}

/**
 * Wrap a runner so a run the harness rejected on `--effort` FAILS LOUDLY.
 *
 * Applied ONCE, around the real runner, rather than as a guard repeated at each
 * of the five `runner(...)` call sites — a guard per call site is the shape that
 * left four of five compilers unprotected in #173.
 *
 * It THROWS rather than counting the trial as `runError`. A `runError` trial is
 * dropped from the denominator, which is right for a transient (a rate limit) and
 * wrong here: an unusable effort value is deterministic and repeatable, so every
 * trial fails it and the run would report a rate computed over ZERO samples. A
 * configuration mistake should stop the run and name itself.
 */
export function withEffortGuard(runner: AgentRunner): AgentRunner {
  // 🔴 DELIBERATELY NOT `async`. An `async` wrapper turns the wrapped runner's
  // SYNCHRONOUS throws into rejected promises, and the real runner refuses
  // synchronously on purpose — `refuseUnderForeignRunner` / `refuseOutsideRunner`
  // stop a paid eval from billing when a foreign test runner collects it. Making
  // this `async` silently downgraded those refusals from "throws at the call" to
  // "returns a promise that rejects", which `assert.throws` cannot see and an
  // un-awaited caller would not notice. Caught by the full suite, not by the
  // targeted one; pinned below by `withEffortGuard preserves a SYNCHRONOUS throw`.
  return (a) => {
    const pending = runner(a);
    return pending.then((out) => {
      const rejection = effortRejection(out);
      if (rejection !== null) {
        throw new StartFailure(
          `the harness rejected effort ${JSON.stringify(a.effort)}: ${rejection}`,
          { kind: "setup-failed" },
        );
      }
      return out;
    });
  };
}

/**
 * Build the real runner's argv. Pure and exported so the FLAGS are provable —
 * `spawnAgentRaw` is `v8 ignore`d (it spawns a subprocess), so an argv assembled
 * inline there could not be asserted at all. Mirrors `buildCodexArgs`.
 */
export function buildAgentArgs(a: AgentRunArgs): string[] {
  return [
    "-p",
    a.task,
    // stream-json (+ --verbose, required with -p) so the per-turn tool_use
    // events survive into `ctx.toolCalls` — the unified Trace, same as the
    // harness tier. The terminal `result` event still carries num_turns/output.
    "--output-format",
    "stream-json",
    "--verbose",
    // Each hook's `hook_response` in the stream, so `trace.hooks` records what
    // the hooks did rather than [] by omission (#770).
    HOOK_EVENTS_FLAG,
    ...(a.model === undefined ? [] : ["--model", a.model]),
    ...(a.effort !== undefined ? ["--effort", String(a.effort)] : []),
    // The run's own share of `maxCostUsd`: past it the CLI ends the turn and
    // still reports `total_cost_usd`, which a run killed by the timeout cannot.
    ...(a.maxBudgetUsd !== undefined
      ? ["--max-budget-usd", String(a.maxBudgetUsd)]
      : []),
    ...permissionFlags(a),
    ...(a.pluginDirs ?? []).flatMap((d) => ["--plugin-dir", resolve(d)]),
    ...(a.settingsFile === undefined ? [] : ["--settings", a.settingsFile]),
  ];
}

/**
 * A run with no tool (`experimental_noTools`, the judge turn): no built-in
 * tool exists, no MCP server but the built-in ones loads, and any call left
 * is denied rather than accepted.
 */
const NO_TOOL_FLAGS: readonly string[] = [
  "--permission-mode",
  "dontAsk",
  "--tools",
  "",
  // eslint-disable-next-line local/no-rule-ids -- a Claude Code CLI flag that contains the words of a rule id, not the rule
  "--strict-mcp-config",
];

/**
 * What the run may do with tools: none at all, or its tool lists, in the mode
 * somebody named. With none named no mode is passed, so the CLI starts in the
 * mode its settings say, which the init line then reports. Pure.
 */
function permissionFlags(
  a: Pick<
    AgentRunArgs,
    | "availableTools"
    | "allowedTools"
    | "permissionMode"
    | "experimental_noTools"
  >,
): readonly string[] {
  if (a.experimental_noTools === true) return NO_TOOL_FLAGS;
  const { availableTools: tools, allowedTools = [] } = a;
  return [
    ...(a.permissionMode === undefined
      ? []
      : ["--permission-mode", a.permissionMode]),
    ...claudeToolFlags({ tools, allowedTools }),
  ];
}

/**
 * Why a run never reached the model for a cause every run shares, or null.
 * A run that exited non-zero with no `assistant` event and no `result` event
 * asked the model nothing (the CLI refused its command line or its
 * configuration), and scored as a trial it reads as a miss on every check
 * that needs output and a pass on every bound it cannot break.
 *
 * A `result` event does not prove the model was asked (testbud#645): logged
 * out, Claude Code exits 0 with a result that is an error, 0 ms of API time
 * and 0 tokens (`claudeRunLoss` reads it as `setup-failed`). A prompt a
 * `UserPromptSubmit` hook blocked also has 0 ms and 0 tokens, but no error,
 * and stays a scored outcome (measured on 2.1.332).
 *
 * NOT a start failure, each lost as one run (`classifyRun`): a run a signal
 * ended or the timeout killed (it may have been killed for a reason of its
 * own, an OOM kill), a refused connection (`api_error_status: null`) and a
 * 5xx, which may not repeat, and a rate limit, which the retry loop handles.
 * A run the runner says never started is named by the classifier too.
 */
export function startFailure(out: Readonly<RunOut>): string | null {
  if (out.experimental_notStarted !== undefined) return null;
  const verdict = claudeRunLoss(out);
  if (claudeResultOf(out) !== undefined)
    return verdict?.kind === "setup-failed" ? verdict.why : null;
  return verdict === null ? exitedBeforeModel(out) : null;
}

/** Why a run that printed no `result` never reached the model, or null. Pure. */
function exitedBeforeModel(out: Readonly<RunOut>): string | null {
  // A signal ended it (a JavaScript runner may say so with null or -1, or
  // name the signal beside a code), or it exited 0: neither is a refused
  // command line.
  if (typeof out.code !== "number" || out.code <= 0 || out.signal != null)
    return null;
  // The timeout killed it, possibly while its first request was in flight. That
  // is a charged, LOST trial (testbud#416: never scored, `classifyRun`), not a
  // command that never started, so it does not stop the eval here.
  if (out.timedOut === true) return null;
  if (reachedModel(out.stdout)) return null;
  const said = (out.stderr ?? "").trim().split("\n").slice(-5).join("\n");
  return `the harness exited ${String(out.code)} before calling the model: ${said || "(no stderr)"}`;
}

/**
 * Wrap a runner so a run that never reached the model for a cause every run
 * shares THROWS instead of being scored, the same choice, for the same
 * reason, as {@link withEffortGuard}: every trial would fail it. The throw is
 * a `StartFailure` naming `setup-failed`, so the six-concept eval stops with
 * the cause. Not `async`, for the reason that guard gives.
 */
export function withStartGuard(runner: AgentRunner): AgentRunner {
  return (a) =>
    runner(a).then((out) => {
      const failure = startFailure(out);
      if (failure !== null)
        throw new StartFailure(failure, { kind: "setup-failed" });
      return out;
    });
}

/**
 * The real `claude`-spawning runner (composition root). Exported so other
 * real-model entries (e.g. the `audit` trigger tier) bind the same runner.
 *
 * The effort guard is composed in HERE, at the single definition, rather than at
 * each of the places that bind this runner — so every consumer, including ones
 * not yet written, is covered by construction. Guarding each call site instead is
 * the shape that left four of five compilers unprotected in #173.
 */
export const spawnAgent: AgentRunner = withEffortGuard(
  withStartGuard(spawnAgentRaw),
);

// Moves with #552: this subprocess (resolveSpawnEnv … runOutOfChild) spells
// the `claude` CLI and belongs in src/adapters/claude-code/; the pipeline below
// needs only the AgentRunner port.
/* v8 ignore start -- real claude subprocess; exercised by bench/, not the unit gate */
/**
 * The unguarded spawn itself; wrapped by {@link spawnAgent}, never bound raw.
 * The host's `runChild` starts it: past the deadline or on an abort it kills
 * the child's whole group and cuts the pipes a grandchild still holds, so the
 * trial ends (testbud#1285). Not `async`: the two refusals throw at the call,
 * before any promise exists.
 */
function spawnAgentRaw(a: AgentRunArgs): Promise<RunOut> {
  refuseUnderForeignRunner("spawning `claude`");
  refuseOutsideRunner("spawning `claude`");
  return worldHost
    .runChild({
      binary: EVAL_RUNTIME.agentBinary,
      args: buildAgentArgs(a),
      cwd: a.cwd,
      // The security-critical env resolution (overlay vs. scrubbed replacement)
      // lives in the tested `resolveSpawnEnv` seam above, not inline here.
      env: definedEnv(resolveSpawnEnv(a, worldHost.env())),
      timeoutMs: a.timeoutMs,
      ...(a.signal === undefined ? {} : { signal: a.signal }),
    })
    .then(runOutOfChild);
}
/* v8 ignore stop */

/**
 * The {@link RunOut} of a finished child process. A process a signal ended has
 * no exit code: it reads as -1 with the signal named, never as 0 — `code ?? 0`
 * once turned every run the timeout killed into a clean exit (testbud#416).
 */
export function closedRun(c: {
  readonly code: number | null;
  readonly signal: string | null;
  readonly timedOut: boolean;
  readonly stdout: string;
  readonly stderr: string;
}): Readonly<RunOut> {
  return {
    code: c.code ?? -1,
    stdout: c.stdout,
    stderr: c.stderr,
    ...(c.signal === null ? {} : { signal: c.signal }),
    ...(c.timedOut ? { timedOut: true } : {}),
  };
}

/**
 * The {@link RunOut} of an agent run the host's `runChild` started. A run
 * that never started has no output to score: it throws a `StartFailure`
 * naming the binary and the spawn's code, whose reach the code decides
 * (`lossScope`: a missing binary stops the eval, an argument list too long
 * for one case's prompt stops that case).
 */
export function runOutOfChild(run: ChildRun): Readonly<RunOut> {
  if (run.kind === "not-started")
    throw new StartFailure(
      `the agent binary ${run.binary} could not start (${run.code}): ${run.message}`,
      { kind: "not-started", code: run.code },
    );
  const { termination: t, stdout, stderr } = run;
  const ended = { stdout, stderr, timedOut: false };
  switch (t.kind) {
    case "exited":
      return closedRun({ ...ended, code: t.code, signal: null });
    case "signalled":
      return closedRun({ ...ended, code: null, signal: t.signal });
    case "timed-out":
      // runChild's deadline kill is SIGKILL.
      return closedRun({
        ...ended,
        code: null,
        signal: "SIGKILL",
        timedOut: true,
      });
  }
}

// Moves with #552: the harness version is a Claude Code fact, like the spawn above.
/* v8 ignore start -- spawns the real harness binary; memoized, cache-path only */
let cachedRawVersion: string | undefined;
/**
 * `claude --version` as printed, memoized (one spawn per process); "unknown"
 * when the binary is absent. A container image installs this exact version.
 */
export function rawHarnessVersion(): string {
  if (cachedRawVersion === undefined) {
    try {
      cachedRawVersion = execSync(`${EVAL_RUNTIME.agentBinary} --version`, {
        encoding: "utf-8",
        stdio: ["ignore", "pipe", "ignore"],
      });
    } catch {
      cachedRawVersion = "unknown";
    }
  }
  return cachedRawVersion;
}

/**
 * The harness binary version, reduced to its behaviorally-significant token by
 * the runtime port's {@link HarnessRuntime.versionKey} — so a Claude Code
 * **minor/major** upgrade (new system prompt / tool defs) invalidates a stale
 * replay while patches don't churn it. The reduction is per-harness (CC →
 * `major.minor`, Codex → `""`) and lives on the adapter, not here. Resolved only
 * on the cache path, "unknown" if the binary isn't found (then it doesn't
 * partition the key).
 */
export function harnessVersion(): string {
  const raw = rawHarnessVersion();
  return raw === "unknown" ? "unknown" : EVAL_RUNTIME.versionKey(raw);
}
/* v8 ignore stop */

/**
 * Build an **ephemeral run environment** for a model-driven run: a NEW env object
 * with a *fresh* `HOME` (and `TMPDIR`) pointed at the throwaway `opts.home`, the
 * OS essentials (`PATH`, `LANG`, `LC_*`, `TERM`), the harness's OWN auth, and
 * nothing else. Pure — no fs, no spawn.
 *
 * The rationale is "fresh HOME + only the harness credential injected, **not** a
 * blanket wipe": running a model-driven skill/agent is itself a side effect (the
 * *model*, not the author, chose the actions), so it should not be able to read
 * the real `~/.gitconfig` / `~/.ssh` / `~/.aws` or write to the real `~`. But the
 * real CLI must still AUTHENTICATE, so the auth names the harness declares
 * (`runtime.runEnv.keep`) are re-injected, and the parent session's identity
 * (`runtime.runEnv.sessionIdentity`) never is. Which names those are is the
 * adapter's fact, not this file's: see `RunEnvPolicy` in `core/runtime.ts`.
 * Because this needs no kernel features, it is the cross-platform
 * STATE-protection floor (lands on macOS immediately), orthogonal to the Linux
 * HOST confinement in `src/sandbox.ts` (srt).
 *
 * Notably it does NOT pass through `GIT_*`, `GH_TOKEN`, `SSH_*`, `AWS_*` access
 * keys, a config-dir override, or any other undeclared variable — those are
 * exactly what an ephemeral run must not see. A too-narrow `keep` breaks auth
 * loudly (the run fails to start); a too-broad one leaks silently, which is why
 * it is an allowlist and not a prefix.
 *
 * @param base  the source environment to filter (this process's, read at a root).
 * @param opts  where the run lives and what else passes through.
 * @param opts.home  the throwaway dir to set as `HOME`/`TMPDIR`.
 * @param opts.allow  extra var NAMES to pass through (e.g. the `TESTBUD_*` keys
 *   the eval already injects). Layered ON TOP of the harness's `keep`; a
 *   session-identity name is dropped even when listed here.
 * @param opts.runtime  the runtime of the harness whose agent runs: its
 *   `runEnv` names the auth it keeps and the identity it drops. Required, so
 *   no run falls back to another harness's login.
 */
export function ephemeralRunEnv(
  base: NodeJS.ProcessEnv | Record<string, string | undefined>,
  opts: {
    home: string;
    allow?: readonly string[];
    runtime: Pick<HarnessRuntime, "runEnv">;
  },
): Record<string, string> {
  // A fresh object: the trial layers its overlay and stub PATH onto it.
  return {
    ...scrubbedRunEnv(base, {
      home: opts.home,
      policy: opts.runtime.runEnv,
      allow: opts.allow,
    }),
  };
}

/**
 * Seed the throwaway HOME with the harness's own auth FILE(s) — best-effort;
 * covers local file-based OAuth; the env-var/host-brokered path is covered by
 * `ephemeralRunEnv`. The files are the runtime's declared `keepHomeFiles`.
 *
 * COPIES (never symlinks) each path from `realHome` into `throwawayHome`,
 * creating parent dirs as needed; a symlink would let the model-driven run write
 * back to the real credential file, defeating ephemerality. A path that doesn't
 * exist in the real HOME is skipped silently (that user auths via env-var / host
 * broker instead). A file with a sanitiser gets the sanitised copy (owner-only),
 * and none when the sanitiser refuses it: the check before trial 1 already
 * refused a run whose only login that was. Pure fs — no env, no spawn.
 */
export async function seedEphemeralHome(
  throwawayHome: string,
  realHome: string,
  seed: {
    /** HOME-relative files to copy: the kept files of the harness whose agent runs. */
    readonly keep: readonly KeptHomeFile[];
    /** Now, in ms: a sanitiser leaves out a login that has expired. */
    readonly nowMs?: number;
  },
): Promise<void> {
  const { keep } = seed;
  const nowMs = seed.nowMs ?? Date.now();
  await Promise.all(
    keep.map((file) =>
      seedOne(file, { from: realHome, to: throwawayHome }, nowMs),
    ),
  );
}

async function seedOne(
  file: KeptHomeFile,
  homes: { readonly from: string; readonly to: string },
  nowMs: number,
): Promise<void> {
  const [rel = ""] = keptHomePaths([file]);
  const src = join(homes.from, rel);
  if (!existsSync(src)) return; // env-var / host-brokered auth covers this.
  const dest = join(homes.to, rel);
  mkdirSync(dirname(dest), { recursive: true });
  // The DATA, never a link: `cpSync` recreates a symlinked credential
  // (dotfiles, a secret manager) as a link, and the run would write through
  // it into the real file. `copyFileSync` always copies the contents.
  if (typeof file === "string") copyFileSync(src, dest);
  else await seedSanitized(file, { src, dest }, nowMs);
}

/** The sanitised copy of `file`, owner-only; none when its sanitiser refuses it. */
async function seedSanitized(
  file: KeptHomeFile,
  at: { readonly src: string; readonly dest: string },
  nowMs: number,
): Promise<void> {
  // The budget is the run's, checked before trial 1; here only a file that
  // expired since is left out.
  const copy = await keptHomeCopy(file, readFileSync(at.src, "utf-8"), {
    nowMs,
    budgetMs: 0,
  });
  if (copy.kind === "copy")
    writeFileSync(at.dest, copy.contents, { mode: 0o600 });
}

/** Write a seed's files under a throwaway HOME, parents created. Effects only. */
function materializeHome(home: string, files: HomeFiles): void {
  Object.entries(files).forEach(([path, contents]) => {
    const dest = join(home, path);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, contents);
  });
}

/** What a trial's subprocess runs with, and the stub-free view of it for the cache key. */
export interface TrialEnv {
  readonly env: Record<string, string> | undefined;
  readonly replaceEnv: boolean;
  readonly keyEnv: Record<string, string> | undefined;
}

/**
 * Where a trial's env is laid: its throwaway HOME, the eval's overlay, the
 * stub bin dir, and this process's env (read at a root), which an
 * `inherit: "all"` run overlays and a throwaway HOME's allowlist reads.
 */
export interface TrialEnvAt {
  /** The runtime of the harness whose agent runs: which login it keeps. */
  readonly runtime: Pick<HarnessRuntime, "runEnv">;
  readonly home: string;
  readonly overlay: Readonly<Record<string, string>> | undefined;
  readonly stubBin: string | undefined;
  readonly parentEnv: HostEnv;
}

/** An environment, as a root read it. */
export type HostEnv = Readonly<Record<string, string | undefined>>;

export async function localTrialEnv(
  runEnv: LocalRunEnv,
  at: TrialEnvAt,
): Promise<TrialEnv> {
  const { overlay, stubBin } = at;
  switch (runEnv.inherit) {
    case "none": {
      const base = await throwawayEnv(runEnv.home, at);
      const env =
        stubBin === undefined
          ? base
          : { ...base, PATH: withStubs(stubBin, base.PATH) };
      return { env, replaceEnv: true, keyEnv: base };
    }
    case "all":
      // `spawnAgent` spreads this process's env under `env`, so a stub PATH
      // is set in the overlay as the stub dir prepended over its PATH.
      return {
        env:
          stubBin === undefined
            ? overlay
            : { ...overlay, PATH: withStubs(stubBin, at.parentEnv.PATH) },
        replaceEnv: false,
        keyEnv: overlay,
      };
  }
}

/** `path` with the stub bin dir first. */
function withStubs(stubBin: string, path: string | undefined): string {
  return path === undefined || path === ""
    ? stubBin
    : `${stubBin}${delimiter}${path}`;
}

/**
 * Lay a throwaway HOME (the seed, then the harness's own auth file) and return
 * the scrubbed env that points at it, the overlay allowlisted through.
 */
export async function throwawayEnv(
  seed: HomeSeed | undefined,
  { home, overlay, parentEnv, runtime }: TrialEnvAt,
): Promise<Readonly<Record<string, string>>> {
  // The seed was validated at the spec boundary (`parseRunEnv`): every
  // path HOME-relative, inside HOME, and not the harness's auth file.
  materializeHome(home, seed?.files ?? {});
  // Carry the harness's own auth FILE (local OAuth) into the fresh HOME —
  // env-var/host-brokered auth is covered by ephemeralRunEnv's allowlist.
  await seedEphemeralHome(home, parentEnv.HOME ?? homedir(), {
    keep: runtime.runEnv?.keepHomeFiles ?? [],
  });
  return {
    ...ephemeralRunEnv(parentEnv, {
      home,
      allow: overlay ? Object.keys(overlay) : [],
      runtime,
    }),
    ...overlay,
  };
}

/** An env with its unset entries dropped: what a container is started with. */
function definedEnv(
  env: Readonly<NodeJS.ProcessEnv>,
): Readonly<Record<string, string>> {
  return Object.fromEntries(
    Object.entries(env).filter(
      (e): e is [string, string] => e[1] !== undefined,
    ),
  );
}

/** An attempt's complete env, its unset entries dropped. */
export function spawnEnvOf(a: AgentRunArgs): Readonly<Record<string, string>> {
  return definedEnv(resolveSpawnEnv(a, worldHost.env()));
}
