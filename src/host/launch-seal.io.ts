/**
 * How the host knows a confined command started: a seal the launch script
 * breaks right before it starts the command (`src/core/srt-launch.ts`).
 *
 * The host writes a random text to a file the sandbox may write and keeps that
 * file OPEN. The launch script empties it. After the run the host reads it
 * back through its own handle, so the path no longer matters: a command can
 * delete the file or put another in its place (busybox `rm -rf /` does the
 * first, #1085) and the answer stays.
 *
 * Every write the sandbox makes can only say "launched", which is true of
 * anything that writes from inside it. "Not launched" needs the random text,
 * which is gone before the command starts and is in no argument, variable or
 * other file, so a command that ran cannot claim it did not.
 */
import { randomUUID } from "node:crypto";
import { closeSync, openSync, readSync, writeSync } from "node:fs";

/** One run's seal: unbroken until the launch script empties the file. */
export interface LaunchSeal {
  readonly broken: () => boolean;
  readonly close: () => void;
}

/** Write a fresh seal to `file`, which must not exist: a seal is never reused. */
export function sealLaunch(file: string): LaunchSeal {
  const text = Buffer.from(randomUUID());
  const fd = openSync(file, "wx+");
  writeSync(fd, text);
  return {
    broken: () => {
      const now = Buffer.alloc(text.length);
      // Position 0 and the seal's own length: a file grown by the command costs nothing.
      const read = readSync(fd, now, 0, text.length, 0);
      return read !== text.length || !now.equals(text);
    },
    close: () => {
      closeSync(fd);
    },
  };
}
