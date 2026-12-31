/**
 * Test support: what only Claude Code can be asked about a planted mistake. Its
 * subagents, its skills' approvals and its header lines have no counterpart in
 * the other agents' audits. `../../planted-problems.real-agent.test.ts` is the table.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect } from "vitest";

import { cleanupTmpDir, makeTmpDir } from "../../core/test-utils.js";
import { runHarnessTestWith } from "../../harness-test.js";
import { worldHost } from "../../host/world-host.io.js";
import { parseToolCalls } from "../../harness-test.js";
import { startMock, type ModelTurn } from "../../mock-model.js";
import { harnessOn } from "../../testing/harnesses.test-support.js";
import { layDown } from "../../testing/mcp-repositories.test-support.js";
import { USE } from "../../testing/planted-problems.test-support.js";
import type { Ask, Fate } from "../../testing/price-proofs.test-support.js";
import type { Files } from "../../testing/setup-files.test-support.js";
import { claudeCodeAdapter } from "./adapter.js";
import { runAgainst } from "./run-against.test-support.js";
import { runSession } from "./scripted-session.test-support.js";
import { startServedIdProxy } from "./served-id-proxy.test-support.js";

const TO_AGENT = "THE-PROMPT-OF-THE-PLANTED-AGENT";
const FROM_AGENT = "THE-ANSWER-OF-THE-PLANTED-AGENT";

/** Starts the planted subagent, which answers; then the session ends. */
const STARTS_AGENT: readonly ModelTurn[] = [
  {
    tool: "Agent",
    input: {
      subagent_type: "planted",
      description: "Do it",
      prompt: TO_AGENT,
      run_in_background: false,
    },
  },
  { text: FROM_AGENT },
  { text: "done" },
];

/** Asks in a repository of its own, which is gone afterwards. */
async function inRepo<T>(
  files: Files,
  ask: (at: string, cwd: string) => Promise<T>,
): Promise<T> {
  const at = makeTmpDir("price-proof");
  try {
    const cwd = join(at, "repo");
    layDown(cwd, files);
    return await ask(at, cwd);
  } finally {
    cleanupTmpDir(at);
  }
}

/** The tools the session offers its model, and the ones the subagent gets. */
const toolsIn = (files: Files) =>
  inRepo(files, async (at, cwd) => {
    const { requests } = await runSession({
      at,
      cwd,
      attended: true,
      model: STARTS_AGENT,
    });
    const agents = requests.find(({ messages }) =>
      messages.some(({ text }) => text.includes(TO_AGENT)),
    );
    // Guards: a subagent that never started, read as one without the tool.
    if (agents === undefined) throw new Error("the subagent never started");
    return { session: requests[0]?.tools ?? [], agent: agents.tools ?? [] };
  });

/** Does the subagent get both tools its `tools:` line names? */
export const agentGetsItsTools: Ask = async (_, files) => {
  const { session, agent } = await toolsIn(files);
  // Guards: a tool this session has for nobody, read as one no subagent gets.
  expect(session).toContain("AskUserQuestion");
  expect(agent).toContain("Read");
  return agent.length === 2 ? "works" : "does nothing";
};

/** Is the shell gone from the subagent that disallows it? */
export const agentLosesShell: Ask = async (_, files) => {
  const { session, agent } = await toolsIn(files);
  expect(session).toContain("Bash");
  return agent.includes("Bash") ? "does nothing" : "works";
};

/**
 * Does the skill read a file outside the project with nobody asked? Inside the
 * project a read needs no approval, so there it would say nothing.
 */
export const skillReadsUnasked: Ask = async (_, files) => {
  const outside = makeTmpDir("price-proof");
  const secret = join(outside, "secret.txt");
  writeFileSync(secret, "OUTSIDE\n");
  await using run = await runHarnessTestWith(
    worldHost,
    harnessOn(claudeCodeAdapter, { allowedTools: [] }),
    {
      project: { files },
      prompt: "/planted",
      model: [{ tool: "Read", input: { file_path: secret } }, { text: "done" }],
      sandbox: { dangerouslyUnsandboxed: "a repository this test wrote" },
      timeoutMs: 60_000,
    },
  );
  cleanupTmpDir(outside);
  const states = run.toolCalls.map(({ outcome }) => outcome.state);
  if (states.join() === "succeeded") return "works";
  // Guards: a read that failed for a reason other than the missing approval.
  expect(states).toEqual(["denied"]);
  return "does nothing";
};

/** Is the skill offered by the description in its header? */
export const skillOfferedByItsHeader: Ask = async (_, files) => {
  await using run = await runHarnessTestWith(
    worldHost,
    harnessOn(claudeCodeAdapter),
    {
      project: { files },
      model: [{ text: "done" }],
      sandbox: { dangerouslyUnsandboxed: "a repository this test wrote" },
      timeoutMs: 60_000,
    },
  );
  const sent = run.modelRequests
    .flatMap(({ system, messages }) => [system, ...messages.map((m) => m.text)])
    .join("\n");
  // Guards: a skill that is not offered at all, which is another price.
  expect(sent).toContain("- planted: ");
  return sent.includes(`- planted: ${USE}`) ? "works" : "does nothing";
};

/** The real API's ids; it answers 404 for a word it does not know. */
const isModelId = (asked: string): boolean => asked.startsWith("claude-");

/** One session against an endpoint that has only the models with a real id. */
async function onKnownModels(cwd: string) {
  const refused: string[] = [];
  const mock = await startMock(STARTS_AGENT);
  const proxy = await startServedIdProxy(mock.url, (_, asked) => {
    if (isModelId(asked)) return asked;
    refused.push(asked);
    return null;
  });
  try {
    const { stdout } = await runAgainst(proxy.url, {
      task: "hi",
      cwd,
      model: "claude-sonnet-4-5",
      allowedTools: ["Agent"],
      timeoutMs: 60_000,
    });
    return { refused, calls: parseToolCalls(stdout) };
  } finally {
    proxy.close();
    mock.close();
  }
}

/** Does the subagent answer, on an API that knows no model `sonet`? */
export const agentAnswers: Ask = (_, files) =>
  inRepo(files, async (_at, cwd): Promise<Fate> => {
    const { refused, calls } = await onKnownModels(cwd);
    // Guards: a session that never started the subagent.
    expect(calls.map(({ name }) => name)).toEqual(["Agent"]);
    const answer = calls[0]?.resultText ?? "";
    if (answer.includes(FROM_AGENT)) return "works";
    // Guards: a subagent lost for another reason than the name as written.
    expect(new Set(refused)).toEqual(new Set(["sonet"]));
    expect(answer).toContain("issue with the selected model (sonet)");
    return "fails";
  });
