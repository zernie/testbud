/**
 * `codex({ ... })`: Codex as the harness of a run, with its own options.
 * Beside `adapter.ts`, not in it: the hook runtime reads the adapter on every
 * tool call and never chooses a harness.
 */
import {
  harnessOf,
  type Harness,
  type SharedHarnessOptions,
} from "../../entries/harness/kit.js";
import { codexAdapter } from "./adapter.js";
import { codexRunRefusal, codexTestRefusal } from "./run-args.js";

/**
 * The options of a Codex run, for {@link codex}: records of `config.toml`
 * keys. Codex has no per-run tool list, approval list or permission mode here,
 * since testbud runs `codex exec` with approvals bypassed.
 *
 * @public
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- a named interface, so the harness can get an option of its own
export interface CodexOptions extends Pick<
  SharedHarnessOptions,
  "settings" | "userSettings"
> {}

const noUserSettings = (
  userSettings: CodexOptions["userSettings"],
): string | undefined =>
  userSettings === undefined
    ? undefined
    : "userSettings would not reach an eval, which reads the home of your own login: put them in settings";

/**
 * Codex as the harness of a run, with its own options.
 *
 * ```ts
 * codex({ settings: { model_reasoning_summary: "none" } });
 * ```
 *
 * Throws one line for an option Codex does not have. `userSettings` is for a
 * scripted test: an eval runs on your own login's home, which testbud does not
 * write to, so it refuses them.
 *
 * @public
 */
export const codex: (options?: CodexOptions) => Harness =
  harnessOf<CodexOptions>(codexAdapter, {
    options: { settings: true, userSettings: true },
    refuse: ({ settings, userSettings }, { level, model, effort }) =>
      codexRunRefusal({ model, effort, settings }) ??
      (level === "eval" ? noUserSettings(userSettings) : undefined) ??
      codexTestRefusal(userSettings, "userSettings") ??
      (level === "test" ? codexTestRefusal(settings, "settings") : undefined),
  });
