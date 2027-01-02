/**
 * Hook-block-ineffective detector suite (vitest) — the "false confidence" class.
 * Asserts both failure shapes (wrong-event on a NO-EFFECT event / wrong-field),
 * the FP-safety calibration (PostToolUse exit 2 is FEEDBACK, never flagged),
 * de-duplication, and the injectable `readFileSync` seam. All I/O is faked.
 */
import { describe, expect, it } from "vitest";
import assert from "node:assert/strict";

import {
  hookBlockIssues,
  type HookBlockOptions,
  type HookScriptEntry,
} from "./hook-block-ineffective.js";

// The Claude Code dialect values, supplied by the caller (harness-neutral
// injection). noEffectEvents = where a block is silently ignored ENTIRELY (no
// veto, no model feedback); PostToolUse is deliberately NOT here (it feeds back).
const CC_OPTS: HookBlockOptions = {
  noEffectEvents: new Set(["SessionStart", "SessionEnd", "Notification"]),
  permissionDecisionEvents: new Set(["PreToolUse"]),
  // readFileSync is now REQUIRED; these inline-command cases never resolve a
  // script file, so an empty read is never consulted (a file-backed case uses
  // `withFiles` to override this).
  readFileSync: () => "",
};

function withFiles(
  files: Record<string, string>,
  base: HookBlockOptions = CC_OPTS,
): HookBlockOptions {
  return { ...base, readFileSync: (p: string) => files[p] ?? "" };
}

// ---------------------------------------------------------------------------
// wrong-event: a block on a NO-EFFECT event (ignored entirely)
// ---------------------------------------------------------------------------

describe("wrong-event (no-effect events only)", () => {
  it("SessionStart script with exit 2 → one wrong-event finding", () => {
    const script = "/hooks/session-guard.sh";
    const entries: HookScriptEntry[] = [
      { event: "SessionStart", command: `bash ${script}`, scriptPath: script },
    ];
    const findings = hookBlockIssues(
      entries,
      withFiles({ [script]: "#!/bin/sh\necho hi\nexit 2\n" }),
    );
    assert.equal(findings.length, 1);
    assert.equal(findings[0].kind, "wrong-event");
    assert.equal(findings[0].event, "SessionStart");
    assert.equal(findings[0].scriptPath, script);
  });

  it("does NOT flag an exit 2 that appears only in a comment (dogfood D2)", () => {
    const script = "/hooks/welcome.sh";
    const entries: HookScriptEntry[] = [
      { event: "SessionStart", command: `sh ${script}`, scriptPath: script },
    ];
    const findings = hookBlockIssues(
      entries,
      withFiles({
        [script]:
          "#!/bin/sh\n# Note: other tools may exit 2 on failure; this hook never blocks.\necho welcome\n",
      }),
    );
    assert.equal(findings.length, 0, "a comment-only exit 2 is not a block");
  });

  it('Notification hook with a legacy "decision":"block" → wrong-event', () => {
    const entries: HookScriptEntry[] = [
      {
        event: "Notification",
        command: `echo '{"decision":"block"}'`,
        scriptPath: null,
      },
    ];
    const findings = hookBlockIssues(entries, CC_OPTS);
    assert.equal(findings.length, 1);
    assert.equal(findings[0].kind, "wrong-event");
    assert.equal(findings[0].scriptPath, null); // inline command inspected
  });

  it("Node hook on SessionStart with process.exit(2) → wrong-event (non-shell)", () => {
    const script = "/hooks/guard.mjs";
    const entries: HookScriptEntry[] = [
      { event: "SessionStart", command: `node ${script}`, scriptPath: script },
    ];
    const findings = hookBlockIssues(
      entries,
      withFiles({ [script]: "if (bad) process.exit(2);\n" }),
    );
    assert.equal(findings.length, 1);
    assert.equal(findings[0].kind, "wrong-event");
  });

  it("Python hook on Notification with sys.exit(2) → wrong-event (non-shell)", () => {
    const script = "/hooks/guard.py";
    const entries: HookScriptEntry[] = [
      {
        event: "Notification",
        command: `python ${script}`,
        scriptPath: script,
      },
    ];
    const findings = hookBlockIssues(
      entries,
      withFiles({ [script]: "import sys\nsys.exit(2)\n" }),
    );
    assert.equal(findings.length, 1);
    assert.equal(findings[0].kind, "wrong-event");
  });

  // Guards: a message that claims the author meant to block (testbud#1768).
  it.each([
    `test -f .env && echo "blocked: remove .env" >&2 && exit 2`,
    `npm ci || { echo "npm ci failed" >&2; exit 2; }`,
    `echo "hooks that exit 2 are blocked here"`,
  ])("asks what was meant by %s", (command) => {
    const [found] = hookBlockIssues(
      [{ event: "SessionStart", command }],
      CC_OPTS,
    );
    expect(found?.kind).toBe("wrong-event");
    expect(found?.message).toContain("Was it meant to stop something?");
  });

  it("inline SessionEnd command containing exit 2 → wrong-event (scriptPath null)", () => {
    const entries: HookScriptEntry[] = [
      { event: "SessionEnd", command: `bash -c 'cleanup; exit 2'` },
    ];
    const findings = hookBlockIssues(entries, CC_OPTS);
    assert.equal(findings.length, 1);
    assert.equal(findings[0].kind, "wrong-event");
    assert.equal(findings[0].scriptPath, null);
  });
});

