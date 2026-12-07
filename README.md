# herdr-todoist

Todoist task picker for [herdr-app](https://herdr.dev). A Rust binary (`herdr-todoist`) does the work;
a JavaScript mod (`mods/todoist`) draws the dialog and calls it.

Inbox, Today, Next 7 days and your favourite filters, then projects, as a tree on the left (a built-in is skipped when a favourite has the same query); tasks on the right. Pick tasks into a cart,
copy the cart as one line, paste it into an agent. The plugin never writes to Todoist.

## Needs

- the [`td`](https://github.com/Doist/todoist-cli) CLI (`@doist/todoist-cli`, Node >= 24); default `~/.local/share/td`, override with `TD_HOME`
- `TODOIST_API_TOKEN=...` in `~/.config/todoist/.env` (override with `TODOIST_ENV`); only the binary reads it and passes it to `td`
- `wl-copy` (package `wl-clipboard`) for the clipboard; under WSL (Windows herdr-app) the mod uses `clip.exe` and `iconv` instead

## Install

```sh
cargo install --path .                          # herdr-todoist into ~/.cargo/bin
herdr-mod-manager install . --accept            # or copy mods/todoist to ~/.config/herdr-app/mods/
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

## CLI

`herdr-todoist workspace | cart | toggle <json> | clear | history | restore <sent> | delete-history <sent> | archive <pane> | text [--lines]`
prints JSON. `cargo test` covers the cart, history and formatting.

`legacy/` holds the Python code behind the terminal plugin (curses picker and panel). Tests: `python3 legacy/test_tdcart.py`.

## License

MIT
