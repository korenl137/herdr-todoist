# herdr-todoist

Todoist task picker for [herdr-app](https://herdr.dev). A Rust binary (`herdr-todoist`) does the work;
a JavaScript mod (`mods/todoist`) draws the dialog and calls it.

Inbox, Today, Next 7 days and your favourite filters, then projects, as a tree on the left (a built-in is skipped when a favourite has the same query); tasks on the right. Pick tasks into a cart,
copy the cart as one line, paste it into an agent. The plugin never writes to Todoist.

## Needs

- the [`td`](https://github.com/todoist/todoist-cli) CLI (`@todoist/cli`, Node >= 24); default `~/.local/share/td`, override with `TD_HOME`
- `TODOIST_API_TOKEN=...` in `~/.config/todoist/.env` (override with `TODOIST_ENV`); only the binary reads it; it passes it to `td`, and the dashboard sends it straight to `api.todoist.com`

## Install

```sh
cargo install --path .                          # herdr-todoist into ~/.cargo/bin
herdr-mod-manager install . --accept            # or copy mods/todoist and mods/dashboard to ~/.config/herdr-app/mods/
```

Bind a key in `~/.config/herdr-app/keys.json`: `"ctrl-alt-o": "mod.open:todoist"`.

### Terminal herdr (TUI plugin)

The same repository is also the plugin for the terminal `herdr` server; its manifest `herdr-plugin.toml` runs the Python code in `legacy/`:

```sh
herdr plugin link /path/to/herdr-todoist
herdr plugin action invoke herdr-todoist.picker   # picker popup (bind it as a plugin_action key)
herdr plugin action invoke herdr-todoist.open     # read-only panel: inbox, today, upcoming
```

Needs only `td` and the token above (no Rust). Cart and history live in `~/.config/herdr/plugins/config/herdr-todoist/`.

## Keys

| Key | Action |
| --- | --- |
| `↑↓`, `→`/`Tab`, `←` | move, enter the task list, fold subtasks, back to the tree |
| `/` | search all open tasks (title, project, labels, description, id) |
| `Space` or click | add or remove the task in the cart |
| `b` | jump to the Cart view (Space removes a task; below the list is the exact text Enter pastes) |
| `v` | full task view |
| `Enter` | paste the cart as one line into the terminal underneath (no submit), record it in history, empty the cart; with an empty cart it pastes the highlighted task (the detail area shows the line first) |
| `c` | same, but only copy it to the clipboard |
| `h` | sent carts: `Enter` puts one back, `d` deletes it |
| `Ctrl+R` / `Ctrl+X` | refresh from Todoist / clear the cart without a record |

Enter closes the picker and runs `terminal.paste` (bracketed paste, so an agent gets text, not a submit).

Cart and history live in `~/.config/herdr-todoist/` (`cart.json`, `history.jsonl`, newest 100 sends).
The first run copies the old plugin's files from `~/.config/herdr/plugins/config/herdr-todoist/`.

## Dashboard

A second mod (`mods/dashboard`) follows one project: which plans the latest report made, what was done about each since, and which tasks to hand to an agent. It fills the same cart as the picker and never writes to Todoist or the plan file.

- **Plans** (first screen): each plan with its state, dated records, what is left and its tasks. `u` pastes a request that asks an agent to look for new evidence and propose an update; you decide what is written.
- **Pick list** (`Tab`): the project's tasks with plan tasks first. `1`–`4` switch to today, 7 days or every project, `/` searches all open tasks.
- `Space` adds to the cart, `Enter` pastes it into the terminal underneath, with the plans the tasks come from and their latest record.

It asks the Todoist API directly, without `td`, and draws the last answer (`dashboard-cache.json` beside the cart, which holds task descriptions) until the new one arrives.

Name the project in `~/.config/herdr-todoist/dashboard.json`, then open `Todoist dashboard` from the command palette or bind `mod.open:dashboard`:

```json
{ "title": "Research", "project": "My project" }
```

The plans live in `plans.json` beside it (`"plans"` in `dashboard.json` names another file). Without that file only the pick list shows.

```json
{
  "report": { "name": "Report 3", "date": "2030-05-03" },
  "plans": [{
    "text": "Write the user guide", "state": "partial", "since": "Report 2",
    "done": [{ "date": "2030-05-06", "text": "Outline and first chapter", "source": "docs commit abc1234" }],
    "left": ["Second chapter"], "tasks": ["<Todoist task id>"]
  }],
  "problems": [{ "text": "The build is slow on Windows", "note": "no task yet" }]
}
```

`state` is `done`, `partial`, `missed`, `unknown` (no record found, which does not mean nothing was done) or `hold`.

| Task detail | Read from |
| --- | --- |
| state, note | `**상태** 진행 (note)` in the description, else the labels `on-hold`, `waiting`, `needs-review`, `in-progress` |
| progress, what is left | the description's checklist, else subtasks (the followed project's completed ones from the last 89 days) |

`statusKey` and `states` (a list of `{ "key", "name", "label" }` with the keys `hold`, `waiting`, `review`, `active`, `todo`) change these words. The screen's own text is Korean.

## CLI

`herdr-todoist workspace | dashboard [--cached] | cart | toggle <json> | clear | history | restore <sent> | delete-history <sent> | archive <pane> | text [--lines]`
prints JSON. `cargo test` covers the cart, history, formatting and the dashboard's parsing; `node --test tests/*.test.mjs` covers the mods' logic.

`legacy/` holds the Python code behind the terminal plugin (curses picker and panel). Tests: `python3 legacy/test_tdcart.py`.

## License

MIT
