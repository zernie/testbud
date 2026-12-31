/**
 * What a session calls a declared MCP server, and what that says about a hook
 * that names one. The names are a fact of the harness
 * (`HarnessDialect.experimental_mcpRunNames`); the verdict is the same for all.
 *
 * WHY A FACT. A file declares `good`. A harness may start a plugin's `good`
 * under a longer name, so that two plugins can each have one, and then a hook
 * on `good` is silent for ever while one on the long name works. Read by the
 * declared name alone, the two came out the wrong way round.
 *
 * What the verdict cannot see: a server the repository does not declare. The
 * user may have it, or another plugin, so it is `undeclared`, a thing to say
 * and never to charge.
 *
 * Pure, and free of any library: a dialect is on the compiled hook's path.
 */

/**
 * How a harness names a declared MCP server in a session.
 *
 * @beta
 */
export interface McpRunNames {
  /**
   * The name of a server that a plugin declares. A project's server keeps the
   * name it is declared under.
   */
  pluginServer(q: { readonly plugin: string; readonly server: string }): string;
  /**
   * How a server's name is written inside the name of a tool, where a harness
   * may replace characters. Give it the name of the session, not the declared one.
   */
  inToolName(server: string): string;
  /** The program and version this was measured on, with the date. */
  readonly capturedFrom: string;
}

/** The dialect facts {@link mcpServerVerdict} reads. */
export interface McpRunNamesDialect {
  readonly experimental_mcpRunNames?: McpRunNames;
  readonly knownMcpServers?: readonly string[];
}

/** The MCP servers a repository declares, by the session that starts them. */
export interface DeclaredMcpNames {
  readonly project: readonly string[];
  /** Absent: the repository is no plugin. */
  readonly plugin?: {
    /** Its manifest's name for it. The one a marketplace lists it under is no part of a server's name. */
    readonly name: string;
    readonly servers: readonly string[];
    /**
     * The servers of the project the plugin's folder is kept in, which declares
     * them apart from the plugin: the plugin's hooks reach those too.
     */
    readonly enclosing?: readonly string[];
  };
}

/** What a check of a hook's servers is told about the repository. */
export interface McpServersAround {
  /** With no server in it there is nothing to compare a name with. */
  readonly declared: DeclaredMcpNames;
  /** Whose hook it is. */
  readonly by: McpServerMention["by"];
}

/** Whether the repository declares no server, or none that could be read. */
export const declaresNone = ({ project, plugin }: DeclaredMcpNames): boolean =>
  project.length === 0 && (plugin?.servers.length ?? 0) === 0;

/** One server as a hook names it. */
export interface McpServerMention {
  readonly written: string;
  /** `server`: the name itself. `tool-name`: the part of a tool's name a matcher pins. */
  readonly as: "server" | "tool-name";
  /** Whose hook it is. */
  readonly by: "project" | "plugin";
}

/** What becomes of a hook that names the server so. */
export type McpServerVerdict =
  | { readonly kind: "runs" }
  /** A declared server, by a name it does not run under. `runName` is the one that works. */
  | NeverRuns
  /** Declared nowhere here; it runs only for people who have it. */
  | { readonly kind: "undeclared" }
  /** The dialect does not say what a session calls a server. */
  | { readonly kind: "unknown" };

/** Charged, so it cannot be said without the measurement it rests on. */
interface NeverRuns {
  readonly kind: "never-runs";
  readonly runName: string;
  readonly capturedFrom: string;
}

/** A declared server and the name it runs under. */
interface Named {
  readonly declared: string;
  readonly runName: string;
}

/** The same, in the words a mention of one kind can use. */
interface Spelled {
  /** The name that works. */
  readonly runName: string;
  /** Every other way to write the server: it is meant, and never reached. */
  readonly meant: readonly string[];
}

/** A tool's name replaces characters, so a matcher has two ways to be short. */
const spelledAs =
  (as: McpServerMention["as"], names: McpRunNames) =>
  ({ declared, runName }: Named): Spelled =>
    as === "server"
      ? { runName, meant: [declared] }
      : {
          runName: names.inToolName(runName),
          meant: [declared, names.inToolName(declared)],
        };

/** Every declared server with its name, by the session it starts in. */
interface Sessions {
  readonly project: readonly Named[];
  readonly plugin: readonly Named[];
  /** The project a plugin is kept in, which its hooks reach too. */
  readonly enclosing: readonly Named[];
}

