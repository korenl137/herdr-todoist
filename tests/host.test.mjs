import test from "node:test";
import assert from "node:assert/strict";
import { pickHost, makeLocator, text } from "../mods/todoist/host.js";

test("this computer wins when it can start the binary", async () => {
  assert.equal(await pickHost(["a"], async () => true), null);
});

test("falls back to the first machine by name that can start it", async () => {
  const asked = [];
  const on = await pickHost(["b", "a", "c"], async (on) => { asked.push(on); return on === "b" || on === "c"; });
  assert.equal(on, "b");
  assert.deepEqual(asked, [null, "a", "b"]);
});

test("undefined when nobody can start it", async () => {
  assert.equal(await pickHost(["a"], async () => false), undefined);
});

test("locate looks once, shares the answer, and looks again after reset", async () => {
  let probes = 0;
  const loc = makeLocator(() => ["a"], async (on) => { probes++; return on === "a"; });
  assert.equal(await loc.locate(), "a");
  assert.equal(await loc.locate(), "a");
  assert.equal(probes, 2); // null, then "a", once for both calls
  loc.reset();
  assert.equal(await loc.locate(), "a");
  assert.equal(probes, 4);
});

test("locate reads the machine list at look time", async () => {
  let names = [];
  const loc = makeLocator(() => names, async (on) => on === "late");
  assert.equal(await loc.locate(), undefined);
  loc.reset();
  names = ["late"];
  assert.equal(await loc.locate(), "late");
});

test("text() keeps strings and unwraps error objects", () => {
  assert.equal(text("x"), "x");
  assert.equal(text({ kind: "machine_unknown", message: "unknown machine" }), "unknown machine");
  assert.equal(text({ kind: "k" }), '{"kind":"k"}');
  assert.equal(text(undefined), "undefined");
});
