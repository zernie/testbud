/** A promise of `signal`'s abort, at once when it already fired, and how to stop listening. */
export function abortOf(signal: Readonly<AbortSignal> | undefined): {
  readonly aborted: Promise<void>;
  readonly unlisten: () => void;
} {
  if (signal === undefined)
    return { aborted: new Promise(() => undefined), unlisten: () => undefined };
  // Aborting `done` removes the listener, whether or not the signal fired.
  const done = new AbortController();
  const aborted = new Promise<void>((resolve) => {
    if (signal.aborted) resolve();
    else
      signal.addEventListener(
        "abort",
        () => {
          resolve();
        },
        { once: true, signal: done.signal },
      );
  });
  return {
    aborted,
    unlisten: () => {
      done.abort();
    },
  };
}
