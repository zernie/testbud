/**
 * Hook-matcher detector suite (vitest) — the cross-referencing moat applied to
 * the MATCHER string in a hook registration. Asserts the kinds (tool-typo /
 * invalid-regex / mcp-form / mcp-narrow / mcp-other-name / mcp-undeclared), the FP-safety guards
 * (wildcards / alternation / no-declared-set / built-in allowlist / far
 * unknowns), the MEASURED matcher-semantics table from #131, the suggestion
 * convergence property, and de-duplication. The dialect is injected — same
 * one-detector-no-drift pattern used by every other core detector.
 */
import { test } from "vitest";
import assert from "node:assert/strict";

import { hookMatcherIssues, type HookMatcherEntry } from "./hook-matcher.js";
import { claudeCodeDialect as d } from "../adapters/claude-code/dialect.js";
import { joinedMcpNames, type McpToolNames } from "./mcp-names.js";
import { copilotPrototype } from "../testing/copilot-prototype.test-support.js";
import { cursorPrototype } from "../testing/cursor-prototype.test-support.js";
import { sharedSuite, suite } from "../testing/harnesses.test-support.js";
import type { HarnessDialect } from "./dialect.js";

/** The findings on a project's matchers, where the project declares `servers`. */
const matcherIssues = (
  entries: readonly HookMatcherEntry[],
  servers: readonly string[],
  dialect: HarnessDialect,
) =>
  hookMatcherIssues(
    entries,
    { declared: { project: servers }, by: "project" },
    dialect,
  );

// ---------------------------------------------------------------------------
// tool-typo
// ---------------------------------------------------------------------------

test('tool-typo: "bash" → suggestion "Bash" (close typo, wrong casing)', () => {
  const findings = noFindings("bash");
  assert.equal(findings.length, 1);
  assert.equal(findings[0].kind, "tool-typo");
  assert.equal(findings[0].matcher, "bash");
  assert.equal(findings[0].suggestion, "Bash");
  assert.match(findings[0].message, /Bash/);
  assert.match(findings[0].message, /never fires/);
});

test('tool-typo: "read" → suggestion "Read"', () => {
  const findings = noFindings("read");
  assert.equal(findings.length, 1);
  assert.equal(findings[0].kind, "tool-typo");
  assert.equal(findings[0].suggestion, "Read");
});

test('exact built-in "Bash" → no finding', () => {
  const findings = noFindings("Bash");
  assert.deepEqual(findings, []);
});

test("far-unknown bare token (no close built-in) → no finding (FP-safe)", () => {
  // "frobnicate" is far from every built-in — likely a plugin tool, not a typo.
  const findings = noFindings("frobnicate");
  assert.deepEqual(findings, []);
});

// ---------------------------------------------------------------------------
// mcp-form: looks MCP-ish but wrong shape
// ---------------------------------------------------------------------------

test('mcp-unlikely: "mcp_memory_*" (single underscore + glob) → flagged, recovers "memory"', () => {
  // The classic typo: single underscores + a trailing glob. The wildcard guard
  // intentionally does NOT skip an mcp-ish token, so this headline case IS caught.
  const findings = noFindings("mcp_memory_*");
  assert.equal(findings.length, 1);
  assert.equal(findings[0].kind, "mcp-unlikely");
  assert.equal(findings[0].matcher, "mcp_memory_*");
  assert.ok(findings[0].suggestion !== undefined);
  assert.match(findings[0].suggestion ?? "", /mcp__memory/);
});

test("a pattern is called dead only where no tool name can match it (#1716)", () => {
  const kinds = [
    "mcp__my[-_]server__run", // fires on `my-server`, a name we do not try
    "mcp__.*context[-_]mode__ctx_(batch_)?execute(_file)?",
    "^mcp__a b__.*", // no tool name holds a space
  ].map((matcher) => noFindings(matcher).map((f) => f.kind));
  // Guards: "this hook never fires" said of one that does.
  assert.deepEqual(kinds, [
    ["mcp-unlikely"],
    ["mcp-unlikely"],
    ["no-tool-name"],
  ]);
});

