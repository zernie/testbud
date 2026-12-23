/**
 * THE MARK OF A BATTERY: parts that measure a skill's choice (`triggerRate`,
 * the selection matrix) and so run on the model an adapter names for that,
 * where nobody names one (`RunModelDefault.batteryModel`).
 *
 * A registered symbol, so it survives the author's spread into `defineEval`
 * and is known to a second copy of testbud, and never a field: a battery
 * returns `cases`, `task`, `score` and `report`, and nothing an eval that
 * spreads it could collide with.
 *
 * Pure.
 */
const BATTERY: unique symbol = Symbol.for("testbud.battery");

/** `parts`, marked as a battery's. */
export const asBattery = <P extends object>(parts: P): P => ({
  ...parts,
  [BATTERY]: true,
});

/** Whether a battery made the parts `def` is spread from. */
export function isBattery(def: object): boolean {
  const { [BATTERY]: mark }: { readonly [BATTERY]?: unknown } = def;
  return mark === true;
}