// ---------------------------------------------------------------------------
// FP-safety: PostToolUse exit 2 is a FEEDBACK channel — never flagged
// ---------------------------------------------------------------------------

describe("FP-safety: feedback + blocking events are not flagged", () => {
  it("PostToolUse exit 2 → NO finding (it feeds stderr back to the model)", () => {
    // A nudge or lint hook feeding a finding back is exactly this shape.
    const entries: HookScriptEntry[] = [
      { event: "PostToolUse", command: `bash -c 'echo nudge >&2; exit 2'` },
    ];
    assert.deepEqual(hookBlockIssues(entries, CC_OPTS), []);
  });

  it("PreToolUse exit 2 → NO finding (a valid block on a blocking event)", () => {
    const entries: HookScriptEntry[] = [
      { event: "PreToolUse", command: `bash -c 'deny; exit 2'` },
    ];
    assert.deepEqual(hookBlockIssues(entries, CC_OPTS), []);
  });

  it("Stop/SubagentStop exit 2 → NO finding (they genuinely block)", () => {
    const entries: HookScriptEntry[] = [
      { event: "Stop", command: `bash -c 'exit 2'` },
      { event: "SubagentStop", command: `bash -c 'exit 2'` },
    ];
    assert.deepEqual(hookBlockIssues(entries, CC_OPTS), []);
  });

  it("a benign SessionStart hook (no block mechanism) → NO finding", () => {
    const entries: HookScriptEntry[] = [
      { event: "SessionStart", command: `echo 'hello'` },
    ];
    assert.deepEqual(hookBlockIssues(entries, CC_OPTS), []);
  });
});

// ---------------------------------------------------------------------------
// wrong-field: PreToolUse using the legacy top-level `decision` field
// ---------------------------------------------------------------------------

describe("wrong-field (permission-gated events)", () => {
  const onPreToolUse = (command: string) =>
    hookBlockIssues([{ event: "PreToolUse", command }], CC_OPTS).map(
      ({ kind }) => kind,
    );

  it('"decision":"deny" is flagged', () => {
    assert.deepEqual(onPreToolUse(`echo '{"decision":"deny"}'`), [
      "wrong-field",
    ]);
  });

  // Guards (P0): a hook that does block, called broken (#1641). What blocks is
  // held to the real program in hook-block.real-agent.test.ts.
  it.each([
    `echo '{"decision":"block"}'`,
    `echo '{"decision":"block"}'; exit 2`,
    `echo '{"decision":"deny"}'; exit 2`,
    `test -n "$A" && echo '{"decision":"deny"}' || echo '{"decision":"block"}'`,
  ])("a hook that blocks is not: %s", (command) => {
    assert.deepEqual(onPreToolUse(command), []);
  });

  it("PreToolUse using the correct permissionDecision deny → NO finding", () => {
    const entries: HookScriptEntry[] = [
      {
        event: "PreToolUse",
        command: `echo '{"hookSpecificOutput":{"permissionDecision":"deny"}}'`,
      },
    ];
    assert.deepEqual(hookBlockIssues(entries, CC_OPTS), []);
  });
});

// ---------------------------------------------------------------------------
// Robustness
// ---------------------------------------------------------------------------

describe("robustness", () => {
  it("a readFileSync that returns '' (missing/unreadable) → no crash, no finding", () => {
    const entries: HookScriptEntry[] = [
      {
        event: "SessionStart",
        command: `bash /hooks/gone.sh`,
        scriptPath: "/hooks/gone.sh",
      },
    ];
    const findings = hookBlockIssues(entries, withFiles({}));
    assert.deepEqual(findings, []);
  });

  it("two identical (event, kind, scriptPath) entries → one finding", () => {
    const script = "/hooks/dup.sh";
    const entries: HookScriptEntry[] = [
      { event: "SessionStart", command: `bash ${script}`, scriptPath: script },
      { event: "SessionStart", command: `bash ${script}`, scriptPath: script },
    ];
    const findings = hookBlockIssues(
      entries,
      withFiles({ [script]: "exit 2\n" }),
    );
    assert.equal(findings.length, 1);
  });
});

// ---------------------------------------------------------------------------
// `continue: false` — never a block attempt (#174)
// ---------------------------------------------------------------------------