test('mcp-form: "mcp_memory_search" (single underscore, no glob) → flagged', () => {
  const findings = noFindings("mcp_memory_search");
  assert.equal(findings.length, 1);
  assert.equal(findings[0].kind, "mcp-form");
  assert.match(findings[0].suggestion ?? "", /mcp__memory/);
});

test('mcp-form: "mcp-memory-search" (hyphenated) → flagged, suggestion recovers server', () => {
  const findings = noFindings("mcp-memory-search");
  assert.equal(findings.length, 1);
  assert.equal(findings[0].kind, "mcp-form");
  // Suggestion should contain "mcp__memory"
  assert.ok(findings[0].suggestion !== undefined);
  assert.match(findings[0].suggestion ?? "", /mcp__memory/);
});

// ---------------------------------------------------------------------------
// mcp-undeclared: correct form, server not in declared set
// ---------------------------------------------------------------------------

test('correctly-formed "mcp__memory__.*" with declaredServers=["memory"] → no finding', () => {
  const entries: HookMatcherEntry[] = [
    { path: "hooks.json", event: "PreToolUse", matcher: "mcp__memory__.*" },
  ];
  const findings = matcherIssues(entries, ["memory"], d);
  assert.deepEqual(findings, []);
});

test('mcp-undeclared: "mcp__ghost__search" with declaredServers=["memory"] → mcp-undeclared', () => {
  // A correctly-formed MCP matcher naming a server the plugin doesn't declare.
  const entries: HookMatcherEntry[] = [
    { path: "hooks.json", event: "PreToolUse", matcher: "mcp__ghost__search" },
  ];
  const findings = matcherIssues(entries, ["memory"], d);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].kind, "mcp-undeclared");
  assert.equal(findings[0].matcher, "mcp__ghost__search");
  assert.match(findings[0].message, /ghost/);
  // Guards: a hook called dead that runs for whoever has the server (#1649).
  assert.doesNotMatch(findings[0].message, /never fires|can't fire/);
});

test('mcp-undeclared: server-wide WILDCARD "mcp__ghost__.*" with declaredServers=["memory"] → flagged', () => {
  // The wildcard form's server is recovered by the fallback regex (mcpToolServer
  // only reads the concrete `mcp__server__tool` shape) — so a server-wide matcher
  // naming an undeclared server is still caught.
  const findings = matcherIssues(
    [{ path: "hooks.json", event: "PreToolUse", matcher: "mcp__ghost__.*" }],
    ["memory"],
    d,
  );
  assert.equal(findings.length, 1);
  assert.equal(findings[0].kind, "mcp-undeclared");
  assert.match(findings[0].message, /ghost/);
});

test("GUARD 1: no declared set → no mcp-undeclared finding (reaches global servers)", () => {
  const findings = noFindings("mcp__ghost__search");
  // Without a declared set the detector is silent (can't know what's available).
  assert.deepEqual(findings, []);
});

test("GUARD 2: built-in MCP server (ide) is allowlisted even when not in declaredServers", () => {
  // claudeCodeDialect.knownMcpServers = ["ide"]
  const entries: HookMatcherEntry[] = [
    {
      path: "hooks.json",
      event: "PreToolUse",
      matcher: "mcp__ide__getDiagnostics",
    },
  ];
  // declared set has something (non-empty) but not "ide"
  const findings = matcherIssues(entries, ["memory"], d);
  assert.deepEqual(findings, []);
});

// ---------------------------------------------------------------------------
// FP-safety: wildcards / regex / alternation → all skipped
// ---------------------------------------------------------------------------

test.each(["*", ".*", "Edit|Write", "Bash.*"])(
  "%j → no finding (skip)",
  (matcher) => {
    assert.deepEqual(
      matcherIssues(
        [{ path: "hooks.json", event: "PreToolUse", matcher }],
        [],
        d,
      ),
      [],
    );
  },
);

// ---------------------------------------------------------------------------
// De-duplication
// ---------------------------------------------------------------------------

test("a repeated matcher across entries is reported only once", () => {
  const entries: HookMatcherEntry[] = [
    { path: "hooks.json", event: "PreToolUse", matcher: "bash" },
    { path: "hooks.json", event: "PostToolUse", matcher: "bash" },
  ];
  const findings = matcherIssues(entries, [], d);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].matcher, "bash");
});

