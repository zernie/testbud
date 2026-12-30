/**
 * Where each fact in this folder's dialect, layout and hook protocol comes from, and how Codex is asked.
 * The steps are in `src/testing/agent-facts.test-support.ts`.
 */
import { join } from "node:path";

import * as Schema from "effect/Schema";

import { tomlSettingsCodec } from "../../core/settings-codec.js";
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
import { codexDialectStated } from "./dialect.js";
import { codexHookProtocolStated } from "./hook-protocol.js";
import { codexLayoutStated } from "./layout.js";
import { codexOffers } from "./loaded-session.test-support.js";
import { runSession } from "./scripted-session.test-support.js";

const dialect = sourcesOf(codexDialectStated)({
  grandfathered: [
    "builtinAgentTools",
    "neverAvailableTools",
    "hookEvents",
    "instructionTargets",
    "skillFrontmatterKeys",
    "instructionBudget",
    "skillListing",
    "experimental_frontmatterLoad",
    "experimental_hookMatcherSubjects",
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

const layout = sourcesOf(codexLayoutStated)({
  grandfathered: [
    "surfaces",
    "settings",
    "hookFiles",
    "experimental_hookSwitches",
    "experimental_load",
    "mcpFiles",
    "manifests",
    "pluginRootTokens",
    "instructionFile",
    "owns",
    "folderInstructionFiles",
    "skillDiscovery",
    "hookScriptsDir",
    "instructionChain",
  ],
  evidence: {
    initRows: { kind: "judgement", why: "what `testbud init` writes" },
  },
});

const hookProtocol = sourcesOf(codexHookProtocolStated)({
  grandfathered: [
    "blockExitCode",
    "canary",
    "experimental_answerEffect",
    "denyDecisionValues",
    "matcherStyle",
    "injectableEvents",
    "projectDirExpr",
    "projectDirBase",
    "writtenHooksDoNotRun",
    "eventEnvVars",
    "registration",
  ],
  evidence: {
    initHooks: { kind: "judgement", why: "the hooks `testbud init` writes" },
    legacyInitHooks: {
      kind: "judgement",
      why: "what older versions of `testbud init` wrote",
    },
    mergeRegistrations: {
      kind: "judgement",
      why: "how testbud adds its own hooks to a file",
    },
  },
});

const Named = Schema.Struct({ name: Schema.String });
/** A model request's tools: those of one MCP server are a `namespace`. */
const Request = Schema.Struct({
  tools: Schema.Array(
    Schema.Struct({
      type: Schema.String,
      name: Schema.optional(Schema.NullOr(Schema.String)),
      tools: Schema.optional(Schema.Array(Named)),
    }),
  ),
});
const decodeRequest = Schema.decodeUnknownSync(Schema.fromJsonString(Request));

const offeredIn = (request: string): readonly string[] =>
  decodeRequest(request)
    .tools.filter(({ type }) => type === "namespace")
    .flatMap(({ name, tools = [] }) =>
      tools.map((tool) => `${String(name)}__${tool.name}`),
    );

async function mcpToolNames(at: string) {
  const servers = declaredServers(at);
  const cwd = join(at, "repo");
  layDown(cwd, {
    ".codex/config.toml": tomlSettingsCodec.render({
      mcp_servers: servers.project,
    }),
  });
  const { requests } = await runSession({
    at,
    cwd,
    userConfig: { mcp_servers: servers.user },
    plugin: {
      name: PLUGIN,
      files: {
        ".codex-plugin/plugin.json": JSON.stringify({
          name: PLUGIN,
          version: "1.0.0",
          description: "A plugin.",
        }),
        ".mcp.json": JSON.stringify({ mcpServers: servers.plugin }),
      },
    },
    // One call of the user's server: by the request after it, all are up.
    calls: ["mcp__fx"],
  });
  return answerFrom(requests.slice(-1).flatMap(offeredIn));
}

async function skillLoad(at: string) {
  const [cwd, home] = [join(at, "repo"), join(at, "home")];
  const files = skillFiles(cwd, ".agents/skills");
  return skillAnswer(await codexOffers({ cwd, home, files }));
}

export const codexFacts: AgentFacts = {
  dialect,
  layout,
  hookProtocol,
  ask: { "mcp-tool-names": mcpToolNames, "skill-load": skillLoad },
};
