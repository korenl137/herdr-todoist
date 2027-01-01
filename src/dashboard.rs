//! The dashboard: the plans of the latest report beside one project's open tasks, with the state, dates and progress
//! their descriptions hold. Read-only: an agent or a person writes the plan file. The mod `mods/dashboard` groups and draws what this returns.

use crate::{read_token, write_atomic, Env};
use anyhow::{anyhow, bail, Context, Result};
use chrono::{DateTime, Duration, Local, NaiveDate, TimeZone, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

const COMPLETED_DAYS: i64 = 89; // Todoist searches at most 3 months of completed tasks, and the shortest three are 89 days

#[derive(Deserialize, Serialize, Clone, Debug, PartialEq)]
pub struct State { pub key: String, pub name: String, #[serde(default)] pub label: String }

/// `dashboard.json` beside the cart. Only `project` is required.
#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Config {
    pub project: String, // a project name, or id:<id>
    #[serde(default = "title")] pub title: String,
    #[serde(default = "status_key")] pub status_key: String,
    #[serde(default = "states")] pub states: Vec<State>,
    #[serde(default)] pub plans: Option<PathBuf>, // the plan file; default plans.json beside this file
}
fn title() -> String { "대시보드".into() }
fn status_key() -> String { "상태".into() }
/// Keys are what the mod groups by. The text decides by an exact name, then the first state here whose label the task has,
/// then a name the text only starts with ("진행 중"), else `todo`.
fn states() -> Vec<State> {
    [("hold", "보류", "on-hold"), ("waiting", "대기", "waiting"), ("review", "검증 대기", "needs-review"), ("active", "진행", "in-progress"), ("todo", "미착수", "")]
        .map(|(k, n, l)| State { key: k.into(), name: n.into(), label: l.into() }).into()
}

#[derive(Deserialize, Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum PlanState { Done, Partial, Missed, Unknown, Hold }

#[derive(Deserialize, Serialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Record { pub date: NaiveDate, pub text: String, #[serde(default)] pub source: String }

/// One plan of the report. `unknown` means no record was found, which is not proof that nothing was done.
#[derive(Deserialize, Serialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Plan {
    pub text: String, pub state: PlanState,
    #[serde(default)] pub since: String, // the report that first had it
    #[serde(default)] pub done: Vec<Record>, #[serde(default)] pub left: Vec<String>, #[serde(default)] pub tasks: Vec<String>, // Todoist task ids
}
#[derive(Deserialize, Serialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Problem { pub text: String, #[serde(default)] pub note: String }
#[derive(Deserialize, Serialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Report { pub name: String, pub date: NaiveDate }
#[derive(Deserialize, Serialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Plans { pub report: Report, pub plans: Vec<Plan>, #[serde(default)] pub problems: Vec<Problem> }

