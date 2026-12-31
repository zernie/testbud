/**
 * Every kind of finding that costs points, held to the real programs: what the
 * audit takes points for must be what the agent does. Beside each wrong
 * repository runs the same one with the mistake taken out. Both have to come out
 * as the price says, so a test that would call anything broken fails on the
 * second.
 *
 * The rows are the rules' own tables (`ChargedKinds`): a kind that gets a price
 * and has no row here, or no cell for one of the agents, does not compile. A
 * cell is a proof run here, a pointer to the `*.real-agent.test.ts` file that
 * already holds it, or `notCharged`, which fails once the audit starts to charge.
 *
 * WHAT IT DOES NOT COVER: a pointer is checked to name a file that exists, not
 * that the file runs this very mistake; and the 404 for an unknown model comes
 * from an endpoint of ours, which answers as Anthropic's does.
 */
import { describe } from "vitest";

/* eslint-disable local/no-harness-names -- a program is asked in its own words, by the probe in its own folder; each `suite` below needs a cell for a new harness */
import {
  agentAnswers,
  agentGetsItsTools,
  agentLosesShell,
  skillOfferedByItsHeader,
  skillReadsUnasked,
} from "./adapters/claude-code/price-proofs.test-support.js";
import { runSession as claudeSession } from "./adapters/claude-code/scripted-session.test-support.js";
import { runSession as codexSession } from "./adapters/codex/scripted-session.test-support.js";
/* eslint-enable local/no-harness-names */
import { HOOK_CHECK_REF } from "./core/hook-command.js";
import { suite } from "./testing/harnesses.test-support.js";
import { hooksPath } from "./testing/planted-problems.test-support.js";
import {
  eachChargedKind,
  heldBy,
  heldByItsOwn,
  notCharged,
  proven,
  type Cell,
  type Charge,
  type Row,
} from "./testing/price-cells.test-support.js";
import {
  commandRuns,
  hookCallsServer,
  hookFires,
  importedFile,
  importedFolder,
  importReachesModel,
  importReachesSession,
  inTurn,
  MARK_HOOK,
  MARKING_SERVER,
  respell,
  serverStarts,
  withFiles,
  withPinged,
  withServers,
  type Change,
  type Proof,
  type Session,
} from "./testing/price-proofs.test-support.js";
import { SKILL_FILES } from "./testing/skill-lacks.test-support.js";

/** testbud's own check, absent: the control puts a script there. */
const scriptGone = (session: Session): Proof => ({
  fix: withFiles({ [HOOK_CHECK_REF]: `${MARK_HOOK}\n` }),
  ask: commandRuns(session),
});

const unknownEvent: Proof = {
  fix: respell("PreToolUsed", "PreToolUse"),
  ask: hookFires(),
};

/** A matcher the shell call does not get through, and one that it does. */
const matcher = (wrong: string, right = "Bash"): Proof => ({
  shape: { title: `the matcher ${wrong}`, from: respell("Bsah", wrong) },
  fix: respell(wrong, right),
  ask: hookFires(),
});

/** The same for a call to `ping`, the tool of the project's own `server`. */
const mcpMatcher = (
  server: string,
  [wrong, right]: readonly [string, string],
  { calls, trust = [] }: { calls: Session; trust?: readonly Change[] },
): Proof => ({
  shape: {
    title: `the matcher ${wrong}`,
    from: inTurn(
      respell("Bsah", wrong),
      respell("echo hi", MARK_HOOK),
      withPinged(server),
      ...trust,
    ),
  },
  fix: respell(wrong, right),
  ask: commandRuns(calls),
});

/** Said in the settings file: else the project's servers wait for a person. */
const SERVERS_TRUSTED = respell(
  '{"hooks"',
  '{"enableAllProjectMcpServers":true,"hooks"',
);

/* eslint-disable local/no-harness-names -- how each agent is made to call an MCP tool */
const callsTool = (tool: string) => ({
  calls: (start: Parameters<Session>[0]) =>
    claudeSession({
      ...start,
      model: [{ tool, input: {} }, { text: "done" }],
    }),
  trust: [SERVERS_TRUSTED],
});
const callsNamespace = (namespace: string) => ({
  calls: (start: Parameters<Session>[0]) =>
    codexSession({ ...start, calls: [namespace] }),
});
/* eslint-enable local/no-harness-names */

