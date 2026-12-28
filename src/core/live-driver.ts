/**
 * HarnessLiveDriver — how testbud drives THIS harness against a REAL model on
 * the user's own credentials, as `HarnessTestDriver` (`./harness-driver.js`) is
 * the same seam for the MOCK tiers.
 *
 * 🔴 IT IS WHAT `scan-behavioral.ts:buildProbe` BUILT BY SWITCHING ON A NAME.
 * That function answered four questions — which eval driver, how firing shows
 * in the trace, may the probe stub the bodies, is the runner reachable — and
 * answered all four from `harness === "codex"`. The switch is gone because each
 * adapter now brings the object; `ProbeHarness`, the hand-written
 * `"claude-code" | "codex"` union it switched on, is gone with it.
 *
 * ⚠️ AND IT IS DELIBERATELY NOT FOUR BOOLEANS ON THE ADAPTER. A flag is a
 * legitimate capability only when it cannot disagree with the ports the adapter
 * already carries; a `skillFiring: boolean` beside an eval driver can, and a
 * `tsc` probe shows the type cannot relate them (an adapter carrying the Codex
 * eval driver and `skillFiring: true` compiles clean). That is the `subagents`
 * argument at `./adapter.ts` pointing the other way: there is a port here, so
 * the port is the thing, and the boolean would be a second copy of a fact the
 * port already holds.
 */
import type { EvalDriver, Trace } from "./eval-driver.js";
import type { SkillFacts } from "./harness-driver.js";
import { futureArm } from "./future.js";

/**
 * Whether a REAL model is reachable for the executing tiers, and on whose bill.
 *
 * A tagged union rather than a boolean because the CLI acts on all three arms
 * differently: it SKIPS on `none` (printing `fix`), RUNS on the other two, and
 * words the consent prompt "spends API credits" only on `metered`. A boolean
 * would have forced the wording question back onto a second predicate, which is
 * exactly the pair it replaces.
 *
 * WHAT THIS REPLACES: a per-harness name check OR-ed with one harness's env-var
 * knowledge, plus the two literal "authenticate … or set …" strings that printed
 * for every harness regardless of which one was driving.
 *
 * @public
 */
export type ModelAccess =
  | {
      readonly kind: "none";
      /** One line: what is missing, in THIS harness's words — the sentence the
       *  CLI prints instead of running. It names this harness's binary and
       *  credential, so a repo on one harness is never told to authenticate
       *  another one's CLI. */
      readonly fix: string;
    }
  /** Reachable on a plan the user already pays for: $0 metered for this run. */
  | { readonly kind: "subscription" }
  /** Reachable on a per-token key: this run bills. The consent prompt says so. */
  | { readonly kind: "metered" };

/**
 * How a skill's FIRING shows up in this harness's eval trace.
 *
 * `event` — a discrete skill-selection record in the trace, which the
 * selection-collision matrix and the adversarial gate REQUIRE: they ask "WHICH
 * skill fired", and an inference cannot answer that.
 *
 * `inferred` — no such record, so firing is deduced from something else the
 * model did (reading the skill's instruction file, say), which can be wrong in
 * BOTH directions. `caveat` is the sentence a report prints above an inferred
 * number, so a possibly-wrong figure never reads as a measurement.
 *
 * The same fact as `EvalDriver.experimental` (a public field, kept for
 * compatibility); `adapter-contract.test.ts` asserts the two agree.
 *
 * New kinds may be added in a minor release. Its `~future` arm, which no value
 * holds, stands for them: a `switch` without a `default` branch does not
 * compile.
 *
 * @public
 */
export type SkillFiringSignal =
  | { readonly kind: "event" }
  | { readonly kind: "inferred"; readonly caveat: string }
  | { readonly kind: "~future"; readonly "~unconstructible": never };

/**
 * Whether a harness reports what a run cost in USD
 * (`HarnessLiveDriver.costUsd`).
 *
 * @public
 */
export type CostReporting =
  | { readonly kind: "reported" }
  | { readonly kind: "unreported"; readonly why: string };

