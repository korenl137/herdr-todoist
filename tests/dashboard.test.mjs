import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bare, handoff, planOf, planTasks, relative, sections, stops, updateRequest } from "../mods/dashboard/logic.js";

const task = (id, o = {}) => ({ id, title: id, url: "", project: "Lab", priority: 1, due: "", deadline: "", desc: "", state: "todo", done: 0, total: 0, left: [], ...o });
const plan = (o = {}) => ({ text: "Plan", state: "unknown", since: "", done: [], left: [], tasks: [], ...o });
const data = (o = {}) => ({ title: "Lab", today: "2026-12-31", tasks: [], others: [], closed: [], plansPath: "/x/plans.json", plans: null, ...o });
const report = (...plans) => ({ report: { name: "R2", date: "2026-12-25" }, plans, problems: [] });
const shape = (s) => Object.fromEntries(s.map((x) => [x.key, x.tasks.map((t) => t.id)]));

test("the project's list puts plan tasks first, in plan order, and shows each task once", () => {
  const d = data({
    plans: report(plan({ tasks: ["b"] }), plan({ tasks: ["a"] })),
    tasks: [task("a", { due: "2027-01-01" }), task("b"), task("dated", { deadline: "2027-01-04" }), task("free"), task("wait", { state: "waiting", due: "2026-12-31" }), task("held", { state: "hold" })],
  });
  assert.deepEqual(shape(sections(d, "project")), { plan: ["b", "a"], dated: ["dated"], undated: ["free"], later: ["wait", "held"] });
  assert.deepEqual([planOf(d, "a"), planOf(d, "free")], [2, 0]);
});

test("without a plan file the project's list still shows everything", () => {
  assert.deepEqual(shape(sections(data({ tasks: [task("a")] }), "project")), { undated: ["a"] });
  assert.deepEqual(stops(data()), []);
});

test("today and 7 days reach into other projects and keep overdue tasks", () => {
  const d = data({ tasks: [task("today", { due: "2026-12-31" }), task("none")], others: [task("late", { due: "2026-12-01" }), task("day7", { due: "2027-01-07" }), task("day8", { due: "2027-01-08" })] });
  assert.deepEqual(shape(sections(d, "today")), { today: ["late", "today"] });
  assert.deepEqual(shape(sections(d, "week")), { week: ["late", "today", "day7"] });
});

test("a search looks through every open task, whatever the scope", () => {
  const d = data({ tasks: [task("1", { title: "Order part" })], others: [task("2", { title: "part list", project: "Home" }), task("3")] });
  assert.deepEqual(shape(sections(d, "today", "PART")), { found: ["1", "2"] });
  assert.deepEqual(shape(sections(d, "project", "part home")), { found: ["2"] });
  assert.deepEqual(sections(d, "project", "zzz"), []);
});

test("a plan's task that is no longer open says why", () => {
  const d = data({ plans: report(plan({ tasks: ["open", "done", "lost"] })), tasks: [task("open")], closed: ["done"] });
  assert.deepEqual(planTasks(d, d.plans.plans[0]).map((x) => x.gone), [undefined, "완료됨", "열린 태스크에 없음"]);
  assert.deepEqual(stops(d).map((s) => s.key), ["plan-0", "0-open"]);
});

test("the handoff adds each plan once with its latest record, on one line", () => {
  const d = data({ plans: report(plan({ text: "User\nguide", state: "partial", done: [{ date: "2026-12-31", text: "new\nresult" }, { date: "2026-12-30", text: "old" }], tasks: ["a", "b"] }), plan({ tasks: ["c"] })) });
  assert.equal(handoff("Todoist tasks: a | b", d, ["a", "b", "x"]), "Todoist tasks: a | b | R2 계획 1 (일부 수행): User guide, 마지막 기록 2026-12-31 new result");
  assert.equal(handoff("Todoist tasks: x", d, ["x"]), "Todoist tasks: x");
  assert.equal(handoff("T", data(), ["x"]), "T");
});

test("an update request is one line, starts after the last record and leaves the decision to the person", () => {
  const d = data({ plans: report(plan({ text: "A\nB", tasks: ["t1"], done: [{ date: "2026-12-30", text: "x" }] }), plan()) });
  const first = updateRequest(d, 1);
  assert.ok(!first.includes("\n") && first.includes("2026-12-30 이후") && first.includes("(t1)") && first.includes("확인한 것만 /x/plans.json"));
  assert.ok(updateRequest(d, 2).includes("2026-12-25 이후")); // no record yet: from the report on
});

test("dates read as a person would say them", () => {
  assert.deepEqual(["2026-12-29", "2026-12-31", "2027-01-01", "2027-01-04", "2027-01-08", ""].map((x) => relative("2026-12-31", x)), ["2일 지남", "오늘", "내일", "월요일", "8일 뒤", ""]);
});

test("a leading [type] is dropped from a title, never the whole title", () => {
  assert.equal(bare("[제작·문서] 초안"), "초안");
  assert.equal(bare("[제작]"), "[제작]");
});

test("host.js is the picker's copy (a mod folder installs on its own)", () => {
  const read = (m) => readFileSync(new URL(`../mods/${m}/host.js`, import.meta.url), "utf8");
  assert.equal(read("dashboard"), read("todoist"));
});

test("the mods read Ctrl where herdr puts it", () => {
  for (const m of ["dashboard", "todoist"]) assert.doesNotMatch(readFileSync(new URL(`../mods/${m}/main.js`, import.meta.url), "utf8"), /\be\.(ctrl|shift|alt)\b/);
});