/** A hook that waits for a start no session has. */
const notAStart = (session: Session): Proof => ({
  shape: {
    title: "a hook that waits for `init`",
    from: inTurn(
      respell("PreToolUse", "SessionStart"),
      respell("Bsah", "init"),
      respell("echo hi", MARK_HOOK),
    ),
  },
  fix: respell("init", "startup"),
  ask: commandRuns(session),
});

const unnamedTool = (
  options: Parameters<typeof hookCallsServer>[0],
): Proof => ({
  shape: {
    title: "the planted hook, on a server that runs",
    from: withPinged("notes"),
  },
  fix: respell('"server":"notes"', '"server":"notes","tool":"ping"'),
  ask: hookCallsServer(options),
});

/** A plugin with a server `notes` and this hook, in place of the planted one. */
const inPlugin =
  (hook: object): Change =>
  (repo, { layout }) => ({
    ...repo,
    [hooksPath(layout)]: "{}",
    [layout.manifests.at(0)?.path ?? "plugin.json"]: JSON.stringify({
      name: "planted",
      version: "1.0.0",
      mcpServers: { notes: { command: "node" } },
    }),
    "hooks/hooks.json": JSON.stringify({ hooks: { PreToolUse: [hook] } }),
  });

/** Both by the server's short name, which one agent gives no plugin's server. */
const SHORT_NAME = {
  asServer: inPlugin({
    hooks: [{ type: "mcp_tool", server: "notes", tool: "ping" }],
  }),
  inMatcher: inPlugin({
    matcher: "mcp__notes__.*",
    hooks: [{ type: "command", command: "echo hi" }],
  }),
};

/** Only the servers' own consent stands between a project's config and a start. */
const TRUSTED = { settings: { enableAllProjectMcpServers: true } };

/** No server of the config is started; the fix is one that is. */
const noServer = (
  options: Parameters<typeof serverStarts>[0],
): Pick<Proof, "fix" | "ask"> => ({
  fix: withServers(MARKING_SERVER),
  ask: serverStarts(options),
});
const NO_COMMAND = {
  title: "a server with no command",
  from: withServers({ marks: {} }),
};

/** A tool list with one name the subagent never gets. */
const agentTool = (wrong: string, right: string): Proof => ({
  shape: {
    title: `the tool ${wrong}`,
    from: respell("AskUserQuestion", wrong),
  },
  fix: respell(wrong, right),
  ask: agentGetsItsTools,
});

const structuredDeny = `echo '{\\"decision\\":\\"deny\\"}'`;

/** One proof, true of every agent. */
const everyAgent =
  (cell: Cell): Row =>
  (charge) => {
    suite(titleOf(charge), {
      "claude-code": cell(charge),
      codex: cell(charge),
    });
  };

/** A mistake in what only one agent reads. */
const oneAgent =
  (cell: Cell, from?: Change): Row =>
  (charge) => {
    suite(titleOf(charge), {
      "claude-code": cell(charge),
      codex: notCharged(from)(charge),
    });
  };

const titleOf = ({ rule, kind }: Charge): string => `${rule}: ${kind}`;

/** A skill one agent leaves out for what its file lacks, and the other lists. */
const skillLacks =
  (lacks: keyof typeof SKILL_FILES): Row =>
  (charge) => {
    const from = respell(
      "Write the notes of a release.\n",
      SKILL_FILES[lacks].text,
    );
    suite(titleOf(charge), {
      "claude-code": notCharged(from)(charge),
      codex: heldBy("skill-load.real-agent.test.ts", from)(charge),
    });
  };

