// 🔴 PUBLIC ENTRY POINT `testbud` — every export here is a promise to users. The default for a
// symbol is INTERNAL. It is exported only if (a) a NAMED external consumer uses it, or (b) it is
// a deliberate extension point listed in docs/contributing/api-stability.md (the adapter kit is the example). "Might
// be useful" is neither. Review point: the diff of `api-surface/testbud.api.md`, which
// `npm run api:check` fails on.
/**
 * `testbud` (the package root) — the **free** testing surface: everything you can
 * run without a model call, and therefore without a bill.
 *
 * This is the front door. There is no `testbud/test` subpath: the bare package
 * name IS the testing surface, because a second name for the same door is the
 * duplication this reorganisation removed (the old `.` + `./spec` pair pointed at
 * one module under two names). A subpath is warranted when something genuinely
 * DIFFERENT lives behind it — another runtime, another driver, another protocol.
 * Here the one real difference is whether a call can spend money, so there are
 * exactly two doors: this one, and [`testbud/eval`](./eval.ts).
 *
 * ## What replaced what
 *
 * The old split was by TEST TIER — `testbud/unit`, `testbud/integration`,
 * `testbud/e2e`, `testbud/testing`. Tiers are a property of test-file layout and
 * runner config, not of a module graph: this repo already expresses them as
 * vitest projects (`test:unit`, `test:integration`, `test:e2e`), so the exports
 * map was a second, competing implementation of the same idea. `src/e2e.ts` had
 * degenerated to `export * from "../integration.js"` — a barrel adding zero
 * symbols, which its own docstring called "the definition of a non-tier".
 *
 * ## One home per name (v50)
 *
 * Every public name lives behind exactly one door, the door of the reader who
 * uses it. What left this barrel, and where it went:
 *
 *   - describing and running an eval (`defineEval`, `paid_runEval`) →
 *     `testbud/eval`. `paid_`, not the door, marks a call that can bill you.
 *   - the guard battery (`runGuardrail`, `guardrail`, …) →
 *     `testbud/hook/testing`.
 *   - testing a compiled hook in-process (`experimental_loadHook`, `runHookProgram`, `experimental_decision`, …) →
 *     `testbud/hook/testing` (never `testbud/hook`, a compiled hook's only import).
 *   - a subagent's outcome as a value (`experimental_assertAgentOk`, which
 *     throws so the result narrows) → `testbud/spec`; as a check,
 *     `check.experimental_agentResult` stays here (v52).
 *   - Claude Code's stream parser (`parseToolCalls`) →
 *     `testbud/harness/claude-code`; the driver PORT types (`HarnessTestDriver`,
 *     `EvalDriver`, …) → `testbud/harness/kit`.
 *
 * No module imports this barrel (src/export-surface.test.ts holds that).
 *
 * ## An honest cost of the split
 *
 * **Free is not the same as fast.** The old "real CLI, no API key" tier
 * (`testbud/integration`) collapses into this barrel, so the import path no longer
 * warns you that `runHarnessTest` spawns a real `claude` binary under the sandbox
 * and can take ~40 seconds. Nothing here bills you; plenty here is slow. Duration
 * now lives where duration always lived in practice — in the runner config
 * (`--project integration`), not in the import.
 *
 * **What was lost, stated plainly:** the symmetry with the CLI verbs is now
 * one-sided. `testbud/eval` rhymes with `testbud eval`, but the free half answers
 * to the plain package name rather than to `testbud test`. That is accepted, not
 * overlooked. `@playwright/test` — an end-to-end tool by definition — ships no
 * subpath naming a test type at all, and keeps the whole fast/slow/expensive
 * distinction in its config rather than in its imports.
 */

// --- reporting: how much did this script actually do? ---
// `testbud test` can otherwise see only an exit code, so a file that runs NOTHING
// prints the same `✓` as one that ran and passed (measured 2026-08-08 on a file
// exporting an object of tests nobody calls). Call `recordCheck()` yourself when
// you assert some OTHER way — `node:assert`, vitest's `expect` — so those are
// visible to the runner too. See check-count.ts.
export { recordCheck } from "../check-count.js";

