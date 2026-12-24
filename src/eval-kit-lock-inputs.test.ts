/**
 * What testbud itself puts into every six-concept eval lock, pinned.
 *
 * A user's lock is keyed by a hash of the plan AS RESOLVED (each request with
 * the harness's default model (a battery's own where the adapter names one),
 * tools and timeout filled in), each piece's id and key encoding (`passes(check.*)`
 * keys its check's `toJSON()`), and the context check's policy on the
 * harness (on by default; whether the harness can check): it decides which
 * runs count, so it moves only on purpose. Every one of those is testbud's,
 * not the user's: a tidy-up of one moves every committed lock that uses it, and the
 * next `--check` goes stale and asks for a paid re-record.
 *
 * So the values and a golden hash per fixture live in
 * `api-surface/lock-inputs.json`, and this test recomputes them. The fixture
 * set is DERIVED from the exports: every export of `testbud/eval/score` and
 * every `check.*` member needs an entry here, or the test fails, so a new
 * piece cannot ship unpinned. A change to the file is a breaking change: the
 * API gate (`scripts/check-api-breaking.ts`) asks for a "!" title.
 */
import {
  CONTEXT_CHECK_DEFAULT,
  contextCheckOn,
  contextCheckPolicy,
  type ContextCheckPolicy,
} from "./eval-kit-context.js";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { ADAPTERS } from "./adapter-registry.js";
import { check } from "./check.js";
import { copiedDir, namedDir } from "./eval-copied-dir.js";
import type { ParsedMeta } from "./core/eval-kit/piece.js";
import { aggregator, scorer, type EvalDef } from "./core/eval-kit/def.js";
import { fakeIo } from "./core/eval-kit/fake.js";
import { harnessNamed } from "./core/eval-kit/fake-run.test-support.js";
import { lockedPlan } from "./core/eval-kit/lock-port.js";
import { plan, type Plan } from "./core/eval-kit/plan.js";
import type { PlanTarget } from "./core/eval-kit/plan-target.js";
import type { PassCheck } from "./core/eval-kit/pieces.js";
import type { Run } from "./core/eval-kit/run.js";
import type { Unsealed } from "./core/future.js";
import { abTest } from "./core/eval-kit/ab-test.js";
import type { RunDefaults } from "./core/live-driver.js";
import type { SpecIO } from "./core/spec-encode.js";
import * as score from "./entries/eval/score.js";
import { kitLockedSpec } from "./eval-kit-lock.js";
import { UNDECLARED_RUN_DEFAULTS } from "./core/live-driver.js";
import { experimental_selectionMatrix } from "./eval-selection-matrix.js";
import { lockedSpecHash } from "./eval-spec-lock.js";
import { triggerRate } from "./eval-trigger-rate.js";

const FILE = join(import.meta.dirname, "..", "api-surface", "lock-inputs.json");

const MOVED =
  "this moves every user's committed eval lock: if it is meant, update " +
  'api-surface/lock-inputs.json under a breaking title ("feat!:"), so the ' +
  "release says every lock needs a re-record";

/** A directory hashes as its path: the fixtures pin testbud's encoding, not a disk. */
const FIXED_IO: SpecIO = {
  dirHash: (path) => `dir:${path}`,
  copyHash: (copied) => `dir:${namedDir(copiedDir(copied)).dir ?? ""}`,
  workspaceHash: (ws) => `ws:${JSON.stringify(ws)}`,
};

const IO = fakeIo({ plugin: "fixture", skills: ["greet", "other"] });

/** A piece's lock-facing half: what `lockedPlan` reads off it. */
interface Piece {
  readonly meta?: ParsedMeta;
}

/** A scorer and an aggregator that carry `piece`'s meta: the lock reads nothing else of a piece. */
const scoreOf = (piece: Piece) =>
  Object.assign(() => 0, piece.meta === undefined ? {} : { meta: piece.meta });

/** The one plugin the fixtures install. */
const PLUGIN = [{ kind: "plugin" as const, dir: "plugin" }];

