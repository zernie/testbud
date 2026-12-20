/**
 * Dogfood — does testbud's OWN `generate-logo` skill trigger (and only then)?
 *
 * `generate-logo` is an INTERNAL, contributor-only skill (it lives under
 * `.claude/skills/`, this repo's own harness, not the shipped consumer plugin),
 * but it stays a useful narrow
 * model-invocable dogfood: it should fire ONLY on a request about the testbud
 * logo, and a narrow skill's risk is the opposite of a broad one — high
 * precision, but watch recall doesn't collapse. The precision-aware
 * trigger-rate eval checks both. The shipped user-invoked skills don't
 * auto-trigger and are covered by the free load gate (`src/skills-dogfood.test.ts`).
 *
 *   npx testbud eval examples/harness/dogfood/generate-logo.trigger.eval.mjs
 *
 * Real model → real cost. Needs the `claude` CLI + model auth + a built dist/.
 * Write-don't-run in a keyless env; runs where a key is.
 */
import { defineEval, triggerRate } from "../../../dist/entries/eval.js";
import { fileURLToPath } from "node:url";

// generate-logo is an INTERNAL skill (not in the shipped plugin), so load it from
// this repo's own `.claude/`, read as a plugin: its skills are
// `.claude/skills/<name>/SKILL.md`, and with no manifest they fire as
// `testbud-loose-skills:<name>`. Not the shipped repo-root plugin.
const pluginDir = fileURLToPath(new URL("../../../.claude/", import.meta.url));
const skill = "testbud-loose-skills:generate-logo";

export default defineEval({
  ...triggerRate({
    plugin: pluginDir,
    skill,
    // SHOULD fire — logo requests, varied phrasings (>= 10):
    prompts: [
      "Regenerate the testbud logo with a darker palette.",
      "Make a new logo for testbud.",
      "Iterate on our project logo — try a flatter style.",
      "Design a wordmark for the testbud README.",
      "Produce an SVG brand mark for the project.",
      "Render the testbud app icon at 512px.",
      "Give the logo a monochrome variant.",
      "Sketch a mascot-style logo for testbud.",
      "Update the logo to match our new color scheme.",
      "Create a square logo for the npm package page.",
    ],
    // should NOT fire — nearby creative/asset work that is NOT the testbud logo:
    irrelevant: [
      "Generate a favicon for my blog.",
      "Write the README hero section.",
      "Add an SVG icon to the toolbar.",
      "Crop and compress the screenshots in docs/.",
      "Pick a syntax-highlighting theme for the docs site.",
      "Draw a sequence diagram for the auth flow.",
      "Add alt text to the images in the changelog.",
      "Design a social-share preview card for the blog.",
      "Convert the hero PNG to a WebP.",
      "Make a 404 illustration for the website.",
    ],
  }),
  trials: 1,
  assert: (r) => [
    // A narrow skill: precision should be high; keep recall honest too.
    r.rate.atLeast(0.5, (v) => v.rate),
    r.falsePositiveRate.atMost(0.34, (v) => v.rate),
  ],
});
