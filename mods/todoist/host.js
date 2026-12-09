// Where the herdr-todoist binary runs: this computer first, then each connected machine by name
// (makeLocator tries the machine that last worked before this order).
// null = this computer, a string = that machine, undefined = none can start it.
export async function pickHost(names, probe) {
  for (const on of [null, ...[...names].sort()]) if (await probe(on)) return on;
  return undefined;
}

// Looks once and remembers; reset() makes the next locate() look again, trying the machine that last
// worked first (sticky), then the usual order. shortcut: last lives in memory only, one run of the mod.
export function makeLocator(listNames, probe) {
  let found = null, last; // last: undefined = none yet, null = this computer
  const look = async () => {
    if (last !== undefined && (last === null || listNames().includes(last)) && await probe(last)) return last;
    const bad = last; last = undefined;
    const on = await pickHost(listNames(), (m) => m !== bad && probe(m)); // bad was just probed
    if (on !== undefined) last = on;
    return on;
  };
  return { locate: () => (found ??= look()), reset: () => { found = null; } };
}

// herdr and the binary report some failures as {message}; the dialog shows text. Never blank: a blank
// error reads as success in call() and shows nothing in the status line, so `fallback` stands in.
export const text = (e, fallback = "no message") => {
  const s = String(typeof e === "string" ? e : e?.message ?? JSON.stringify(e) ?? e);
  return s.trim() ? s : fallback;
};
