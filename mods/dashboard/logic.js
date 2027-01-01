// What the dashboard shows and pastes, worked out from `herdr-todoist dashboard`; main.js only draws it.
// Dates are YYYY-MM-DD strings, so they compare as text.

const dayNo = (s) => Math.round(Date.parse(s) / 864e5);
export const days = (from, to) => dayNo(to) - dayNo(from);
export const when = (t) => [t.due, t.deadline].filter(Boolean).sort()[0] ?? "";
export const short = (s) => (s ? `${+s.slice(5, 7)}/${+s.slice(8, 10)}` : "");
export const bare = (title) => title.replace(/^\[[^\]]*\]\s*/, "") || title; // drops a leading "[type]"
const line = (s) => String(s ?? "").split(/\s+/).filter(Boolean).join(" "); // a newline in pasted text would act as Enter

const latest = (p) => p.done.reduce((a, b) => (a && a.date > b.date ? a : b), undefined); // of one day, the last written

export const PLAN_STATE = { done: "수행", partial: "일부 수행", missed: "미수행", unknown: "기록 없음", hold: "보류" };

// How far away a date is, in the words a person would use.
export function relative(today, date) {
  if (!date) return "";
  const n = days(today, date);
  if (n < 0) return `${-n}일 지남`;
  if (n < 2) return ["오늘", "내일"][n];
  return n < 7 ? "일월화수목금토"[new Date(dayNo(date) * 864e5).getUTCDay()] + "요일" : `${n}일 뒤`;
}

export const allTasks = (d) => [...d.tasks, ...d.others];
const plans = (d) => d.plans?.plans ?? [];

// A plan's tasks: the open one, or only its id and why it is not open.
export function planTasks(d, plan) {
  return plan.tasks.map((id) => {
    const task = allTasks(d).find((t) => t.id === id);
    return task ? { id, task } : { id, gone: d.closed.includes(id) ? "완료됨" : "열린 태스크에 없음" };
  });
}

// What the cursor stops at on the plan screen: each plan, then its open tasks.
export const stops = (d) => plans(d).flatMap((p, i) => [{ key: `plan-${i}`, plan: i }, ...planTasks(d, p).filter((x) => x.task).map((x) => ({ key: `${i}-${x.id}`, plan: i, task: x.task }))]);

// The number (from 1) of the plan a task belongs to, 0 for none.
export const planOf = (d, id) => plans(d).findIndex((p) => p.tasks.includes(id)) + 1;

export const SCOPES = [["project", null], ["today", "오늘"], ["week", "7일"], ["all", "전체"]]; // the first takes the dashboard's title

const byDate = (a, b) => (when(a) || "9").localeCompare(when(b) || "9") || b.priority - a.priority; // Todoist: 4 is P1
const matches = (t, q) => {
  const hay = [t.title, t.project, t.id, t.desc].join(" ").toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
};

// The pick list as sections, each task once. A search looks through every open task whatever the scope.
export function sections(d, scope, query = "") {
  const some = (list) => list.filter((s) => s.tasks.length);
  if (query.trim()) return some([{ key: "found", label: "찾은 태스크", tasks: allTasks(d).filter((t) => matches(t, query)).sort(byDate) }]);
  if (scope === "today" || scope === "week") {
    const last = scope === "today" ? 0 : 7;
    return some([{ key: scope, label: scope === "today" ? "오늘까지" : "7일 안", tasks: allTasks(d).filter((t) => when(t) && days(d.today, when(t)) <= last).sort(byDate) }]);
  }
  if (scope === "all") {
    const names = [...new Set(allTasks(d).map((t) => t.project))];
    return names.map((n) => ({ key: `project-${n}`, label: n || "프로젝트 없음", tasks: allTasks(d).filter((t) => t.project === n).sort(byDate) }));
  }
  const rest = d.tasks.filter((t) => !planOf(d, t.id));
  const later = (t) => t.state === "hold" || t.state === "waiting";
  return some([
    { key: "plan", label: `${d.plans?.report.name ?? ""} 계획과 이어진 것`, tasks: d.tasks.filter((t) => planOf(d, t.id)).sort((a, b) => planOf(d, a.id) - planOf(d, b.id) || byDate(a, b)) },
    { key: "dated", label: "날짜가 있는 일", tasks: rest.filter((t) => !later(t) && when(t)).sort(byDate) },
    { key: "undated", label: "날짜가 없는 일", tasks: rest.filter((t) => !later(t) && !when(t)).sort(byDate) },
    { key: "later", label: "대기와 보류", tasks: rest.filter(later).sort(byDate) },
  ]);
}

// The cart's own line, then each plan the picked tasks come from with its latest record, so the agent knows why.
export function handoff(cartText, d, ids) {
  const used = [...new Set(ids.map((id) => planOf(d, id)).filter(Boolean))].sort((a, b) => a - b);
  return [cartText, ...used.map((n) => {
    const p = plans(d)[n - 1], last = latest(p);
    return `${d.plans.report.name} 계획 ${n} (${PLAN_STATE[p.state]}): ${line(p.text)}${last ? `, 마지막 기록 ${last.date} ${line(last.text)}` : ""}`;
  })].join(" | ");
}

// The request that asks an agent to bring one plan's record up to date. The person decides what is written.
export function updateRequest(d, n) {
  const p = plans(d)[n - 1], last = latest(p);
  return line(`${d.plans.report.name} 계획 ${n} "${p.text}"의 수행 기록을 갱신하려고 해. ${last?.date ?? d.plans.report.date} 이후의 근거를 실험 기록, 연구 로그, 이어진 태스크${p.tasks.length ? `(${p.tasks.join(", ")})` : ""}에서 찾아 바뀔 내용(state, done, left)을 출처와 함께 먼저 보여 줘. 근거가 없으면 없다고 적어 줘. 내가 확인한 것만 ${d.plansPath} 에 적어 줘.`);
}
