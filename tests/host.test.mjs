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
  assert.equal(probes, 3); // sticky: after reset only "a" is asked again
});

test("after reset the machine that last worked is tried first", async () => {
  const asked = [];
  const up = new Set(["a", "b"]);
  const loc = makeLocator(() => ["a", "b"], async (on) => { asked.push(on); return up.has(on); });
  assert.equal(await loc.locate(), "a");
  up.delete("a"); up.add("b");
  loc.reset();
  assert.equal(await loc.locate(), "b"); // a fails, falls back to order
  asked.length = 0;
  up.add("a");
  loc.reset();
  assert.equal(await loc.locate(), "b"); // b is sticky although a is first by name
  assert.deepEqual(asked, ["b"]);
});

test("a failed sticky machine is not probed twice and the order restarts at this computer", async () => {
  const asked = [];
  let up = ["b"];
  const loc = makeLocator(() => ["a", "b"], async (on) => { asked.push(on); return up.includes(on); });
  assert.equal(await loc.locate(), "b");
  up = [null];
  asked.length = 0;
  loc.reset();
  assert.equal(await loc.locate(), null);
  assert.deepEqual(asked, ["b", null]);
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

test("text() copes with a non-string message", () => {
  assert.equal(text({ message: 0 }), "0");
  assert.equal(text({ message: null }), '{"message":null}');
});

test("a sticky machine that left the list is not probed", async () => {
  const asked = [];
  let names = ["b"];
  const loc = makeLocator(() => names, async (on) => { asked.push(on); return on === "b" || on === "c"; });
  assert.equal(await loc.locate(), "b");
  names = ["c"]; asked.length = 0; loc.reset();
  assert.equal(await loc.locate(), "c");
  assert.deepEqual(asked, [null, "c"]);
});

test("text() never returns a blank string", () => {
  assert.equal(text(""), "no message");
  assert.equal(text({ message: "  " }), "no message");
  assert.equal(text({ message: "" }, "x failed: no message"), "x failed: no message");
});