const BASE: EvalDef<unknown, unknown, unknown> = {
  cases: () => [{ n: 1 }],
  trials: 1,
  task: () => ({ prompt: "fixture task", extensions: PLUGIN }),
  score: scorer({ id: "fixture:score" }, () => 0),
  report: aggregator({ id: "fixture:report" }, () => ({})),
};

/** The context check's policy on a harness that cannot read what reached the model. */
const UNCHECKED = contextCheckPolicy(undefined);

/** The context check's policy on each built-in harness. */
const POLICIES: Readonly<Record<string, ContextCheckPolicy>> =
  Object.fromEntries(
    ADAPTERS.map((a) => [
      a.name,
      a.harnessTesting
        ? contextCheckPolicy(a.runtime.requestCapture)
        : UNCHECKED,
    ]),
  );

/** The context check's policy on `harness`, or unchecked for one testbud does not ship. */
const policyOn = (harness: string): ContextCheckPolicy =>
  POLICIES[harness] ?? UNCHECKED;

/**
 * The target pieces are hashed on: it installs plugins and picks everything
 * else, so a piece's hash moves with the piece and never with a harness's
 * default.
 */
const PIECES_ON: PlanTarget = {
  harness: "pieces",
  defaults: { ...UNDECLARED_RUN_DEFAULTS, plugin: { kind: "passed" } },
  installsStubs: true,
};

/** `def`'s spec hash as planned on `target`, the hash its lock would carry. */
function hashOf(
  def: EvalDef<unknown, unknown, unknown>,
  target: PlanTarget,
  policy: ContextCheckPolicy = UNCHECKED,
): string {
  const planned = plan(def, IO, target);
  if ("why" in planned) throw new Error(planned.why);
  return hashOfPlanned(def, planned.plan, policy);
}

/**
 * A battery's hash on a harness, or null where the harness refuses it before
 * any run (a tool list on a harness that picks its own): it then has no lock.
 */
function batteryHash(
  def: EvalDef<unknown, unknown, unknown>,
  target: PlanTarget,
): string | null {
  const planned = plan(def, IO, target);
  return "why" in planned
    ? null
    : hashOfPlanned(def, planned.plan, policyOn(target.harness));
}

/** `def`'s lock spec as planned on {@link PIECES_ON}: its declaration and value. */
function kitLockedSpecOf(def: EvalDef<unknown, unknown, unknown>) {
  const planned = plan(def, IO, PIECES_ON);
  if ("why" in planned) throw new Error(planned.why);
  return kitLockedSpec(def, lockedPlan(def, planned.plan), UNCHECKED);
}

function hashOfPlanned(
  def: EvalDef<unknown, unknown, unknown>,
  planned: Plan<unknown>,
  policy: ContextCheckPolicy,
): string {
  return lockedSpecHash({
    ...kitLockedSpec(def, lockedPlan(def, planned), policy),
    io: FIXED_IO,
  });
}

/** `parts` (a battery's) as a whole definition, one trial. */
const definition = (parts: object): EvalDef<unknown, unknown, unknown> => ({
  ...BASE,
  ...parts,
});

/** Each battery, spread into a definition as its docs show, its harness value one of `harness`. */
const batteriesOn = (harness: string) => ({
  plain: BASE,
  triggerRate: definition(
    triggerRate({ extensions: PLUGIN, skill: "greet", prompts: ["say hi"] }),
  ),
  triggerRateWithIrrelevant: definition(
    triggerRate({
      extensions: PLUGIN,
      skill: "greet",
      prompts: ["say hi"],
      irrelevant: ["sum 2 and 2"],
      harness: harnessNamed(harness)({ allowedTools: ["Read"] }),
    }),
  ),
  abTest: definition(
    abTest({
      cases: () => [{ q: "fix it" }],
      task: (c) => ({ prompt: c.q }),
      score: scorer({ id: "fixture:ab" }, () => ({ solved: true })),
      arms: { base: {}, tuned: { effort: "high", timeoutMs: 60_000 } },
      baseline: "base",
      treatment: "tuned",
      better: { solved: "higher" },
    }),
  ),
  experimental_selectionMatrix: definition(
    experimental_selectionMatrix({
      extensions: PLUGIN,
      prompts: { greet: ["say hi"], other: ["say bye"] },
    }),
  ),
});

