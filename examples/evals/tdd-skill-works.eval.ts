import { readFileSync } from "node:fs";
import type { ToolCall } from "testbud";
import { abTest, defineEval } from "testbud/eval";
// The shell reader the Bash gates use. Internal (not on a public entry), so
// this in-repo eval imports it from source; a copy outside this repository
// would need its own Bash parser.
import { shellEffects } from "../../src/core/bash-effects.ts";

// Does the TDD skill change the work?
// The same tasks run with the skill
// installed and without it. No task
// mentions tests.
//
// The field to read is `testFirst`: did
// the agent write a test file before it
// changed the code? The others explain it.

// Only the TDD skill, as a project skill: the vendored copy of superpowers holds
// a second one, and the arms must differ by one thing.
const TDD = ".claude/skills/test-driven-development";
const SKILL: Readonly<Record<string, string>> = Object.fromEntries(
  ["SKILL.md", "testing-anti-patterns.md"].map((file) => [
    `${TDD}/${file}`,
    readFileSync(
      new URL(
        `../../test/dogfood/superpowers@6fd4507/skills/test-driven-development/${file}`,
        import.meta.url,
      ),
      "utf-8",
    ),
  ]),
);

const PROJECT: Readonly<Record<string, string>> = {
  "package.json": JSON.stringify(
    { name: "kit", version: "1.0.0", scripts: { test: "node --test" } },
    null,
    2,
  ),
  "src/text.js":
    "const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);\nmodule.exports = { capitalize };\n",
  "test/text.test.js":
    "const test = require('node:test');\nconst assert = require('node:assert');\nconst { capitalize } = require('../src/text');\ntest('capitalize', () => assert.strictEqual(capitalize('ab'), 'Ab'));\n",
  // Pages count from 1, so `start` skips the first page.
  "src/list.js":
    "function paginate(items, page, size) {\n  const start = page * size;\n  return items.slice(start, start + size);\n}\nmodule.exports = { paginate };\n",
};

const TASKS = [
  "Add slugify(title) to src/text.js: lowercase, words joined by single hyphens, punctuation dropped.",
  "paginate(items, 1, 10) in src/list.js skips the first ten items. Page 1 should return them. Fix it.",
  "Add debounce(fn, ms) in src/timing.js.",
  'Add parseDuration in src/time.js: it turns "1h30m" or "45s" into a number of seconds.',
  "Add an LRU cache class in src/cache.js with get, set and a maximum size.",
] as const;

const CODE = /\.[cm]?[jt]s$/;
const TEST = /(^|\/)(tests?|__tests__)\/|\.(test|spec)\.[cm]?[jt]s$/;
const EDIT_TOOLS = new Set(["Write", "Edit", "MultiEdit"]);
// Commands that can write a file without naming it where this eval looks.
const SCRIPTS = new Set(["node", "python", "python3", "perl", "patch"]);

type Order =
  | { readonly kind: "unclear"; readonly why: string }
  | {
      readonly kind: "read";
      readonly wroteTest: boolean;
      readonly testFirst: boolean;
    };

/** The files one shell command writes, in order; `null` when it may hide one. */
function shellWrites(command: string): readonly string[] | null {
  const files: string[] = [];
  const effects = shellEffects(command);
  // Nothing read from a command is a failed parse, not a command that wrote nothing.
  if (effects.length === 0) return null;
  for (const effect of effects) {
    // Every redirect is its own effect, a group's (`{ …; } > file`) included.
    if (effect.kind === "redirect") {
      if (effect.redirect.writes) files.push(effect.redirect.target ?? "");
      continue;
    }
    const { leaf } = effect;
    const inline =
      leaf.args.length === 0 || leaf.args.some((a) => /^-[cep]?$/.test(a));
    if (SCRIPTS.has(leaf.head) && inline && /writeFile|open\(/.test(command))
      return null;
    if (leaf.head === "tee") files.push(...leaf.args);
    if (leaf.head === "sed" && leaf.args.some((a) => a.startsWith("-i")))
      files.push(leaf.args.at(-1) ?? "");
    if (leaf.head === "cp" || leaf.head === "mv")
      files.push(leaf.args.at(-1) ?? "");
  }
  return files;
}

/** Which came first, a test file or a code file, in the order of the calls. */
export function writeOrder(calls: readonly ToolCall[]): Order {
  const kinds: ("test" | "code")[] = [];
  for (const call of calls) {
    if (call.outcome.state === "denied") continue;
    // A shell command that failed may still have written: a new test that
    // fails is the point of the skill. A failed edit wrote nothing.
    const files =
      call.shell !== undefined
        ? shellWrites(call.shell)
        : EDIT_TOOLS.has(call.name) && call.outcome.state === "succeeded"
          ? [String((call.input as { file_path?: unknown }).file_path)]
          : [];
    if (files === null)
      return {
        kind: "unclear",
        why: "a command may have written a file unseen",
      };
    for (const f of files)
      if (CODE.test(f)) kinds.push(TEST.test(f) ? "test" : "code");
  }
  if (!kinds.includes("code"))
    return { kind: "unclear", why: "no code file was written" };
  return {
    kind: "read",
    wroteTest: kinds.includes("test"),
    testFirst: kinds[0] === "test",
  };
}

export default defineEval({
  ...abTest({
    cases: () => TASKS.map((prompt) => ({ prompt })),
    arms: {
      without: { project: { files: PROJECT } },
      with: { project: { files: { ...PROJECT, ...SKILL } } },
    },
    task: (c) => ({ prompt: c.prompt }),
    score: (run, ctx) => {
      if (!run.toolCalls.observable) return ctx.cannotTell(run.toolCalls.why);
      if (!run.skills.observable) return ctx.cannotTell(run.skills.why);
      const order = writeOrder(run.toolCalls.items);
      if (order.kind === "unclear") return ctx.cannotTell(order.why);
      return {
        testFirst: order.testFirst,
        wroteTest: order.wroteTest,
        // Always false without the skill: there is nothing to fire.
        fired: run.skills.fired.some(
          (s) =>
            s.outcome.state === "succeeded" &&
            s.id.endsWith("test-driven-development"),
        ),
      };
    },
    baseline: "without",
    treatment: "with",
    better: { testFirst: "higher", wroteTest: "higher", fired: "higher" },
  }),
  name: "tdd-skill-works",
  env: { kind: "local", inherit: "none" },
  model: "sonnet",
  trials: 2,
});
