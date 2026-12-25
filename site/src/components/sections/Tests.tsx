import { Section, SectionLink } from "@/components/Section";
import { TierBody } from "@/components/TierBody";
import type { Run } from "@/components/RunExample";
import hookTest from "@/snippets/hook-test.ts?raw";

const DOCS = "https://github.com/zernie/testbud/blob/main/docs";

// The failure line is the message `check.hook(..., { blocked: true })` builds in
// src/check.ts (`firedAlone`); `assertChecks` prefixes "  ✗ ", and the summary
// ("0 passed, 1 failed.") is `formatScriptSummary` in
// src/adapters/claude-code/run-scripts.ts.
const HOOK_TEST_OUTPUT = `  ✗ expected the hook to block PreToolUse, but it allowed (exit 0)
0 passed, 1 failed.`;

const TEST: Run = {
  code: hookTest,
  cmd: "npx testbud test hook.harness.ts",
  output: HOOK_TEST_OUTPUT,
};

/** Rows of the coverage table in docs/harness-testing.md#whats-covered-today
 * that a test answers today (its ✅ cells). */
const CHECKS = [
  "A hook blocks or allows a command",
  "A skill loads, resolves and has a usable description",
  "CLAUDE.md reaches the model and settings.json is applied",
] as const;

/** `#tests`: unit and integration tests, shown as one hook test and its real failure. */
export function Tests() {
  return (
    <Section
      id="tests"
      tint
      verb="test"
      title="fails CI when a hook or skill breaks."
      lead="Test one hook or script alone (unit), or the real agent with your whole setup and scripted answers (integration). No model, same result every run, so it belongs in CI."
    >
      <TierBody
        checks={CHECKS}
        caption="Example: a force-push guard that stopped blocking."
        run={TEST}
        link={
          <SectionLink href={`${DOCS}/harness-testing.md#your-first-test`}>
            How to write a test →
          </SectionLink>
        }
      />
    </Section>
  );
}