// --- the process primitives: runScript (any program) + runHook (plus a decision) ---
// `runScript` runs any program and reports what it DID (exit, both streams,
// writes, egress). `runHook` is that plus the hook protocol: event to stdin,
// exit code to allow/deny. Testing a plain helper script? Reach for runScript —
// its result carries no `decision`, because a script does not have one.
export { runScript } from "../run-script.js";
export type {
  RunScriptOptions,
  ScriptRunResult,
  // Named in ScriptRunResult.egress.
  EgressAttempt,
} from "../run-script.js";
export type {
  // Named in RunScriptOptions.sandbox and in ScriptRunResult's confinement and
  // termination: a type a signature uses must be importable too.
  SandboxOption,
  Confinement,
  Termination,
  // Named in Confinement.
  Writable,
  UnconfinedWhy,
  Missing,
  ConfinedProfile,
  ConfinedEnv,
  ConfinedProcesses,
  // Named in Missing.
  SandboxTool,
  UsernsKnob,
} from "../core/confinement.js";
// Named in RunScriptOptions.egress.
export type { EgressAllowlist } from "../core/script-options.js";
export type { CaBundle, ConfineNetwork } from "../core/confine.js";
export type { NonEmpty } from "../core/harness-evidence.js";
export { runHook } from "../run-hook.js";
export type {
  HookRunResult,
  HookDecision,
  // Named in HookRunResult.blockedBy, so a consumer must be able to name it too
  // — a type that appears in a public signature and cannot be imported is a
  // surface you can read but not write against.
  BlockMechanism,
  // Named in HookRunResult.delivery — same reason as BlockMechanism above.
  HookDelivery,
  DeliveryChannel,
  StrandedOutput,
  RunHookOptions,
  HookInput,
  HookOutput,
} from "../run-hook.js";
// Named in HookRunResult.verdict — same reason as BlockMechanism above.
export type { HookVerdict } from "../core/confinement.js";

// --- runner glue: `skip` a script loudly, `testbudMatchers` for expect.extend ---
export { skip, testbudMatchers } from "../harness-assert.js";
// What each matcher in testbudMatchers returns.
export type { MatcherOutput } from "../harness-assert.js";

// --- the EMIT delivery for a typed result (⚠️ EXPERIMENTAL) ---
// Moved here 2026-08-21 from the `testbud/experimental` subpath, which is gone
// (the `experimental_` prefix already marks every call site; the subpath only
// marked the import line). It belongs BESIDE the assertions above rather than in
// a drawer of its own: `experimental_parseEmitted` / `experimental_assertEmittedOk`
// are the emit-channel twins of `parseAgentResult` / `experimental_assertAgentOk`, and a reader
// comparing the two delivery shapes should not have to change doors to see both.
// Read src/experimental-emit.ts's header before using it — it lists, by number,
// what is unproven and what would have to be true to drop the prefix.
export {
  experimental_emitTool,
  experimental_parseEmitted,
  experimental_assertEmittedOk,
  type EmitFieldSchema,
  type EmitObjectSchema,
  type EmitPropertySchema,
  type EmitTrackSchema,
  type EmitToolDefinition,
  // eslint-disable-next-line local/no-group-names -- the type of the experimental_emitTool export, not a rule group
  type ExperimentalEmitTool,
} from "../experimental-emit.js";

// --- the declarative check vocabulary: ONE callable object ---
// Every assertion about a run is a member of `check` — `check.tool("Bash")`,
// `check.hook("PreToolUse", { blocked: true })`, `check.delivered()`,
// `check("name", fn)` — and `assertChecks` throws listing every one that
// failed. There are no flat check functions here (v50): one name for the whole
// vocabulary keeps the root to its verbs, and an editor completes `check.` to
// the full list. A member takes OPTIONS rather than spawning a sibling
// (v52): `check.tool(name, { with, max: 0 })`, `check.writes({ only, none })`,
// `check.turns({ matching })`, `check.output(m, { eachReply: true })`.
// A check that cannot tell returns `verdict: "unknown"`; every assertion throws
// `CannotTellError` on it.
export { assertChecks, CannotTellError, check } from "../check.js";
export type {
  AgentResultExpectation,
  ArgMatcher,
  Check,
  CheckJSON,
  CheckResult,
  CheckVocabulary,
  HookFiredOptions,
  JudgeFn,
  OutputOptions,
  PathWritesCheck,
  PathWritesOptions,
  TokenBudget,
  ToolOptions,
  TurnsOptions,
  WritePath,
  WritesOptions,
} from "../check.js";
// The options of `check.egress`.
export type { EgressOptions } from "../effect-checks.js";
// The parsed testbud:ok / testbud:err block `check.experimental_agentResult`'s
// predicate receives.
export type { ParsedAgentResult } from "../core/agent-result.js";

// The guard battery ("does my guard block every disaster and let the same text
// through as data?") is its own door, `testbud/hook/testing`: it has its own reader —
// someone proving a guard — and its own vocabulary.

// Whether a run's instruction files reached the model (testbud#416).
export type {
  ContextEvidence,
  UnobservableWhy,
} from "../core/context-evidence.js";
// Tool stubs on PATH (rung R2): `experimental_stub` builds them and lives on
// `testbud/fixtures` with the other test infrastructure. The rule shapes are
// plain data: a `.mjs` literal of the same shape is accepted where stubs are read.
export type {
  ArgvPattern,
  ArgvRest,
  ArgvToken,
  StubAnswer,
  StubCall,
  StubOutcome,
  StubReply,
  StubRule,
  ToolStub,
} from "../core/stub-rules.js";
// The HOME a run is seeded with.
export type { HomeFiles, HomeSeed } from "../core/run-env.js";