// ---------------------------------------------------------------------------
// #131 — the MEASURED acceptance table.
//
// Every row was measured against the real `claude` CLI (2.1.226) driven by the
// scripted mock model: one hook per run, a marker file as the oracle, a real MCP
// server connected under two different names (`some_server` — an underscore in
// the server segment, like Anthropic's `Google_Calendar` connector — and the
// uuid form the SAME server takes in another session).
//
//   | matcher                        | fires on `some_server` | on the uuid |
//   | ------------------------------ | ---------------------- | ----------- |
//   | mcp__some_server__list_events  | yes (literal)          | n/a         |
//   | mcp__.*                        | YES                    | YES         |
//   | mcp__.*__.*                    | yes                    | yes         |
//   | mcp__[^_]+__[^_]+              | NO                     | yes         |
//   | mcp__\w+__\w+                  | yes                    | NO          |
//
// Before the fix the detector had the two bold rows INVERTED: it rejected
// `mcp__.*` (fires on both) and accepted `mcp__[^_]+__[^_]+` (fires on neither
// of the two fixtures in the issue).
// ---------------------------------------------------------------------------

const noFindings = (matcher: string) =>
  matcherIssues([{ path: "hooks.json", event: "PostToolUse", matcher }], [], d);

test("#131 row 1: the literal `mcp__Google_Calendar__list_events` → accepted", () => {
  assert.deepEqual(noFindings("mcp__Google_Calendar__list_events"), []);
});

test("#131 row 2: `mcp__.*` → accepted (it fires — measured)", () => {
  // The headline false positive: the rule told a user this never fires, and the
  // user replaced a working matcher on its say-so.
  assert.deepEqual(noFindings("mcp__.*"), []);
});

test("#131 row 3: `mcp__.*__.*` → accepted", () => {
  assert.deepEqual(noFindings("mcp__.*__.*"), []);
});

test("#131 row 4: `mcp__[^_]+__[^_]+` → rejected (misses an underscored server)", () => {
  // `[^_]+` cannot cross the `_` in `Google_Calendar` — measured: does NOT fire.
  const findings = noFindings("mcp__[^_]+__[^_]+");
  assert.equal(findings.length, 1);
  assert.equal(findings[0].kind, "mcp-narrow");
  assert.match(findings[0].message, /mcp__Google_Calendar__list_events/);
  // …and it names ONLY what it misses: measured, this matcher DOES fire on the
  // hyphenated uuid server, so claiming otherwise would be the same overreach
  // the rule is being fixed for.
  assert.doesNotMatch(findings[0].message, /4f54037d/);
  // The honest wording: it fires on SOME tools — it is not a dead matcher.
  assert.doesNotMatch(findings[0].message, /never fires/);
});

test("#131 row 5: `mcp__\\w+__\\w+` → rejected (misses the hyphenated uuid server)", () => {
  // `\w` excludes `-`, so the uuid form of the same server is skipped — measured.
  const findings = noFindings("mcp__\\w+__\\w+");
  assert.equal(findings.length, 1);
  assert.equal(findings[0].kind, "mcp-narrow");
  assert.match(findings[0].message, /4f54037d/);
  // Measured: it DOES fire on `mcp__some_server__list_events`, so the finding
  // must not accuse it of missing the underscored-server shape.
  assert.doesNotMatch(findings[0].message, /Google_Calendar__list_events/);
});

// ---------------------------------------------------------------------------
// The suggestion convergence property — the check that would have caught the
// regress in #131 ("apply the suggestion, get told the suggestion is wrong").
// ---------------------------------------------------------------------------

