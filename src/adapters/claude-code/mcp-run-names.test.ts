/**
 * What the dialect says of a hook on a plugin's MCP server (#1648, #1649). The
 * names are held to the program by `mcp-run-names.real-agent.test.ts`.
 */
import { expect, it } from "vitest";

import { mcpServerVerdict } from "../../core/mcp-run-names.js";
import { claudeCodeDialect } from "./dialect.js";

const DECLARED = {
  project: ["my.srv"],
  plugin: { name: "planted", servers: ["good"] },
};

it.each([
  ["server", "good", "never-runs"],
  ["server", "plugin:planted:good", "runs"],
  ["tool-name", "good", "never-runs"],
  ["tool-name", "plugin_planted_good", "runs"],
  ["server", "my.srv", "runs"],
  ["tool-name", "my_srv", "runs"],
  ["tool-name", "my.srv", "never-runs"],
  ["server", "someone-elses", "undeclared"],
] as const)("a plugin's hook on the %s %s: %s", (as, written, kind) => {
  expect(
    mcpServerVerdict({ written, as, by: "plugin" }, DECLARED, claudeCodeDialect)
      .kind,
  ).toBe(kind);
});
