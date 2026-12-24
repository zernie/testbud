import { useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import { cn } from "@/lib/utils";

/** Where a copy stands. Feedback is shown on the button itself: a toast at
 * the bottom of a phone screen covered the text being read. */
export type CopyState = "idle" | "copied" | "failed";

/** Copy `text` to the clipboard; `state` shows the result for 1.6s. */
export function useCopy(text: string): { state: CopyState; copy: () => void } {
  const [state, setState] = useState<CopyState>("idle");
  function copy(): void {
    const show = (next: CopyState): void => {
      setState(next);
      setTimeout(() => setState("idle"), 1600);
    };
    void navigator.clipboard?.writeText(text).then(
      () => show("copied"),
      () => show("failed"),
    );
  }
  return { state, copy };
}

/** The pill's words for each copy state. */
const PILL_LABEL: Record<CopyState, string> = {
  idle: "Copy",
  copied: "Copied",
  failed: "Select to copy",
};

/** Small "Copy" pill used in terminal chrome and command boxes. */
export function CopyPill({
  text,
  className,
}: {
  text: string;
  className?: string;
}) {
  const { state, copy } = useCopy(text);
  const Icon = state === "copied" ? Check : Copy;
  return (
    <button
      type="button"
      onClick={copy}
      aria-label="Copy"
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border border-[#3f3f46] px-2 py-0.5 font-sans text-xs text-[#a1a1aa] transition-colors hover:text-[#e4e4e7]",
        className,
      )}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden />
      <span aria-live="polite">{PILL_LABEL[state]}</span>
    </button>
  );
}

/** Dark terminal card: chrome dots, a title and, given `copyText`, a Copy
 * button over `children`. Output-only windows pass no `copyText`: copying a
 * tool's printed output is never what a reader wants. */
export function Term({
  title = "~/your-repo",
  copyText,
  children,
  className,
}: {
  title?: string;
  copyText?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("term", className)}>
      <div className="-mt-3.5 mb-5 flex items-center gap-[7px] border-b border-[#27272a] pb-3.5">
        <i className="h-[11px] w-[11px] shrink-0 rounded-full bg-[#3f3f46]" />
        <i className="h-[11px] w-[11px] shrink-0 rounded-full bg-[#3f3f46]" />
        <i className="h-[11px] w-[11px] shrink-0 rounded-full bg-[#3f3f46]" />
        <span className="ml-2.5 min-w-0 truncate text-xs text-[#a1a1aa]">
          {title}
        </span>
        {copyText === undefined ? null : (
          <CopyPill
            text={copyText}
            className="ml-auto shrink-0 whitespace-nowrap"
          />
        )}
      </div>
      {children}
    </div>
  );
}

/**
 * One line of a `Term`'s output: a `<pre>` holding `children` (the line, tinted) and a newline. An
 * empty line is the newline alone, as the string child itself: an HTML parser drops the first
 * newline of a `<pre>`, and React's server renderer writes a spare one only for such a child.
 */
export function TermLine({
  line,
  className,
  children,
}: {
  line: string;
  className?: string;
  children: ReactNode;
}) {
  if (line === "") return <pre className={className}>{"\n"}</pre>;
  return (
    <pre className={className}>
      {children}
      {"\n"}
    </pre>
  );
}