/**
 * The executing tiers' driver for one harness.
 *
 * 🔴 IT LIVES IN THE `harnessTesting: true` ARM, NOT BEHIND A FLAG OF ITS OWN.
 * On every implementation in this repo live-eval ⇔ mock-testable, and the
 * capability's own docblock already claims both ("deterministic harness tests +
 * evals"). A second flag equal to the first everywhere is the defect this port
 * redesign keeps removing — a fact stored twice with nothing relating the
 * copies. If a harness ever goes live WITHOUT going mockable (a closed CLI with
 * its own fixed model), split the arm then; today that shape has zero
 * implementations and splitting it now would freeze a guess into the type.
 *
 * @public
 */
export interface HarnessLiveDriver {
  /** The runner + parser that spawn the real binary and read its stream. */
  readonly evalDriver: EvalDriver;
  /**
   * See {@link ModelAccess}. Read from `env` where the harness allows it
   * (never a spent token); a binary probe where it does not. Takes the
   * environment rather than reading `process.env` so the decision is testable
   * and the adapter holds no ambient state.
   */
  access(env: Readonly<Record<string, string | undefined>>): ModelAccess;
  /** See {@link SkillFiringSignal}. */
  readonly firing: SkillFiringSignal;
  /**
   * The predicate "did `skill` fire" over one trace.
   *
   * `plugin.name` is the manifest name the DOMAIN read (some harnesses namespace
   * a plugin's skill as `<plugin>:<skill>`, others use the bare name); it is
   * HANDED IN, so this method reads no disk — the same bound `claims` and
   * `detect` keep, for the same reason.
   *
   * `"unknown"` when the run does not say what became of the activation: the
   * trial is left out of the rate, never counted as a miss.
   */
  firedFor(
    skill: string,
    plugin: { readonly name: string | null },
  ): (t: Trace) => boolean | "unknown";
  /**
   * How this harness spells `skill` of `plugin` in a fire: the id a trace's
   * skill facts carry and an eval names a skill by (`<plugin>:<skill>` on a
   * harness that namespaces a plugin's skills). The six-concept eval reads it
   * before any run, so a skill named in another harness's spelling is refused
   * rather than measured as never firing. Absent means the bare skill name.
   */
  skillId?(skill: string, plugin: { readonly name: string | null }): string;
  /**
   * May the probe rebuild the plugin to skills-only STUBS before measuring?
   *
   * `false` means the real bodies are installed. That is a MEASURED LIMITATION,
   * not a capability: stubbing a plugin whose shape the harness did not define
   * is unvalidated, so the honest answer is to install the real skills and
   * detect firing regardless of body. Named here rather than keyed by harness
   * name in the probe, which is where it used to live.
   */
  readonly installsStubs: boolean;
  /**
   * What a run of this harness gets when neither its request nor its eval
   * names it, and which request fields reach the harness at all. Absent: a
   * run is given 240 seconds and nothing else, and a request that names any
   * field the harness has to act on is refused before any run (see
   * {@link RunDefaults}).
   */
  readonly runDefaults?: RunDefaults;
  /**
   * Whether a run of this harness reports what it cost in USD: `reported`, or
   * `unreported` with the reason. An eval's `maxCostUsd` on a harness that
   * reports no cost is refused before any run, since the cap could count
   * nothing. Absent: not known before a run, and the cap holds over what the
   * runs report.
   */
  readonly costUsd?: CostReporting;
}

/**
 * The model a run starts on when neither its request nor its eval names one.
 *
 * `passed` — the harness takes a model from testbud: `model` when nobody names
 * one. Without a `model` here the harness starts on its own choice, the one a
 * run that names none gets, and the eval's lock records none. `batteryModel`
 * is the model testbud's batteries measure a skill's choice on (`triggerRate`,
 * the selection matrix) when nobody names one; absent: `model`.
 *
 * `harness-picks` — the harness takes no model from testbud and picks its own
 * (from its own configuration). Its runner gets no `model`, and an eval or request
 * that names a model is refused before any run, since the name would change
 * nothing; `why` is the sentence that refusal prints.
 *
 * `named-only` — the harness runs the model an eval or request names, and
 * picks its own when neither does: testbud has no default to pass, and a
 * battery's `defaultModel` is not applied; `why` says so.
 *
 * New kinds may be added in a minor release. Its `~future` arm, which no value
 * holds, stands for them: a `switch` without a `default` branch does not
 * compile.
 *
 * @public
 */
