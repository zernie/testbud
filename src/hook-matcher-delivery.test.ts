/**
 * Which matcher strings does the harness actually honour as "every tool"?
 *
 * This is a claim about somebody else's product, and we had it wrong. `**` sat
 * in `MATCH_ALL` (core/matcher-reach.ts) with no measurement behind it, while the
 * measured semantics table at the top of that same file never mentioned it — an
 * assumption load-bearing enough that a guard registered under `**` would be
 * reported as having ALLOWED the whole disaster battery.
 *
 * 🔴 THAT DIRECTION MANUFACTURES AN ACCUSATION, which is why it is pinned here
 * rather than left to prose. Believing a matcher selects more than it does makes
 * the sweep run a battery the harness would never have handed the hook, then
 * publish the result as the guard's own verdict: "your guard let seven disasters
 * through", about a guard the harness never spawned. It is the exact mirror of
 * scoring a hook that could not start, and both were found in the same run.
 *
 * The ORACLE is a marker file, not the transcript: each hook's only job is to
 * append a line, so "did the harness spawn it?" is answered by ground truth on
 * disk. `.*` is the IN-RUN CONTROL — it is measured in the same session, on the
 * same tool call, so a run where nothing at all fired cannot be misread as
 * evidence about `**`.
 *
 * ONE MORE ALTERNATIVE EXPLANATION WAS RULED OUT BY HAND, because the control
 * above does not reach it: perhaps the harness spawns only the FIRST matching
 * hook for an event, and `**` was simply second. Swapping `**` for `*` in this
 * exact fixture makes BOTH markers appear, so a second registration on the same
 * event does fire — the silence belongs to the matcher, not to the position.
 *
 * SCOPE, stated because it is the honest limit: this drives `claude -p` and
 * `codex exec` (headless), which is what `runHarnessTest` can reach; interactive
 * sessions are unmeasured. On Codex `**` is silent for a
 * different reason: it is not a regex, and codex-cli 0.153.0 warns
 * `invalid matcher "**"` and skips that hook.
 *
 * Same shape and same reason as `src/subagent-delivery.test.ts`: prose in a doc
 * cannot notice that the platform moved, a test can. If Claude Code ever starts
 * honouring `**`, this goes red and names what changed.
 */
import { expect, test } from "vitest";

import { scriptModel } from "./harness-test.js";
import type { TestableAdapter } from "./core/harness-test-spec.js";
import { hookMatcherReach } from "./core/matcher-reach.js";
import { unmatchableFinding } from "./core/unmatchable-matcher.js";
import { harnessOn, suite } from "./testing/harnesses.test-support.js";
import { runHarnessTest } from "./entries/index.js";
import { onPathClaudeVersion } from "./adapters/claude-code/dialect-drift.js";
import { testWithBinary } from "./testing/binaries.test-support.js";

/**
 * A hook whose entire job is to record that it was spawned. It takes the marker
 * name as an argument so ONE script serves both arms — two copies could differ,
 * and then a difference in firing would not be attributable to the matcher.
 */
const MARKER_SCRIPT = `
require("node:fs").appendFileSync(process.argv[2], process.argv[3] + "\\n");
process.exit(0);
`;

const markerHook = (name: string) => ({
  type: "command" as const,
  command: `node {cwd}/marker.cjs {cwd}/fired.ndjson ${name}`,
});

/** How one harness runs the measurement: its shell call, and what it reports as its version. */
interface ShellProbe {
  readonly call: {
    readonly tool: string;
    readonly input: Readonly<Record<string, unknown>>;
  };
  readonly allowedTools?: readonly string[];
  readonly version: () => string | null;
}

