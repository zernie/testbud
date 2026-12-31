/**
 * Which file Claude Code starts each MCP server from, held to the real program:
 * a session in a repository, and one with that repository installed as a
 * plugin. Every server writes down its own file and name, so the answer is what
 * started. When this fails, the table is wrong or stale: fix
 * `./mcp-repositories.test-support.ts` and then `./mcp-servers.ts`.
 *
 * WHAT IT DOES NOT COVER: servers of the user's own config, and remote ones.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, describe, expect } from "vitest";

import { cleanupTmpDir, makeTmpDir } from "../../core/test-utils.js";
import { testOnAgent } from "../../testing/binaries.test-support.js";
import {
  layDown,
  serversRunning,
  type McpRepository,
  type StartedFrom,
} from "../../testing/mcp-repositories.test-support.js";
import { startSession } from "./loaded-session.test-support.js";
import { MCP_REPOSITORIES } from "./mcp-repositories.test-support.js";
import { claudeCodeRuntime } from "./runtime.js";

const tmp = makeTmpDir("mcp-loading");
afterAll(() => {
  cleanupTmpDir(tmp);
});

function laid(name: string, { files }: McpRepository) {
  const at = join(tmp, name.replaceAll(/\W+/g, "-"));
  const [dir, log, empty] = ["repo", "log", "empty"].map((d) => join(at, d));
  layDown(dir, {
    // Without it a session in the repository asks before it starts a server.
    ".claude/settings.json": '{"enableAllProjectMcpServers": true}',
    ...files(
      serversRunning(
        (from, server) => `echo '${server} ${from}' >> '${log}'; sleep 0.2`,
      ),
    ),
  });
  mkdirSync(empty, { recursive: true });
  return { at, dir, log, empty };
}

/** The file each server of one session was started from. */
function startedIn(
  { at, dir, log, empty }: ReturnType<typeof laid>,
  as: "project" | "plugin",
): StartedFrom {
  writeFileSync(log, "");
  startSession({
    home: join(at, `home-${as}`),
    ...(as === "project" ? { cwd: dir } : { cwd: empty, plugin: dir }),
  });
  const lines = readFileSync(log, "utf8").split("\n").filter(Boolean);
  return Object.fromEntries(
    lines.map((line): readonly [string, string] => {
      const [server = "", from = ""] = line.split(" ");
      return [server, from];
    }),
  );
}

describe("a session starts the servers the table says", () => {
  const it = testOnAgent(claudeCodeRuntime);
  for (const [name, repository] of Object.entries(MCP_REPOSITORIES))
    it(name, () => {
      const repo = laid(name, repository);
      expect(startedIn(repo, "project")).toEqual(repository.project);
      if (repository.plugin !== undefined)
        expect(startedIn(repo, "plugin")).toEqual(repository.plugin);
    });
});
