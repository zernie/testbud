/**
 * What five agents did with the same matchers, against what this module says
 * of them (testbud#1540): Claude Code 2.1.358, codex-cli 0.153.0, Gemini CLI
 * 0.74.1, Copilot CLI 1.0.129 (`preToolUse`) and Cursor CLI 2026.12.23, in the
 * order of the table. Each row was run on the agent's real program on
 * 2026-12-27: one hook per matcher, a marker file as the oracle, and a hook
 * without a matcher, or with `.*`, that had to fire in the same run.
 *
 * The claim under test has ONE direction: a matcher that fired is never called
 * unmatchable or malformed. The other direction is only as good as the reading
 * and is pinned by example in `./unmatchable-matcher.test.ts`.
 */
import { describe, expect, test } from "vitest";

import { isMalformed, readMatcher } from "./matcher-language.js";
import type { HookMatcherForm, HookToolNames } from "./matcher-facts.js";

type Facts = Pick<HookToolNames, "readMatcher" | "nameHolds">;

const pattern =
  (syntax: "javascript" | "rust") =>
  (source: string): HookMatcherForm => ({ kind: "pattern", source, syntax });

interface Measured {
  /** How it reads a matcher, with the tool its shell call has in a hook. */
  readonly agent: string;
  readonly facts: Facts;
  /** Matchers whose hook ran on a shell call. */
  readonly fired: readonly string[];
  /** Matchers whose hook did not, and that this module can tell are dead. */
  readonly dead: readonly string[];
}

const MEASURED: readonly Measured[] = [
  {
    agent: "a list of names, else a JavaScript regex (tool Bash)",
    facts: {
      readMatcher: (m) =>
        /^[\w\-|, ]*$/.test(m)
          ? { kind: "names", names: m.split(/[|,]/).map((n) => n.trim()) }
          : pattern("javascript")(m),
      nameHolds: (c) => /[\w-]/.test(c),
    },
    fired: [
      "Bash",
      "Bash(.*)",
      "^Bash$",
      "Write|Bash",
      "Write, Bash",
      "Write | Bash",
      " Bash ",
      "Bash,",
      "Bash-x|Bash",
      "(?i:bash)",
      "(Write|Bash)",
      "Bash(git commit*)|Bash",
      "Bash;|Bash",
    ],
    dead: [
      "Bash(git commit*)",
      "Write Bash",
      "Bash;",
      "^Bash;$",
      " ^Bash$ ",
      " .* ",
      " (Write|Bash) ",
      "Bash(src/**)",
      "Bash|Edit(src/**)",
      "Bash**",
      "Bash(git",
    ],
  },
  {
    agent: "`|`-separated names, else a Rust regex (tool Bash)",
    facts: {
      readMatcher: (m) =>
        /^[\w|]*$/.test(m)
          ? { kind: "names", names: m.split("|") }
          : pattern("rust")(m),
      nameHolds: (c) => /[\w-]/.test(c),
    },
    fired: [
      "Bash",
      "Bash(.*)",
      "^Bash$",
      "Write|Bash",
      "^apply_patch$|^Bash$",
      "\\p{L}+",
      "Bash\\>",
      "[\\w&&[^_]]+",
      "(?i)bash",
      "(?x) Bash # c",
      "^[[:alpha:]]+$",
      "\\b{start}Bash",
      "^Bash\\z",
      "x-|as",
      "Bash**",
      "Bas(h/**)",
      "Bash???|Write",
      "Bash*??|Write",
      "^*Bash",
      "$?Bash",
      "Bash|Edit(src/**)",
      "Bash(git commit*)|Bash",
    ],
    dead: [
      "Bash(git commit*)",
      "Write, Bash",
      "Write | Bash",
      " Bash ",
      "Bash,",
      "^Bash;$",
      "(**)",
    ],
  },
  {
    agent: "a trimmed JavaScript regex (tool run_shell_command)",
    facts: {
      readMatcher: (m) => pattern("javascript")(m.trim()),
      nameHolds: (c) => /[\w.:-]/.test(c),
    },
    fired: [
      "run_shell_command",
      "un_shell_command",
      "^run_shell_command$",
      "run_shell_command.*",
      "zzz|run_shell_command",
      " run_shell_command ",
      "(?i:RUN_SHELL_COMMAND)",
    ],
    dead: [
      "zzz, run_shell_command",
      "run_shell_command(echo hi*)",
      "run_shell_command(",
      "run_shell_command\\>",
      "run_shell_command;",
    ],
  },
  {
    agent: "a whole-name JavaScript regex (tool bash)",
    facts: {
      readMatcher: pattern("javascript"),
      nameHolds: (c) => /[\w-]/.test(c),
    },
    fired: [
      "bash",
      "^bash$",
      "bash.*",
      "zzz|bash",
      "(?i:BASH)",
      "(bash)",
      "ba.h",
    ],
    dead: [
      "zzz, bash",
      " bash ",
      "bash(echo hi*)",
      "(?i)BASH",
      "bash(",
      "**",
      "bash;",
    ],
  },
  {
    agent: "a JavaScript regex, any MCP name (tool Shell)",
    // It names an MCP tool `MCP:<whatever the server says>`, so its adapter
    // would leave the facts out; a shell call's own rows still hold.
    facts: {
      readMatcher: pattern("javascript"),
      nameHolds: (c) => /[\w:-]/.test(c),
    },
    fired: ["Shell", "hell", "^Shell$", "Shell.*", "zzz|Shell", "(?i:shell)"],
    dead: [
      "zzz, Shell",
      " Shell ",
      "Shell(echo hi*)",
      "Shell;",
      "(?i)shell",
      "Shell(",
    ],
  },
];

