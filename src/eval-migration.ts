/**
 * What an eval file written for an earlier testbud is told, at the two places
 * such a file stops. It declares a key `defineEval` does not read: refused
 * where it is declared, and again where it is run (the file may hold a
 * description another copy of the package built). Or it imports a name testbud
 * does not export, and then the module never links, so no key is ever read.
 * Either way the author gets one line that names the key or the import and the
 * page with the rewrite. All pure; `./eval-run.ts` prints it.
 */

/** The page that maps each earlier name and key to what replaces it. */
export const MIGRATING =
  "https://github.com/zernie/testbud/blob/main/docs/api/migrating.md";

/** The measurement keys earlier versions of testbud read. */
export const UNREAD_KEYS = [
  "runEval",
  "measureTriggerRate",
  "measureSelectionMatrix",
  "measure",
  "measureArms",
] as const;

/** The line for a definition that declares an {@link UNREAD_KEYS} key, or undefined. */
export function unreadKeyWhy(def: unknown): string | undefined {
  if (typeof def !== "object" || def === null) return undefined;
  const declared = Object.entries(def)
    .filter(([, value]) => value !== undefined)
    .map(([name]) => name);
  const key = UNREAD_KEYS.find((k) => declared.includes(k));
  return key === undefined
    ? undefined
    : `\`defineEval({ ${key}: … })\` is not read by this version of testbud: ` +
        `declare \`cases\`, \`task\`, \`score\` and \`report\`. The rewrite is in ${MIGRATING}`;
}

const REFUSAL = "EvalMigrationError";

/** A definition that declares a key testbud does not read, refused where it is written. */
export class EvalMigrationError extends TypeError {
  override readonly name = REFUSAL;
}

/** Throw the {@link EvalMigrationError} of `def`, when it declares such a key. */
export function refuseUnreadKey(def: unknown): void {
  const why = unreadKeyWhy(def);
  if (why !== undefined) throw new EvalMigrationError(why);
}

/**
 * The link error of a missing export. Node gives it no code and no fields: the
 * module and the name exist only in this message, so it is read here.
 */
const MISSING_EXPORT =
  /^The requested module '(testbud(?:\/[^']*)?)' does not provide an export named '([^']+)'$/;

/**
 * The line for an eval file that failed to load because it was written for an
 * earlier testbud, or undefined for any other error: a syntax error of the
 * file's own and a missing export of another package are the author's to read
 * as Node printed them.
 */
export function loadRefusal(err: unknown): string | undefined {
  if (!(err instanceof Error)) return undefined;
  // By name: the file may import another installed copy of testbud.
  if (err.name === REFUSAL) return err.message;
  const missing = MISSING_EXPORT.exec(err.message);
  if (missing === null) return undefined;
  const [, from = "", name = ""] = missing;
  return (
    `\`${from}\` exports no \`${name}\` in this version of testbud. ` +
    `If an earlier version did, what replaces it is in ${MIGRATING}`
  );
}
