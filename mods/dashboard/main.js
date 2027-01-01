// The plans of the latest report beside what was done since, and the tasks to hand to an agent.
// First screen: the plans. Tab: the pick list. Both fill the picker's cart (mods/todoist); Enter pastes it, with the
// plans the tasks come from, into the terminal that was focused (it does not submit).
// Data and cart live in the `herdr-todoist` binary; this file draws and calls it, and never writes to Todoist or the plan file.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Scrollbar, ScrollHandle, v_virtual_list, VirtualListScrollHandle } from "gpui-base";
import { exec, focused, props, closeOverlay, run, theme, machines, checking } from "herdr";
import { makeLocator, text } from "./host.js";
import { PLAN_STATE, SCOPES, allTasks, bare, days, handoff, planOf, planTasks, relative, sections, short, stops, updateRequest, when } from "./logic.js";

const BIN = "herdr-todoist";
const W = 1180, H = 760, ROW = 32, TASKS_W = 440, SIDE_W = 370;

// The same machine choice as the picker.
const probe = (on) => exec(BIN, ["cart"], { on, timeout: 8000 }).then(() => true, () => false);
const where = makeLocator(() => machines().filter((m) => m.name && m.layout === "ready").map((m) => m.name), probe);

const locate = () => where.locate().catch(() => undefined); // undefined: call() reports it and looks again next time

// `pin` ({ on }) keeps a multi-call sequence on one machine, so it cannot be split across two carts.
async function call(args, pin) {
  const on = pin ? pin.on : await locate();
  if (on === undefined) { where.reset(); return { error: `${BIN} not found here or on a connected machine. Install: cargo install --path <this repository>` }; }
  try {
    const r = await exec(BIN, args, { on });
    try {
      const j = JSON.parse(r.stdout);
      return j == null ? { error: "no output" } : j.error != null ? { error: text(j.error) } : j;
    } catch { return { error: (r.stderr || r.stdout || "").trim() || `${BIN} ${args[0]}: no output` }; }
  } catch (e) { where.reset(); return { error: `cannot run ${BIN} ${args[0]}: ${text(e)}` }; }
}

let last = null; // the newest answer, for the next time the dialog opens

export default class Dashboard extends View {
  init(_props, cx) {
    this.data = null;
    this.cart = [];
    this.msg = "";
    this.screen = "plans";                             // plans | pick
    this.at = "plan-0";                                // key of the stop on the plan screen
    this.picked = null;                                // task id on the pick screen
    this.scope = "project";
    this.query = "";
    this.typing = false;
    this.planScroll = ScrollHandle.new();
    this.scroll = VirtualListScrollHandle.new();
    this.input = InputState.new({ value: "" });
    this.input.on("change", (_e, cx) => { this.query = this.input.value(); this.first(); cx.notify(); });
    this.input.on("submit", (_e, cx) => { this.handle.focus(); cx.notify(); });
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    this.handle = cx.focus_handle();
    this.handle.focus();
    cx.timer.after(300, () => { if (!this.typing) this.handle.focus(); });
    if (checking()) return;
    if (last) this.show(last);
    this.reload(cx);
  }

  // Draws the last answer at once (this run's, else the binary's cache) and replaces it when Todoist answers.
  // Only the cart blocks keys: picking works while the new answer is on its way.
  reload(cx) {
    if (this.loading || this.busy) return;
    this.loading = this.busy = true;
    this.msg = "";
    let fresh = false;
    cx.spawn(async (cx) => {
      const cart = await call(["cart"]);
      this.busy = false;
      if (cart.error) this.msg = cart.error; else this.cart = cart;
      cx.notify();
    });
    if (!this.data) cx.spawn(async (cx) => {
      const d = await call(["dashboard", "--cached"]);
      if (!d.error && !fresh) { this.show(d); cx.notify(); } // no cache yet: the answer below is all there is
    });
    cx.spawn(async (cx) => {
      const d = await call(["dashboard"]);
      this.loading = false;
      if (d.error) this.msg = d.error; // a cached answer may still come and is better than none
      else { fresh = true; this.show(last = d); }
      cx.notify();
    });
  }

  show(d) {
    this.data = d;
    if (!d.plans && this.screen === "plans") this.screen = "pick";
    if (!stops(d).some((s) => s.key === this.at)) this.at = `plan-${Math.min(this.at.match(/\d+/)[0], Math.max((d.plans?.plans.length ?? 0) - 1, 0))}`; // a task that is gone leaves the cursor on its plan
    if (!allTasks(d).some((t) => t.id === this.picked)) this.first();
  }

