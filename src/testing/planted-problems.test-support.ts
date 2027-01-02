/**
 * Test support: one problem per charged row, written where an agent reads it.
 * Every path comes from the adapter's layout, so a new agent gets the same
 * plants without a line here. Where a layout names no such file, the path is
 * the usual one, and the plant moves by itself once the layout names its own. `../planted-problems.test.ts` says what each
 * agent's audit must answer.
 */
import { dirname } from "node:path";

import type { HarnessAdapter } from "../core/adapter.js";
import { sessionCheckCommand } from "../core/hook-command.js";
import type { HookProtocol } from "../core/hook-protocol.js";
import type { PluginLayout } from "../core/layout.js";
import { projectHome } from "../core/layout-lists.js";
import { tomlSettingsCodec } from "../core/settings-codec.js";
import type { PriceId } from "../rules/prices.js";
import type { Files } from "./setup-files.test-support.js";

/** A problem some rule reports and no rule may charge: its precision is not measured. */
export type FreeProblem = "overlap" | "skill-ref" | "trifecta" | "late-block";

/** A row of the table: every price, and the free problems beside them. */
export type Row = PriceId | FreeProblem;

/** The files a problem adds to {@link healthyRepo}, or replaces in it. */
export type Plant = (adapter: HarnessAdapter) => Files;

/** The description every planted unit carries. */
export const USE = "Use when the user asks for the notes of a release";

const markdown = (fields: readonly string[], body = "Do it.\n"): string =>
  ["---", ...fields, "---", body].join("\n");

const skillPath = ({ layout }: HarnessAdapter, name: string): string =>
  `${projectHome(layout, "skill") ?? "skills"}/${name}/SKILL.md`;

const skill =
  (...fields: readonly string[]): Plant =>
  (adapter) => ({
    [skillPath(adapter, "planted")]: markdown(["name: planted", ...fields]),
  });

/**
 * A subagent's file, where the layout says. A layout that names no folder gets
 * a TOML file beside its settings, where the one such agent reads them
 * (testbud#1638).
 */
function agentFile(
  { surfaces, settings }: PluginLayout,
  name: string,
  fields: Fields,
): Files {
  const folder = surfaces.agent?.[0];
  if (folder === undefined) {
    const home = dirname(settings?.repo[0].path ?? "");
    return {
      [`${home}/agents/${name}.toml`]: tomlSettingsCodec.render({
        name,
        developer_instructions: "Do it.",
        ...fields,
      }),
    };
  }
  return {
    [`${folder.dir}/${name}${folder.suffixes?.[0] ?? ".md"}`]: markdown([
      `name: ${name}`,
      ...Object.entries(fields).map(([key, value]) => `${key}: ${value}`),
    ]),
  };
}

type Fields = Readonly<Record<string, string>>;

const agent =
  (fields: Fields): Plant =>
  ({ layout }) =>
    agentFile(layout, "planted", fields);

/** What the agent's hooks call its shell, with two letters swapped. */
const mistypedShell = ({ layout }: HarnessAdapter): string => {
  const [a = "", b = "", c = "", ...rest] =
    layout.experimental_hookShellTool ?? "Bash";
  return [a, c, b, ...rest].join("");
};

/** The project file the agent reads its hooks from. */
export function hooksPath({ hookFiles, settings }: PluginLayout): string {
  const own = hookFiles?.find((f) => f.scope === "project");
  switch (own?.kind) {
    case "file":
      return own.path;
    case "folder":
      return `${own.dir}/planted${own.suffix}`;
    case undefined:
      return settings?.repo[0].path ?? "hooks.json";
  }
}

/** The agent's own spelling of an event, which differs only in case. */
const eventOf = ({ dialect }: HarnessAdapter, event: string): string =>
  dialect.hookEvents.find((e) => e.toLowerCase() === event.toLowerCase()) ??
  event;

interface HookLine {
  readonly on: string;
  readonly matcher?: string;
  readonly command?: string;
}

/**
 * One hook in the shape the agent reads. Where it skips the shape testbud
 * writes, that shape is dead even without the planted mistake, and the plant
 * would prove nothing.
 * TODO(#1040): use `registration` alone once testbud writes what is read.
 */
function wired(
  protocol: HookProtocol,
  event: string,
  { matcher, command = "echo hi" }: HookLine,
): object {
  if (protocol.writtenHooksDoNotRun === undefined)
    return protocol.registration(event, matcher, command);
  const hooks = [{ type: "command", command }];
  const entry = matcher === undefined ? { hooks } : { matcher, hooks };
  return { hooks: { [event]: [entry] } };
}