test("PROPERTY: every `Did you mean` suggestion satisfies the rule that produced it", () => {
  const bad = [
    "bash",
    "read",
    "mcp_memory_search",
    "mcp-memory-search",
    "mcp_memory_*",
    "mcp__[^_]+__[^_]+",
    "mcp__\\w+__\\w+",
    "mcp__memory_search",
    "^mcp__srv$",
  ];
  let suggestions = 0;
  for (const matcher of bad) {
    const findings = noFindings(matcher);
    assert.equal(findings.length, 1, `${matcher} should produce one finding`);
    const { suggestion } = findings[0];
    if (suggestion === undefined) continue;
    suggestions++;
    // Feed the advice straight back in: it must be clean, in ONE step.
    assert.deepEqual(
      noFindings(suggestion),
      [],
      `suggestion "${suggestion}" for "${matcher}" is itself rejected`,
    );
  }
  assert.ok(
    suggestions >= bad.length - 1,
    "nearly every finding advises a fix",
  );
});

// ---------------------------------------------------------------------------
// invalid-regex — its own finding, not a silent skip and not "never fires by
// shape". A matcher the engine can't compile can't match anything.
// ---------------------------------------------------------------------------

test('invalid-regex: "mcp__[a-" (unterminated class) → its own kind', () => {
  const findings = noFindings("mcp__[a-");
  assert.equal(findings.length, 1);
  assert.equal(findings[0].kind, "invalid-regex");
  assert.match(findings[0].message, /not a valid regular expression/);
});

test('invalid-regex: a non-MCP matcher "Bash(" is caught too', () => {
  const findings = noFindings("Bash(");
  assert.equal(findings.length, 1);
  assert.equal(findings[0].kind, "invalid-regex");
});

// ---------------------------------------------------------------------------
// FP-safety for the pattern path: a matcher that is narrow ON PURPOSE.
// ---------------------------------------------------------------------------

test('a server-scoped "mcp__memory__.*" is not "too narrow" (deliberate scope)', () => {
  assert.deepEqual(noFindings("mcp__memory__.*"), []);
});

test('a server+tool-scoped "mcp__memory__search.*" is reachable (derived probe)', () => {
  // The generic probes can't match it; the probe derived from its own literal
  // segments can — otherwise a correctly scoped matcher reads as unreachable.
  assert.deepEqual(noFindings("mcp__memory__search.*"), []);
});

test('a pattern in the server segment ("mcp__mem.*__list_events") is reachable', () => {
  assert.deepEqual(noFindings("mcp__mem.*__list_events"), []);
});

test('"mcp__srv__.*" pins a server, so the narrowness check does not apply', () => {
  // Guards the probe corpus itself: `srv` is the simple probe's server name, so
  // a matcher pinning it must not be flagged for missing the other probes.
  assert.deepEqual(noFindings("mcp__srv__.*"), []);
});

test('an anchored matcher that cannot reach the tool segment ("^mcp__srv$") is flagged', () => {
  const findings = noFindings("^mcp__srv$");
  assert.equal(findings.length, 1);
  assert.equal(findings[0].kind, "mcp-unlikely");
  assert.match(findings[0].message, /may match no MCP tool name/);
  assert.equal(findings[0].suggestion, "mcp__srv__.*");
});

test('an anchored but CORRECT matcher ("^mcp__srv__.*$") is clean', () => {
  // Anchors are stripped before reading the matcher's literal segments, so an
  // anchored server-scoped matcher gets the same verdict as its bare twin —
  // otherwise `^` alone would resurrect the "too narrow" false positive.
  assert.deepEqual(noFindings("^mcp__srv__.*$"), []);
  assert.deepEqual(noFindings("^mcp__.*__.*$"), []);
});

test('"mcp__memory_search" (no tool segment) → unreachable, keeps the server whole', () => {
  // The written segment is kept AS IS rather than split on its underscore: real
  // servers are named `Google_Calendar`, so `memory_search` is a plausible
  // server name and re-splitting it would invent a different server.
  const findings = noFindings("mcp__memory_search");
  assert.equal(findings.length, 1);
  assert.equal(findings[0].kind, "mcp-form");
  assert.equal(findings[0].suggestion, "mcp__memory_search__.*");
});

test('an MCP-ish alternation ("mcp__a__b|Bash") is skipped (mixed arms are legitimate)', () => {
  assert.deepEqual(noFindings("mcp__a__b|Bash"), []);
});

test("an unrecoverable server segment falls back to spelling out the form", () => {
  const findings = noFindings("mcp_1_2");
  assert.equal(findings.length, 1);
  assert.equal(findings[0].kind, "mcp-form");
  assert.equal(findings[0].suggestion, undefined);
  assert.match(findings[0].message, /mcp__<server>__<tool>/);
});

