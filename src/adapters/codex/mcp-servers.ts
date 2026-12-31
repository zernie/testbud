/**
 * Where Codex finds MCP servers (0.153.0 and 0.180.0, held by
 * `./mcp-loading.real-agent.test.ts`). In the repository: `config.toml` alone. In
 * an installed plugin: the one place its manifest's `mcpServers` names, the
 * servers themselves or a `./` path of a file with them, and otherwise the
 * plugin's `.mcp.json`. A list there is ignored.
 *
 * 🔴 NO `remeda` AND NO SCHEMA LIBRARY HERE: a compiled hook loads the layout
 * this is part of.
 */
import { posix } from "node:path";

import type {
  Load,
  LoadInput,
  McpConfig,
  SessionLoad,
} from "../../entries/harness/kit.js";

const MANIFEST = ".codex-plugin/plugin.json";
const STANDARD = ".mcp.json";
const KEY = "mcpServers";

const NONE: SessionLoad = {
  hooks: [],
  skills: [],
  agents: [],
  commands: [],
  mcp: [],
};

type Json = Readonly<Record<string, unknown>>;

const isRecord = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** A JSON file: not there, there and broken, or an object. */
type JsonFile =
  | { readonly kind: "missing" }
  | { readonly kind: "broken"; readonly why: string }
  | { readonly kind: "object"; readonly held: Json };

function parsed(text: string): JsonFile {
  try {
    const held: unknown = JSON.parse(text);
    return isRecord(held)
      ? { kind: "object", held }
      : { kind: "broken", why: "not an object" };
  } catch (e) {
    return { kind: "broken", why: e instanceof Error ? e.message : String(e) };
  }
}

function jsonAt({ repo }: LoadInput, path: string): JsonFile {
  const text = repo.read(path);
  return text === null ? { kind: "missing" } : parsed(text);
}

/** The servers of a file: under the key, or bare at the top. */
function serversAt(input: LoadInput, file: string): McpConfig {
  const got = jsonAt(input, file);
  switch (got.kind) {
    case "missing":
      return { file, servers: undefined };
    case "broken":
      return { file, servers: undefined, unparsable: got.why };
    case "object":
      return { file, servers: got.held[KEY] ?? got.held };
  }
}

/** What the manifest says about servers. */
function namedIn(input: LoadInput): unknown {
  const manifest = jsonAt(input, MANIFEST);
  return manifest.kind === "object" ? manifest.held[KEY] : undefined;
}

/** What an installed plugin starts. */
function pluginMcp(input: LoadInput): readonly McpConfig[] {
  const named = namedIn(input);
  if (isRecord(named)) return [{ file: MANIFEST, servers: named }];
  if (typeof named === "string" && named.startsWith("./"))
    return [serversAt(input, posix.normalize(named))];
  return input.repo.read(STANDARD) === null ? [] : [serversAt(input, STANDARD)];
}

/** What Codex loads in a repository, for `experimental_load`. */
export const codexLoad: Load = (input) => {
  const { kinds, listed, repo } = input;
  if (!kinds.includes("mcp")) return listed;
  if (repo.read(MANIFEST) !== null)
    return {
      ...listed,
      plugin: { ...(listed.plugin ?? NONE), mcp: pluginMcp(input) },
    };
  if (repo.read(STANDARD) === null) return listed;
  const left = {
    surface: "mcp" as const,
    entry: { path: STANDARD },
    why: `Codex reads ${STANDARD} only in a plugin, and this repository is none: declare the servers in .codex/config.toml, or add ${MANIFEST}`,
  };
  return { ...listed, notLoaded: [...listed.notLoaded, left] };
};
