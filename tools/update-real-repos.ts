/**
 * Bring `test/real-repos/` up to date with what the audit says today: it
 * downloads and audits every repository of the list, pins what each audit read,
 * adds each new charge as a question and removes the answers whose charge is
 * gone. It never answers one: that is read and written by hand.
 *
 *   npm run real-repos:update
 *
 * What a repository that did not download has in the files stays as it is, and
 * the run ends with exit code 1. `src/testing/real-repos-*.test-support.ts`
 * does the work.
 */
import {
  readAnswers,
  updated,
  writeAnswers,
} from "../src/testing/real-repos-answers.test-support.ts";
import {
  auditStored,
  auditWhole,
  type PlaceAudit,
} from "../src/testing/real-repos-audit.test-support.ts";
import {
  cacheDir,
  downloadAll,
} from "../src/testing/real-repos-download.test-support.ts";
import {
  readRealRepos,
  realRepo,
  withReads,
  writeRealRepos,
} from "../src/testing/real-repos-list.test-support.ts";

const list = readRealRepos();
const audits: PlaceAudit[] = [];

for (const repo of list.repos)
  for (const stored of repo.stored ?? [])
    audits.push(...(await auditStored(repo, stored)));

for (const d of await downloadAll(list.repos, { into: cacheDir() }))
  if (d.kind === "here")
    audits.push(...(await auditWhole(realRepo(list, d.repo), d.dir)));
  else {
    console.error(`not run: ${d.repo}: ${d.why}`);
    process.exitCode = 1;
  }

const reads = audits.map((a) => a.read);
const charges = audits.flatMap((a) => a.charges);
const answers = updated(readAnswers(), { places: reads, charges });
writeRealRepos(withReads(list, reads));
writeAnswers(answers);
console.log(
  `${String(reads.length)} folders audited, ${String(charges.length)} charges, ${String(answers.undecided)} undecided`,
);