  rows() { return this.data ? sections(this.data, this.scope, this.query).flatMap((s) => [{ head: s }, ...s.tasks.map((task) => ({ task }))]) : []; }
  first() { this.pick(this.rows().find((r) => r.task)?.task.id ?? null); }
  stop() { return this.data ? stops(this.data).find((s) => s.key === this.at) : undefined; }

  pick(id) {
    this.picked = id;
    try { this.scroll.scroll_to_item(Math.max(this.rows().findIndex((r) => r.task?.id === id), 0)); } catch { /* list not on screen yet */ }
  }

  move(d) {
    if (this.screen === "plans") {
      const s = stops(this.data);
      if (!s.length) return;
      const next = s[Math.min(Math.max(s.findIndex((x) => x.key === this.at) + d, 0), s.length - 1)];
      this.at = next.key;
      try { this.planScroll.scroll_to_item(next.plan); } catch { /* not on screen yet */ }
    } else {
      const ids = this.rows().filter((r) => r.task).map((r) => r.task.id);
      if (ids.length) this.pick(ids[Math.min(Math.max(ids.indexOf(this.picked) + d, 0), ids.length - 1)]);
    }
  }

  // The tasks the cursor stands for: a plan means its open tasks.
  current() {
    if (!this.data) return [];
    if (this.screen === "pick") return allTasks(this.data).filter((t) => t.id === this.picked);
    const s = this.stop();
    return !s ? [] : s.task ? [s.task] : planTasks(this.data, this.data.plans.plans[s.plan]).filter((x) => x.task).map((x) => x.task);
  }
  inCart(id) { return this.cart.some((c) => c.id === id); }

  // Adds the tasks, or removes them when all are in already.
  toggle(cx, tasks) {
    if (this.busy || !tasks.length) return;
    this.busy = true; cx.notify();
    cx.spawn(async (cx) => {
      const pin = { on: await locate() };
      let cart = await call(["cart"], pin); // `toggle` removes what is in, so ask rather than trust the drawn cart
      let r;
      if (!cart.error) {
        this.cart = cart;
        const all = tasks.every((t) => this.inCart(t.id));
        r = await this.put(tasks.filter((t) => all || !this.inCart(t.id)), pin);
        cart = await call(["cart"], pin);
      }
      this.busy = false;
      this.msg = r?.error ?? cart.error ?? "";
      if (!cart.error) this.cart = cart;
      cx.notify();
    });
  }
  async put(tasks, pin) {
    for (const t of tasks) {
      const { id, title, url, project, due, priority } = t;
      const r = await call(["toggle", JSON.stringify({ id, title, url, project, due, priority })], pin);
      if (r.error) return r;
    }
  }

  // Pastes the cart (or, when it is empty, what the cursor stands for) and records it as sent, as the picker does.
  send(cx) {
    const tasks = this.current();
    if (this.busy) return;
    if (!this.cart.length && !tasks.length) { this.msg = "전달할 태스크가 없습니다"; return cx.notify(); }
    const target = focused()?.agent ?? focused()?.terminal ?? "clipboard";
    this.busy = true; cx.notify();
    cx.spawn(async (cx) => {
      const pin = { on: await locate() };
      const fail = (e) => { this.busy = false; this.msg = e; cx.notify(); };
      const now = await call(["cart"], pin); // a failed try may have added some already
      if (now.error) return fail(now.error);
      this.cart = now;
      const added = now.length ? undefined : await this.put(tasks, pin);
      if (added?.error) return fail(added.error);
      const [cart, line] = [await call(["cart"], pin), await call(["text"], pin)];
      if (cart.error || line.error) return fail(cart.error ?? line.error);
      this.cart = cart;
      try { cx.write_to_clipboard(handoff(line.text, this.data, cart.map((c) => c.id))); } catch (e) { return fail(text(e)); }
      const sent = await call(["archive", target], pin);
      if (sent.error) return fail(sent.error);
      this.busy = false;
      closeOverlay(props().overlay);
      run("terminal.paste");
    });
  }

  askUpdate(cx) {
    const s = this.stop();
    if (!s || this.busy) return;
    try { cx.write_to_clipboard(updateRequest(this.data, s.plan + 1)); } catch (e) { this.msg = text(e); return cx.notify(); }
    closeOverlay(props().overlay);
    run("terminal.paste");
  }