#[derive(Serialize, Debug, PartialEq, Default)]
pub struct Item {
    pub id: String, pub title: String, pub url: String, pub project: String, pub priority: u8,
    pub due: String, pub deadline: String, // YYYY-MM-DD or empty
    pub state: String, pub note: String, pub desc: String,
    pub done: usize, pub total: usize, pub left: Vec<String>, // checklist items, or subtasks when there is no checklist
    pub subtasks: bool, // progress counts subtasks
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Dashboard {
    pub title: String, pub today: String, pub states: Vec<State>,
    pub tasks: Vec<Item>, pub others: Vec<Item>, // the project's open tasks, and every other open task
    pub plans: Option<Plans>, pub plans_path: String,
    pub closed: Vec<String>, // plan tasks completed lately; an id in no list was deleted or completed long ago
}

pub fn load_config(env: &Env) -> Result<Config> {
    let path = env.dir.join("dashboard.json");
    let text = fs::read_to_string(&path).with_context(|| format!("cannot read {} (needs {{\"project\": \"<Todoist project name>\"}})", path.display()))?;
    serde_json::from_str(&text).with_context(|| format!("{} is invalid", path.display()))
}

/// The plan file, or None when there is none yet.
pub fn load_plans(path: &std::path::Path) -> Result<Option<Plans>> {
    match fs::read_to_string(path) {
        Ok(t) => Ok(Some(serde_json::from_str(&t).with_context(|| format!("{} is invalid", path.display()))?)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e).with_context(|| format!("cannot read {}", path.display())),
    }
}

/// Markdown reduced to its words: links keep their text; quote, heading, bold and code marks go.
fn plain(md: &str) -> String {
    let mut s = String::new();
    let mut rest = md;
    while let Some(mid) = rest.find("](") {
        let Some(end) = rest[mid..].find(')') else { break };
        s.push_str(&rest[..mid]);
        rest = &rest[mid + end + 1..];
        if let Some(open) = s.rfind('[') { s.remove(open); }
    }
    s.push_str(rest);
    s.replace("**", "").replace(['`', '>', '#'], "").split_whitespace().collect::<Vec<_>>().join(" ")
}

/// `- [x] done` or `1. [ ] open` -> (done, text).
fn check(line: &str) -> Option<(bool, &str)> {
    let l = line.trim_start();
    let l = l.strip_prefix(['-', '*', '+']).or_else(|| l.trim_start_matches(|c: char| c.is_ascii_digit()).strip_prefix(['.', ')']).filter(|_| l.starts_with(|c: char| c.is_ascii_digit())))?.trim_start();
    if let Some(t) = l.strip_prefix("[ ]") { return Some((false, t)); }
    l.strip_prefix("[x]").or_else(|| l.strip_prefix("[X]")).map(|t| (true, t))
}

/// The value after `**key**` up to the next `|` or line end -> (state name, text in the parentheses after it).
fn status<'a>(desc: &'a str, key: &str) -> Option<(&'a str, &'a str)> {
    let mark = format!("**{key}**");
    let v = desc.lines().find_map(|l| l.split_once(mark.as_str()).map(|(_, v)| v))?;
    let v = v.split('|').next().unwrap_or_default().trim();
    Some(match v.split_once('(') {
        Some((name, note)) => (name.trim(), note.strip_suffix(')').unwrap_or(note).trim()),
        None => (v, ""),
    })
}

/// The day of a Todoist date. One with a fixed time zone comes in UTC, so it is read in `zone`.
fn date(s: &str, zone: &impl TimeZone) -> String {
    if let Ok(d) = DateTime::parse_from_rfc3339(s) { return d.with_timezone(zone).date_naive().to_string(); }
    s.get(..10).filter(|d| d.parse::<NaiveDate>().is_ok()).unwrap_or_default().to_string()
}

pub fn item(t: &Value, cfg: &Config) -> Item {
    let s = |k: &str| t[k].as_str().unwrap_or_default();
    let desc = s("description");
    let has = |l: &str| !l.is_empty() && t["labels"].as_array().is_some_and(|a| a.iter().any(|x| x.as_str() == Some(l)));
    let (name, note) = status(desc, &cfg.status_key).unwrap_or_default();
    let state = cfg.states.iter().find(|x| x.name == name).or_else(|| cfg.states.iter().find(|x| has(&x.label)))
        .or_else(|| cfg.states.iter().find(|x| name.starts_with(&x.name)));
    let checks: Vec<(bool, &str)> = desc.lines().filter_map(check).collect();
    Item {
        id: s("id").into(), title: s("content").into(), url: format!("https://app.todoist.com/app/task/{}", s("id")), project: String::new(), priority: t["priority"].as_u64().unwrap_or(1) as u8,
        due: date(t["due"]["date"].as_str().unwrap_or_default(), &Local), deadline: date(t["deadline"]["date"].as_str().unwrap_or_default(), &Local),
        state: state.map_or("todo", |x| &x.key).into(), note: plain(note), desc: plain(desc).chars().take(500).collect(),
        done: checks.iter().filter(|c| c.0).count(), total: checks.len(),
        left: checks.iter().filter(|c| !c.0).map(|c| plain(c.1)).collect(), subtasks: false,
    }
}