/** Why an export of `testbud/eval/score` is not a piece the lock keys. */
type NotAPiece = { readonly notAPiece: string };

/**
 * One fixture per export of `testbud/eval/score`: the piece it builds, as the
 * score or the report of an eval, or why it builds none. Keyed by the export
 * names, so a new export does not compile until it is listed.
 */
const SCORE_EXPORTS: {
  readonly [K in keyof typeof score]:
    | { readonly score: Piece }
    | { readonly report: Piece }
    | NotAPiece;
} = {
  abDelta: {
    report: score.abDelta(
      { arm: (c: { readonly arm: "a" | "b" }) => c.arm, case: () => "all" },
      {
        baseline: "a",
        treatment: "b",
        better: "higher",
      },
    ),
  },
  cost: { score: score.cost() },
  cross: { notAPiece: "builds cases, which the plan hashes as data" },
  experimental_skillFired: { score: score.experimental_skillFired("greet") },
  groupBy: {
    report: score.groupBy(
      (c: { readonly g: "x" | "y" }) => c.g,
      ["x", "y"],
      score.rate(),
    ),
  },
  mean: { report: score.mean() },
  median: { report: score.median() },
  onCase: { score: score.onCase(score.cost(), (d: { readonly c: 0 }) => d.c) },
  over: { report: score.over("solved", score.rate()) },
  paid_judged: { score: score.paid_judged("lists the steps in order") },
  passes: { notAPiece: "keyed by its check: one fixture per check.* below" },
  rate: { report: score.rate() },
  summary: { report: score.summary({ solved: score.rate() }) },
  usage: { report: score.usage() },
  welch: { notAPiece: "a test a piece calls, never a piece" },
  where: { report: score.where(() => true, score.rate()) },
  whichSkill: { score: score.whichSkill() },
  wilson: { notAPiece: "an interval a piece computes, never a piece" },
};

/**
 * One fixture per `check.*` member, scored through `passes`: its key is the
 * check's `kind` and `toJSON()`. Keyed by the vocabulary, so a new member
 * does not compile until it is listed. A check no eval's run can answer
 * reaches no lock: `passes` does not take it.
 */
