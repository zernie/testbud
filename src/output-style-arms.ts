/**
 * The two arms of a paid output-style eval — the style on, the style off — built
 * from the style FILE, after one free run has shown the style reaches the model.
 * They are `abTest` arms (`AbArm`): request fields an arm may set, the style's
 * selection being an option of the harness.
 *
 * Three silent failures this closes. A hand-typed arm name that misses the
 * style's name loads no style and raises no error, so the "with" arm is the
 * "without" arm and the eval compares a run with itself. A bare "without" arm
 * still loads a style the user switched on for every project, which is the same
 * comparison from the other side. And the paid tier cannot check delivery at
 * all: it drives the real API, so no request is captured. The free run here
 * uses the scripted model, where requests ARE captured, with the same fixture
 * the paid arm gets — so a style that would not load stops the eval before the
 * first billed trial. That free run uses a throwaway HOME and none of the
 * caller's environment beyond the OS essentials.
 */
import type { HarnessAdapter } from "./core/adapter.js";
import type { TestableAdapter } from "./core/harness-test-spec.js";
import type { AbArm } from "./core/eval-kit/arm.js";
import {
  harnessOf,
  type Harness,
  type SharedHarnessOptions,
} from "./core/harness-value.js";
import type { WorldHost } from "./core/world-host.js";
import { outputStyleFixture, runHarnessTestWith } from "./harness-test.js";

/**
 * The style on (`with`: the style file in `project.files`, selected in the
 * harness value's `settings`) and every style off (`without`: no files, the
 * harness's select-none settings), as `abTest` takes its arms.
 */
export interface StyleArms {
  readonly with: AbArm;
  readonly without: AbArm;
}

/**
 * The with/without arms for the style at `path`, on a given adapter, after one
 * free run on `host` proved the style reaches the model. The public door is
 * `experimental_outputStyleArms` on `testbud/eval`, which drives the default
 * harness on the real machine.
 */
export async function outputStyleArmsWith(
  path: string,
  adapter: TestableAdapter,
  host: WorldHost,
): Promise<StyleArms> {
  // Every harness-test run has a throwaway HOME: this run happens on every
  // import of an eval file (even `testbud eval --check`), so it must not read
  // the machine's user config or run as the session that imported it.
  const styled = harnessOf<{ outputStyle: string }>(adapter, {
    options: { outputStyle: true },
  });
  const preflight = await runHarnessTestWith(
    host,
    styled({ outputStyle: path }),
    {
      prompt: "hi",
      model: [{ text: "ok" }],
    },
  );
  preflight.cleanup();
  return styleArms(path, adapter);
}

/**
 * The arms alone, without the free run that proves delivery: what the paid
 * tier gets once that run has passed. Reads the style file; throws when the
 * harness has no output styles or cannot place the style.
 */
export function styleArms(path: string, adapter: HarnessAdapter): StyleArms {
  const { files, settings } = outputStyleFixture(path, adapter);
  const none = adapter.layout.outputStyles?.selectNone ?? {};
  const selected = settingsRecord(settings);
  const harness = withSettings(adapter);
  return {
    with: { project: { files }, harness: harness(selected) },
    without: { project: { files: {} }, harness: harness(none) },
  };
}

type Settings = Readonly<Record<string, unknown>>;

/** What makes `adapter`'s harness value with nothing but settings. */
function withSettings(
  adapter: HarnessAdapter,
): (settings: Settings | undefined) => Harness {
  if (!adapter.harnessTesting)
    throw new Error(
      `experimental_outputStyleArms: the ${adapter.name} harness cannot run an eval: its adapter has no live driver`,
    );
  const harness = harnessOf<Pick<SharedHarnessOptions, "settings">>(adapter, {
    options: { settings: true },
  });
  return (settings) => harness({ settings });
}

/** Settings as the arm takes them: a JSON object, or none. */
function settingsRecord(
  v: unknown,
): Readonly<Record<string, unknown>> | undefined {
  return typeof v === "object" && v !== null && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v))
    : undefined;
}
