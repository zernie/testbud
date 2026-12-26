import type { AuditReport, OtherSetup, SetupOrigin } from "../schema";

const originText = (o: SetupOrigin): string => {
  switch (o.kind) {
    case "listed":
      return `listed in ${o.by}`;
    case "enabled":
      return `switched on in ${o.by}`;
    case "nested":
      return "agent files of its own";
  }
};

const originsText = ({ origins }: OtherSetup): string =>
  origins.map(originText).join(", ");

/** The repository's other setups, said only when there is one. */
export function Setups({ setups }: { setups: AuditReport["setups"] }) {
  if (setups === undefined || setups.others.length === 0) return null;
  return (
    <div className="mt-4 text-[15px] text-foreground-soft">
      <p>Setups in this repository besides the project&apos;s own:</p>
      <ul className="mt-1 list-disc pl-5">
        {setups.others.map((s) => (
          <li key={s.dir}>
            <code className="break-all">{s.dir}</code>: {originsText(s)}
          </li>
        ))}
      </ul>
    </div>
  );
}