export type RunModelDefault =
  | {
      readonly kind: "passed";
      readonly model?: string;
      readonly batteryModel?: string;
    }
  | { readonly kind: "named-only"; readonly why: string }
  | { readonly kind: "harness-picks"; readonly why: string }
  | { readonly kind: "~future"; readonly "~unconstructible": never };

/**
 * What a run gets when neither its request nor its eval names it, and which
 * request fields reach the harness. The adapter owns these: a run's model,
 * tools and timeout are facts of the harness it runs on, not of the eval
 * engine.
 *
 * A field left out is not assumed to work: a request that names it is refused
 * before any run, since a result would record a value the run may have
 * dropped.
 *
 * @public
 */
export interface RunDefaults {
  readonly model: RunModelDefault;
  /** Whether a run's `effort` reaches the harness. */
  readonly effort?: RunEffortDefault;
  /** Whether a request's `extensions` are installed for the run. */
  readonly plugin?: RunPluginDefault;
  /** Whether a request's `tools` (which built-in tools exist) reach the harness. */
  readonly tools: RunToolsDefault;
  /** The tools a run approves in advance when its request names none. */
  readonly allowedTools?: RunAllowedToolsDefault;
  /** The permission mode a run starts in when nobody names one, and the modes a request may name. */
  readonly permissionMode?: RunPermissionModeDefault;
  /** Whether a request's `settings` reach the harness. */
  readonly settings: RunSettingsDefault;
  /** How long a run may go before it is killed and lost, in milliseconds. */
  readonly timeoutMs: number;
  /**
   * How a request's `interceptTools` reach the harness. Absent: a request
   * that names any is refused before any run, since nothing would deny them.
   *
   * @experimental The shape may change.
   */
  readonly experimental_interceptTools?: RunInterceptDefault;
  /**
   * How a request's `experimental_stubs` reach the harness. Absent: a request
   * that names any is refused before any run, since nothing would put them
   * where the agent's commands find them.
   *
   * @experimental The shape may change.
   */
  readonly experimental_stubs?: RunStubsDefault;
  /**
   * Whether a request's `experimental_workspace` reaches the agent. Absent: a
   * request that names one is refused before any run, since nothing says the
   * agent starts in the copy.
   *
   * @experimental The shape may change.
   */
  readonly experimental_workspace?: RunWorkspaceDefault;
  /**
   * Whether the files an eval's `env.home` declares reach the agent. Absent:
   * an eval that declares any is refused before any run, since nothing says
   * the agent reads the home testbud lays.
   *
   * @experimental The shape may change.
   */
  readonly experimental_home?: RunHomeDefault;
}

/**
 * Whether an eval's `env.home` reaches the harness: which home its agent reads.
 *
 * `seeded` — the agent starts with the run's own HOME, where testbud lays the
 * declared files.
 *
 * `refused` — the agent reads another home, so an eval that declares
 * `env.home` is refused before any run; `why` is the sentence that refusal
 * prints.
 *
 * @experimental The shape may change.
 * @beta
 */
export type RunHomeDefault =
  | { readonly kind: "seeded" }
  | { readonly kind: "refused"; readonly why: string };

/**
 * Whether a request's `experimental_workspace` reaches the harness: whether
 * its agent starts in the run's directory, where testbud lays the copy.
 *
 * `in-cwd` — the harness starts its agent in the directory testbud hands its
 * runner (`AgentRunArgs.cwd`). `laidPaths` are the paths, relative to it,
 * the harness itself writes there before the agent starts (a skill root it
 * installs into): a change under one is the harness's, so it is not listed
 * in `run.experimental_changes()`.
 *
 * `refused` — the agent starts elsewhere, so a request that names a
 * workspace is refused before any run; `why` is the sentence that refusal
 * prints.
 *
 * @experimental The shape may change.
 * @beta
 */
