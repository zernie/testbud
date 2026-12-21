import { CommandBlock } from "@/components/CommandBlock";
import { Section } from "@/components/Section";
import lock from "./__fixtures__/tdd-trigger-rate.json";

// Cost line format: formatCostSummary in src/eval-cost.ts. The numbers are from
// the committed trigger-rate lock (see Evals.tsx), not typed here; the lock's
// bill records input and output tokens, so the total is those two.
const u = lock.usage;
const TOKENS = u.totalInputTokens + u.totalOutputTokens;

const code = "font-mono text-[13px]";

const CODEX_DOC =
  "https://github.com/zernie/testbud/blob/main/docs/harnesses.md#what-works-on-codex";
const NEW_ISSUE = "https://github.com/zernie/testbud/issues/new";
const SETUP_PROMPT =
  "Set up testbud in this repo: run npx testbud init and accept the defaults.";

/** `#start`: the hero's command again, the agent sentence, and the FAQ. */
export function Start() {
  return (
    <Section id="start" title="Run it in your repo.">
      <div className="max-w-[760px]">
        <CommandBlock command="npx testbud audit" />
        <p className="mb-2 mt-6 text-[15px] text-muted-foreground">
          To set up tests as well, paste this to your agent:
        </p>
        <CommandBlock kind="prompt" command={SETUP_PROMPT} />
        <div className="mt-9 text-[15px]">
          <details className="mb-2.5" open>
            <summary className="font-semibold">
              Does anything leave my machine?
            </summary>
            <p className="mt-2">
              No files are uploaded. <code className={code}>audit</code> reads
              your files, writes only its report, to{" "}
              <code className={code}>.testbud/report/</code>, and runs none of
              your code. <code className={code}>lint</code> also loads your
              linter config to check that a rule is on. The grader on this page
              fetches only the public repo you name, from GitHub&apos;s API, in
              your browser. In a terminal, <code className={code}>audit</code>{" "}
              asks you first before it starts your MCP servers or calls a model.
              Those checks use your Claude plan, or your API key if one is set.
            </p>
          </details>
          <details className="mb-2.5">
            <summary className="font-semibold">What do evals cost?</summary>
            <p className="mt-2">
              Evals run on your own Claude subscription, through your{" "}
              <code className={code}>claude</code> CLI. Each run prints what it
              cost, like{" "}
              <code className={`${code} break-words`}>
                Spent: {TOKENS.toLocaleString("en-US")} tokens … ~$
                {u.totalCostUsd.toFixed(2)} API-equivalent
              </code>
              ,{" "}
              <code className={code}>
                Billed to: your Claude subscription — $0 metered
              </code>
              . These numbers come from a real run of 30 prompts.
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
              the markdown.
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
                <b>A local model:</b> <code className={code}>audit</code>,{" "}
                <code className={code}>lint</code> and{" "}
                <code className={code}>test</code> don&apos;t call a model, so
                they work whatever model your agent uses. Only{" "}
                <code className={code}>eval</code> runs a model, through your{" "}
                <code className={code}>claude</code> or{" "}
                <code className={code}>codex</code> CLI.
              </li>
            </ul>
          </details>
        </div>
      </div>
    </Section>
  );
}