  key(e, cx) {
    const k = e.key;
    const done = () => { cx.stop_propagation(); cx.notify(); };
    if (this.typing) {                                 // the search box owns letters; Esc clears it, Down or Enter leave it
      if (k === "escape") { this.input.set_value(""); this.query = ""; this.first(); this.handle.focus(); }
      else if (k === "down" || k === "enter") this.handle.focus();
      else return;
      return done();
    }
    if (k === "escape") {
      if (!this.query) return closeOverlay(props().overlay);
      this.input.set_value(""); this.query = ""; this.first();
    }
    else if (k === "r" && e.modifiers.control) this.reload(cx);
    else if (!this.data) return;
    else if (k === "tab") { if (this.data.plans) this.screen = this.screen === "plans" ? "pick" : "plans"; }
    else if (k === "down" || k === "j") this.move(1);
    else if (k === "up" || k === "k") this.move(-1);
    else if (k === "space" || k === " ") this.toggle(cx, this.current());
    else if (k === "enter") this.send(cx);
    else if (this.screen === "plans" && k === "u") this.askUpdate(cx);
    else if (this.screen === "pick" && k === "/") this.input.focus();
    else if (this.screen === "pick" && SCOPES[Number(k) - 1]) { this.scope = SCOPES[Number(k) - 1][0]; this.first(); }
    else return;
    done();
  }

  // ---- drawing

  stateColor(t, s) { return { done: t.ansi10, partial: t.ansi12, missed: t.blocked, unknown: t.ansi11 }[s] ?? t.muted; }
  dot(color) { return div().w(8).h(8).flex_none().rounded(4).bg(color); }
  small(t, s) { return div().text_size(12).text_color(t.muted).child(s); }
  box(t, on) {
    return h_flex().w(16).h(16).flex_none().items_center().justify_center().rounded(4).border_1().border_color(on ? t.ansi11 : t.dim).bg(on ? t.ansi11 : t.popover)
      .text_size(11).font_semibold().text_color(t.background).child(on ? "✓" : "");
  }
  // Priority as three bars; P1 is a filled mark.
  level(t, x) {
    if (x.priority === 4) return h_flex().w(14).h(14).flex_none().items_center().justify_center().rounded(4).bg(t.blocked).text_size(11).font_semibold().text_color(t.background).child("!");
    return h_flex().w(14).h(14).flex_none().items_end().gap(2).children([1, 2, 3].map((i) => div().w(3).h(3 + i * 3).rounded(1).bg(i <= x.priority ? t.muted : t.border)));
  }
  progress(x) { return x.total ? `${x.done}/${x.total}` : this.data.states.find((s) => s.key === x.state)?.name ?? ""; }

  planCard(t, p, i) {
    const s = this.stop();
    const here = s?.plan === i;
    const color = this.stateColor(t, p.state);
    const entry = (label, body, tint) => h_flex().items_start().gap(12)
      .child(div().w(44).flex_none().text_color(tint ?? t.muted).child(label)).child(div().flex_1().min_w(0).text_color(tint ?? t.foreground).child(body));
    const records = p.done.map((r) => entry(short(r.date), r.text));
    if (!p.done.length) records.push(entry("", p.state === "hold" ? "보류한 계획" : `${short(this.data.plans.report.date)} 이후 찾은 기록이 없음`, t.muted));
    if (p.left.length) records.push(entry("남음", p.left.join(", "), t.ansi11));
    const tasks = planTasks(this.data, p).map((x) => {
      const row = h_flex().id(`plan-task-${i}-${x.id}`).h(34).px(11).gap(10).items_center().rounded(8).border_1();
      if (!x.task) return row.border_color(t.border).text_color(t.muted).child(div().flex_1().min_w(0).truncate().child(x.id)).child(this.small(t, x.gone));
      const on = this.at === `${i}-${x.id}`;
      return row.border_color(on ? t.accent : t.border).bg(on ? t.selected : t.popover)
        .on_click((_e, cx) => { cx.stop_propagation(); this.at = `${i}-${x.id}`; this.toggle(cx, [x.task]); cx.notify(); }) // the card below would move the cursor back
        .child(this.box(t, this.inCart(x.id))).child(div().flex_1().min_w(0).truncate().child(bare(x.task.title))).child(this.small(t, this.progress(x.task)));
    });
    const since = p.since && p.since !== this.data.plans.report.name ? ` · ${p.since}부터 이어짐` : "";
    return h_flex().id(`plan-card-${i}`).flex_none().items_start().gap(14).p(14).rounded(12).bg(here ? t.raised : t.popover)
      .on_click((_e, cx) => { this.at = `plan-${i}`; cx.notify(); })
      .child(h_flex().w(28).h(28).flex_none().items_center().justify_center().rounded(8).font_semibold()
        .bg(this.at === `plan-${i}` ? t.ansi11 : t.border).text_color(this.at === `plan-${i}` ? t.background : t.foreground).child(String(i + 1)))
      .child(v_flex().flex_1().min_w(0).gap(8)
        .child(h_flex().items_start().gap(16)
          .child(div().flex_1().min_w(0).text_size(16).font_semibold().child(p.text))
          .child(h_flex().flex_none().gap(7).items_center().pt(2).font_semibold().text_color(color).child(this.dot(color)).child(PLAN_STATE[p.state] + since)))
        .child(h_flex().items_start().gap(24)
          .child(v_flex().flex_1().min_w(0).gap(3).children(records))
          .child(v_flex().w(TASKS_W).flex_none().gap(6).children(tasks))));
  }