export type RunWorkspaceDefault =
  | { readonly kind: "in-cwd"; readonly laidPaths: readonly string[] }
  | { readonly kind: "refused"; readonly why: string };

/**
 * How a request's `experimental_stubs` reach the harness: whether the shell
 * commands the agent runs find testbud's stub binaries.
 *
 * `path-stubs` — the harness runs its shell commands with the PATH of the
 * process testbud starts, so a stub directory first on the run's PATH
 * (`AgentRunArgs.env`) answers each stubbed command.
 *
 * `refused` — the harness's commands do not get the run's PATH, so a request
 * that names `experimental_stubs` is refused before any run; `why` is the
 * sentence that refusal prints.
 *
 * @experimental The shape may change.
 * @beta
 */
export type RunStubsDefault =
  | { readonly kind: "path-stubs" }
  | { readonly kind: "refused"; readonly why: string };

/**
 * How a request's `interceptTools` reach the harness: how testbud denies the
 * tool calls they name.
 *
 * `settings-hook` — the run's settings file registers testbud's deny hook on
 * `event` (the harness's before-a-tool-call event), written in the harness's
 * own shape by its `HookProtocol`; the harness runs it before each matching
 * call and blocks the call on its deny. Needs `settings: { kind: "passed" }`.
 * The run's settings also hold `hooksOn`, what switches hooks on in them, so
 * they must win over every other settings file. What switches hooks off is the
 * layout's to say (`PluginLayout.experimental_hookSwitches`): a request whose
 * `settings` do, or whose project does in its own, is refused, and so is every
 * one on a layout that does not say.
 *
 * `refused` — the harness cannot deny a call this way, so a request that
 * names `interceptTools` is refused before any run; `why` is the sentence
 * that refusal prints.
 *
 * @experimental The shape may change.
 * @beta
 */
export type RunInterceptDefault =
  | {
      readonly kind: "settings-hook";
      readonly event: string;
      readonly hooksOn: Readonly<Record<string, unknown>>;
    }
  | { readonly kind: "refused"; readonly why: string };

/**
 * What a run gets on an adapter that declares no `runDefaults`: testbud names
 * no model and no tools, since any name it chose would be one harness's
 * vocabulary, and assumes nothing else reaches the harness, so a request that
 * names a field is refused. Every built-in adapter declares its own.
 */
export const UNDECLARED_RUN_DEFAULTS: RunDefaults = {
  model: {
    kind: "harness-picks",
    why: "its adapter declares no run defaults, so testbud names no model",
  },
  tools: {
    kind: "harness-picks",
    why: "its adapter declares no run defaults, so testbud names no tools",
  },
  settings: {
    kind: "harness-picks",
    why: "its adapter declares no run defaults, so nothing says a request's settings reach it",
  },
  timeoutMs: 240_000,
};

/** What `live` fills a request with. */
export const runDefaultsOf = (
  live: Pick<HarnessLiveDriver, "runDefaults">,
): RunDefaults => live.runDefaults ?? UNDECLARED_RUN_DEFAULTS;

/**
 * Whether a request's `tools`, the built-in tools that EXIST in the run, reach
 * the harness. A request that names none leaves every tool in place.
 *
 * `passed` — the runner gets the list (`AgentRunArgs.availableTools`) and the
 * harness offers the agent no other built-in tool. `builtIn` says which names
 * a request may list.
 *
 * `harness-picks` — the harness offers what its own configuration allows, so a
 * request that names tools is refused before any run, since the list would
 * change nothing; `why` is the sentence that refusal prints.
 *
 * New kinds may be added in a minor release. Its `~future` arm, which no value
 * holds, stands for them: a `switch` without a `default` branch does not
 * compile.
 *
 * @public
 */
