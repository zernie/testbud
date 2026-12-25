/** An entry as a reader finds it: its file, and which one of the file. */
export const entryLabel = ({ path, id }: { path: string; id?: string }) =>
  id === undefined ? path : `${path}#${id}`;