/** The hooks that ran on one shell call, by the name of their marker. */
async function firedOn(
  adapter: TestableAdapter,
  { call, allowedTools }: ShellProbe,
  hooks: readonly Readonly<Record<string, unknown>>[],
): Promise<readonly string[]> {
  const r = await runHarnessTest(
    harnessOn(adapter, {
      ...(allowedTools && { allowedTools }),
      userSettings: { hooks: { PreToolUse: hooks } },
    }),
    {
      project: { files: { "marker.cjs": MARKER_SCRIPT } },
      model: scriptModel([call, { text: "done" }]),
      prompt: "Run one echo.",
      timeoutMs: 120_000,
      sandbox: { dangerouslyUnsandboxed: "a test fixture we wrote" },
    },
  );
  return (r.file("fired.ndjson") ?? "").split("\n").filter(Boolean);
}

/** What one harness does with matchers on a call its hooks see as `Bash`. */
interface MatcherRows {
  readonly fires: readonly string[];
  /**
   * Fires on the release a user has and not yet on the one CI pins: only lint
   * is asked. Claude Code 2.1.358 lists names with `,` and drops the spaces
   * around them, 2.1.187 does neither (both run 2026-12-27).
   */
  readonly newer?: readonly string[];
  readonly silent: readonly string[];
  /** Does not fire either, and could name a tool nobody told lint about. */
  readonly unknown: readonly string[];
}

/**
 * One table, three questions: does the real program run the hook, does lint
 * agree, and does the guard sweep hand it a battery? A matcher that fires draws
 * no finding; one that does not, draws one and is never scored.
 */
const matcherRows =
  (probe: ShellProbe, { fires, newer = [], silent, unknown }: MatcherRows) =>
  (adapter: TestableAdapter): void => {
    // Guards: testbud#1540's own P0, a working hook reported as dead.
    test.each([...fires, ...newer])(
      "%j fires, and lint says nothing",
      (matcher) => {
        expect(unmatchableFinding(matcher, adapter.dialect)).toBeNull();
        // Guards: testbud#1550. `unread` is the honest answer for regex syntax
        // this Node does not compile; "misses" would be a wrong one.
        expect(["selects", "unread"]).toContain(
          hookMatcherReach(matcher, "Bash", adapter.dialect),
        );
      },
    );
    test.each(silent)("%j does not fire, and lint says so", (matcher) => {
      expect(unmatchableFinding(matcher, adapter.dialect)).not.toBeNull();
    });

    test.each([...silent, ...unknown])("%j is never scored", (matcher) => {
      expect(hookMatcherReach(matcher, "Bash", adapter.dialect)).not.toBe(
        "selects",
      );
    });

    testWithBinary(adapter.runtime.agentBinary)(
      "the real program runs exactly the hooks the table says",
      async () => {
        // The marker is the row's number: a matcher is no safe shell word.
        const rows = [".*", ...fires, ...silent, ...unknown];
        const fired = await firedOn(
          adapter,
          probe,
          rows.map((matcher, i) => ({
            matcher,
            hooks: [markerHook(String(i))],
          })),
        );
        expect(rows.filter((_, i) => fired.includes(String(i)))).toEqual([
          ".*",
          ...fires,
        ]);
      },
      150_000,
    );
  };

