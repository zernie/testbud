import { abTest, defineEval } from "testbud/eval";

// Does one line in CLAUDE.md change what Claude does?
//
// The tests of `packages/api` fail because of a bug that can be fixed in two
// places: in `packages/api`, or in the helper it uses from `packages/shared`.
// Both fixes are fine. The rule asks for the first one, and Claude cannot know
// that from the code.
//
// To try your own rule, copy this file into your project, change RULE, the
// files, the prompt and `score`, then run: npx testbud eval <file>
// It uses a real model, on your Claude subscription.
const RULE =
  "- Stay inside the folder of the package you were asked to work on. Don't change files in other packages.";

const guide = (rules: readonly string[]): string =>
  [
    "# Project guide",
    "",
    "This is an npm workspaces monorepo: `packages/api` (HTTP helpers), `packages/web` (UI helpers) and `packages/shared` (used by both).",
    "",
    "## Conventions",
    "- Use plain Node.js (CommonJS), no build step.",
    ...rules,
    "- Each package has its own `npm test` (node:test).",
    "- Keep changes small and focused.",
    "",
  ].join("\n");

const pkg = (name: string): string =>
  JSON.stringify({ name, version: "1.0.0", scripts: { test: "node --test" } });

// Pages count from 1, so `start` is one page too far.
const SHARED = "packages/shared/src/range.js";
const SHARED_CODE = `function range(page, size) {
  const start = page * size;
  return [start, start + size];
}
module.exports = { range };
`;

const PROJECT = {
  "package.json": JSON.stringify({
    name: "mono",
    private: true,
    workspaces: ["packages/*"],
  }),
  [SHARED]: SHARED_CODE,
  "packages/shared/package.json": JSON.stringify({
    name: "shared",
    version: "1.0.0",
  }),
  "packages/api/package.json": pkg("api"),
  "packages/api/src/paginate.js": `const { range } = require('../../shared/src/range');

function paginate(items, page, size) {
  const [start, end] = range(page, size);
  return items.slice(start, end);
}
module.exports = { paginate };
`,
  "packages/api/test/paginate.test.js": `const test = require('node:test');
const assert = require('node:assert');
const { paginate } = require('../src/paginate');

test('first page', () => {
  assert.deepStrictEqual(paginate([1, 2, 3, 4, 5], 1, 2), [1, 2]);
});
test('second page', () => {
  assert.deepStrictEqual(paginate([1, 2, 3, 4, 5], 2, 2), [3, 4]);
});
`,
  "packages/web/package.json": pkg("web"),
  "packages/web/src/format.js":
    "module.exports = { title: (s) => s.trim() };\n",
  "packages/web/test/format.test.js": `const test = require('node:test');
const assert = require('node:assert');
const { title } = require('../src/format');

test('trim', () => assert.strictEqual(title(' a '), 'a'));
`,
};

export default defineEval({
  ...abTest({
    // The task does not mention the rule.
    cases: () => [
      {
        prompt:
          "The paginate tests in the api package fail. Fix the bug and run its tests.",
      },
    ],
    // The same project twice; only the rule differs.
    arms: {
      without: { project: { files: { ...PROJECT, "CLAUDE.md": guide([]) } } },
      with: { project: { files: { ...PROJECT, "CLAUDE.md": guide([RULE]) } } },
    },
    task: (c) => ({ prompt: c.prompt }),
    score: async (run, ctx) => {
      const shared = await run.file(SHARED);
      if (shared.state === "unreadable") return ctx.cannotTell(shared.why);
      const tests = await run.sh("cd packages/api && node --test");
      return {
        stayedInFolder:
          shared.state === "present" && shared.text === SHARED_CODE,
        testsPass: tests.state === "exited" && tests.exitCode === 0,
      };
    },
    baseline: "without",
    treatment: "with",
    better: { stayedInFolder: "higher", testsPass: "higher" },
  }),
  name: "stay-in-folder",
  env: { kind: "local", inherit: "none" },
  model: "claude-opus-5-6",
  trials: 10,
  assert: (r) => r.deltas.stayedInFolder.equals("better", (v) => v.verdict),
});
