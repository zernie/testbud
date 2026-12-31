/**
 * Repositories that declare MCP servers, and which file each session starts
 * each server from. One table per harness, held three times: to testbud's
 * reading (a unit test), to the real program (a `.real-agent.test.ts`) and to the
 * grade the built command gives (a `mcp-audit.test.ts`).
 */
import { assertFreshBuild } from "../host/build-record.io.js";
import { execFile } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

import * as Schema from "effect/Schema";
import { isEmpty, isPlainObject, mapToObj, mapValues } from "remeda";
import { expect, it } from "vitest";

import type { PluginLayout } from "../core/layout.js";
import { mapView } from "../core/map-view.js";
import {
  jsonSettingsCodec,
  tomlSettingsCodec,
} from "../core/settings-codec.js";
import { cleanupTmpDir, humanCliEnv, makeTmpDir } from "../core/test-utils.js";
import { declaredMcpServers, type UnreadMcpFile } from "../mcp-sources.js";

/** The file each server starts from, by server name. */
export type StartedFrom = Readonly<Record<string, string>>;

/** The servers `names` as the file at `from` writes them. */
export type ServersOf = (
  from: string,
  ...names: readonly string[]
) => Readonly<Record<string, object>>;

export interface McpRepository {
  readonly files: (servers: ServersOf) => Readonly<Record<string, string>>;
  /** A real repository's files, as they were published. */
  readonly asPublished?: Readonly<Record<string, string>>;
  readonly project: StartedFrom;
  /** Absent: the repository is no plugin. */
  readonly plugin?: StartedFrom;
  /** The files whose servers testbud says it did not read, and why. */
  readonly unread?: Readonly<Record<string, UnreadMcpFile["kind"]>>;
  readonly notLoaded?: readonly string[];
}

/** Servers that run `script`, given the file and the server's name. */
export const serversRunning =
  (script: (from: string, name: string) => string): ServersOf =>
  (from, ...names) =>
    mapToObj(names, (name) => [
      name,
      { command: "sh", args: ["-c", script(from, name)] },
    ]);

const DOGFOOD = resolve(import.meta.dirname, "..", "..", "test", "dogfood");
/** Ours, beside a published repository's files. */
const NOTES = ["LICENSE", "SOURCE"];
const SERVER_KEYS = ["mcpServers", "mcp_servers", "mcp"];

/** `text` with the servers it holds replaced by those of `servers`. */
function withServers(path: string, text: string, servers: ServersOf): string {
  const codec = path.endsWith(".toml") ? tomlSettingsCodec : jsonSettingsCodec;
  const held = codec.parse(text);
  const key = SERVER_KEYS.find((k) => isPlainObject(held[k]));
  if (key === undefined) return text;
  const names = Object.keys(held[key] ?? {});
  return codec.render({ ...held, [key]: servers(path, ...names) });
}

/**
 * The files of a real repository kept in `test/dogfood/<slice>`. testbud reads
 * them as published. The real program gets them with every server's command
 * replaced: nothing of a stranger's runs.
 */
export function published(
  slice: string,
): Required<Pick<McpRepository, "files" | "asPublished">> {
  const root = join(DOGFOOD, slice);
  const paths = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)))
    .filter((path) => !NOTES.includes(path));
  const asPublished = mapToObj(paths, (path) => [
    path,
    readFileSync(join(root, path), "utf8"),
  ]);
  return {
    asPublished,
    files: (servers) =>
      mapValues(asPublished, (text, path) => withServers(path, text, servers)),
  };
}

/** What testbud is given: servers that do nothing, or the published files. */
const readable = ({ files, asPublished }: McpRepository) =>
  asPublished ?? files(serversRunning(() => "true"));

/** Writes the repository's files below `dir`. */
export function layDown(
  dir: string,
  files: Readonly<Record<string, string>>,
): void {
  Object.entries(files).forEach(([path, text]) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  });
}

/** One test per repository: testbud reads what the table says. */
export function readsAsTabled(
  layout: PluginLayout,
  repositories: Readonly<Record<string, McpRepository>>,
): void {
  it.each(Object.entries(repositories))("%s", (_, repository) => {
    const got = declaredMcpServers(mapView(readable(repository), "/r"), layout);
    // Guards: a server somebody has, called undeclared; or the file it does not
    // start from, named in a finding.
    expect(got.declaredIn).toEqual({
      ...repository.project,
      ...repository.plugin,
    });
    // Guards: a broken file passed over without a finding.
    expect(mapToObj(got.unread, (u) => [u.file, u.kind])).toEqual(
      repository.unread ?? {},
    );
    expect(got.notLoaded.map((n) => n.entry.path)).toEqual(
      repository.notLoaded ?? [],
    );
  });
}

const ROOT = resolve(import.meta.dirname, "..", "..");
const CLI = resolve(ROOT, "dist", "cli.js");

const Report = Schema.Struct({
  score: Schema.Struct({ grade: Schema.NullOr(Schema.String) }),
});
const reportOf = Schema.decodeUnknownSync(Schema.fromJsonString(Report));

/** What the built `testbud audit` does in `dir`: its exit code, and whether it gave a grade. */
async function audited(dir: string, harness: string) {
  assertFreshBuild(ROOT);
  const args = [CLI, "audit", `--harness=${harness}`, "--json"];
  const env = humanCliEnv(process.env);
  const { code, stdout } = await new Promise<{
    code: number | string;
    stdout: string;
  }>((done) => {
    execFile(process.execPath, args, { cwd: dir, env }, (error, out) => {
      done({ code: error?.code ?? 0, stdout: out });
    });
  });
  return { code, graded: reportOf(stdout).score.grade !== null };
}

/**
 * One end-to-end test per repository: the built command grades it when a
 * server may start there, and otherwise gives no grade and exits 2.
 */
export function gradedAsTabled(
  harness: string,
  repositories: Readonly<Record<string, McpRepository>>,
): void {
  const cases = Object.entries(repositories);
  // Each test's own `onTestFinished`: the imported one mixes concurrent tests
  // up, and one of them deletes the repository of another.
  it.concurrent.for(cases)("%s", async ([, row], test) => {
    const dir = makeTmpDir("mcp-audit");
    test.onTestFinished(() => {
      cleanupTmpDir(dir);
    });
    layDown(dir, readable(row));
    const starts = { ...row.project, ...row.plugin };
    const mayStart = !isEmpty(starts) || row.unread !== undefined;
    // Guards: an A earned by a file the harness never opens.
    test.expect(await audited(dir, harness)).toEqual({
      code: mayStart ? 0 : 2,
      graded: mayStart,
    });
  });
}
