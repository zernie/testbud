/**
 * The disk and process half of core's `WorldHost` port: the run directory,
 * the binary's `--version`, the agent's own run, file writes, and the two
 * snapshots.
 */
import { textFilesUnder } from "./text-files.io.js";
import { realEnvRouteFacts } from "./env-route-facts.io.js";
import { spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { delimiter, join } from "node:path";

import { makeTmpDir } from "../core/tmp-root.js";
import type { AgentVersion, WorldHost } from "../core/world-host.js";
import { runChild } from "./child-run.io.js";
import { diskView } from "./disk-view.io.js";
import { realConfiner, realRouteFacts } from "./real-confiner.io.js";
import { snapshotExtension, snapshotProject } from "./snapshot.io.js";
import { writeText } from "./write-text.io.js";

/** The text at `dir/rel`, or undefined when it cannot be read. */
const readAt = (dir: string, rel: string): string | undefined => {
  try {
    return readFileSync(join(dir, rel), "utf-8");
  } catch {
    return undefined;
  }
};

/** Where the shell would look for `binary`: the path it is, or each PATH folder. */
const placesOf = (binary: string): readonly string[] =>
  binary.includes("/")
    ? [binary]
    : (process.env.PATH ?? "").split(delimiter).map((dir) => join(dir, binary));

/** Whether anything is at one of those places, a link to nothing included. */
const isThere = (binary: string): boolean =>
  placesOf(binary).some(
    (path) => lstatSync(path, { throwIfNoEntry: false }) !== undefined,
  );

/**
 * What `binary --version` prints. "Not installed" is said only when no such
 * file is there: a binary that is there and does not start (no execute bit, a
 * missing interpreter) is a broken install, and it printed nothing.
 */
function agentVersion(binary: string): AgentVersion {
  // testbud:free-tier — `--version` prints and exits; no model is reached.
  const { stdout } = spawnSync(binary, ["--version"], { encoding: "utf-8" });
  const text = typeof stdout === "string" ? stdout.trim() : "";
  return text === "" && !isThere(binary)
    ? { kind: "not-installed" }
    : { kind: "printed", text };
}

/** The real machine. */
export const worldHost: WorldHost = {
  cwd: () => process.cwd(),
  env: () => process.env,
  agentVersion,
  runChild,
  runDir: () => makeTmpDir("harness"),
  remove: (dir) => {
    rmSync(dir, { recursive: true, force: true });
  },
  writeFile: writeText,
  makeDir: (dir) => {
    mkdirSync(dir, { recursive: true });
  },
  reader: (dir) => (rel) => readAt(dir, rel),
  view: diskView,
  textFiles: textFilesUnder,
  copyProject: snapshotProject,
  copyExtension: snapshotExtension,
  confiner: realConfiner,
  routeFacts: realRouteFacts,
  envFacts: realEnvRouteFacts,
};
