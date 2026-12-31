/**
 * What the dialect says of a hook on a plugin's MCP server (#1649): it keeps the
 * name the plugin declares, so no short name is a dead one. The names are held
 * to the program by `mcp-run-names.real-agent.test.ts`.
 */
import { expect, it } from "vitest";

import { mcpServerVerdict } from "../../core/mcp-run-names.js";
import { codexDialect } from "./dialect.js";

const DECLARED = {
  project: [],
  plugin: { name: "planted", servers: ["good", "my-dash"] },
};

it.each([
  ["server", "good", "runs"],
  ["tool-name", "good", "runs"],
  ["server", "my-dash", "runs"],
  ["tool-name", "my_dash", "runs"],
  ["tool-name", "my-dash", "never-runs"],
  ["server", "plugin:planted:good", "undeclared"],
  ["server", "someone-elses", "undeclared"],
] as const)("a plugin's hook on the %s %s: %s", (as, written, kind) => {
  expect(
    mcpServerVerdict({ written, as, by: "plugin" }, DECLARED, codexDialect)
      .kind,
  ).toBe(kind);
});
