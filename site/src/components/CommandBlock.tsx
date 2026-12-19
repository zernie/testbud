import { Check, Copy } from "lucide-react";
import { useCopy } from "@/components/Term";
import { cn } from "@/lib/utils";

/** What the block holds: a shell command, or a sentence to paste to an agent. */
type BlockKind = "shell" | "prompt";

const KIND_STYLE: Record<BlockKind, { font: string; label: string }> = {
  shell: { font: "font-mono", label: "Copy command" },
  prompt: { font: "font-sans", label: "Copy prompt" },
};

/**
 * Text with a copy button. A `shell` block (the default) is the page's one
 * command with a `$` prompt: the hero and the closing Start section show the
 * same `npx testbud audit` in it, so a reader meets the same object in both
 * places. A `prompt` block is a sentence to paste to an agent, with no `$`.
 */
export function CommandBlock({
  command,
  kind = "shell",
  className,
}: {
  command: string;
  kind?: BlockKind;
  className?: string;
}) {
  const { state, copy } = useCopy(command);
  const style = KIND_STYLE[kind];
  return (
    <div
      className={cn(
        "inline-flex max-w-full items-center gap-3 rounded-lg border border-zinc-300 bg-white px-4 py-2.5 text-[15px]",
        style.font,
        className,
      )}
    >
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {kind === "shell" ? (
          <span className="select-none text-muted-foreground">$ </span>
        ) : null}
        {command}
      </span>
      <button
        type="button"
        onClick={copy}
        aria-label={`${style.label}: ${command}`}
        className="inline-flex shrink-0 items-center gap-1.5 font-sans text-xs text-muted-foreground transition-colors hover:text-foreground"
      >
        {state === "copied" ? (
          <Check className="h-3.5 w-3.5" aria-hidden />
        ) : (
          <Copy className="h-3.5 w-3.5" aria-hidden />
        )}
        <span aria-live="polite">
          {state === "copied"
            ? "Copied"
            : state === "failed"
              ? "Select to copy"
              : null}
        </span>
      </button>
    </div>
  );
}
