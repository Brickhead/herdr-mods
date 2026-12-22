# Local setup notes

## My mods (7, each usable on its own in a layout)

- `project-tags`: agents grouped by project, everywhere. Parts by `props.part`: none = agents list (null props, so
  its localStorage is `data/project-tags/store.json`; `{sortMenu}` = its sort popup), `"tabs"` = tab bar,
  `"pane"` = pane header, `"picker"` = project picker popup `{terminal}`, `"menu"` = agent right-click popup
  `{terminal}`, `"usage"` = token usage by project (a tab named "Usage"; chart button in the Agents header, palette).
  Usage reads ~/.claude/projects + ~/.claude/archive transcripts (usage.js; list via one powershell Get-ChildItem,
  fs has no stat), cache `data/project-tags/usage.json`; cost = API list prices hardcoded in usage.js PRICE (update
  when models change). `main.js` dispatches; parts are plain classes (not `extends View`) in agents/tabs/pane/picker/menu.js;
  `core.js` holds shared colors (no mutable state: module scope is shared by every copy). Only the tabs part calls
  `nextCommand()` (`project-tags.close-tab`).
- `files-searchable`: Files panel as a searchable picker; `{menu: absPath}` = its right-click popup (Show in
  Explorer). Opens files in `editor-panel` when that mod exists, else its own read-only preview.
- `editor-panel`: the editor (pane mod, side panel `{panel:true}`, Ctrl+click link handler).
- `spaces-rightclick-menu`: spaces sidebar (null props) + context menu (`{tab, target}`) used by spaces and tab pills.
- `claude-subagents`: read-only viewer `{file}` / list (none) of Claude Code subagents from
  `~/.claude/projects/<proj>/<session>/subagents/agent-<id>.{meta.json,jsonl}` (`finished` missing while running).
  `scan.js` is duplicated in project-tags (badge on agent rows, menu items): keep both identical.
