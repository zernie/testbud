import { tmpdir } from "node:os";

import { expect, test } from "vitest";

import { runToEnd, type Command } from "./run-to-end.test-support.js";

/** A program that runs `script`. */
const node = (script: string): Command => ({
  binary: process.execPath,
  args: ["-e", script],
  cwd: tmpdir(),
  env: { PATH: process.env.PATH },
  saysDone: (stdout) => stdout.includes("added"),
  grace: 100,
});

const STAYS = "setInterval(() => {}, 1000);";

// Guards: testbud#1701, an agent that did its work and never exited hung a test.
test("a program that said it is done and does not exit counts as finished", async () => {
  await expect(
    runToEnd(node(`console.log("added");${STAYS}`)),
  ).resolves.toMatchObject({ stdout: "added\n" });
});

test("a program that never says it is done fails with its command, folder and output", async () => {
  const run = runToEnd({
    ...node(`console.log("half way");${STAYS}`),
    limit: 1_000,
  });
  await expect(run).rejects.toThrow(/half way/);
  await expect(run).rejects.toThrow(tmpdir());
  await expect(run).rejects.toThrow(/-e console\.log/);
});

test("a failed exit stays a failure, whatever it printed before", async () => {
  await expect(
    runToEnd(node(`console.log("added"); process.exitCode = 3;`)),
  ).rejects.toThrow(/exited 3/);
});

test("without `saysDone` only the exit ends it", async () => {
  const command = node(`console.log("added");${STAYS}`);
  await expect(
    runToEnd({ ...command, saysDone: undefined, limit: 1_000 }),
  ).rejects.toThrow(/added/);
});
