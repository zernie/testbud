/**
 * Where each fact in this folder's dialect, layout and hook protocol comes from, and how Claude Code is asked.
 * The steps are in `src/testing/agent-facts.test-support.ts`.
 */
import { join } from "node:path";

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  sourcesOf,
  type AgentFacts,
} from "../../testing/agent-facts.test-support.js";
import { layDown } from "../../testing/mcp-repositories.test-support.js";
import {
  answerFrom,
  declaredServers,
  PLUGIN,
} from "../../testing/mcp-tool-names.test-support.js";
import {
  skillAnswer,
  skillFiles,
} from "../../testing/skill-load-probe.test-support.js";
import { claudeCodeDialectStated } from "./dialect.js";
import { claudeCodeHookProtocolStated } from "./hook-protocol.js";
import { claudeCodeLayoutStated } from "./layout.js";
import { claudeOffers } from "./offered-skills.test-support.js";
import { runSession } from "./scripted-session.test-support.js";

const dialect = sourcesOf(claudeCodeDialectStated)({
  grandfathered: [
    "builtinAgentTools",
    "neverAvailableTools",
    "knownMcpServers",
    "hookEvents",
    "noEffectHookEvents",
    "permissionDecisionHookEvents",
    "instructionTargets",
    "skillFrontmatterKeys",
    "hookEventVocabulary",
    "subagentToolVocabulary",
    "instructionBudget",
    "onDemandFileLimit",
    "skillListing",
    "eventCapabilities",
    "mainSessionAgentKeys",
    "experimental_sessionAgent",
    "experimental_frontmatterLoad",
    "experimental_hookMatcherSubjects",
    "experimental_agentFiles",
  ],
  evidence: {
    mcpTool: { kind: "observed", probe: "mcp-tool-names" },
    experimental_mcpRunNames: { kind: "observed", probe: "mcp-tool-names" },
    experimental_skillLoad: { kind: "observed", probe: "skill-load" },
    sideEffectingTools: {
      kind: "judgement",
      why: "testbud decides which tools change something, tool by tool",
    },
    unboundedTools: {
      kind: "judgement",
      why: "testbud decides whether a tool's name says what it can do",
    },
  },
});

const layout = sourcesOf(claudeCodeLayoutStated)({
  grandfathered: [
    "surfaces",
    "experimental_load",
    "rules",
    "settings",
    "hookFiles",
    "mcpFiles",
    "manifests",
    "pluginRootTokens",
    "marketplaces",
    "experimental_enabledPlugins",
    "experimental_hookSwitches",
    "instructionFile",
    "owns",
    "folderInstructionFiles",
    "manifestSurfaces",
    "lspServers",
    "outputStyles",
    "hookScriptsDir",
    "projectRootTokens",
    "hookFailureWiring",
    "experimental_redirectTargets",
    "instructionChain",
  ],
  evidence: {
    initRows: { kind: "judgement", why: "what `testbud init` writes" },
  },
});

const hookProtocol = sourcesOf(claudeCodeHookProtocolStated)({
  grandfathered: [
    "blockExitCode",
    "canary",
    "denyDecisionValues",
    "eventEnvVars",
    "haltsTurnField",
    "experimental_answerEffect",
    "injectableEvents",
    "condition",
    "projectDirExpr",
    "registration",
  ],
  evidence: {
    initHooks: { kind: "judgement", why: "the hooks `testbud init` writes" },
    legacyHookPlugin: {
      kind: "judgement",
      why: "what older versions of `testbud init` installed",
    },
    mergeRegistrations: {
      kind: "judgement",
      why: "how testbud adds its own hooks to a file",
    },
  },
});

const InitLine = Schema.Struct({
  type: Schema.Literal("system"),
  subtype: Schema.Literal("init"),
  tools: Schema.Array(Schema.String),
});
const decodeLine = Schema.decodeUnknownOption(Schema.fromJsonString(InitLine));

async function mcpToolNames(at: string) {
  const servers = declaredServers(at);
  const [repo, plugin] = [join(at, "repo"), join(at, "plugin")];
  layDown(repo, {
    ".mcp.json": JSON.stringify({ mcpServers: servers.project }),
    ".claude/settings.json": JSON.stringify({
      enableAllProjectMcpServers: true,
    }),
  });
  layDown(plugin, {
    ".claude-plugin/plugin.json": JSON.stringify({
      name: PLUGIN,
      version: "1.0.0",
    }),
    ".mcp.json": JSON.stringify({ mcpServers: servers.plugin }),
  });
  const { stdout } = await runSession({
    at,
    cwd: repo,
    plugins: [plugin],
    userServers: servers.user,
  });
  return answerFrom(
    stdout
      .split("\n")
      .flatMap((line) => Option.toArray(decodeLine(line)))
      .flatMap(({ tools }) => tools),
  );
}

async function skillLoad(at: string) {
  const [cwd, home] = [join(at, "repo"), join(at, "home")];
  const files = skillFiles(cwd, ".claude/skills");
  return skillAnswer(await claudeOffers({ cwd, home, files }));
}

export const claudeCodeFacts: AgentFacts = {
  dialect,
  layout,
  hookProtocol,
  ask: { "mcp-tool-names": mcpToolNames, "skill-load": skillLoad },
};
