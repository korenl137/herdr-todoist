// Where the herdr-todoist binary runs: this computer first, then each connected machine by name.
// null = this computer, a string = that machine, undefined = none can start it.
export async function pickHost(names, probe) {
  for (const on of [null, ...[...names].sort()]) if (await probe(on)) return on;
  return undefined;
}

// Looks once and remembers; reset() makes the next locate() look again.
export function makeLocator(listNames, probe) {
  let found = null;
  return { locate: () => (found ??= pickHost(listNames(), probe)), reset: () => { found = null; } };
}

// herdr and the binary report some failures as {message}; the dialog shows text.
export const text = (e) => (typeof e === "string" ? e : e?.message ?? JSON.stringify(e) ?? String(e));
