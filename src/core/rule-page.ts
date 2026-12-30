/** Where a rule's page is, for a report read outside this repository. Pure. */
const RULE_PAGES = "https://github.com/zernie/testbud/blob/main/docs/rules";

/** The page of the rule with this id. */
export const rulePage = (id: string): string => `${RULE_PAGES}/${id}.md`;
