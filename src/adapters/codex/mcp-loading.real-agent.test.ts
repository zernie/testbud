/**
 * Which file Codex takes each MCP server from, held to `codex mcp list`: in a
 * trusted repository, and with that repository installed as a plugin. When this
 * fails, the table is wrong or stale: fix `./mcp-repositories.test-support.ts`
 * and then `./mcp-servers.ts`.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import * as Schema from "effect/Schema";
import { afterAll, describe, expect } from "vitest";

import { cleanupTmpDir, makeTmpDir } from "../../core/test-utils.js";
import { testOnAgent } from "../../testing/binaries.test-support.js";
import {
  layDown,
  serversRunning,
  type McpRepository,
  type StartedFrom,
} from "../../testing/mcp-repositories.test-support.js";
import { MCP_REPOSITORIES } from "./mcp-repositories.test-support.js";
import { codexRuntime } from "./runtime.js";

const Listed = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      name: Schema.String,
      transport: Schema.Struct({ args: Schema.Array(Schema.String) }),
    }),
  ),
);

const tmp = makeTmpDir("codex-mcp-loading");
afterAll(() => {
  cleanupTmpDir(tmp);
});

const Named = Schema.fromJsonString(Schema.Struct({ name: Schema.String }));

/** The name the plugin gives itself: Codex installs it under no other. */
const nameIn = (manifest: string | undefined): string =>
  manifest === undefined
    ? "no-plugin"
    : Schema.decodeUnknownSync(Named)(manifest).name;

/** The repository inside a marketplace that offers it as a plugin. */
function laid(name: string, { files }: McpRepository) {
  const written = files(serversRunning((from) => from));
  const plugin = nameIn(written[".codex-plugin/plugin.json"]);
  const at = join(tmp, name.replaceAll(/\W+/g, "-"));
  const [market, empty] = ["market", "empty"].map((d) => join(at, d));
  const repo = join(market, "plugins/p");
  layDown(market, {
    ".agents/plugins/marketplace.json": JSON.stringify({
      name: "m",
      plugins: [
        {
          name: plugin,
          source: { source: "local", path: "./plugins/p" },
          policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" },
          category: "Productivity",
        },
      ],
    }),
  });
  layDown(repo, written);
  mkdirSync(empty);
  return { at, market, repo, empty, plugin };
}

type Laid = ReturnType<typeof laid>;

/** A config folder that trusts the repository, and runs of `codex` with it. */
function codexIn({ at, repo }: Laid, as: string) {
  const home = join(at, `home-${as}`);
  layDown(home, {
    ".codex/config.toml": `[projects.${JSON.stringify(repo)}]\ntrust_level = "trusted"\n`,
  });
  return (cwd: string, args: readonly string[]): string => {
    // testbud:free-tier — `mcp list` and `plugin add` call no model.
    const run = spawnSync(codexRuntime.agentBinary, args, {
      cwd,
      encoding: "utf8",
      timeout: 20_000,
      killSignal: "SIGKILL",
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        PATH: process.env.PATH,
        HOME: home,
        CODEX_HOME: join(home, ".codex"),
      },
    });
    if (run.status !== 0) throw new Error(`codex failed: ${run.stderr}`);
    return run.stdout;
  };
}

function listedIn(at: Laid, as: "project" | "plugin"): StartedFrom {
  const codex = codexIn(at, as);
  if (as === "plugin") {
    codex(at.market, ["plugin", "marketplace", "add", at.market]);
    codex(at.market, ["plugin", "add", `${at.plugin}@m`]);
  }
  const cwd = as === "project" ? at.repo : at.empty;
  const servers = Schema.decodeUnknownSync(Listed)(
    codex(cwd, ["mcp", "list", "--json"]),
  );
  return Object.fromEntries(
    servers.map((s) => [s.name, s.transport.args.at(-1) ?? ""]),
  );
}

describe("a session has the servers the table says", () => {
  const it = testOnAgent(codexRuntime);
  for (const [name, repository] of Object.entries(MCP_REPOSITORIES))
    it(name, () => {
      const repo = laid(name, repository);
      expect(listedIn(repo, "project")).toEqual(repository.project);
      if (repository.plugin !== undefined)
        expect(listedIn(repo, "plugin")).toEqual(repository.plugin);
    });
});