/// `all`: every open task; `completed`: the project's recently completed ones, for subtask progress; `names`: projects by id.
pub fn build(cfg: Config, project_id: &str, all: &[Value], completed: &[Value], names: &HashMap<String, String>, today: NaiveDate) -> Dashboard {
    let make = |t: &Value| {
        let mut i = item(t, &cfg);
        i.project = t["project_id"].as_str().and_then(|p| names.get(p)).cloned().unwrap_or_default();
        let child = |c: &Value| c["parent_id"].as_str() == Some(i.id.as_str());
        let open: Vec<String> = all.iter().filter(|c| child(c)).map(|c| c["content"].as_str().unwrap_or_default().to_string()).collect();
        let done = completed.iter().filter(|c| child(c)).count();
        if i.total == 0 && done + open.len() > 0 {
            i = Item { done, total: done + open.len(), left: open, subtasks: true, ..i };
        }
        i
    };
    let (own, other): (Vec<&Value>, Vec<&Value>) = all.iter().partition(|t| t["project_id"].as_str() == Some(project_id));
    let (tasks, others) = (own.into_iter().map(make).collect(), other.into_iter().map(make).collect());
    Dashboard { title: cfg.title, today: today.to_string(), states: cfg.states, tasks, others, plans: None, plans_path: String::new(), closed: vec![] }
}

const API: &str = "https://api.todoist.com/api/v1/";

/// What Todoist returned, kept on disk so the next open can draw before the network answers.
#[derive(Serialize, Deserialize, Default)]
struct Fetched { #[serde(default)] account: u64, #[serde(default)] project: String, projects: Vec<Value>, tasks: Vec<Value>, completed: Vec<Value> }

/// Every page of one list. Asked directly, not through `td`: starting Node costs more than the request.
fn list(agent: &ureq::Agent, token: &str, path: &str, query: &[(&str, &str)]) -> Result<Vec<Value>> {
    let mut out = vec![];
    let mut cursor: Option<String> = None;
    loop {
        let mut r = agent.get(format!("{API}{path}")).header("Authorization", format!("Bearer {token}")).query("limit", "200").query_pairs(query.iter().copied());
        if let Some(c) = &cursor { r = r.query("cursor", c); }
        let mut v: Value = r.call().and_then(|mut r| r.body_mut().read_json()).with_context(|| format!("Todoist {path}"))?;
        let key = if v["items"].is_array() { "items" } else { "results" }; // completed tasks come as items
        let Value::Array(page) = v[key].take() else { bail!("Todoist {path}: no list in the answer") };
        out.extend(page);
        cursor = v["next_cursor"].as_str().map(String::from);
        if cursor.is_none() { return Ok(out); }
    }
}

/// Tells one account's cache from another's without storing the token.
fn account(token: &str) -> u64 {
    let mut h = std::hash::DefaultHasher::new();
    std::hash::Hash::hash(token, &mut h);
    std::hash::Hasher::finish(&h)
}

fn project_id<'a>(projects: &'a [Value], name: &str) -> Result<&'a str> {
    let ids: Vec<&str> = projects.iter().filter(|p| p["name"].as_str() == Some(name) || p["id"].as_str() == name.strip_prefix("id:"))
        .filter_map(|p| p["id"].as_str()).collect();
    let [id] = ids[..] else { bail!("{} projects match \"{name}\" in dashboard.json; use its exact name or id:<id>", ids.len()) };
    Ok(id)
}

/// `known`: the project's id from the last answer, so all three lists can be asked for at once.
fn fetch(token: &str, cfg: &Config, known: Option<&str>) -> Result<Fetched> {
    let agent: ureq::Agent = ureq::Agent::config_builder().timeout_global(Some(std::time::Duration::from_secs(20))).build().into();
    let get = |path: &str, query: &[(&str, &str)]| list(&agent, token, path, query);
    let now = Utc::now();
    let [since, until] = [now - Duration::days(COMPLETED_DAYS), now].map(|t| t.format("%Y-%m-%dT%H:%M:%SZ").to_string());
    let completed = |id: &str| -> Result<Vec<Value>> {
        let all = get("tasks/completed/by_completion_date", &[("since", &since), ("until", &until), ("project_id", id)])?;
        Ok(all.iter().map(|t| json!({ "id": t["id"], "parent_id": t["parent_id"] })).collect())
    };
    std::thread::scope(|s| {
        let tasks = s.spawn(|| get("tasks", &[]));
        let early = known.map(|id| s.spawn(|| completed(id)));
        let projects = get("projects", &[])?;
        let id = project_id(&projects, &cfg.project)?;
        let done = match early { Some(h) if known == Some(id) => join(h)?, _ => completed(id)? };
        Ok(Fetched { account: account(token), project: id.to_string(), tasks: join(tasks)?, completed: done, projects })
    })
}
fn join<T>(h: std::thread::ScopedJoinHandle<Result<T>>) -> Result<T> { h.join().map_err(|_| anyhow!("request thread panicked"))? }

