/** `init` sets up the harnesses every other command would read, or asks once. */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { ADAPTERS, resolveHarnessSelection } from "./adapter-registry.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { everyReader } from "./harness-selection.js";
import { initHarnesses, type InitHarnesses } from "./init-harnesses.js";
import { readerOf } from "./third-harness.test-support.js";
import { committedSettings } from "./testing/layout-files.test-support.js";

const md = readerOf("CLAUDE.md");
const agents = readerOf("AGENTS.md");
const every = ADAPTERS.map((a) => a.name);

const dirs: string[] = [];
afterEach(() => {
  dirs.splice(0).forEach(cleanupTmpDir);
});

function repo(...files: readonly string[]): string {
  const dir = makeTmpDir("init-harnesses");
  dirs.push(dir);
  files.forEach((rel) => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), "# x\n");
  });
  return dir;
}

function chosenBy(answer: InitHarnesses): readonly string[] {
  if (answer.kind === "refused") throw new Error(answer.message);
  return answer.harnesses.map((a) => a.name);
}

const BOTH = ["CLAUDE.md", committedSettings(agents.layout).path];

describe("initHarnesses", () => {
  it.each([
    { what: "files of both", files: BOTH, declared: {} },
    {
      what: "both declared, in either order",
      files: [],
      declared: { [agents.name]: {}, [md.name]: {} },
    },
    { what: "one declared", files: BOTH, declared: { [agents.name]: {} } },
  ])(
    "$what: init sets up what every command reads",
    async ({ files, declared }) => {
      const input = { root: repo(...files), declared };
      // Guards: init and lint each answering "which harnesses" their own way (#1438).
      expect(chosenBy(await initHarnesses(input))).toEqual(
        everyReader(resolveHarnessSelection(input)).map((h) => h.adapter.name),
      );
    },
  );

  it("a flag may name several, in any order", async () => {
    const flag = [...every].reverse().join(",");
    expect(chosenBy(await initHarnesses({ root: repo(), flag }))).toEqual(
      every,
    );
  });

  it("no files of its own, and nobody to ask: refused, naming every candidate", async () => {
    const answer = await initHarnesses({ root: repo() });
    expect(answer.kind).toBe("refused");
    for (const name of every)
      expect(JSON.stringify(answer)).toContain(`--harness=${name}`);
  });

  it("at a terminal Enter takes what the files say, and an unknown answer writes nothing", async () => {
    const root = repo(...BOTH);
    const enter = await initHarnesses({ root }, (_, def) =>
      Promise.resolve(def),
    );
    expect(chosenBy(enter)).toEqual(every);
    const unknown = await initHarnesses({ root }, () =>
      Promise.resolve("nobody"),
    );
    expect(unknown.kind).toBe("refused");
  });
});
