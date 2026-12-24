/**
 * An ESLint check on testbud's OWN source code: nobody reads one harness off a
 * list of selected harnesses by its place in the list. Registered as
 * `local/no-first-harness`.
 *
 * WHY: a repository can have files of several coding agents, and a command that
 * takes "the first" answers for one of them and says nothing about the rest
 * (#1438, #328, #919). It never fails: the skills only another harness loads are
 * simply not in the report. So a command goes over every harness, or asks
 * `singleHarness` (src/single-harness.ts), which refuses when there are several.
 *
 * Plain `.mjs`, not TypeScript: ESLint loads `eslint.config.mjs` and the
 * modules it imports without a TypeScript loader, like every rule here.
 *
 * WHAT FIRES, on a list of one of the element types in `elements`:
 *   (a) an index: `xs[0]`, `xs[i]`;
 *   (b) `xs.at(0)`, `xs.shift()`, `xs.pop()`;
 *   (c) array destructuring: `const [first] = xs`, a `[first]: …` parameter,
 *       `[first] = xs`.
 * The list is known by its type when the file is linted with type information
 * (this repo's `src/` is), whatever it is called. Without it, by the property
 * name in `property` (`selection.harnesses[0]`).
 *
 * The one door is the function named in `door`; eslint.config.mjs passes that
 * option for the door's own file alone, so a namesake elsewhere is no door.
 *
 * WHAT IT MISSES, by reach: a list mapped to something else first
 * (`xs.map((h) => h.adapter)[0]`), `xs.find(() => true)`, a `reduce` that keeps
 * its first argument, and a generic helper that takes a list of anything
 * (`mapNonEmpty`, which keeps every item).
 */

const TAKES_ONE = new Set(["at", "shift", "pop"]);

/** The name a checker type was declared under. */
const nameOf = (type) => (type.aliasSymbol ?? type.getSymbol())?.name;

/** The element types of an array or a tuple; none for anything else. */
const elementsOf = (type, checker) =>
  checker.isArrayType(type) || checker.isTupleType(type)
    ? checker.getTypeArguments(type)
    : [];

/** Whether `type` is a list of one of `elements`, through a union. */
function listsAny(type, checker, elements) {
  if (type.isUnion())
    return type.types.some((t) => listsAny(t, checker, elements));
  return elementsOf(type, checker).some((t) => elements.has(nameOf(t)));
}

/** Whether the checker says `node` is such a list; false without types. */
function typedList(node, services, elements) {
  const tsNode = services?.esTreeNodeToTSNodeMap?.get(node);
  const program = services?.program;
  if (tsNode === undefined || program === undefined || program === null)
    return false;
  const checker = program.getTypeChecker();
  return listsAny(checker.getTypeAtLocation(tsNode), checker, elements);
}

/** Whether `node` is `<something>.<property>`. */
const readsProperty = (node, property) =>
  node.type === "MemberExpression" &&
  !node.computed &&
  node.property.name === property;

/** The value an array pattern takes apart, when it is written beside it. */
function takenApart(pattern) {
  const { parent } = pattern;
  if (parent.type === "VariableDeclarator") return parent.init ?? undefined;
  if (parent.type === "AssignmentExpression") return parent.right;
  return undefined;
}

/** Whether `node` is inside the function called `name`. */
function insideFunction(node, name) {
  for (let at = node.parent; at !== null; at = at.parent)
    if (at.type === "FunctionDeclaration" && at.id?.name === name) return true;
  return false;
}

/** @type {import("eslint").Rule.RuleModule} */
export default {
  meta: {
    type: "problem",
    docs: {
      description:
        "a list of selected harnesses is read whole, or through singleHarness",
    },
    messages: {
      first:
        "This takes one harness by its place in the list, so the repository's others are dropped in silence. Go over every harness, or call singleHarness (src/single-harness.ts), which refuses when there are several.",
    },
    schema: [
      {
        type: "object",
        properties: {
          elements: { type: "array", items: { type: "string" }, minItems: 1 },
          property: { type: "string" },
          door: { type: "string" },
        },
        required: ["elements", "property"],
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    const { property, door, elements: names } = context.options[0];
    const elements = new Set(names);
    const services = context.sourceCode.parserServices;
    const isList = (node) =>
      readsProperty(node, property) || typedList(node, services, elements);
    const report = (node) => {
      if (door !== undefined && insideFunction(node, door)) return;
      context.report({ node, messageId: "first" });
    };
    return {
      "MemberExpression[computed=true]"(node) {
        if (isList(node.object)) report(node);
      },
      "CallExpression > MemberExpression.callee[computed=false]"(node) {
        if (TAKES_ONE.has(node.property.name) && isList(node.object))
          report(node);
      },
      ArrayPattern(node) {
        const value = takenApart(node);
        if (
          (value !== undefined && isList(value)) ||
          typedList(node, services, elements)
        )
          report(node);
      },
    };
  },
};