const hook =
  (line: HookLine): Plant =>
  (adapter) => {
    // An agent without shell hooks writes no file, which its cell refuses.
    if (!adapter.shellHooks) return {};
    const { hookProtocol, layout } = adapter;
    const event = eventOf(adapter, line.on);
    return {
      [hooksPath(layout)]: JSON.stringify(wired(hookProtocol, event, line)),
    };
  };

/** A hook that calls an MCP server and names no tool of it. */
const mcpToolHook: Plant = (adapter) => ({
  [hooksPath(adapter.layout)]: JSON.stringify({
    hooks: {
      [eventOf(adapter, "PreToolUse")]: [
        { hooks: [{ type: "mcp_tool", server: "notes" }] },
      ],
    },
  }),
});

/** testbud's own start-of-session check, wired and not on disk. */
const checkGone: Plant = (adapter) =>
  hook({
    on: "SessionStart",
    command: sessionCheckCommand(adapter.layout.projectRootTokens),
  })(adapter);

/** A skill folder beside the manifest, where no plugin's skills are read. */
const besideManifest: Plant = ({ layout: { manifests, name } }) => {
  const manifest = manifests.at(0)?.path ?? `.${name}-plugin/plugin.json`;
  return {
    [manifest]: JSON.stringify({ name: "planted", version: "1.0.0" }),
    [`${dirname(manifest)}/skills/planted/SKILL.md`]: markdown([
      "name: planted",
      `description: ${USE}`,
    ]),
  };
};

/** The problem each row is about. A new price does not compile without one. */
export const PLANTS: Readonly<Record<Row, Plant>> = {
  trifecta: skill(`description: ${USE}`, "allowed-tools: Read, WebFetch, Bash"),
  "missing-hook": checkGone,
  "hook-event": hook({ on: "PreToolUsed" }),
  import: ({ layout }) => ({
    [layout.instructionFile]: "# Rules\n\n@notes/not-there.md\n",
  }),
  "skill-ref": (adapter) => ({
    [skillPath(adapter, "planted")]: markdown(
      ["name: planted", `description: ${USE}`],
      "Then run `healthy-notse`.\n",
    ),
  }),
  "skill-left-out": (adapter) => ({
    [skillPath(adapter, "planted")]: "Write the notes of a release.\n",
  }),
  overlap: (adapter) => ({
    [skillPath(adapter, "one")]: markdown(["name: one", `description: ${USE}`]),
    [skillPath(adapter, "two")]: markdown([
      "name: two",
      `description: ${USE} today`,
    ]),
  }),
  "dead-tool": agent({
    description: USE,
    tools: "Read, AskUserQuestion",
  }),
  "disallowed-typo": (adapter) =>
    agent({ description: USE, disallowedTools: mistypedShell(adapter) })(
      adapter,
    ),
  "allowed-tools-typo": skill(`description: ${USE}`, "allowed-tools: Reed"),
  frontmatter: agent({}),
  "frontmatter-value": agent({ description: USE, model: "sonet" }),
  "mcp-server": ({ layout: { mcpFiles } }) => ({
    [mcpFiles.at(-1)?.path ?? ".mcp.json"]: "{ not a config",
  }),
  "mcp-hook": mcpToolHook,
  fence: (adapter) => ({
    [skillPath(adapter, "planted")]:
      `name: planted\ndescription: ${USE}\n---\nDo it.\n`,
  }),
  "plugin-layout": besideManifest,
  // The field takes no "deny", so the call it means to stop goes through.
  "hook-block": hook({
    on: "PreToolUse",
    command: `echo '{"decision":"deny","reason":"no"}'`,
  }),
  // The session has started by the time the hook runs. It may only mean to tell.
  "late-block": hook({ on: "SessionStart", command: "echo no >&2; exit 2" }),
  "dead-matcher": (adapter) =>
    hook({ on: "PreToolUse", matcher: mistypedShell(adapter) })(adapter),
};

/** A repository with a surface of each kind and nothing wrong with it. */
export const healthyRepo: Plant = (adapter) => ({
  [adapter.layout.instructionFile]: "# Rules\n\nBe brief.\n",
  [skillPath(adapter, "healthy-notes")]: markdown([
    "name: healthy-notes",
    "description: Checks the spelling of a changelog entry before it is saved",
  ]),
  ...(adapter.layout.surfaces.agent === undefined
    ? {}
    : agentFile(adapter.layout, "healthy", {
        description: "Reviews one database migration for locks",
      })),
});
