import test from "node:test";
import assert from "node:assert/strict";
import { pickHost, text } from "../mods/todoist/host.js";

test("this computer wins when it has the binary", async () => {
  assert.equal(await pickHost(["a"], async () => true), null);
});

test("falls back to the first machine by name that has it", async () => {
  const asked = [];
  const on = await pickHost(["b", "a", "c"], async (on) => { asked.push(on); return on === "b" || on === "c"; });
  assert.equal(on, "b");
  assert.deepEqual(asked, [null, "a", "b"]);
});

test("undefined when nobody has it", async () => {
  assert.equal(await pickHost(["a"], async () => false), undefined);
});

test("text() keeps strings and unwraps error objects", () => {
  assert.equal(text("x"), "x");
  assert.equal(text({ kind: "machine_unknown", message: "unknown machine" }), "unknown machine");
  assert.equal(text({ kind: "k" }), '{"kind":"k"}');
});
