/**
 * The self-check printed in docs/guides/is-testbud-safe.md, run as printed: on a
 * Mac the Mac command, on Linux the Linux one. Only the package is swapped for
 * this build and `/path/to/repo` for a small repository made here.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import MarkdownIt from "markdown-it";
import { afterAll, beforeAll, expect, test } from "vitest";

const DOC = "docs/guides/is-testbud-safe.md";
const PACKAGE = "npx --offline testbud@latest";
const CLI = `"${process.execPath}" "${resolve("dist/cli.js")}"`;
const TOOL = process.platform === "darwin" ? "sandbox-exec " : "unshare ";

/** The one command line of the page that starts with this system's tool. */
const printed = new MarkdownIt()
  .parse(readFileSync(DOC, "utf8"), {})
  .filter((t) => t.type === "fence")
  .flatMap((t) => t.content.split("\n"))
  .filter((line) => line.startsWith(TOOL));

const [offline = "", audit = ""] = (printed[0] ?? "").split(PACKAGE);

const sh = (command: string) =>
  spawnSync("sh", ["-c", command], { encoding: "utf8", timeout: 60_000 });

const refused = sh(`${offline}true`);
/** CI lifts the restriction and sets this, so there a refusal is a failure. */
const mustRun =
  process.platform === "darwin" || process.env.TESTBUD_EXPECT_SANDBOX === "1";

let root = "";
let server: Server | undefined;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "testbud-self-check-"));
  writeFileSync(join(root, "CLAUDE.md"), "# Demo\n\nSee `missing.md`.\n");
  execFileSync("git", ["init", "-q", root]);
  execFileSync("git", ["-C", root, "add", "-A"]);
  server = createServer((socket) => socket.destroy());
  await new Promise<void>((done) => {
    server?.listen(0, "127.0.0.1", done);
  });
});

afterAll(() => {
  server?.close();
  if (root !== "") rmSync(root, { recursive: true, force: true });
});

test("the page prints one self-check for this system", () => {
  expect(printed).toHaveLength(1);
  expect(audit).toContain("audit /path/to/repo --json");
});

test("this system lets the self-check start", (ctx) => {
  ctx.skip(refused.status !== 0 && !mustRun, `refused: ${refused.stderr}`);
  expect(refused).toMatchObject({ status: 0 });
});

// Guards: a printed command that leaves the network on, so the audit's answer proves nothing.
test("its command really switches the network off", (ctx) => {
  ctx.skip(refused.status !== 0 && !mustRun, `refused: ${refused.stderr}`);
  const address = server?.address();
  const port = typeof address === "object" ? (address?.port ?? 0) : 0;
  const dial = `"${process.execPath}" -e 'require("net").connect(${String(port)},"127.0.0.1").on("connect",()=>process.exit(0)).on("error",()=>process.exit(7))'`;
  expect(sh(dial).status).toBe(0);
  expect(sh(`${offline}${dial}`).status).toBe(7);
});

test("the audit gives the same answer without a network, and writes nothing", (ctx) => {
  ctx.skip(refused.status !== 0 && !mustRun, `refused: ${refused.stderr}`);
  const before = sh(`git -C "${root}" status --short`).stdout;
  const command = CLI + audit.replace("/path/to/repo", `"${root}"`);
  const online = sh(command);
  const cut = sh(offline + command);
  expect(cut.stderr).toBe(online.stderr);
  expect(cut).toMatchObject({ status: online.status, stdout: online.stdout });
  expect(JSON.parse(cut.stdout)).toHaveProperty("score.grade");
  expect(sh(`git -C "${root}" status --short`).stdout).toBe(before);
});