- `form-questions`: Claude's AskUserQuestion as a Herdr dialog. Hook `~/.claude/hooks/form-questions.ps1`
  (PreToolUse, matcher AskUserQuestion, timeout 1800, in ~/.claude/settings.json; copy in the mod's `claude/`).
  File protocol in `questions/`: <id>.json, .alive (heartbeat), .seen, .answer.json. Floating block in my-layout.
  New hooks need `/hooks` once (or a new session) before they run.
- `persistent-session`: Claude sessions survive reboots (invisible floating block `{part:"restore"}` in my-layout
  resumes `claude --resume <id>` in the pane it ran in), close dialog Close / Archive / Delete (`{part:"close", pane|tab}`,
  opened by `askClose` in project-tags core.js and spaces-rightclick-menu menu.js; Ctrl+Shift+X is now
  `project-tags.close-pane`), Session archive panel (null props, palette). Archive = `~/.claude/archive/<project>/`,
  delete = Recycle Bin. SessionStart+SessionEnd hook `~/.claude/hooks/persistent-session-hook.ps1` (copy: the mod's
  `claude/session-hook.ps1`) writes `persistent-session/live/<terminal>.json` and `ended/<id>.json`. Restore = pane now
  a plain shell started after Claude was last seen there (`snapshot.json`). See its README.md.
- `session-cache-refresh` (was "nudger"): keep-warm pings + snooze. Invisible runner block in my-layout
  (`{part:"runner"}`); popups `{part:"menu"}` (keep warm, work hours, ping) and `{part:"snooze"}`; palette entries.
  State in shared `"session-cache-refresh"` {warm:{session:true}, snooze:{terminal:{due,label}}, config};
  `.pinged` {terminal:ms} (project-tags glows the row), `.runner` heartbeat. Expiry from claude-status (expiry.js).
  Draft vs Claude's dim suggestion: `box.ps1` reads the box with styling via `hc attach --observe`. Sends without
  `--if idle` (core says "done" after a turn); pre-sets `herdr.seen`=turn+1 so the ping's reply is silent.
  project-tags rows: cache clock (left-click keep warm, right-click menu, waving colors while kept warm),
  Snooze… in the agent menu, yellow snoozed rows, 2 s glow after a ping.
- Restructured 2026-12-03 from 10 `my-*`-style mods; rollback point: git tag `pre-restructure`.

- Layout `my-layout` (clone of `main`) uses `project-tags` for the agents list, tab bar and pane headers.
  Spaces sidebar is the shipped `spaces`.
- Claude sessions keep their tag: project-tags (agents) mirrors each Claude session's `herdr.project` in
  `data/project-tags/sessions.json` ({session_id: project, "" = none}; `tagstore.js`, one cache per mod) and puts it back
  on whatever terminal the session runs in (resume after reboot, other pane). Picker and group rename write it directly.
- Agent project = terminal label `herdr.project` (manual), else repo name of its cwd (else folder name),
  through renames in shared `"projects".alias`. Colors in shared `"projects".colors`.
  `project-tags` (agents) computes and publishes `{address: project}` in shared `"projects.of"`; project-tags (tabs)/project-tags (pane) read it.
- `project-tags` (picker) popup (props `{terminal}`) sets/clears the label. Opened by right-click on agent row,
  click on the project chip in pane headers or tab pills.
- Agents list sort "Grouped by project" is default (shared `"project-tags.sort"`). Group header: click folds,
  double-/right-click or pencil renames, color dot cycles color.
- Person's projects often share one folder, so manual tags matter.

## Claude Code status → Herdr

- Repo copies + installer: `claude/statusline.ps1`, `claude/install.ps1` (copies the status line and both hook
  scripts to ~/.claude, registers them in settings.json; idempotent). Edit the repo copy, then rerun the installer.

- Claude Code's `statusLine` (in `~/.claude/settings.json`) runs `~/.claude/statusline.ps1` with Windows
  PowerShell 5.1 (`powershell`, not `pwsh`). Keep that script ASCII-only: 5.1 reads BOM-less files as ANSI,
  so literal `│`/`⎇` break parsing; build them with `[char]0x2502` etc.
- Shows: model │ folder │ git branch │ ctx % │ cost │ 5h/7d rate limits, plus the caveman badge (inlined:
  the plugin's own script path contains a version hash). Old statusline backed up in
  `~/.claude/settings.json.before-statusline`.
- On every update it also writes `~/.config/herdr-app/claude-status/<session_id>.json`:
  `{updated (ms), terminal (HC_TERMINAL_ID, e.g. "t1h"), session_id, cwd, branch, model, model_id, version,
  context (%), ctx_tokens (input + cache writes + cache reads of last request), ctx_size, cost_usd,
  five_hour, seven_day, raw}`. `raw` is Claude Code's full statusline JSON.
  Match to Herdr agents by `terminal` = local terminal address. Files are never cleaned up: mods should
  ignore stale ones (old `updated`, or terminal no longer in `terminals()`).
- No mod reads this yet (planned: show it in Herdr). Read it with `readTextFile` and watch the folder with `watchFolder`.
- `project-tags` (menu) popup (right-click agent row): "Start new session with same tag" (tab.new in same space/folder,
  same agent; project-tags (agents) labels the new terminal via shared `"projects.launch"`), "Change project…", "Copy session ID" (Claude only: newest claude-status/*.json whose `terminal` matches, written by ~/.claude/statusline.ps1; Set-Clipboard), "Close session" (confirm, then pane.close).
- Tab close asks first: project-tags (tabs) × and `ctrl-shift-w` (`project-tags.close-tab`, keys.json) and `spaces-rightclick-menu` (menu)
  (clone of `menu`, used for tab right-click) open the shipped `confirm` dialog, then `tab.close {confirmed:true}`.
  Pane close (pane header ×, ctrl-shift-x) asks only for a Claude pane (persistent-session dialog); a tab with Claude gets that dialog instead of `confirm`.
- `editor-panel` mod (mine): pane mod `{file, line?}`, editable EditorState, Ctrl+S saves (keys.json `"mod:editor-panel"` → `editor-panel.save`),
  writeTextFile with the loaded text as `expected` (refuses if changed on disk; Reload button). Re-reads its file every second: disk changes
  replace only the changed span + blue border pulse; with unsaved changes it keeps them and shows "Changed on disk". Opened by:
  Ctrl+click on a text-file path (`link.js`, in my-layout `link_handlers`; Herdr skips backslash and bare-name paths, so backslash C: paths never reach it), and project-tags (menu) "Open <file>" (3 most recent files) from
  the Claude transcript tail (Write/Edit file_path, C:\ paths in replies, bare names matched to a full path the session used
  or found in its cwd; `hc read` is unreliable for Claude's fullscreen
  view), else last path on screen. Split opens right of the agent's pane, unless the tab already has an editor
  without unsaved changes: then openers set shared `"editor.open" {pane, file, line, at}` and that editor switches
  file (and renames its pane to the file name). Editors publish shared `"editor.state" {[pane]: {file, orig, dirty}}`;
  a mod isn't told its pane id, so each copy claims one (focused editor pane > state.orig match > only one).
  Editor copies in hidden tabs don't run until shown.
  Editor panel: my-layout `panel-body` stack has an `editor` block (props `{panel:true}`, pane id "panel"), toggled by
  project-tags (tabs)' "Editor" button like Files/Changes. Link clicks and project-tags (menu) Open go there first (shared `"editor.open"
  {pane:"panel"}` + layout.select/show), falling back to tab editor/split only when the panel has unsaved changes.
- `spaces-rightclick-menu` (clone of `spaces`, used in my-layout): only change is its right-click menu opens `spaces-rightclick-menu` (menu)
  (height 290) instead of `menu`; `spaces-rightclick-menu` (menu)'s space items start with "New tab" (`tab.new {space}`).
- project-tags (agents) rows: icon is the space's avatar (program icon when grouped by space) (letter on its `space.colors` color, as spaces-rightclick-menu draws it), name is
  the agent's description (title); space and program are in the tooltip. Falls back to program/space name when the
  title is empty or just a tab number.
- project-tags (agents) "Grouped by space": space header (avatar tile + name, like spaces-rightclick-menu rows) > project subheaders (same projectHeader: fold, color, rename; indented
  10px) > agents. A project can head several spaces, so rename edits only the header it started from (`editingGroup`).
- `files-searchable` (clone of `files`, used in my-layout's panel): a file picker only, list and scroll kept. Clicking a local
  file opens it in an editor pane in the shown tab (the tab's clean editor switches via shared `"editor.open" {pane}`,
  else `pane.split` right of its terminal), beside the list. A focused mod pane doesn't change the listed folder
  (uses its tab's terminal folder). Search box: whitespace words matched in paths over `git ls-files --cached --others
  --exclude-standard` (else a recursive listing skipping .git/node_modules/bin/obj), list prefetched per folder (refreshed after 30 s, kept if unchanged), sorted by length and lowercased once; filter memoized, typing more narrows at once, other edits debounce 120 ms; results in a v_virtual_list (no cap; on_item_click opens); folder refresh paused while searching. Esc/x clears.
  Remote spaces keep the shipped read-only preview (the editor reads local files only).
- Git from mods: stale Scoop shims (`C:\ProgramData\scoop\shims\git.*`, target uninstalled) used to come first on
  Herdr's PATH, so `exec("git", ...)` exited 2 with no output. Removed 2026-12-03; `git` is now
  `C:\Program Files\Git\cmd\git.exe`. `files-searchable` keeps a fallback to that path (`git()` helper) as a safety net.
