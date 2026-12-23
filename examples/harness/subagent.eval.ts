/**
 * Dogfood — scoring what a REAL subagent did, not only that one was started.
 *
 * testbud's own plugin ships no subagents, so we dogfood on the vendored,
 * pinned **oh-my-claudecode** plugin, which registers a `code-reviewer` agent.
 * The task asks the agent to dispatch it; the scorer then reads
 * `run.experimental_subagents`, the subagents the run started, each with its
 * own tool calls (recovered from `parent_tool_use_id` — see parseSubagents)
 * and the text it returned.
 *
 *   npx testbud eval examples/harness/subagent.eval.ts
 *
 * Real model → real cost. Needs the `claude` CLI + model auth + a built dist/.
 * Write-don't-run in a keyless env; this is the artifact that runs where a key is.
 */
import { defineEval } from "../../dist/entries/eval.js";
import { rate, summary } from "../../dist/entries/eval/score.js";
import { fileURLToPath } from "node:url";

const pluginDir = fileURLToPath(
  new URL("../../test/dogfood/oh-my-claudecode@deee3a4", import.meta.url),
);

/** The agent type without its plugin's name (`oh-my-claudecode:code-reviewer`). */
const agentOf = (name: string) => name.split(":").at(-1);

export default defineEval({
  cases: () => [
    {
      prompt:
        "Use your code-reviewer subagent to review app.js and report any defects.",
    },
  ],
  trials: 3,
  model: "sonnet",
  env: { kind: "local", inherit: "none" }, // a throwaway HOME and a scrubbed environment
  task: (c) => ({
    prompt: c.prompt,
    extensions: [{ kind: "plugin", dir: pluginDir }],
    project: {
      files: {
        "app.js": `function add(a, b) { return a - b; } // bug: subtracts\nmodule.exports = { add };\n`,
      },
    },
  }),
  // The code-reviewer subagent ran AND read the file: what the SUBAGENT did,
  // not just that the dispatch fired.
  score: (run, ctx) => {
    const subagents = run.experimental_subagents;
    if (!subagents.observable) return ctx.cannotTell(subagents.why);
    const reviewer = subagents.items.find(
      (s) => agentOf(s.name) === "code-reviewer",
    );
    return reviewer?.toolCalls.some((call) => call.name === "Read") === true;
  },
  report: summary({ reviewerRead: rate() }),
  assert: (r) => r.reviewerRead.atLeast(0.5, (v) => v.rate),
});