/// `cached` draws from the last answer without the network; the plan file and today's date are always read now.
pub fn dashboard(env: &Env, cached: bool) -> Result<Dashboard> {
    let cfg = load_config(env)?;
    let plans_path = env.dir.join(cfg.plans.clone().unwrap_or_else(|| "plans.json".into())); // an absolute path replaces the folder
    let plans = load_plans(&plans_path)?;
    let today = Local::now().date_naive();
    let cache = env.dir.join("dashboard-cache.json");
    let token = read_token(&env.env_file)?;
    let last = fs::read(&cache).ok().and_then(|b| serde_json::from_slice::<Fetched>(&b).ok()).filter(|l| l.account == account(&token));
    let mut got = if cached { last.context("nothing cached yet")? } else {
        let known = last.as_ref().and_then(|l| project_id(&l.projects, &cfg.project).ok());
        let got = fetch(&token, &cfg, known)?;
        let _ = write_atomic(&cache, &serde_json::to_string(&got)?); // only costs speed when it fails
        got
    };
    let id = project_id(&got.projects, &cfg.project)?.to_string();
    if got.project != id { got.completed.clear(); } // cached for another project
    let names = got.projects.iter().filter_map(|p| Some((p["id"].as_str()?.to_string(), p["name"].as_str()?.to_string()))).collect();
    let planned: Vec<&String> = plans.iter().flat_map(|p| &p.plans).flat_map(|p| &p.tasks).collect();
    let closed = got.completed.iter().filter_map(|c| c["id"].as_str()).filter(|c| planned.iter().any(|p| p == c)).map(String::from).collect();
    let d = build(cfg, &id, &got.tasks, &got.completed, &names, today);
    Ok(Dashboard { plans_path: plans_path.display().to_string(), plans, closed, ..d })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cfg() -> Config { serde_json::from_str(r#"{"project":"Lab"}"#).unwrap() }
    fn day(s: &str) -> NaiveDate { s.parse().unwrap() }

    #[test]
    fn a_description_gives_state_note_and_checklist() {
        let d = "> **유형** 제작 | **상태** 검증 대기 (초안 작성, 확인 남음) | **한 줄 요약** x\n- [x] a\n1. [ ] (직접) [표](https://x/y) `확인`\n- [X] b\n- 그냥 줄\n2027 [ ] no";
        let i = item(&json!({"id":"1","content":"T","description":d,"priority":4,"due":{"date":"2027-01-04T09:00:00"},"deadline":{"date":"2027-01-21"},"labels":["on-hold"]}), &cfg());
        assert_eq!((i.state.as_str(), i.note.as_str()), ("review", "초안 작성, 확인 남음"));
        assert_eq!((i.due.as_str(), i.deadline.as_str(), i.done, i.total), ("2027-01-04", "2027-01-21", 2, 3));
        assert_eq!(i.left, ["(직접) 표 확인"]);
    }

    #[test]
    fn labels_decide_the_state_when_the_text_does_not() {
        let state = |d: &str, l: Value| item(&json!({"description": d, "labels": l}), &cfg()).state;
        assert_eq!(state("", json!(["waiting", "on-hold"])), "hold");
        assert_eq!(state("> **상태** 대기·보류", json!(["waiting"])), "waiting");
        assert_eq!(state("> **상태** 진행 중", json!([])), "active");
        assert_eq!(state("", Value::Null), "todo");
    }

    #[test]
    fn subtasks_count_only_without_a_checklist() {
        let all = [
            json!({"id":"p","project_id":"L","content":"parent"}), json!({"id":"c1","project_id":"L","parent_id":"p","content":"open child"}),
            json!({"id":"q","project_id":"L","description":"- [x] own"}), json!({"id":"c2","project_id":"L","parent_id":"q","content":"ignored"}),
        ];
        let done = [json!({"id":"c0","parent_id":"p"}), json!({"id":"c9","parent_id":"else"})];
        let d = build(cfg(), "L", &all, &done, &HashMap::new(), day("2026-12-31"));
        assert_eq!((d.tasks[0].done, d.tasks[0].total, d.tasks[0].subtasks), (1, 2, true));
        assert_eq!(d.tasks[0].left, ["open child"]);
        assert_eq!((d.tasks[2].done, d.tasks[2].total, d.tasks[2].subtasks), (1, 1, false));
        assert_eq!(d.tasks[1].total, 0);
    }

    #[test]
    fn other_projects_stay_apart_and_carry_their_name() {
        let all = [json!({"id":"1","project_id":"L"}), json!({"id":"2","project_id":"X"})];
        let d = build(cfg(), "L", &all, &[], &HashMap::from([("X".to_string(), "Home".to_string())]), day("2026-12-31"));
        assert_eq!((d.tasks.len(), d.others.len(), d.others[0].project.as_str()), (1, 1, "Home"));
    }

    #[test]
    fn a_plan_file_is_optional_but_must_be_right() {
        let t = tempfile::tempdir().unwrap();
        let p = t.path().join("plans.json");
        assert!(load_plans(&p).unwrap().is_none());
        fs::write(&p, r#"{"report":{"name":"R1","date":"2026-12-25"},"plans":[{"text":"a","state":"unknown"}]}"#).unwrap();
        assert_eq!(load_plans(&p).unwrap().unwrap().plans[0].state, PlanState::Unknown);
        for bad in [r#""state":"finished""#, r#""state":"done","done":[{"date":"12/30","text":"x"}]"#, r#""state":"done","task":["1"]"#] {
            fs::write(&p, format!(r#"{{"report":{{"name":"R1","date":"2026-12-25"}},"plans":[{{"text":"a",{bad}}}]}}"#)).unwrap();
            assert!(format!("{:#}", load_plans(&p).unwrap_err()).contains("plans.json is invalid"), "{bad}");
        }
    }

    #[test]
    fn a_missing_or_misspelled_config_says_so() {
        let t = tempfile::tempdir().unwrap();
        let e = Env { dir: t.path().into(), td_home: t.path().into(), env_file: t.path().join(".env") };
        assert!(format!("{:#}", load_config(&e).unwrap_err()).contains("dashboard.json"));
        fs::write(t.path().join("dashboard.json"), r#"{"project":"Lab","titel":"x"}"#).unwrap();
        assert!(format!("{:#}", load_config(&e).unwrap_err()).contains("titel"));
    }

    #[test]
    fn the_cached_answer_draws_with_the_plan_file_as_it_is_now() {
        let t = tempfile::tempdir().unwrap();
        let e = Env { dir: t.path().into(), td_home: t.path().into(), env_file: t.path().join(".env") };
        fs::write(t.path().join("dashboard.json"), r#"{"project":"Lab"}"#).unwrap();
        fs::write(&e.env_file, "TODOIST_API_TOKEN=a").unwrap();
        assert!(dashboard(&e, true).is_err());
        let got = Fetched { account: account("a"), project: "L".into(), projects: vec![json!({"id":"L","name":"Lab"})], tasks: vec![json!({"id":"1","project_id":"L"})], completed: vec![json!({"id":"9"}), json!({"id":"8"})] };
        fs::write(t.path().join("dashboard-cache.json"), serde_json::to_string(&got).unwrap()).unwrap();
        fs::write(t.path().join("plans.json"), r#"{"report":{"name":"R1","date":"2026-12-25"},"plans":[{"text":"a","state":"done","tasks":["1","9"]}]}"#).unwrap();
        let d = dashboard(&e, true).unwrap();
        assert_eq!((d.tasks.len(), d.closed), (1, vec!["9".to_string()]));
        fs::write(&e.env_file, "TODOIST_API_TOKEN=b").unwrap(); // another account must not see it
        assert!(dashboard(&e, true).is_err());
    }

    #[test]
    fn a_fixed_time_is_read_in_the_local_zone() {
        let east = chrono::FixedOffset::east_opt(9 * 3600).unwrap();
        assert_eq!(date("2030-05-01T23:00:00Z", &east), "2030-05-02");
        assert_eq!(["2030-05-01T23:00:00", "2030-05-01", "soon"].map(|s| date(s, &east)), ["2030-05-01", "2030-05-01", ""]);
    }

    #[test]
    fn a_parent_whose_subtasks_are_all_done_shows_it() {
        let d = build(cfg(), "L", &[json!({"id":"p","project_id":"L"})], &[json!({"id":"c","parent_id":"p"})], &HashMap::new(), day("2030-05-01"));
        assert_eq!((d.tasks[0].done, d.tasks[0].total), (1, 1));
    }
}
