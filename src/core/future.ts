/**
 * The reserved arm of a union that may grow.
 *
 * A stable union that promises new kinds in a minor release (listed in
 * `api-surface/open.json`) carries one arm no one can build:
 * `{ kind: "~future"; "~unconstructible": never }`, or for a union of strings
 * `"~future" & { "~unconstructible": never }`. A `switch` over such a union
 * without a `default` branch then fails to compile TODAY, so a reader learns
 * it must handle an unknown kind before an upgrade adds one, not after
 * (the `#[non_exhaustive]` of Rust, Relay's `"%future added value"`).
 *
 * No value of this arm exists: testbud never builds one, and a user cannot.
 * Code inside testbud that switches over its own unions passes the arm here.
 *
 * Pure.
 */

/** The member that makes an arm, or a sealed output type, unconstructible. */
export interface Unconstructible {
  readonly "~unconstructible": never;
}

/**
 * The `~future` arm, reached: it holds no value, so this only throws. Reaching
 * it means a value from a later release of testbud crossed into this one.
 */
export function futureArm(arm: Unconstructible): never {
  throw new Error(
    `testbud met a kind from a later release of itself (${JSON.stringify(arm)}): upgrade testbud`,
  );
}

/** A sealed type's fields, without the sealing member: what testbud fills in. */
export type Unsealed<T> = Omit<T, "~unconstructible">;

/**
 * Build a sealed output (an interface with the `Unconstructible` member). The
 * member's type is `never`, so no literal can hold it; this is the one place
 * testbud vouches that a value is its own. A user gets one only from testbud,
 * so a later release may add a required member without breaking anyone.
 */
export function seal<T extends Unconstructible>(fields: Unsealed<T>): T {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the sealing member is `never`, so no value of T can be written down; this is the one mint
  return fields as T;
}
