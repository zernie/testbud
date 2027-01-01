/** Read a `Decision` from both sides, so one table row shows what a person and nobody get. */
import type { Decision } from "../core/decision.js";

interface Sides<Attended, Unattended> {
  readonly unattended: Unattended;
  readonly attended: Attended;
  /** The questions the person was asked, in order. */
  readonly asked: readonly string[];
}

/** Both sides of `decision`; the person types `answers` in order, then bare Enters. */
export async function sidesOf<Attended, Unattended>(
  decision: Readonly<Decision<Attended, Unattended>>,
  ...answers: readonly string[]
): Promise<Sides<Attended, Unattended>> {
  const asked: string[] = [];
  const attended = await decision.attended((question) => {
    asked.push(question);
    return Promise.resolve(answers[asked.length - 1] ?? "");
  });
  return { unattended: decision.unattended, attended, asked };
}
