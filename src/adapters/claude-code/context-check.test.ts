import {
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { expectedInstructions } from "../../core/context-evidence.js";
import { startContextCapture } from "../../eval-context.js";
import { claudeCodeLayout } from "./layout.js";
import { firstClaudeRequest } from "./request-capture.io.js";
import { claudeCodeRuntime } from "./runtime.js";

describe("the Claude Code request channel, without the binary", () => {
  it("reads nothing from a directory the run never wrote to", () => {
    const dir = mkdtempSync(join(tmpdir(), "testbud-requests-test-"));
    try {
      expect(firstClaudeRequest(dir)).toBeUndefined();
      expect(firstClaudeRequest(join(dir, "gone"))).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("skips a broken index line and a side-channel request for the agent loop's", () => {
    const dir = mkdtempSync(join(tmpdir(), "testbud-requests-test-"));
    try {
      writeFileSync(
        join(dir, "index.jsonl"),
        [
          "not json",
          JSON.stringify({ request_file: "side.request.json" }),
          JSON.stringify({ request_file: "gone.request.json" }),
          JSON.stringify({ request_file: "main.request.json" }),
          JSON.stringify({ other: 1 }),
        ].join("\n"),
      );
      writeFileSync(
        join(dir, "side.request.json"),
        JSON.stringify({ system: "classifier" }),
      );
      writeFileSync(
        join(dir, "main.request.json"),
        JSON.stringify({ tools: [{ name: "Bash" }], system: ["MAIN_LOOP", 1] }),
      );
      const body = firstClaudeRequest(dir);
      expect(body).toContain("MAIN_LOOP");
      expect(body).not.toContain("classifier");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the Claude Code request channel, from a client without an index", () => {
  it("orders the request files by when they were written", () => {
    const dir = mkdtempSync(join(tmpdir(), "testbud-requests-test-"));
    try {
      // 2.1.187 (the CI pin) writes `<id>.request.json` and no index.jsonl.
      const write = (name: string, body: unknown, at: number): void => {
        writeFileSync(join(dir, name), JSON.stringify(body));
        utimesSync(join(dir, name), at, at);
      };
      write(
        "b.request.json",
        { tools: [{ name: "Bash" }], system: "SECOND" },
        2,
      );
      write(
        "z.request.json",
        { tools: [{ name: "Bash" }], system: "FIRST" },
        1,
      );
      write("a.response.json", { content: "not a request" }, 0);
      expect(firstClaudeRequest(dir)).toContain("FIRST");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("what a trial expects, without the binary", () => {
  it("expects an @-import as a file of its own, from the chain, not the author", () => {
    expect(
      expectedInstructions(claudeCodeLayout, {
        "CLAUDE.md": "@docs/style.md\nRules.\n",
        "docs/style.md": "Use tabs.\n",
        "src/a.ts": "x",
      }).map((e) => e.path),
    ).toEqual(["CLAUDE.md", "docs/style.md"]);
  });

  it("an opted-out trial is not checked and opens no channel", () => {
    const capture = startContextCapture({
      runtime: claudeCodeRuntime,
      world: { "CLAUDE.md": "x" },
      enabled: false,
    });
    expect(capture.env).toEqual({});
    capture.reset();
    expect(capture.finish()).toEqual({
      kind: "unobservable",
      why: "opted-out",
      files: ["CLAUDE.md"],
    });
    capture.dispose();
  });
});

it("a checked trial reads its own request, attempt by attempt, and leaves none behind", () => {
  const capture = startContextCapture({
    runtime: claudeCodeRuntime,
    world: { "CLAUDE.md": "Always answer X." },
    enabled: true,
  });
  const [dir = ""] = capture.dirs;
  const sent = (system: string): void => {
    writeFileSync(
      join(dir, "r.request.json"),
      JSON.stringify({ tools: [{ name: "Bash" }], system }),
    );
  };
  try {
    // Guards: the run is told to write where the check reads.
    expect(Object.values(capture.env)).toContain(`file:${dir}`);
    sent("Always answer X.");
    expect(capture.finish().kind).toBe("delivered");
    capture.reset();
    // Guards: a retried attempt never passes on the last attempt's request.
    expect(readdirSync(dir)).toEqual([]);
    sent("something else");
    expect(capture.finish().kind).toBe("missing");
  } finally {
    capture.dispose();
  }
  // Guards (P0): the prompt and the project's code never outlive the trial.
  expect(existsSync(dir)).toBe(false);
  // Guards: a second dispose is safe.
  capture.dispose();
});