const ownNames = (servers: readonly string[] = []): readonly Named[] =>
  servers.map((server) => ({ declared: server, runName: server }));

/** The one list both readers below work on, so neither knows a server the other does not. */
const sessionsOf = (
  { project, plugin }: DeclaredMcpNames,
  names: McpRunNames,
): Sessions => ({
  project: ownNames(project),
  plugin: (plugin?.servers ?? []).map((server) => ({
    declared: server,
    runName: names.pluginServer({ plugin: plugin?.name ?? "", server }),
  })),
  enclosing: ownNames(plugin?.enclosing),
});

/** The verdict `servers` alone give, or `undefined` when none is the one written. */
function amongst(
  servers: readonly Spelled[],
  written: string,
  { capturedFrom }: McpRunNames,
): McpServerVerdict | undefined {
  if (servers.some((s) => s.runName === written)) return { kind: "runs" };
  const meant = servers.find((s) => s.meant.includes(written));
  return meant && { kind: "never-runs", runName: meant.runName, capturedFrom };
}

/** The verdict of a harness whose names are known. */
function verdictBy(
  { written, as, by }: McpServerMention,
  declared: DeclaredMcpNames,
  names: McpRunNames,
): McpServerVerdict {
  const { enclosing, plugin, project } = sessionsOf(declared, names);
  const nearest =
    by === "plugin" ? [enclosing, plugin, project] : [project, plugin];
  const spelled = spelledAs(as, names);
  return (
    nearest
      .map((servers) => amongst(servers.map(spelled), written, names))
      .find((verdict) => verdict !== undefined) ?? { kind: "undeclared" }
  );
}

/**
 * What becomes of a hook that names a server as `mention` does.
 *
 * A server of the hook's own session is judged before one of the other: a
 * plugin's hook on `good` is about the plugin's `good`, though a project
 * server of that name runs too, for whoever works in the repository itself.
 * Unless the plugin is kept in a project that declares one: the hook reaches it.
 */
export function mcpServerVerdict(
  mention: McpServerMention,
  declared: DeclaredMcpNames,
  dialect: McpRunNamesDialect,
): McpServerVerdict {
  if (dialect.knownMcpServers?.includes(mention.written) === true)
    return { kind: "runs" };
  const names = dialect.experimental_mcpRunNames;
  return names === undefined
    ? { kind: "unknown" }
    : verdictBy(mention, declared, names);
}

/** For a dialect that says nothing: no server is known by another name. */
const AS_DECLARED: McpRunNames = {
  pluginServer: (q) => q.server,
  inToolName: (server) => server,
  capturedFrom: "",
};

/**
 * Every name a tool may carry for the declared servers, run-time names first:
 * what a reader of tool names needs to tell a server's part from the tool's.
 */
export function mcpServersInToolNames(
  declared: DeclaredMcpNames,
  dialect: McpRunNamesDialect,
): readonly string[] {
  const names = dialect.experimental_mcpRunNames ?? AS_DECLARED;
  const { project, plugin, enclosing } = sessionsOf(declared, names);
  const all = [...project, ...plugin, ...enclosing];
  return [
    ...new Set([
      ...all.map((s) => names.inToolName(s.runName)),
      ...all.map((s) => s.declared),
      ...all.map((s) => names.inToolName(s.declared)),
    ]),
  ];
}

/**
 * The names in the tools of the servers a hook's OWN session starts for certain:
 * a plugin's hook with the plugin's, a project's with the project's. None for a
 * dialect that does not say what a session calls a server.
 */
export function ownServersInToolNames(
  { declared, by }: McpServersAround,
  { experimental_mcpRunNames: names }: McpRunNamesDialect,
): readonly string[] {
  if (names === undefined) return [];
  return sessionsOf(declared, names)[by].map((s) =>
    names.inToolName(s.runName),
  );
}

/** What is wrong with a dialect's names, one line each. Read by the conformance kit. */
export function mcpRunNameProblems(
  names: McpRunNames | undefined,
): readonly string[] {
  if (names === undefined) return [];
  const [one, other] = ["a", "b"].map((server) =>
    names.pluginServer({ plugin: "p", server }),
  );
  return [
    ...(one === other
      ? ["`pluginServer` gives two servers of one plugin the same name"]
      : []),
    ...(names.capturedFrom.trim() === ""
      ? ["needs `capturedFrom`: the program and version it was measured on"]
      : []),
  ];
}