/** Whether the reading leaves nothing of the matcher that could fire. */
function isDead(matcher: string, facts: Facts): boolean {
  const reading = readMatcher(matcher, facts);
  switch (reading.kind) {
    case "arms":
      return reading.arms.every((arm) => arm.verdict === "impossible");
    case "malformed":
      return true;
    case "unread":
      return false;
  }
}

describe.each(MEASURED)("$agent", ({ facts, fired, dead }) => {
  // Guards: testbud#1540's own P0, a working hook reported as dead.
  test.each(fired)("%j fired and is not called dead", (matcher) => {
    expect(isDead(matcher, facts)).toBe(false);
  });

  test.each(dead)("%j did not fire and is called dead", (matcher) => {
    expect(isDead(matcher, facts)).toBe(true);
  });
});

/** The first agent's facts: every shape below is read as JavaScript. */
const JS: Facts = { ...MEASURED[0].facts, readMatcher: pattern("javascript") };

test.each([
  ["Bash( x)?", "an optional part"],
  ["[^;]+", "a negated class"],
  ["[ a]Bash", "a class with a letter"],
  ["[ -z]", "a range"],
  ["[]", "an empty class"],
  ["(?! )Bash", "a look-ahead"],
  ["(a)\\1", "a back-reference"],
  ["\\S+", "a non-space"],
  [" |Bash", "one arm that can match"],
])("%j may match a tool: %s", (matcher) => {
  expect(isDead(matcher, JS)).toBe(false);
});

test.each([
  ["Bash\\s", "a space class"],
  ["[ ,;]Bash", "a class of outsiders"],
  ["[\\s,]Bash", "a class with a space class in it"],
  ["(Edit|Write) ", "a space after a group"],
  ["( |;)", "a group of outsiders"],
])("%j can match no tool: %s", (matcher) => {
  expect(isDead(matcher, JS)).toBe(true);
});

test("Rust syntax is not called malformed, and a real error is", () => {
  expect(isMalformed(pattern("rust")("(?i)bash"))).toBe(false);
  expect(isMalformed(pattern("rust")("Bas(h/**)"))).toBe(false);
  expect(isMalformed(pattern("javascript")("(?i)bash"))).toBe(true);
  expect(isMalformed(pattern("rust")("Bash("))).toBe(true);
});