  plansScreen(t) {
    const { report, plans, problems } = this.data.plans;
    const counts = Object.keys(PLAN_STATE).map((k) => [k, plans.filter((p) => p.state === k).length]).filter(([, n]) => n);
    const head = h_flex().flex_none().items_center().justify_between().px(14)
      .child(v_flex().child(div().text_size(20).font_semibold().child(`${report.name}에서 세운 계획`))
        .child(this.small(t, `${short(report.date)} 보고 · ${days(report.date, this.data.today)}일 지남`)))
      .child(h_flex().gap(18).children(counts.map(([k, n]) => h_flex().gap(7).items_center().child(this.dot(this.stateColor(t, k))).child(`${PLAN_STATE[k]} ${n}`))));
    const open = v_flex().flex_none().gap(3).px(14).pt(8).child(this.small(t, `${report.name}의 열린 문제`))
      .children(problems.map((p) => h_flex().items_start().gap(10).child(div().flex_none().text_color(t.muted).child("·")).child(div().child(p.text)).child(this.small(t, p.note))));
    return v_flex().flex_1().min_h(0).gap(10).child(head)
      .child(v_flex().id("dash-plans").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.planScroll).gap(4)
        .children(plans.map((p, i) => this.planCard(t, p, i))).when(problems.length > 0, (el) => el.child(open)));
  }

  pickScreen(t) {
    const d = this.data, rows = this.rows();
    const scopes = h_flex().flex_none().gap(4).children(SCOPES.map(([key, label], i) => {
      const on = this.scope === key && !this.query;
      return div().id(`scope-${key}`).px(11).py(4).rounded(7).bg(on ? t.selected : t.popover).text_color(on ? t.foreground : t.muted)
        .on_click((_e, cx) => { this.scope = key; this.input.set_value(""); this.query = ""; this.first(); cx.notify(); }).child(`${i + 1} ${label ?? d.title}`);
    }));
    const search = h_flex().h(40).flex_none().items_center().gap(12).px(14).rounded(10).border_1().border_color(this.typing ? t.accent : t.border).bg(t.background)
      .child(div().flex_none().text_color(t.muted).child("/")).child(Input.new(this.input).flex_1().h_full().text_size(14).text_color(t.foreground)).child(scopes);
    const list = div().flex_1().min_w(0).h_full().min_h(0).relative()
      .child(v_virtual_list("dash-list", rows.length, ROW, (i) => rows[i].task?.id ?? `head-${rows[i].head.key}`, (range) => {
        const out = [];
        for (let i = range.start; i < range.end; i++) {
          const { head, task: x } = rows[i];
          if (head) { out.push(h_flex().h(ROW).items_end().gap(7).px(10).pb(5).text_size(12).text_color(t.muted).child(head.label).child(String(head.tasks.length))); continue; }
          const n = planOf(d, x.id), date = when(x);
          out.push(h_flex().h(ROW).w_full().px(10).gap(11).items_center().rounded(8).bg(x.id === this.picked ? t.selected : t.popover)
            .child(this.box(t, this.inCart(x.id))).child(this.level(t, x))
            .child(div().flex_1().min_w(0).truncate().child(bare(x.title)))
            .child(this.small(t, n ? `계획 ${n}` : ""))
            .child(h_flex().w(64).flex_none().pr(8).justify_end().text_size(12).text_color(date && days(d.today, date) <= 2 ? t.ansi11 : t.muted).child(relative(d.today, date))));
        }
        return out;
      }).track_scroll(this.scroll).on_item_click((key, cx) => {
        const x = allTasks(d).find((y) => y.id === key);
        if (x) { this.picked = key; this.toggle(cx, [x]); cx.notify(); }
      }).size_full())
      .child(Scrollbar.vertical("dash-list").absolute().inset_0());
    return v_flex().flex_1().min_h(0).gap(8).child(search).child(h_flex().flex_1().min_h(0).items_start().gap(16).child(list).child(this.side(t)));
  }

  side(t) {
    const d = this.data, x = allTasks(d).find((y) => y.id === this.picked);
    const box = v_flex().id("dash-side").w(SIDE_W).flex_none().h_full().min_h(0).overflow_y_scrollbar().gap(8).p(16).rounded(12).bg(t.raised);
    if (!x) return box.child(this.small(t, "태스크가 없습니다"));
    const n = planOf(d, x.id), plan = n && d.plans.plans[n - 1];
    const field = (k, v) => h_flex().gap(12).child(div().w(70).flex_none().text_color(t.muted).child(k)).child(div().flex_1().min_w(0).child(v));
    return box.child(div().text_size(16).font_semibold().child(x.title))
      .child(field("상태", [d.states.find((s) => s.key === x.state)?.name, x.total ? `${x.done}/${x.total}` : ""].filter(Boolean).join(" · ")))
      .when(!!when(x), (el) => el.child(field("날짜", [x.due && `예정 ${short(x.due)}`, x.deadline && `마감 ${short(x.deadline)}`].filter(Boolean).join(" · "))))
      .when(x.project !== "", (el) => el.child(field("프로젝트", x.project)))
      .when(!!plan, (el) => el.child(div().pt(8).child(this.small(t, `${d.plans.report.name} 계획 ${n} · 함께 전달됨`))).child(div().child(plan.text)))
      .when(!!x.note, (el) => el.child(div().pt(8).child(this.small(t, "지금까지"))).child(div().child(x.note)))
      .when(x.left.length > 0, (el) => el.child(div().pt(8).child(this.small(t, `남은 일 ${x.left.length}`))).children(x.left.map((s) => h_flex().items_start().gap(8).child(div().flex_none().text_color(t.muted).child("·")).child(div().flex_1().min_w(0).child(s)))))
      .when(!x.note && !x.left.length, (el) => el.child(div().pt(8).child(this.small(t, "설명"))).child(div().text_color(t.muted).child(x.desc || "(설명이 없습니다)")));
  }

  footer(t) {
    const n = this.cart.length;
    const cart = h_flex().h(38).flex_none().px(14).gap(14).items_center().rounded(10).border_1().border_color(n ? t.ansi11 : t.border)
      .child(div().flex_none().font_semibold().text_color(n ? t.ansi11 : t.muted).child(`전달할 것 ${n}`))
      .child(div().flex_1().min_w(0).truncate().text_color(n ? t.foreground : t.muted).child(n ? this.cart.map((c) => bare(c.title)).join("  ·  ") : "Space로 담기. 비어 있으면 Enter가 지금 고른 것을 전달합니다"));
    const keys = this.screen === "plans"
      ? [["Space", "담기"], ["Enter", "에이전트에 전달"], ["u", "계획 기록 갱신 요청"], ["Tab", "태스크 고르기"]]
      : [["Space", "담기"], ["Enter", "에이전트에 전달"], ["/", "검색"], ["1–4", "범위"], ...(this.data?.plans ? [["Tab", "연구 계획"]] : [])];
    return v_flex().flex_none().gap(8).child(cart)
      .child(h_flex().h(24).items_center().gap(16).text_size(12).text_color(t.muted)
        .child(div().flex_1().min_w(0).truncate().text_color(this.msg ? t.foreground : t.muted).child(this.msg || (this.loading ? (this.data ? "새로 읽는 중…" : "불러오는 중…") : "")))
        .children(keys.map(([k, label]) => h_flex().flex_none().gap(6).items_center().child(div().px(7).rounded(5).bg(t.border).text_color(t.foreground).font_semibold().text_size(11).child(k)).child(label))));
  }

  render(_cx) {
    const t = theme();
    return v_flex().id("dashboard").track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
      .w(W).h(H).min_h(0).p(16).gap(10).bg(t.popover).text_size(13.5).text_color(t.foreground)
      .child(!this.data ? div().flex_1() : this.screen === "plans" && this.data.plans ? this.plansScreen(t) : this.pickScreen(t))
      .child(this.footer(t));
  }
}
