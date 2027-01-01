/**
 * Is anybody there to answer a question? Worked out once per command, and the
 * answer carries the means to ask: a {@link Person} has `ask`, {@link Nobody}
 * has none. So a question with nobody to answer it does not type-check, and a
 * new question cannot forget `--no-interactive` (#1712).
 *
 * The one place that makes a `Person` is `src/host/keyboard.io.ts`; ESLint
 * refuses `node:readline` in the rest of `src/`.
 */

/** Someone who can answer. Holding one is the only way to ask. */
export interface Person {
  readonly kind: "person";
  /** Ask one question; resolves to the trimmed answer, `""` for a bare Enter. */
  readonly ask: (question: string) => Promise<string>;
}

/** No one to ask: a flag said so, the output is for a machine, or there is no terminal. */
export interface Nobody {
  readonly kind: "nobody";
}

export type Audience = Person | Nobody;

export const NOBODY: Nobody = { kind: "nobody" };

/** "Do not ask me", in every spelling a command accepts. */
export const OPT_OUT_FLAGS = ["--yes", "-y", "--no-interactive"] as const;

/**
 * Whether the command line says {@link OPT_OUT_FLAGS "do not ask me"}: the only
 * reader of these flags. What a command does INSTEAD of asking is its own: `audit` stays a read,
 * `eval` runs every matched file, `init` takes its defaults.
 */
export function optedOutOfQuestions(args: readonly string[]): boolean {
  return OPT_OUT_FLAGS.some((f) => args.includes(f));
}

/** What decides whether a question may be asked. */
export interface AudienceFacts {
  /** {@link optedOutOfQuestions}. */
  readonly optedOut: boolean;
  /** stdout is for a program (`--json`, `--md`), so a question would corrupt it. */
  readonly machineOutput: boolean;
  /** The streams this command needs are a terminal. */
  readonly atTerminal: boolean;
}

/** `person` when they may be asked, {@link NOBODY} otherwise. */
export function audienceFrom(facts: AudienceFacts, person: Person): Audience {
  return facts.atTerminal && !facts.optedOut && !facts.machineOutput
    ? person
    : NOBODY;
}

/** A yes/no question that defaults to NO: true only for an explicit `y` / `yes`. */
export async function saysYes(
  person: Person,
  question: string,
): Promise<boolean> {
  return /^y(es)?$/i.test(await person.ask(question));
}
