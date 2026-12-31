import { ArrowLeft } from "lucide-react";
import { Footer } from "@/components/Footer";
import { Button } from "@/components/ui/button";
import { FixCard } from "./FixCard";
import { FIXES, pullUrl, shortDate, STATUS_READ_AT, type Fix } from "./fixes";

/** The `/fixed` page: every agent-setup fix sent to another project, then those a report led to. */

const SETUP_CHECK = "https://zernie.com/setup/";

function Group({ title, fixes }: { title: string; fixes: readonly Fix[] }) {
  return fixes.length === 0 ? null : (
    <section className="mt-12">
      <h2 className="mb-5 text-2xl font-bold tracking-tight">
        {title}{" "}
        <span className="font-normal text-muted-foreground">
          {fixes.length}
        </span>
      </h2>
      <ul className="grid gap-5 min-[760px]:grid-cols-2">
        {fixes.map((f) => (
          <FixCard key={pullUrl(f)} fix={f} showCheck />
        ))}
      </ul>
    </section>
  );
}

export function FixedPage() {
  return (
    <>
      <main className="mx-auto w-full max-w-[1060px] px-6 py-16">
        <a
          href="../"
          className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" /> testbud
        </a>
        <h1 className="mt-8 text-3xl font-bold tracking-tight sm:text-4xl">
          Agent setup fixes in open source
        </h1>
        <p className="mt-4 text-sm text-muted-foreground">
          By zernie. Status read from GitHub on {shortDate(STATUS_READ_AT)}.
        </p>
        <Button href={SETUP_CHECK} variant="outline" className="mt-6">
          Get your setup checked
        </Button>
        <Group title="Merged" fixes={FIXES.merged} />
        <Group
          title="Reported by zernie, fixed by the project"
          fixes={FIXES.reported}
        />
        <Group title="Open" fixes={FIXES.open} />
        <Group title="Closed" fixes={FIXES.closed} />
        <section className="mt-14 flex flex-col items-start gap-6 rounded-2xl bg-muted p-7 sm:flex-row sm:items-center sm:justify-between sm:p-9">
          <h2 className="text-2xl font-bold tracking-tight text-balance">
            Want the same for your team&apos;s setup?
          </h2>
          <Button href={SETUP_CHECK} size="lg" className="shrink-0">
            Get your setup checked
          </Button>
        </section>
      </main>
      <Footer base="../" />
    </>
  );
}