const CHECKS: {
  readonly [K in keyof Unsealed<typeof check>]:
    | (() => PassCheck<Run>)
    | { readonly testOnly: string };
} = {
  tool: () => check.tool(/^Re/, { min: 1, max: 2 }),
  onlyTools: () => check.onlyTools(["Read", "Edit"]),
  toolSequence: () => check.toolSequence(["Read", /Edit|Write/]),
  runs: () => check.runs("git push", { force: true }),
  skill: () => check.skill("greet"),
  output: () => check.output(/done/i),
  received: { testOnly: "an eval records no model request" },
  hook: () => check.hook("PreToolUse", { blocked: true }),
  turns: () => check.turns({ min: 1, max: 3, matching: /## Status/ }),
  writes: () => check.writes({ include: ["out.txt"], none: ["secret"] }),
  subagent: () => check.subagent("reviewer", [check.tool("Read")]),
  mcp: () => check.mcp("github", "create_issue"),
  cost: () => check.cost({ maxUsd: 0.5 }),
  latency: () => check.latency({ maxMs: 60_000 }),
  tokens: () => check.tokens({ max: 10_000, maxOutput: 2_000 }),
  delivered: { testOnly: "it reads one hook run" },
  egress: { testOnly: "it reads a hook or script run's connections" },
  experimental_agentResult: () => check.experimental_agentResult("ok"),
};

/** A piece placed in the eval it keys: a scorer as `score`, an aggregator as `report`. */
const pieceDef = (
  slot: { readonly score: Piece } | { readonly report: Piece },
): EvalDef<unknown, unknown, unknown> =>
  "score" in slot
    ? { ...BASE, score: scoreOf(slot.score) }
    : { ...BASE, report: Object.assign(() => ({}), scoreOf(slot.report)) };

/** The pieces' hashes: on one fixed target, since a piece keys the same on each harness. */
function pieceHashes(): Record<string, string> {
  const pieces = Object.entries(SCORE_EXPORTS).flatMap(([name, slot]) =>
    "notAPiece" in slot
      ? []
      : [[`score.${name}`, hashOf(pieceDef(slot), PIECES_ON)] as const],
  );
  const checks = Object.entries(CHECKS).flatMap(([name, build]) =>
    typeof build === "function"
      ? [
          [
            `check.${name}`,
            hashOf(pieceDef({ score: score.passes(build()) }), PIECES_ON),
          ] as const,
        ]
      : [],
  );
  return Object.fromEntries([...pieces, ...checks]);
}

/** The defaults each built-in harness fills a request with, and the fallback for one that declares none. */
async function runDefaults(): Promise<Record<string, RunDefaults>> {
  const declared = await Promise.all(
    ADAPTERS.map(async (a) => {
      const live = a.harnessTesting ? await a.liveDriver() : undefined;
      return [a.name, live?.runDefaults ?? UNDECLARED_RUN_DEFAULTS] as const;
    }),
  );
  return {
    ...Object.fromEntries(declared),
    "(undeclared)": UNDECLARED_RUN_DEFAULTS,
  };
}

/** Each battery's hash as resolved on each harness. */
function batteryHashes(
  defaults: Record<string, RunDefaults>,
): Record<string, Record<string, string | null>> {
  return Object.fromEntries(
    Object.entries(defaults).map(([harness, d]) => [
      harness,
      Object.fromEntries(
        Object.entries(batteriesOn(harness)).map(([name, def]) => [
          name,
          batteryHash(def, { harness, defaults: d, installsStubs: true }),
        ]),
      ),
    ]),
  );
}

/**
/**
 * The run defaults a lock hashes, and no other field of them: a field that
 * only refuses a request or lets it run is hashed into no lock, and the
 * battery hashes below move if one ever is.
 */
const lockedDefaults = ({
  model,
  allowedTools,
  permissionMode,
  settings,
  timeoutMs,
}: RunDefaults): Pick<
  RunDefaults,
  "model" | "allowedTools" | "permissionMode" | "settings" | "timeoutMs"
> => ({ model, allowedTools, permissionMode, settings, timeoutMs });

/** What testbud contributes to a lock, as the file records it. */
async function lockInputs(): Promise<unknown> {
  const defaults = await runDefaults();
  return {
    runDefaults: Object.fromEntries(
      Object.entries(defaults).map(([h, d]) => [h, lockedDefaults(d)]),
    ),
    contextCheck: {
      default: CONTEXT_CHECK_DEFAULT,
      harnesses: Object.fromEntries(
        ADAPTERS.map((a) => [
          a.name,
          contextCheckOn(
            a.harnessTesting ? a.runtime.requestCapture : undefined,
          ),
        ]),
      ),
    },
    batteries: batteryHashes(defaults),
    pieces: pieceHashes(),
  };
}

/** The file without its comment: the values the test recomputes. */
function recorded(): unknown {
  const file: unknown = JSON.parse(readFileSync(FILE, "utf8"));
  return typeof file === "object" && file !== null
    ? Object.fromEntries(Object.entries(file).filter(([k]) => k !== "$comment"))
    : file;
}

describe("the lock inputs testbud owns", () => {
  it("are the ones api-surface/lock-inputs.json pins", async () => {
    // Guards: a default, a battery's model or a piece's key encoding
    // that moved stales every committed lock; it must move only on purpose.
    expect(await lockInputs(), MOVED).toEqual(recorded());
  });

  it("move with the context check's policy, and a later opt-out moves them too", () => {
    const on: ContextCheckPolicy = { state: "on", harness: "checked" };
    const policies: readonly ContextCheckPolicy[] = [
      on,
      { ...on, harness: "not-checked" },
      { ...on, state: "off" },
    ];
    const hashes = policies.map((policy) => hashOf(BASE, PIECES_ON, policy));
    // Guards (P1): runs recorded without the check, or with it off, never
    // replay as checked runs: each policy keys its own lock.
    expect(new Set(hashes).size).toBe(hashes.length);
    expect(hashOf(BASE, PIECES_ON, { ...on })).toBe(hashes[0]);
  });

  it("move with paid_judged's rubric, threshold and model", () => {
    const judgedHash = (...args: Parameters<typeof score.paid_judged>) =>
      hashOf(pieceDef({ score: score.paid_judged(...args) }), PIECES_ON);
    const hashes = [
      judgedHash("lists the steps in order"),
      judgedHash("lists the steps in any order"),
      judgedHash("lists the steps in order", { threshold: 0.8 }),
      judgedHash("lists the steps in order", { model: "opus" }),
    ];
    // Guards (P1): a verdict given against one rubric, bar or judge never
    // replays as the verdict of another: each keys its own lock.
    expect(new Set(hashes).size).toBe(hashes.length);
    // Guards: the default threshold is the one a caller who names it gets.
    expect(judgedHash("lists the steps in order", { threshold: 0.5 })).toBe(
      hashes[0],
    );
  });

  it("cover every export of testbud/eval/score and every check member", () => {
    // Guards: the fixture lists are derived from the exports, so a piece or
    // a check added later is pinned from its first release.
    expect(new Set(Object.keys(SCORE_EXPORTS))).toEqual(
      new Set(Object.keys(score)),
    );
    expect(new Set(Object.keys(CHECKS))).toEqual(new Set(Object.keys(check)));
  });
});

/** Two checkouts of one plugin: the same content, different absolute paths. */
const CHECKOUTS = ["/home/alice/repo", "/home/runner/work/repo"] as const;

/** The lock hash of the eval `parts(checkout)` builds, every dir of one content. */
const hashInCheckout =
  (parts: (checkout: string) => object) =>
  (checkout: string): string =>
    lockedSpecHash({
      ...kitLockedSpecOf(definition(parts(checkout))),
      io: {
        ...FIXED_IO,
        dirHash: () => "dir:content",
        copyHash: () => "dir:content",
      },
    });

/** The plugin as `checkout` holds it. */
const pluginIn = (checkout: string) => [
  { kind: "plugin" as const, dir: `${checkout}/test/dogfood/plugin` },
];

/** Each battery whose options name a plugin dir, built in one checkout. */
const PLUGIN_BATTERIES = {
  triggerRate: (checkout: string) =>
    triggerRate({
      extensions: pluginIn(checkout),
      skill: "greet",
      prompts: ["say hi"],
    }),
  abTest: (checkout: string) =>
    abTest({
      cases: () => [{ q: "review it" }],
      task: (c) => ({ prompt: c.q }),
      score: scorer({ id: "fixture:ab" }, () => ({ solved: true })),
      arms: {
        base: {},
        reviewer: { extensions: pluginIn(checkout) },
      },
      baseline: "base",
      treatment: "reviewer",
      better: { solved: "higher" },
    }),
  selectionMatrix: (checkout: string) =>
    experimental_selectionMatrix({
      extensions: pluginIn(checkout),
      prompts: { greet: ["say hi"], other: ["say bye"] },
    }),
} as const;

describe("a lock key", () => {
  it.each(Object.entries(PLUGIN_BATTERIES))(
    "of %s holds no machine path: one plugin in two checkouts keys one lock",
    (_name, parts) => {
      const hashIn = hashInCheckout(parts);
      // Guards (P1): a lock recorded on one machine is stale on every other
      // (CI included) when a piece's key holds the plugin's absolute path.
      expect(hashIn(CHECKOUTS[0])).toBe(hashIn(CHECKOUTS[1]));
    },
  );

  it.each(Object.entries(PLUGIN_BATTERIES))(
    "of %s moves with the plugin's content",
    (_name, parts) => {
      const at = (content: string) =>
        lockedSpecHash({
          ...kitLockedSpecOf(definition(parts(CHECKOUTS[0]))),
          io: {
            ...FIXED_IO,
            dirHash: () => `dir:${content}`,
            copyHash: () => `dir:${content}`,
          },
        });
      // Guards: silent on a path is not blind to content: another plugin is another lock.
      expect(at("one")).not.toBe(at("two"));
    },
  );
});
