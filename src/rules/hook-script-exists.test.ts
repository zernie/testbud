/**
 * `hook-script-exists` as a rule module: one missing script is one finding, at
 * the config file that wires it. Which files a hook line needs is the scan's.
 */
import { describe, expect, it } from "vitest";

import { ruleInput } from "../testing/rule-input.test-support.js";
import { findingsOf } from "../core/apply-rules.js";
import { hookScriptExists } from "./hook-script-exists.js";

const READS = ["reads-it"] as const;
const gone = (configs: readonly string[], script = "/x/gate.mjs") =>
  findingsOf(
    hookScriptExists,
    ruleInput({
      hooks: [
        { script, status: "missing", harnesses: READS },
        { script: "/x/there.mjs", status: "ok", harnesses: READS },
      ],
      repoPath: (path) => path.replace("/x/", ""),
      spokenPath: (path) => path.replace("/x/", ""),
      configsWiring: () => configs,
    }),
  );

describe("hook-script-exists", () => {
  it("a script missing in several configs is one finding that names them all", () => {
    // Guards: the script charged once per file (15 points become 30), and a
    // second file that still wires it left out (testbud#1126).
    expect(gone(["a.json", "b.json"])).toEqual([
      expect.objectContaining({
        path: "a.json",
        related: [{ path: "b.json" }],
        subject: "gate.mjs",
        price: "missing-hook",
      }),
    ]);
  });

  it("names the script itself when no line is known to wire it", () => {
    expect(gone([]).map((f) => f.path)).toEqual(["gate.mjs"]);
  });

  it("says a dependency is not installed, never that a file must be created", () => {
    const [f] = gone(["a.json"], "/x/node_modules/kit/run.mjs");
    expect(f?.message).toContain("npm ci");
    // Guards: the reason nobody noticed, which the author cannot see.
    expect(f?.message).toContain("fail-open");
    expect(gone(["a.json"])[0]?.message).toContain("fail-open");
  });

  it("a hand-edited compiled line is reported and free: the hook still runs", () => {
    const [f] = findingsOf(
      hookScriptExists,
      ruleInput({
        staleHooks: [
          {
            file: "a.json",
            event: "Stop",
            command: "node g || true",
            ref: "g",
            harnesses: READS,
          },
        ],
      }),
    );
    expect(f).toMatchObject({ path: "a.json", subject: "Stop" });
    expect(f?.message).toContain("node g || true");
    expect(f?.message).toContain("testbud compile");
    expect(f?.price).toBeUndefined();
  });
});
