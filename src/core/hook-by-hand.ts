/**
 * A hook line testbud did not write (or wrote, and someone edited beyond
 * recognising), and the one sentence every surface says of it. testbud never
 * parses such a line, so the sentence names it and nothing about what it does.
 */

/** One such line. */
export interface HookByHand {
  /** The config file the line is written in. */
  readonly file: string;
  readonly event: string;
  readonly command: string;
}

/** What `lint` and `audit` say of it. */
export const hookByHandMessage = ({
  event,
  command,
}: Pick<HookByHand, "event" | "command">): string =>
  `${event} hook \`${command}\`: testbud did not write this line, ` +
  "so it cannot check what it runs or whether it swallows its own failure. " +
  "Compile it with `testbud/hook` (docs/compiled-hooks.md); until then, " +
  "`testbud test` (`runHook`) checks it by running it, and " +
  "`<!-- testbud:file <path> -->` beside a rule that relies on its script " +
  "fails `lint` when the script is gone.";