const everyKind = eachChargedKind({
  "instruction-import-resolves": {
    missing: oneAgent(proven({ fix: importedFile, ask: importReachesModel() })),
    directory: oneAgent(
      proven({
        shape: { title: "an import of a folder", from: importedFolder },
        fix: respell("@notes/not-there.md", "@notes/not-there.md/in-it.md"),
        ask: importReachesModel(),
      }),
    ),
    "not-a-file": oneAgent(
      proven({
        shape: { title: "a link to nothing", from: (repo) => repo },
        links: { "notes/not-there.md": "notes/gone.md" },
        fix: importedFile,
        ask: importReachesSession(claudeSession),
      }),
    ),
  },
  "hook-script-exists": {
    missing: (charge) => {
      suite(titleOf(charge), {
        "claude-code": proven(scriptGone(claudeSession))(charge),
        // eslint-disable-next-line local/no-harness-names -- that agent's own way to start it
        codex: proven(scriptGone(codexSession))(charge),
      });
    },
  },
  "hook-events": { "unknown-event": everyAgent(proven(unknownEvent)) },
  "hook-block-ineffective": {
    "wrong-event": oneAgent(heldByItsOwn("hook-block")),
    "wrong-field": oneAgent(
      heldByItsOwn(
        "hook-block",
        inTurn(
          respell("SessionStart", "PreToolUse"),
          respell("echo no >&2; exit 2", structuredDeny),
        ),
      ),
    ),
  },
  "hook-matcher": {
    "tool-typo": everyAgent(proven(matcher("Bsah"))),
    // The other agent's patterns are Rust's, and testbud calls none invalid.
    "invalid-regex": oneAgent(
      proven(matcher("Ba[sh")),
      respell("Bsah", "Ba[sh"),
    ),
    "permission-syntax": everyAgent(proven(matcher("Bash(echo ran*)"))),
    "no-tool-name": everyAgent(proven(matcher("Write Bash", "Write|Bash"))),
    "mcp-form": (charge) => {
      const forms = ["mcp_notes_ping", "mcp__notes__.*"] as const;
      suite(titleOf(charge), {
        "claude-code": proven(
          mcpMatcher("notes", forms, callsTool("mcp__notes__ping")),
        )(charge),
        codex: proven(mcpMatcher("notes", forms, callsNamespace("mcp__notes")))(
          charge,
        ),
      });
    },
    "mcp-other-name": (charge) => {
      suite(titleOf(charge), {
        "claude-code": heldByItsOwn(
          "mcp-run-names",
          SHORT_NAME.inMatcher,
        )(charge),
        codex: proven(
          mcpMatcher(
            "my-dash",
            ["mcp__my-dash__.*", "mcp__my_dash__.*"],
            callsNamespace("mcp__my_dash"),
          ),
        )(charge),
      });
    },
    "not-a-source": (charge) => {
      suite(titleOf(charge), {
        "claude-code": proven(notAStart(claudeSession))(charge),
        // eslint-disable-next-line local/no-harness-names -- that agent's own way to start it
        codex: proven(notAStart(codexSession))(charge),
      });
    },
  },
  "mcp-hook-target-resolves": {
    incomplete: (charge) => {
      suite(titleOf(charge), {
        "claude-code": proven(unnamedTool(TRUSTED))(charge),
        codex: proven(unnamedTool({}))(charge),
      });
    },
    "other-name": oneAgent(
      heldByItsOwn("mcp-run-names", SHORT_NAME.asServer),
      SHORT_NAME.asServer,
    ),
  },
  "mcp-config": {
    "config-unread": (charge) => {
      suite(titleOf(charge), {
        "claude-code": proven(noServer(TRUSTED))(charge),
        // The whole session is lost: Codex ends before it asks its model.
        codex: proven({ ...noServer({}), broken: "fails" })(charge),
      });
    },
    server: (charge) => {
      suite(titleOf(charge), {
        "claude-code": proven({ ...noServer(TRUSTED), shape: NO_COMMAND })(
          charge,
        ),
        codex: notCharged(NO_COMMAND.from)(charge),
      });
    },
  },
  "skill-frontmatter": {
    "no-header": skillLacks("no-header"),
    "no-description": skillLacks("no-description"),
    "null-description": skillLacks("null-description"),
    "empty-description": skillLacks("empty-description"),
    "blank-description": skillLacks("blank-description"),
  },
  "skill-missing-fence": {
    "left-out": skillLacks("no-opening"),
    "header-ignored": oneAgent(
      proven({
        fix: respell("name: planted", "---\nname: planted"),
        ask: skillOfferedByItsHeader,
      }),
    ),
  },
  "skill-allowed-tools-typo": {
    typo: oneAgent(
      proven({ fix: respell("Reed", "Read"), ask: skillReadsUnasked }),
    ),
  },
  "subagent-tool-contract": {
    withheld: oneAgent(proven(agentTool("AskUserQuestion", "WebFetch"))),
    unrecognised: oneAgent(proven(agentTool("Grepp", "Grep"))),
  },
  "disallowed-tools-contract": {
    typo: oneAgent(
      proven({ fix: respell("Bsah", "Bash"), ask: agentLosesShell }),
    ),
  },
  "subagent-frontmatter": {
    "no-description": oneAgent(heldByItsOwn("agent-fields")),
    model: oneAgent(
      proven({
        fix: respell("sonet", "sonnet"),
        ask: agentAnswers,
        broken: "fails",
      }),
    ),
  },
  "plugin-dir-layout": {
    "unread-folder": oneAgent(heldByItsOwn("manifest-folder")),
  },
});

describe.concurrent("what a price says is what the program does", everyKind);