test("two different typos each produce their own finding (no cross-dedup)", () => {
  const entries: HookMatcherEntry[] = [
    { path: "hooks.json", event: "PreToolUse", matcher: "bash" },
    { path: "hooks.json", event: "PreToolUse", matcher: "read" },
  ];
  const findings = matcherIssues(entries, [], d);
  assert.equal(findings.length, 2);
  const matchers = findings.map((f) => f.matcher).sort();
  assert.deepEqual(matchers, ["bash", "read"]);
});

test("`**` is not a match-all, so lint reports it", () => {
  // …and the lint rule says the same thing about it, from the same set.
  const [finding] = matcherIssues(
    [{ path: "hooks.json", event: "PreToolUse", matcher: "**" }],
    [],
    d,
  );
  assert.equal(finding?.kind, "invalid-regex");
  assert.match(finding?.message ?? "", /never fires/);
});

// ---------------------------------------------------------------------------
// #1124 — an event whose matcher is a SOURCE, not a tool name
// ---------------------------------------------------------------------------

test("a source event never gets a tool-name did-you-mean (#1124)", () => {
  // oh-my-claudecode registers SessionStart with matcher "init": the hook never
  // fires, and "Did you mean Edit?" sent its author the wrong way.
  const [finding] = matcherIssues(
    [{ path: "hooks.json", event: "SessionStart", matcher: "init" }],
    [],
    d,
  );
  assert.equal(finding?.kind, "not-a-source");
  assert.doesNotMatch(finding?.message ?? "", /built-in tool|Edit/);
  assert.match(
    finding?.message ?? "",
    /`init` is a `Setup` source, not a `SessionStart` one/,
  );
  assert.match(finding?.message ?? "", /move the hook to `Setup`/);
});

test("an unknown source lists the event's real sources (#1124)", () => {
  const [finding] = matcherIssues(
    [{ path: "hooks.json", event: "SessionStart", matcher: "bootup" }],
    [],
    d,
  );
  assert.equal(finding?.kind, "not-a-source");
  assert.match(finding?.message ?? "", /startup, resume, clear, compact, fork/);
});

test("a source shared by two events names both (#1124)", () => {
  const [finding] = matcherIssues(
    [{ path: "hooks.json", event: "Setup", matcher: "clear" }],
    [],
    d,
  );
  assert.match(
    finding?.message ?? "",
    /`clear` is a `SessionStart` or `SessionEnd` source, not a `Setup` one/,
  );
});

test("a real source, a match-all and an alternation on a source event are clean (#1124)", () => {
  const entries: HookMatcherEntry[] = [
    { path: "hooks.json", event: "SessionStart", matcher: "startup" },
    { path: "hooks.json", event: "SessionStart", matcher: "fork" },
    { path: "hooks.json", event: "Setup", matcher: "maintenance" },
    { path: "hooks.json", event: "SessionStart", matcher: "*" },
    { path: "hooks.json", event: "SessionStart", matcher: "startup|resume" },
  ];
  assert.deepEqual(matcherIssues(entries, [], d), []);
});

test("the tool-name checks still run on a tool event (#1124)", () => {
  const [finding] = matcherIssues(
    [{ path: "hooks.json", event: "PreToolUse", matcher: "init" }],
    [],
    d,
  );
  assert.equal(finding?.kind, "tool-typo");
});

test("a dialect that records no matcher subjects keeps the tool-name reading", () => {
  // Backwards compatible: a third-party dialect without the table is judged
  // exactly as before, on every event.
  const legacy = { ...d, experimental_hookMatcherSubjects: undefined };
  const [finding] = matcherIssues(
    [{ path: "hooks.json", event: "SessionStart", matcher: "bash" }],
    [],
    legacy,
  );
  assert.equal(finding?.kind, "tool-typo");
});

test("an event named after an Object property is unjudged, not a crash (#1124)", () => {
  // Guards: an inherited property read as a matcher subject threw and aborted the scan.
  ["constructor", "toString", "__proto__", "hasOwnProperty"].forEach(
    (event) => {
      assert.deepEqual(
        matcherIssues([{ path: "hooks.json", event, matcher: "init" }], [], d),
        [],
        event,
      );
    },
  );
});

