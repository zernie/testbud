/**
 * What one file of a layout's `mcpFiles` says about servers (#742).
 *
 * "No file", "a file that does not parse", "a file whose key holds something
 * else than servers" and "a file without the key" are different facts, so they
 * are different cases instead of one `{}`: a `{}` made a broken `.mcp.json`
 * read as "no servers declared", and every check downstream either passed
 * silently or blamed a server for not being declared. Pure: the caller hands in
 * what reading the file gave, with the codec its harness reads it with and the
 * key the servers are under.
 */
import { mapValues, omitBy } from "remeda";
import { z } from "zod";
import type { ReadOutcome } from "./file-view.js";
import type { McpFile } from "./layout-files.js";
import type { McpServerConfig } from "./mcp.js";

/**
 * Why a server entry cannot start. Only the first two are reported by the
 * `mcp-config` check; `bad-launch-field` (a `command` with a wrongly typed
 * `args`/`env`/`cwd`) is kept for the live check, which cannot start it.
 */
export type Unstartable =
  | "not-an-object"
  | "no-command-or-url"
  | "bad-launch-field";

/** One server entry, parsed once: how it is reached, or why it cannot be. */
export type McpServer =
  | { readonly kind: "stdio"; readonly config: McpServerConfig }
  | { readonly kind: "remote"; readonly url: string }
  /**
   * Changes a server of the same name that another layer of the settings
   * declares (the user's own file), and says nothing of how to reach it.
   */
  | { readonly kind: "override" }
  | { readonly kind: "unstartable"; readonly why: Unstartable };

/** Declared servers by name. */
export type McpServers = Readonly<Record<string, McpServer>>;

/** What an MCP config file says about servers, one case per distinct fact. */
export type McpServersFile =
  | { readonly kind: "absent" }
  /** Cannot be read, or not in the format its harness reads it in. */
  | { readonly kind: "unparsable"; readonly reason: string }
  /** Parses, but what is under its key is not an object of servers. */
  | { readonly kind: "wrong-shape"; readonly reason: string }
  | { readonly kind: "no-servers" }
  | { readonly kind: "servers"; readonly servers: McpServers };

// A server started as a process. `command` must be non-empty: an empty one
// starts nothing.
const Stdio = z.object({
  command: z.string().min(1),
  args: z.array(z.string()).readonly().optional(),
  env: z.record(z.string(), z.string()).optional(),
  cwd: z.string().optional(),
});
const Remote = z.object({ url: z.string().min(1) });
const Launcher = z.object({ command: z.string().min(1) });
const ConfigObject = z.record(z.string(), z.unknown());

function unstartableWhy(entry: unknown): Unstartable {
  if (!ConfigObject.safeParse(entry).success) return "not-an-object";
  return Launcher.safeParse(entry).success
    ? "bad-launch-field"
    : "no-command-or-url";
}

/** One entry as a server: stdio first, so an entry with both is started. */
function serverOf(entry: unknown): McpServer {
  const stdio = Stdio.safeParse(entry);
  if (stdio.success) return { kind: "stdio", config: stdio.data };
  const remote = Remote.safeParse(entry);
  if (remote.success) return { kind: "remote", url: remote.data.url };
  return { kind: "unstartable", why: unstartableWhy(entry) };
}

/** How people mark a key of a JSON file as no data: `_comment`, `$schema`, `//`. */
const NOTE_KEY = /^[_$/#]/;

/** A comment or a schema link among the servers, which no harness starts. */
const isNote = (entry: unknown, name: string): boolean =>
  NOTE_KEY.test(name) && !ConfigObject.safeParse(entry).success;

// Each server entry is parsed here, once, so no reader downstream sees `unknown`.
const Servers = ConfigObject.transform((written) =>
  mapValues(omitBy(written, isNote), serverOf),
);

/**
 * Why a codec refused the text, on one line. The TOML parser ends its first
 * line with a colon and draws the place under it; the drawing is dropped.
 */
function reasonOf(e: unknown): string {
  const lines = (e instanceof Error ? e.message : String(e)).split("\n");
  return lines[0].endsWith(":")
    ? lines[0].slice(0, -1)
    : lines.map((l) => l.trim()).join(" ");
}

type Parsed = { readonly value: unknown } | { readonly failed: string };

function parsed(text: string, codec: McpFile["codec"]): Parsed {
  try {
    return { value: codec.parse(text) };
  } catch (e) {
    return { failed: reasonOf(e) };
  }
}

// A leading byte order mark is stripped: no reader is known to reject one, so
// it is not called unparsable (a miss toward silence, never a false finding).
const BOM = "\uFEFF";
const withoutBom = (text: string): string =>
  text.startsWith(BOM) ? text.slice(BOM.length) : text;

type Step = { readonly at: unknown } | { readonly wrong: string };

/** One step down the key, stopping at the first value that is not an object. */
const down = (from: Step, step: string, name: string): Step => {
  if ("wrong" in from || from.at === undefined) return from;
  const here = ConfigObject.safeParse(from.at);
  return here.success ? { at: here.data[step] } : { wrong: name };
};

/** What is under `key`, or the part of the key that holds no object. */
const under = (value: unknown, key: McpFile["key"]): Step =>
  key.reduce<Step>(
    (from, step, i) => down(from, step, key.slice(0, i).join(".")),
    { at: value },
  );

const wrongShape = (name: string): McpServersFile => ({
  kind: "wrong-shape",
  reason: `"${name}" is not an object of servers`,
});

/** The servers in a value found under `name`, one by one. */
export function serversWritten(value: unknown, name: string): McpServersFile {
  const servers = Servers.safeParse(value);
  return servers.success
    ? { kind: "servers", servers: servers.data }
    : wrongShape(name);
}

function serversUnder(value: unknown, key: McpFile["key"]): McpServersFile {
  const found = under(value, key);
  if ("wrong" in found) return wrongShape(found.wrong);
  return found.at === undefined
    ? { kind: "no-servers" }
    : serversWritten(found.at, key.join("."));
}

function configOfText(
  text: string,
  { codec, key }: Pick<McpFile, "codec" | "key">,
): McpServersFile {
  const got = parsed(withoutBom(text), codec);
  if ("failed" in got) return { kind: "unparsable", reason: got.failed };
  return ConfigObject.safeParse(got.value).success
    ? serversUnder(got.value, key)
    : { kind: "unparsable", reason: "not an object" };
}

/** What reading an MCP config file gave, as servers. */
export function mcpServersFileOf(
  read: ReadOutcome,
  file: Pick<McpFile, "codec" | "key">,
): McpServersFile {
  switch (read.kind) {
    case "missing":
      return { kind: "absent" };
    case "not-a-file":
      return { kind: "unparsable", reason: "not a file" };
    case "unreadable":
      return { kind: "unparsable", reason: `could not read (${read.code})` };
    case "text":
      return configOfText(read.text, file);
  }
}

/** What a file of text holds under its key, as written; `undefined` for nothing. */
export function writtenIn(
  text: string,
  { codec, key }: Pick<McpFile, "codec" | "key">,
): unknown {
  const got = parsed(withoutBom(text), codec);
  const found = "failed" in got ? undefined : under(got.value, key);
  return found !== undefined && "at" in found ? found.at : undefined;
}

/** The servers a config file declares; empty unless it is `servers`. */
export function serversIn(file: McpServersFile): McpServers {
  return file.kind === "servers" ? file.servers : {};
}

/** The one message for a config file that does not parse, shared by every surface. */
export function malformedConfigMessage(file: string, reason: string): string {
  return `${file} does not parse (${reason}): its MCP servers were not read.`;
}