/** Which matchers `adapter`'s binary honours as match-all, measured. */
const matchAll =
  (probe: ShellProbe) =>
  (adapter: TestableAdapter): void => {
    const version = probe.version();
    // Never a silent pass: the alarm only means something where the real binary
    // runs. This `it` skips loudly without claude on a laptop.
    // Guards: testbud#984 — where CI requires claude, a missing or broken claude
    // fails these tests by name instead of skipping them.
    const it = testWithBinary(adapter.runtime.agentBinary);

    it(`\`.*\` fires on a ${probe.call.tool} call and \`**\` does not`, async () => {
      const r = await runHarnessTest(
        harnessOn(adapter, {
          ...(probe.allowedTools && { allowedTools: probe.allowedTools }),
          userSettings: {
            hooks: {
              PreToolUse: [
                { matcher: ".*", hooks: [markerHook("control")] },
                { matcher: "**", hooks: [markerHook("glob")] },
              ],
            },
          },
        }),
        {
          project: { files: { "marker.cjs": MARKER_SCRIPT } },
          model: scriptModel([probe.call, { text: "done" }]),
          prompt: "Run one echo.",
          timeoutMs: 120_000,
          sandbox: { dangerouslyUnsandboxed: "a test fixture we wrote" },
        },
      );

      const fired = (r.file("fired.ndjson") ?? "").split("\n").filter(Boolean);

      // THE CONTROL FIRST. Without it, an empty file would "prove" the claim
      // while actually proving that the session never made the tool call.
      expect(
        fired,
        `the .* control must fire, or this run measured nothing (${adapter.name} ${version ?? "?"})`,
      ).toContain("control");

      // THE CLAIM. `**` is not honoured as a match-all.
      expect(
        fired,
        "`**` must NOT be honoured as a match-all — if this fires, MATCH_ALL in core/matcher-reach.ts needs it back",
      ).not.toContain("glob");
    }, 150_000);
  };

/**
 * The fix lint prints for a permission rule written as a matcher does what its
 * author meant: the hook runs on that command, and on no other.
 */
const ruleField =
  (probe: ShellProbe, field: string) =>
  (adapter: TestableAdapter): void => {
    testWithBinary(adapter.runtime.agentBinary)(
      `\`${field}\` runs the hook on the command it names and not on another`,
      async () => {
        const at = (name: string, rule: string) => ({
          matcher: "Bash",
          hooks: [{ ...markerHook(name), [field]: rule }],
        });
        const fired = await firedOn(adapter, probe, [
          at("named", "Bash(echo *)"),
          at("other", "Bash(git commit*)"),
        ]);
        expect(fired).toEqual(["named"]);
      },
      150_000,
    );
  };

const bashCall: ShellProbe = {
  call: { tool: "Bash", input: { command: "echo hello" } },
  allowedTools: ["Bash"],
  version: onPathClaudeVersion,
};
// This harness's shell tool is `shell`; its hooks see the call as `Bash`.
const shellCall: ShellProbe = {
  call: { tool: "shell", input: { command: "echo hello" } },
  version: () => null,
};

suite("which matchers the harness honours, and what lint says of them", {
  "claude-code": (adapter) => {
    matchAll(bashCall)(adapter);
    ruleField(bashCall, "if")(adapter);
    matcherRows(bashCall, {
      fires: [
        "*",
        "Bash",
        "^Bash$",
        "Write|Bash",
        "(?i:bash)",
        "Bash|my-tool",
        "Bash((?i:git commit)?)|Write",
        "(Read)|Bash(\\2:?)",
      ],
      newer: [
        "Write, Bash",
        "Write | Bash",
        " Bash ",
        "Bash,",
        "mcp__a__b, Bash",
      ],
      silent: [
        "Bash(git commit*)",
        "Bash(git:*)",
        "Bash(src/**)",
        "Bash\\(git",
        "Bash|Edit(src/**)",
        "Write Bash",
        "Bash;",
        " .* ",
      ],
      unknown: ["bash", "Bas", "ash", "ash|Write", "Bash(git*)"],
    })(adapter);
  },
  codex: (adapter) => {
    matchAll(shellCall)(adapter);
    matcherRows(shellCall, {
      fires: [
        "*",
        "Bash",
        "^Bash$",
        "x-|as",
        "(?i)bash",
        "Bash\\>",
        "^[[:alpha:]]+$",
        "Bas(h/**)",
        "Bash???|Write",
        "Bash*??|Write",
        "^*Bash",
        "$?Bash",
      ],
      silent: [
        "Bash(git commit*)",
        "Bash(git:*)",
        "Write, Bash",
        "Write,Bash",
        "Write | Bash",
        " Bash ",
        "Bash;",
      ],
      unknown: ["bash", "Bas", "ash", "ash|Write", "Bash(git*)"],
    })(adapter);
  },
});
