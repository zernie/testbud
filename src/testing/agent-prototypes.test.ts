/**
 * The two prototype agents' switches, held to real runs: Copilot CLI 1.0.129
 * switches off one file's hooks, Gemini CLI 0.74.1 one hook by its name.
 */
import {
  BOTH,
  bothOn,
  describeHookSwitches,
  hookNamed,
} from "./hook-switch-runs.test-support.js";
import { geminiPrototype } from "./agent-prototypes.test-support.js";
import { copilotLayout } from "./copilot-prototype.test-support.js";

const file = (name: string, more: object) => ({
  [`.github/hooks/${name}.json`]: JSON.stringify({
    ...more,
    hooks: { userPromptSubmitted: [hookNamed(name)] },
  }),
});
const copilot = (one: object, settings: object) => ({
  ...file("one", one),
  ...file("two", {}),
  ".github/copilot/settings.json": JSON.stringify(settings),
});
const gemini = (hooksConfig: object) => ({
  ".gemini/settings.json": JSON.stringify({
    hooksConfig,
    hooks: bothOn("BeforeAgent"),
  }),
});

describeHookSwitches("Copilot CLI 1.0.129", copilotLayout, [
  { says: "nothing", files: copilot({}, {}), ran: BOTH },
  {
    says: "one file off",
    files: copilot({ disableAllHooks: true }, {}),
    ran: ["two"],
  },
  {
    says: "every hook off",
    files: copilot({}, { disableAllHooks: true }),
    ran: [],
  },
]);

describeHookSwitches("Gemini CLI 0.74.1", geminiPrototype, [
  { says: "nothing", files: gemini({}), ran: BOTH },
  { says: "every hook off", files: gemini({ enabled: false }), ran: [] },
  {
    says: "one hook off by name",
    files: gemini({ disabled: ["one"] }),
    ran: ["two"],
  },
]);