/** Whether a single-name matcher `v` reaches one of `values` (contains-match). */
function reachesASource(values: readonly string[], v: string): boolean {
  return values.some((own) => own.includes(v));
}

sharedSuite("hook matchers on source events (#1124)", ({ dialect }) => {
  const table = dialect.experimental_hookMatcherSubjects;
  const sources = Object.entries(table?.events ?? {}).flatMap(
    ([event, subject]) =>
      subject.kind === "source" ? [{ event, values: subject.values }] : [],
  );
  const issues = (event: string, matcher: string) =>
    matcherIssues([{ path: "hooks.json", event, matcher }], [], dialect);
  // Each event paired with every other event's source it does not reach.
  const allValues = sources.flatMap((s) => s.values);
  const misplaced = sources.flatMap(({ event, values }) =>
    allValues
      .filter((v) => !reachesASource(values, v))
      .map((v) => ({ event, v })),
  );

  test("every source event's own values are clean, and anything else is named dead", () => {
    // Guards: a source matcher judged against the tool catalog (#1124).
    assert.ok(sources.length > 0, "the dialect records its source events");
    sources
      .flatMap(({ event, values }) => values.map((v) => ({ event, v })))
      .forEach(({ event, v }) => {
        assert.deepEqual(issues(event, v), [], `${event} ${v}`);
      });
    sources.forEach(({ event, values }) => {
      const [finding] = issues(event, "zz-not-a-source");
      assert.equal(finding?.kind, "not-a-source");
      assert.match(finding?.message ?? "", new RegExp(values.join(", ")));
    });
  });

  test("a value that belongs to another source event says to move the hook there", () => {
    assert.ok(misplaced.length > 0);
    misplaced.forEach(({ event, v }) => {
      const [finding] = issues(event, v);
      assert.match(
        finding?.message ?? "",
        /move the hook to `/,
        `${event} ${v}`,
      );
    });
  });
});

/** `d` with its MCP tools spelled `names`, and tool names that can hold them. */
function spelled(names: McpToolNames): HarnessDialect {
  const subjects = d.experimental_hookMatcherSubjects;
  if (subjects?.toolNames === undefined)
    throw new Error("the dialect does not say how a matcher is read");
  return {
    ...d,
    mcpTool: names,
    experimental_hookMatcherSubjects: {
      ...subjects,
      toolNames: { ...subjects.toolNames, nameHolds: () => true },
    },
  };
}

/** The kinds of finding a matcher on a tool event gets. */
const kindsOf = (
  matcher: string,
  declared: readonly string[] = [],
  dialect: HarnessDialect = d,
): readonly string[] =>
  matcherIssues(
    [{ path: "hooks.json", event: "PreToolUse", matcher }],
    declared,
    dialect,
  ).map((f) => f.kind);

test("another spelling is probed, advised and resolved in its own names", () => {
  const names = joinedMcpNames("srv:", "/");
  const issues = (matcher: string) =>
    matcherIssues(
      [{ path: "hooks.json", event: "PreToolUse", matcher }],
      ["memory", "my-notes"],
      spelled(names),
    );
  // Guards: core tries, reads and advises names of the dialect, not one agent's.
  assert.deepEqual(issues("srv:memory/.*"), []);
  assert.deepEqual(issues("srv:.*/.*"), []);
  assert.equal(issues("srv_memory_search")[0]?.suggestion, "srv:memory/.*");
  assert.equal(issues("srv:[a-z]+/[a-z]+")[0]?.suggestion, "srv:.*/.*");
  assert.equal(issues("srv:ghost/.*")[0]?.kind, "mcp-undeclared");
  // Guards: another harness's spelling means nothing here.
  assert.deepEqual(issues("mcp__ghost__.*"), []);
});

test("a matcher is read in the run-time spelling, not the tools list's", () => {
  const at = { model: joinedMcpNames("srv:", "-"), config: d.mcpTool };
  const names: McpToolNames = {
    name: (q) => at[q.place].name(q),
    read: (q) => at[q.place].read(q),
  };
  // Guards: a harness that spells one tool two ways, judged by the wrong one.
  assert.deepEqual(kindsOf("srv:memory-.*", ["memory"], spelled(names)), []);
  const [kind] = kindsOf("srv:ghost-.*", ["memory"], spelled(names));
  assert.equal(kind, "mcp-undeclared");
});

test("a spelling with no prefix gets no MCP finding", () => {
  const names = joinedMcpNames("", "_");
  ["mcp_memory_search", "ghost_search", "ghost_.*"].forEach((m) => {
    // Guards: nothing says such a matcher means an MCP tool, so none is judged.
    assert.deepEqual(kindsOf(m, ["memory"], spelled(names)), [], m);
  });
});

test("a token the dialect cannot tell is not judged", () => {
  // Guards: the prefix in another letter case stays unreported, as before.
  assert.deepEqual(kindsOf("MCP__memory__search"), []);
});

test("a matcher on a plugin's own server is not undeclared", () => {
  ["mcp__plugin_p_db__query", "mcp__plugin_p_db__.*"].forEach((m) => {
    // Guards: a name that does not say its server pins one all the same.
    assert.deepEqual(kindsOf(m, ["other"]), [], m);
  });
});

test("a declared server with the separator in its name is read whole", () => {
  // Guards: `a__b` declared, `mcp__a__b__.*` is not a tool of an undeclared `a`.
  assert.deepEqual(kindsOf("mcp__a__b__.*", ["a__b"]), []);
});

// Guards: each fires on the real program (#1540) and was called a typo or an
// invalid regex; and #1021, advice naming a tool no hook sees.
const kindsOn = (dialect: HarnessDialect) => (matcher: string) =>
  matcherIssues([{ path: "f", event: "PreToolUse", matcher }], [], dialect).map(
    (f) => f.suggestion ?? f.kind,
  );
suite("a matcher is judged as its harness reads it", {
  "claude-code": ({ dialect }) => {
    test("a list, spaces and an inline flag", () => {
      assert.deepEqual(
        [" Bash ", "Bash,", "(?i:bash)", "mcp__a__b, Bash"].flatMap(
          kindsOn(dialect),
        ),
        [],
      );
    });
  },
  codex: ({ dialect }) => {
    test("Rust syntax, and the shell as a hook sees it", () => {
      assert.deepEqual(
        ["(?i)bash", "Bash\\>", "bash"].flatMap(kindsOn(dialect)),
        ["Bash"],
      );
    });
  },
});

// ---------------------------------------------------------------------------
// Agents in no registry: what their adapters say, through the same check
// ---------------------------------------------------------------------------

const row = (
  adapter: { readonly name: string; readonly dialect: HarnessDialect },
  event: string,
  { silent, reported }: Readonly<Record<"silent" | "reported", string[]>>,
) => [
  ...silent.map((matcher) => ({ adapter, event, matcher, count: 0 })),
  ...reported.map((matcher) => ({ adapter, event, matcher, count: 1 })),
];
test.each([
  // Copilot CLI 1.0.129: one hook per matcher, a real `bash` call offered to each.
  ...row(copilotPrototype, "PreToolUse", {
    silent: ["Bash", "bash", "^Bash$", "Bash.*", "Write|bash", " Bash ", "**"],
    reported: ["zzz, Bash", "Bash(echo hi*)", "BASH"],
  }),
  // Cursor searches this one in the command text: only a broken pattern is dead.
  ...row(cursorPrototype, "beforeShellExecution", {
    silent: ["^git push", "curl|wget", "shell", "MCP:x"],
    reported: ["git (push"],
  }),
  // Its MCP names carry no server, so no declared set can call one unknown.
  ...row(cursorPrototype, "preToolUse", {
    silent: ["MCP:search", "MCP:.*", "MCP:a b/c"],
    reported: ["shell"],
  }),
])("$adapter.name $event $matcher: $count", ({ count, ...of }) => {
  const { event, matcher } = of;
  const entry = { path: "f", event, matcher };
  const found = matcherIssues([entry], ["github"], of.adapter.dialect);
  assert.equal(found.length, count);
});