export type RunToolsDefault =
  | { readonly kind: "passed"; readonly builtIn: BuiltInToolNames }
  | { readonly kind: "harness-picks"; readonly why: string }
  | { readonly kind: "~future"; readonly "~unconstructible": never };

/**
 * How a harness spells its built-in tools: which names a request's `tools` may
 * list, and which of the names the harness says it started with are built in.
 *
 * @public
 */
export interface BuiltInToolNames {
  /**
   * Matches the whole name of a built-in tool, and no permission rule, MCP
   * tool or keyword. No `g` or `y` flag.
   */
  readonly name: RegExp;
  /** The sentence printed when a request lists a name this does not match: what to write instead. */
  readonly why: string;
  /** Each name the harness accepts for a tool it reports under another name, by the name it reports. */
  readonly reportedAs: { readonly [asked: string]: string };
}

/**
 * The tools a run approves in advance when its request names none: a call to
 * one runs without asking. It never limits which tools exist.
 *
 * `passed` — the runner gets this list (`AgentRunArgs.allowedTools`), or the
 * request's own.
 *
 * `harness-picks` — the harness approves by its own configuration, so a
 * request that names `allowedTools` is refused before any run; `why` is the
 * sentence that refusal prints.
 *
 * New kinds may be added in a minor release. Its `~future` arm, which no value
 * holds, stands for them: a `switch` without a `default` branch does not
 * compile.
 *
 * @public
 */
export type RunAllowedToolsDefault =
  | { readonly kind: "passed"; readonly tools: readonly string[] }
  | { readonly kind: "harness-picks"; readonly why: string }
  | { readonly kind: "~future"; readonly "~unconstructible": never };

/**
 * The permission mode a run starts in, which decides the calls that run
 * without asking beside `allowedTools`.
 *
 * `passed` — the runner gets a mode somebody named
 * (`AgentRunArgs.permissionMode`), and none when nobody did: the run then
 * starts in the mode its settings name at `settingsKey`, else in `default`.
 * `reportedAs` lists every mode a request may name, each by the name the
 * harness reports it under. testbud compares the mode the harness says it
 * started in (`StartedWith.permissionMode`) with the one the run asked for.
 *
 * `harness-picks` — the harness starts in a mode of its own, so a request that
 * names `permissionMode` is refused before any run; `why` is the sentence that
 * refusal prints.
 *
 * New kinds may be added in a minor release. Its `~future` arm, which no value
 * holds, stands for them: a `switch` without a `default` branch does not
 * compile.
 *
 * @public
 */
export type RunPermissionModeDefault =
  | {
      readonly kind: "passed";
      readonly default: string;
      readonly reportedAs: { readonly [mode: string]: string };
      readonly settingsKey: readonly string[];
    }
  | { readonly kind: "harness-picks"; readonly why: string }
  | { readonly kind: "~future"; readonly "~unconstructible": never };

/**
 * Whether a request's `settings` reach the harness.
 *
 * `passed` — the runner gets them as a settings file.
 *
 * `harness-picks` — the harness reads only its own configuration, so a
 * request that names settings is refused before any run; `why` is the
 * sentence that refusal prints.
 *
 * New kinds may be added in a minor release. Its `~future` arm, which no value
 * holds, stands for them: a `switch` without a `default` branch does not
 * compile.
 *
 * @public
 */
export type RunSettingsDefault =
  | { readonly kind: "passed" }
  | { readonly kind: "harness-picks"; readonly why: string }
  | { readonly kind: "~future"; readonly "~unconstructible": never };

/**
 * Whether a run's `effort` reaches the harness.
 *
 * `passed` — the runner gets it and hands it to the harness.
 *
 * `harness-picks` — the harness runs at its own effort, so an eval or request
 * that names one is refused before any run; `why` is the sentence that
 * refusal prints.
 *
 * New kinds may be added in a minor release. Its `~future` arm, which no value
 * holds, stands for them: a `switch` without a `default` branch does not
 * compile.
 *
 * @public
 */
