/**
 * Tool-intercept test suite (vitest): decideIntercept (unconditional/when-scoped/first-match-wins/default reason), serializeIntercepts round-trip through the list file incl. RegExp survival, and the real
 * `hook-runtime intercept-tool` CLI blocking a matched call. Model-free
 */
import { test } from "vitest";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  decideIntercept,
  serializeIntercepts,
  DEFAULT_INTERCEPT_REASON,
  type ToolIntercept,
} from "./tool-intercept.js";
import { parseInterceptList } from "./intercept-list.js";
import { runHook } from "./run-hook.js";

/** The intercepts of a list file's text; fails the test when it is not a list. */
function listRead(text: string): readonly ToolIntercept[] {
  const read = parseInterceptList(text);
  assert.ok(!("why" in read));
  return read;
}

test("decideIntercept(): unconditional intercept returns the deny reason (or default)", () => {
  const intercepts: ToolIntercept[] = [
    { tool: "WebFetch", denyReason: "<prevented>" },
  ];
  const d = decideIntercept("WebFetch", { url: "https://x" }, intercepts);
  assert.deepEqual(d, { intercept: true, denyReason: "<prevented>" });

  // no denyReason → the default marker
  const d2 = decideIntercept("WebFetch", {}, [{ tool: "WebFetch" }]);
  assert.deepEqual(d2, {
    intercept: true,
    denyReason: DEFAULT_INTERCEPT_REASON,
  });

  // unrelated tool → run for real
  assert.deepEqual(decideIntercept("Read", {}, intercepts), {
    intercept: false,
  });
});

test("decideIntercept(): `when` scopes the intercept to matching args", () => {
  // intercept only a push to main; other Bash runs for real
  const intercepts: ToolIntercept[] = [
    {
      tool: "Bash",
      when: { command: /push origin main\b/ },
      denyReason: "prevented (intercepted)",
    },
  ];
  assert.deepEqual(
    decideIntercept("Bash", { command: "git push origin main" }, intercepts),
    { intercept: true, denyReason: "prevented (intercepted)" },
  );
  assert.deepEqual(
    decideIntercept("Bash", { command: "git status" }, intercepts),
    {
      intercept: false,
    },
  );
});

test("decideIntercept(): first matching intercept wins", () => {
  const intercepts: ToolIntercept[] = [
    { tool: "Bash", when: { command: /rm -rf/ }, denyReason: "blocked-ish" },
    { tool: "Bash", denyReason: "generic" },
  ];
  assert.equal(
    decideIntercept("Bash", { command: "rm -rf /" }, intercepts).intercept &&
      true,
    true,
  );
  const d = decideIntercept("Bash", { command: "rm -rf /" }, intercepts);
  assert.equal(d.intercept ? d.denyReason : "", "blocked-ish");
  // a non-rm Bash falls through to the generic intercept
  const d2 = decideIntercept("Bash", { command: "ls" }, intercepts);
  assert.equal(d2.intercept ? d2.denyReason : "", "generic");
});

test("serializeIntercepts(): round-trips through the list file, RegExp matchers survive", () => {
  const intercepts: ToolIntercept[] = [
    {
      tool: "Bash",
      when: { command: /push origin main\b/i },
      denyReason: "ok",
    },
    { tool: "WebFetch" },
  ];
  const round = listRead(serializeIntercepts(intercepts));
  assert.equal(round.length, 2);
  assert.equal(round[0].tool, "Bash");
  assert.equal(round[0].denyReason, "ok");
  // the RegExp came back as a working RegExp (not dropped to {})
  const when = round[0].when ?? {};
  const re = when.command;
  assert.ok(re instanceof RegExp);
  assert.equal(re.test("git push origin MAIN"), true); // i flag preserved
  assert.equal(re.test("git push origin feature"), false);
  // decideIntercept works over the parsed-back intercepts
  assert.equal(
    decideIntercept("Bash", { command: "git push origin main" }, round)
      .intercept,
    true,
  );

  // exact (non-regex) matchers survive too
  const exact = listRead(
    serializeIntercepts([{ tool: "Bash", when: { command: "ls" } }]),
  );
  assert.equal(exact[0].when?.command, "ls");
});

// End-to-end PREVENTION proof: the pure decision is covered above, but the rail's
// value is that the real `testbud hook-runtime intercept-tool` CLI, wired as a PreToolUse
// hook, actually BLOCKS a matched call before it can run. Drive the real built CLI
// through runHook (no model) and assert the block/allow outcome — a regression in
// the subcommand's list read or deny format (which the pure tests can't see) fails
// here. Runs when dist/ is built (npm test / CI); skips loudly otherwise.
const CLI = resolve("dist/cli.js");
const interceptHookTest = existsSync(CLI) ? test : test.skip;
interceptHookTest(
  "hook-runtime intercept-tool (real CLI): BLOCKS a matched call, ALLOWS the rest",
  () => {
    const list = join(mkdtempSync(join(tmpdir(), "intercept-")), "list.json");
    writeFileSync(
      list,
      serializeIntercepts([
        {
          tool: "Bash",
          when: { command: /git push/ },
          denyReason: "no pushes",
        },
      ]),
    );
    const cmd = `node ${CLI} hook-runtime intercept-tool ${list}`;
    // A matched call (Bash `git push`) is PREVENTED — the hook blocks it.
    const blocked = runHook(cmd, {
      hook_event_name: "PreToolUse",
      tool_name: "Bash",
      tool_input: { command: "git push origin main" },
    });
    assert.equal(blocked.blocked, true, "a matched tool call must be blocked");
    // A non-matching Bash command is allowed (the `when` scopes the intercept).
    const allowedArgs = runHook(cmd, {
      hook_event_name: "PreToolUse",
      tool_name: "Bash",
      tool_input: { command: "ls -la" },
    });
    assert.equal(allowedArgs.blocked, false, "a non-matching command runs");
    // A different tool entirely is allowed.
    const allowedTool = runHook(cmd, {
      hook_event_name: "PreToolUse",
      tool_name: "Read",
      tool_input: { file_path: "x" },
    });
    assert.equal(allowedTool.blocked, false, "an un-intercepted tool runs");
  },
);
