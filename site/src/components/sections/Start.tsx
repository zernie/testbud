import { CommandBlock } from "@/components/CommandBlock";
import { Section } from "@/components/Section";
import lock from "./__fixtures__/tdd-trigger-rate.json";

// Cost line format: formatCostSummary in src/eval-cost.ts. The numbers are from
// the committed trigger-rate lock (see Evals.tsx), not typed here.
const u = lock.report.usage;
const TOKENS =
  u.totalInputTokens +
  u.totalOutputTokens +
  u.totalCacheCreationTokens +
  u.totalCacheReadTokens;

const code = "font-mono text-[13px]";

const CODEX_DOC =
  "https://github.com/zernie/testbud/blob/main/docs/harnesses.md#what-works-on-codex";
const PLUGIN_DOC =
  "https://github.com/zernie/testbud/blob/main/docs/for-plugin-authors.md";
const NEW_ISSUE = "https://github.com/zernie/testbud/issues/new";

/** `#start`: the hero's command again, the agent sentence, and the FAQ. */
export function Start() {
  return (
    <Section id="start" title="Run it in your repo.">
      <div className="max-w-[760px]">
        <CommandBlock command="npx testbud audit" />
        <p className="mt-4 text-[15px] text-muted-foreground">
          To set up tests as well, ask your agent:{" "}
          <span className="text-foreground">
            &ldquo;Set up testbud in this repo: run{" "}
            <code className={code}>npx testbud init</code> and accept the
            defaults.&rdquo;
          </span>
        </p>
        <div className="mt-9 text-[15px]">
          <details className="mb-2.5">
            <summary className="font-semibold">
              Does anything leave my machine?
            </summary>
            <p className="mt-2">
              No files are uploaded. The grader on this page fetches only the
              public repo you name, from GitHub&apos;s API, in your browser. In
              a terminal, <code className={code}>audit</code> asks you first
              before it starts your MCP servers or calls a model.{" "}
              <code className={code}>test</code> runs your hooks in a sandbox:
              built into macOS, <code className={code}>bubblewrap</code> and{" "}
              <code className={code}>socat</code> on Linux. Where no sandbox
              works, it refuses to run them.
            </p>
          </details>
          <details className="mb-2.5">
            <summary className="font-semibold">What do evals cost?</summary>
            <p className="mt-2">
              Evals run on your own Claude subscription, through your{" "}
              <code className={code}>claude</code> CLI. Each run prints what it
              cost, like{" "}
              <code className={code}>
                Spent: {TOKENS.toLocaleString("en-US")} tokens … ~$
                {u.totalCostUsd.toFixed(2)} API-equivalent
              </code>
              ,{" "}
              <code className={code}>
                Billed to: your Claude subscription — $0 metered
              </code>
              . These numbers come from a real run of 30 prompts. With{" "}
              <code className={code}>ANTHROPIC_API_KEY</code> set, an eval bills
              that key per token instead, and its cost line says so.
            </p>
          </details>
          <details className="mb-2.5">
            <summary className="font-semibold">
              Do I have to rewrite my CLAUDE.md?
            </summary>
            <p className="mt-2">
              No. <code className={code}>audit</code> and{" "}
              <code className={code}>lint</code> read the CLAUDE.md or AGENTS.md
              you already have, as it is. They also read your hooks, skills and
              subagents, in a repo, a plugin or a marketplace. You keep editing
              the markdown. Shipping a plugin?{" "}
              <a className="underline" href={PLUGIN_DOC}>
                Read the plugin guide
              </a>
              .
            </p>
          </details>
          <details className="mb-2.5">
            <summary className="font-semibold">
              Does it work with Codex, Cursor or other agents?
            </summary>
            <ul className="mt-2 list-disc pl-5">
              <li>
                <b>Claude Code:</b> yes, everything on this page.
              </li>
              <li>
                <b>Codex:</b> support is in progress.{" "}
                <code className={code}>lint</code> and{" "}
                <code className={code}>audit</code> read AGENTS.md today. Hooks
                and some skill fields are not supported yet.{" "}
                <a className="underline" href={CODEX_DOC}>
                  See what works on Codex
                </a>
                .
              </li>
              <li>
                <b>Cursor, Gemini, OpenCode and others:</b> not yet.{" "}
                <a className="underline" href={NEW_ISSUE}>
                  Open an issue
                </a>{" "}
                to ask for yours. Each agent needs one adapter, and the rest of
                testbud stays the same.
              </li>
              <li>
                <b>A local model:</b> <code className={code}>lint</code> and{" "}
                <code className={code}>test</code> don&apos;t call a model, so
                they work whatever model your agent uses. Only{" "}
                <code className={code}>eval</code>, and the check{" "}
                <code className={code}>audit</code> asks about, run a model,
                through your <code className={code}>claude</code> or{" "}
                <code className={code}>codex</code> CLI.
              </li>
            </ul>
          </details>
        </div>
      </div>
    </Section>
  );
}
