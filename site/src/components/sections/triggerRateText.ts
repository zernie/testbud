/**
 * The terminal text under the Evals section: a trigger-rate report as the
 * landing page prints it, from the small view `gen-eval-fixture.ts` writes of
 * the committed lock. The page owns this text, so it does not depend on an
 * engine formatter that the older eval shape took with it.
 */

/** One prompt's row: how many of its trials fired. */
export interface PromptRow {
  readonly prompt: string;
  readonly rate: number;
}

/** The part of a lock's trigger-rate view the text prints. */
export interface TriggerText {
  readonly rate: number;
  readonly n: number;
  readonly perPrompt: readonly PromptRow[];
  readonly competitors: number;
}

/** `text` cut at a word boundary to at most `max` characters, with an ellipsis. */
function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${space > 0 ? cut.slice(0, space) : cut}…`;
}

/** Overall rate, each prompt's rate, then whether other skills were installed. */
export function triggerRateText(report: TriggerText): string {
  const others = report.competitors === 1 ? "skill" : "skills";
  return [
    `trigger-rate: ${(report.rate * 100).toFixed(0)}% (${String(report.n)} runs)`,
    ...report.perPrompt.map(
      (p) => `  ${p.rate.toFixed(2)}  ${clip(p.prompt, 60)}`,
    ),
    report.competitors > 0
      ? `measured with ${String(report.competitors)} other ${others} installed`
      : "measured alone: with other skills installed it may fire less often and misfire more (add them with `installSet`)",
  ].join("\n");
}