export type RunEffortDefault =
  | { readonly kind: "passed" }
  | { readonly kind: "harness-picks"; readonly why: string }
  | { readonly kind: "~future"; readonly "~unconstructible": never };

/**
 * Whether the skills a request installs (`plugin`, `skillsDir`) reach the
 * harness.
 *
 * `passed` — the runner gets each as a plugin dir (`AgentRunArgs.pluginDirs`)
 * and installs it for the run.
 *
 * `harness-picks` — the harness loads only what its own configuration names,
 * so a request that installs a plugin is refused before any run; `why` is the
 * sentence that refusal prints.
 *
 * New kinds may be added in a minor release. Its `~future` arm, which no value
 * holds, stands for them: a `switch` without a `default` branch does not
 * compile.
 *
 * @public
 */
export type RunPluginDefault =
  | { readonly kind: "passed" }
  | { readonly kind: "harness-picks"; readonly why: string }
  | { readonly kind: "~future"; readonly "~unconstructible": never };

/**
 * A capability an eval piece may require (`requires` on a scorer, an
 * aggregator or a check):
 *
 * - `skillFiring` — WHICH skill fired, read off a discrete selection event
 *   (`firing.kind === "event"`). The selection matrix requires it.
 * - `skillFiringInferred` — whether a skill fired, possibly deduced from
 *   something else the model did (`firing` of either kind). Every harness that
 *   offers `skillFiring` offers this too.
 * - `<vendor>:<name>` — a capability named by whoever defines it, the way a
 *   third-party piece is named `<pkg>:<x>`: testbud's own names get no
 *   spelling a third party cannot use. A harness that does not offer it
 *   refuses the piece.
 *
 * A piece that requires a capability its harness does not offer is refused
 * before any run. New capabilities may be added in a minor release. The
 * `~future` arm, which no value holds, stands for them: a `switch` without a
 * `default` branch does not compile.
 *
 * @public
 */
export type EvalCapability =
  | "skillFiring"
  | "skillFiringInferred"
  | `${string}:${string}`
  | ("~future" & { readonly "~unconstructible": never });

/**
 * The capabilities a live driver offers, derived from its ports, never
 * declared beside them, so the two cannot disagree ({@link EvalCapability}).
 */
export function liveCapabilities(
  live: Pick<HarnessLiveDriver, "firing">,
): readonly EvalCapability[] {
  switch (live.firing.kind) {
    case "event":
      return ["skillFiring", "skillFiringInferred"];
    case "inferred":
      return ["skillFiringInferred"];
    case "~future":
      return futureArm(live.firing);
  }
}

/**
 * A run's skill facts as a scorer reads them: the parser's, carrying the
 * harness's caveat when its firing is inferred, so a deduced firing is never
 * shown as observed; "cannot tell" when the parser reports none.
 */
export function firingFacts(
  firing: SkillFiringSignal,
  harness: string,
  parsed: SkillFacts | undefined,
): SkillFacts {
  if (parsed === undefined)
    return {
      observable: false,
      harness,
      why: "the harness's parser reports no skill fires",
    };
  return parsed.observable && firing.kind === "inferred"
    ? { ...parsed, inferred: { caveat: firing.caveat } }
    : parsed;
}

/**
 * A live driver whose firing signal is a discrete EVENT — the only accepted
 * argument for the selection-collision matrix and the adversarial gate, which
 * cannot be computed from an inference.
 */
export type EventFiringDriver = HarnessLiveDriver & {
  readonly firing: { readonly kind: "event" };
};

/**
 * Narrows the DRIVER, which an inline `d.firing.kind === "event"` does not:
 * TypeScript narrows the discriminated PROPERTY, so the driver itself stays
 * `HarnessLiveDriver` and passing it where an {@link EventFiringDriver} is
 * wanted is still an error (measured — probe P2 in the design doc). The
 * negative arm keeps its `caveat`, which is what the n/a note prints.
 */
export function isEventFiring(d: HarnessLiveDriver): d is EventFiringDriver {
  return d.firing.kind === "event";
}
