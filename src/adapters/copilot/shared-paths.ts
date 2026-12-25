/**
 * The paths of another agent that Copilot CLI documents as its own sources, in
 * one place: each is a fact about Copilot, read on 2026-12-24 from
 * docs.github.com/copilot/reference (the CLI command and plugin references).
 */
/* eslint-disable local/no-harness-names -- Copilot reads these files itself; each is a fact about Copilot. */
export const SHARED = {
  skills: ".claude/skills",
  agents: ".claude/agents",
  commands: ".claude/commands",
  rules: ".claude/rules",
  settings: ".claude/settings.json",
  localSettings: ".claude/settings.local.json",
  manifest: ".claude-plugin/plugin.json",
  marketplace: ".claude-plugin/marketplace.json",
  rootToken: "${CLAUDE_PLUGIN_ROOT}",
} as const;
