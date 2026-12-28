/** Which hooks a project's files switch off on Codex, held to real runs of 0.153.0. */
import {
  BOTH,
  bothOn,
  describeHookSwitches,
} from "../../testing/hook-switch-runs.test-support.js";
import { codexLayout } from "./layout.js";

const config = (toml: string) => ({
  ".codex/config.toml": toml,
  ".codex/hooks.json": JSON.stringify({ hooks: bothOn("UserPromptSubmit") }),
});

describeHookSwitches("Codex 0.153.0", codexLayout, [
  { says: "nothing", files: config(""), ran: BOTH },
  { says: "hooks on", files: config("[features]\nhooks = true"), ran: BOTH },
  { says: "hooks off", files: config("[features]\nhooks = false"), ran: [] },
  {
    says: "hooks off by the older name",
    files: config("[features]\ncodex_hooks = false"),
    ran: [],
  },
]);