describe("the halt-the-turn field", () => {
  it("a halt on a NO-EFFECT event is NOT flagged wrong-event", () => {
    // The load-bearing one. #174 proposed treating `continue: false` as a block
    // attempt; that would fire here — and be wrong, because a halt is not
    // event-scoped. It ends the turn from SessionStart too.
    const script = "/hooks/halt-on-session-start.sh";
    const entries: HookScriptEntry[] = [
      { event: "SessionStart", command: `bash ${script}`, scriptPath: script },
    ];
    const findings = hookBlockIssues(
      entries,
      withFiles({ [script]: `printf '{"continue": false}'\n` }),
    );
    assert.deepEqual(findings, [], "a working halt must not be called broken");
  });

  it('beside "deny" does not save it: the whole answer is dropped', () => {
    const command = `printf '{"decision":"deny","continue":false}'`;
    const findings = hookBlockIssues(
      [{ event: "PreToolUse", command }],
      CC_OPTS,
    );
    assert.equal(findings[0]?.kind, "wrong-field");
  });
});

// ---------------------------------------------------------------------------
// The harness's own reader, asked about JSON the script writes out (#1645)
// ---------------------------------------------------------------------------

/** A harness that stops on exit 2, or on an answer that says "works". */
const answerEffect: HookBlockOptions["answerEffect"] = (answer) =>
  answer.exitCode === 2 || answer.stdout.includes("works")
    ? { kind: "stopped", endsTurn: false }
    : { kind: "ignored", dropped: "answer", why: "THE WHY" };
const DEAD = '{"decision":"block","reason":"dead"}';
const WORKS = '{"decision":"block","reason":"works"}';

const SILENT: readonly (readonly [string, string])[] = [
  ["the answer works", `echo '${WORKS}'`],
  ["another answer in the script works", `echo '${DEAD}'; echo '${WORKS}'`],
  ["the script also exits 2", `echo '${DEAD}'; exit 2`],
  [
    "another answer is built, so nobody can read it",
    `echo '${DEAD}'; echo '{"decision":"block","reason":"'"$WHY"'"}'`,
  ],
  [
    "a variable holds it, and may be given more",
    `out = ${DEAD}\nout["reason"] = why`,
  ],
  ["a variable holds it as text", `out='${DEAD}'\nfix "$out"`],
  ["a variable holds what is read from it", `out = json.loads('${DEAD}')`],
  ["a variable holds it on a line of its own", `out = """\n${DEAD}\n"""`],
  ["a variable holds what a shell printed", `out=$(echo '${DEAD}')`],
  ["a variable holds a heredoc", `out=$(cat <<EOF\n${DEAD}\nEOF\n)`],
  ["another program gets it first", `echo '${DEAD}' | jq '.reason = "x"'`],
  ["a heredoc goes to another program", `cat <<EOF | jq .x\n${DEAD}\nEOF`],
  ["it goes to stderr", `echo '${DEAD}' >&2`],
  ["the call adds to it", `print(json.dumps(${DEAD} | more))`],
  ["it is only in a comment", `# ${DEAD}\ntrue`],
  [
    "it names another event",
    `echo '{"hookSpecificOutput":{"hookEventName":"Stop","permissionDecision":"deny"}}'`,
  ],
  ["it refuses nothing", `echo '{"systemMessage":"hi"}'`],
];

describe("an answer the harness drops", () => {
  const found = (text: string, event = "PreToolUse") =>
    hookBlockIssues([{ event, command: "sh guard", scriptPath: "guard" }], {
      ...withFiles({ guard: text }),
      answerEffect,
    });

  it.each([
    ["printed by a shell", `echo '${DEAD}'`],
    ["in a heredoc", `cat <<EOF\n${DEAD}\nEOF`],
    ["over several lines", `cat <<EOF\n${DEAD.replace(",", ",\n  ")}\nEOF`],
    ["handed to a call", `print(json.dumps(${DEAD}))`],
    ["with a format", `printf '%s\\n' '${DEAD}'`],
    ["by printf alone", `printf '${DEAD}\\n' && exit 0`],
    ["after a test", `[ -f x ] || { echo '${DEAD}'; }`],
    ["by Python, as text", `print("""${DEAD}""")`],
    ["by Node", `console.log(JSON.stringify(${DEAD}));`],
    ["by Node, as text", `process.stdout.write('${DEAD}\\n')`],
    ["twice", `echo '${DEAD}'; echo '${DEAD}'`],
  ])("%s: reported with the harness's why", (_how, text) => {
    const [finding] = found(text);
    assert.equal(finding?.kind, "wrong-field");
    assert.match(finding.message, /THE WHY/);
  });

  // Guards (P0): a working hook called broken.
  it.each(SILENT)("silent when %s", (_why, text) => {
    assert.deepEqual(found(text), []);
  });

  it("silent on an event whose refusals stop nothing anyway", () => {
    const findings = hookBlockIssues(
      [{ event: "PostToolUse", command: `echo '${DEAD}'` }],
      {
        ...CC_OPTS,
        answerEffect: () => ({ kind: "acted-on", endsTurn: false }),
      },
    );
    assert.deepEqual(findings, []);
  });
});