// The assembled machine — AGNOSTIC SURFACE ONLY. The Claude-Code transport
// (`scriptModel`, `claudeCodeDriver`, `buildClaudeArgs`, `claudeAvailable`,
// `loadPlugin`, `resolveHarness`) is deliberately NOT re-exported here, so this
// surface stays harness-agnostic — import those from `testbud/harness/claude-code` (or
// your harness's package). See `research/code-adapter-architecture.md`.
// Slow but free: see the module doc.
import {
  runHarnessTestWith,
  type HarnessTestResult,
  type HarnessTestSpec,
} from "../harness-test.js";
import type { Harness } from "../core/harness-value.js";
import { worldHost } from "../host/world-host.io.js";
export { sandboxAvailable } from "../host/real-confiner.io.js";

/**
 * Run a real agent CLI against a scripted mock model, in a world of its own: a
 * byte copy of `spec.project` (`{ dir }` or `{ files }`), a throwaway HOME
 * beside it, and a snapshot of each extension. Free: the model is scripted.
 *
 * ```ts
 * const r = await runHarnessTest(claudeCode({ permissionMode: "plan" }), {
 *   project: { dir: "." },
 *   model: [{ tool: "Bash", input: { command: "ls" } }, { text: "done" }],
 * });
 * ```
 *
 * `harness` says which CLI runs, with its own options; its function is on the
 * harness's entry, such as `claudeCode` on `testbud/harness/claude-code`.
 * Everything in `spec` means the same on every harness. A run that asks for
 * what the harness cannot do throws before the agent starts, naming the fix;
 * one that started in another permission mode, or with other tools, throws
 * too.
 *
 * No warranty: testbud is provided as is (MIT). The sandbox is best effort,
 * not a security boundary; what it stops and what it does not is in
 * https://github.com/zernie/testbud/blob/main/docs/safety.md
 *
 * @public
 */
export function runHarnessTest(
  harness: Harness,
  spec: HarnessTestSpec,
): Promise<HarnessTestResult> {
  return runHarnessTestWith(worldHost, harness, spec);
}

// What an adapter's function (`claudeCode()`, `codex()`) returns and every runner
// takes: a helper of the user's own names it as its parameter.
export type { Harness };

// The words a harness test and an eval share.
export type { Extension, ExtensionKind, Setup } from "../core/run-setup.js";

// The one project of a run, plain data: `{ dir, includeIgnored?, overlay?, ref? }`
// copies a work tree as the user's git sees it; `{ files }` is a small world of
// its own. Both keys together, or a bare path, do not compile.
export type { DirProject, FilesProject, Project } from "../core/project.js";
export type {
  DeclaredHook,
  Facts,
  HookExit,
  HookFacts,
  LoadFacts,
} from "../core/harness-driver.js";
// The two arms of an output-style eval (`experimental_outputStyleArms`) are on
// `testbud/eval`: what they build is eval arms.
export type {
  HarnessTestSpec,
  HarnessTestSubject,
  LoadedExtension,
  TestableAdapter,
  TextTurn,
  ToolTurn,
  Trace,
  SubagentTrace,
  HarnessTestResult,
  ModelTurn,
  ModelRequest,
  ToolCall,
  HookFire,
} from "../harness-test.js";
// Named in `Trace.skills`: which skills fired, as the harness's adapter tells.
export type { SkillFire, SkillFacts } from "../core/harness-driver.js";
// Named in `ToolCall.outcome` and `SkillFire.outcome`: what became of the call.
export type { CallOutcome } from "../core/call-outcome.js";

// A skill's own `allowed-tools:` frontmatter, read back as checks. A READER, so
// a root function and not a member of `check` (v53; it was `check.skillContract`).
export { readSkillContract } from "../skill-contract.js";
export type { SkillContract, SkillContractOptions } from "../skill-contract.js";

// --- the shapes an eval speaks ---
// `defineEval` and `paid_runEval` are on `testbud/eval`.
export type { KitEvalInput } from "../eval-define.js";
export type { EvalUsage, RunUsage } from "../eval.js";
// Named in RunUsage and ParsedModelRun: a fact the harness may not report.
export type { Reported } from "../core/reported.js";
// Which model served the runs of an eval.
export type {
  ServedGroup,
  ServedRequested,
  ServedState,
  ServedTally,
} from "../core/served-tally.js";

// --- R3: the disposable-service tier ---
// `experimental_startServices` and `experimental_dockerRuntime` live on
// `testbud/fixtures`: they set up what a run talks to, which is test
// infrastructure, not a verb over a run. They first landed on `testbud/eval` and
// the export-prefix gate rejected them there, rightly: every runtime export on
// `./eval` is `paid_*` (this call can bill you), and starting a container calls
// no model.
