# project-tags

Groups your agents by **project** and shows the project everywhere: in the agents list, on tab
pills and on pane headers. A project is the terminal label `herdr.project` when you set one,
otherwise the repo name of the agent's folder (else the folder name).

## Parts

One mod, several parts. Each block or popup picks its part with `props.part`:

| `props.part` | Where | What it draws |
|---|---|---|
| *(none)* | sidebar block | Agents list: grouped by project (default), by priority, or by space. Sort button in the header (`{sortMenu: true}` is its popup). |
| `"tabs"` | tab bar block | Tab pills with a project chip, the **Files / Changes / Editor** panel buttons, window buttons. |
| `"pane"` | tab block's `pane.header` | Pane header: program icon, name, project chip, folder, status, split / zoom / close. |
| `"picker"` | popup `{terminal}` | Pick or type a project for a terminal; "From folder" removes the tag. |
| `"menu"` | popup `{terminal}` | Agent right-click menu: start new session with same tag, fork session (Claude), change project, open recent files, copy Claude session ID, close session. |
| `"usage"` | a tab | Token usage by project: totals per project, a per-day chart stacked by project, a project's sessions. |

Layout example:

```json
{ "id": "agents", "type": "block", "content": { "mod": "project-tags" } }
{ "id": "tabs", "type": "block", "size": { "px": 42 }, "content": { "mod": "project-tags", "props": { "part": "tabs" } } }
{ "tab": "active", "pane": { "header": { "content": { "mod": "project-tags", "props": { "part": "pane" } }, "height": 30 } } }
```

Any subset works, e.g. only the agents list with Herdr's own tab bar. The chips on tabs and panes
need the agents list in the layout, because it works out each agent's project.

## Using it

- **Set a project:** right-click an agent → *Change project…*, or click a project chip on a tab or pane.
- **Project headers:** click folds, double-click or right-click renames, the colored dot cycles the color.
- **New session with same tag:** right-click an agent → a new tab in the same space and folder, same agent, same project.
- **Fork session** (Claude): right-click an agent → a new tab with a copy of its conversation
  (`claude --resume <id> --fork-session -n "<title> (fork)"`), in the session's folder, same project.
  The original keeps running. Needs the statusline script below to know the session ID.
- **Claude subagents:** a branch icon on the agent's row once it has had any: colored with a count
  while some run (names in the tooltip), gray otherwise. Click it to drop a list down under the row
  (newest first, 5 rows, scrolls); click one to open it in
  [claude-subagents](../claude-subagents/README.md)' viewer.
- **Prompt-cache timer:** minutes until a Claude session's prompt cache expires, then a clock icon,
  left of the row's age (the clocks line up). Five soft colors by how much of the TTL is left, green
  to red; just a dim clock once expired (the next message re-reads the whole context at full price).
  The tooltip has the expiry time and the tokens involved. From Claude Code's `prompt_cache` in the
  status line, else the transcript's last reply time and TTL (`cache.js`).
- **Waiting on a question** ([form-questions](../form-questions/README.md)): a pulsing **?** replaces
  the working spinner on the agent's row, tab pill and pane header.
- **Token usage by project:** the chart button in the Agents header (or the palette's *Token usage by
  project*) opens a **Usage** tab: a line per project with its running total over the range, so each line
  only goes up. Metric: API-equivalent **Cost** (Anthropic list prices; a subscription doesn't pay these,
  but they weigh input, cache and output fairly), **Tokens** (cache reads included) or **Output** tokens;
  range Today (by hour) / 7 / 30 / 90 days / All. The **Projects** button (top right) opens a dropdown: search, tick one or
  several projects to show only those (shown as chips under the header, × to unpick), hide a project
  (eye; hidden ones are listed at the bottom, click to show again), or delete a project's usage for good
  (trash, asks first). Delete only forgets the usage: the sessions' ids go in `usage.json`'s `deleted` and
  are never counted again; their transcripts stay. New sessions in that project still count. A single
  session can be deleted the same way from the sessions list (one project picked). Point at the chart: the nearest line within 14 px snaps (thicker, others fade) with its
  total up to that day; elsewhere every line's total for the day under the pointer. With one project picked, its
  sessions are listed, biggest first. A session counts toward its tag (`data/project-tags/sessions.json`),
  else its folder's repo; subagents count toward their session. Deleted, archived or cleaned-up
  transcripts stay counted: their rows are kept in `data/project-tags/usage.json`, and the agents list
  records new transcripts every 10 minutes.
- **Closing a tab** with the ×, `ctrl-shift-w` or the tab menu asks first.
- The Editor panel button shows only when the layout has an `editor` block.

## Keys

In [keys.json](keys.json): merge it into your `~/.config/herdr-app/keys.json`.

```json
"global": { "ctrl-shift-w": "project-tags.close-tab", "ctrl-shift-x": "project-tags.close-pane" }
```

## State

| Where | What |
|---|---|
| terminal label `herdr.project` | the tag (lives and ends with the terminal) |
| shared `"projects"` | `{colors, alias}`: project colors and renames |
| shared `"projects.of"` | `{address: project}`, published by the agents list for the chips |
| shared `"projects.launch"` | a pending "new session with same tag" |
| shared `"project-tags.sort"` | the agents list's sort |
| localStorage | agents list: change times, pins; tab bar: open panel per space |

## Files

- `main.js` picks the part.
- `agents.js`, `tabs.js`, `pane.js`, `picker.js`, `menu.js` are the parts (plain classes, not `View`s).
- `scan.js` reads Claude's subagent files (identical copy of claude-subagents' `scan.js`).
- `usage.js` reads Claude Code's transcripts into per-reply rows (deduplicated by message id), cached in
  `data/project-tags/usage.json` so only changed files are read again and spend stays counted after
  Claude Code deletes old transcripts; `usagepanel.js` draws the usage part.
- `cache.js` works out each session's prompt-cache expiry; `tagstore.js` keeps project tags per session.
- `core.js` holds the shared colors. Keep it free of mutable state: module scope is shared by every copy.
- `*.svg` icons.

## Needs

- **Fork session, Copy session ID, subagents, cache timer:** a Claude Code `statusLine` script that writes
  `~/.config/herdr-app/claude-status/<session_id>.json` with `{updated, terminal, session_id, cwd}`.
  Without it these items are hidden.
- **Open recent files:** reads the Claude Code transcript (`~/.claude/projects/…`), so Claude only.
  Opens them in [editor-panel](../editor-panel/README.md) when present.
- Runs `powershell` (transcript tail, clipboard) and `hc` (screen read, labels).
