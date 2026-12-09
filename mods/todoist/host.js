// Where the herdr-todoist binary runs: this computer first, then each connected machine by name.
// null = this computer, a string = that machine, undefined = none has it.
export async function pickHost(names, probe) {
  for (const on of [null, ...[...names].sort()]) if (await probe(on)) return on;
  return undefined;
}

// herdr and the binary report some failures as {message}; the dialog shows text.
export const text = (e) => (typeof e === "string" ? e : e?.message ?? JSON.stringify(e));
