# Local setup notes

- Layout `my-layout` (clone of `main`) swaps in `my-agents`, `my-tabs`, `my-pane` (clones) to show agent projects.
  Spaces sidebar is the shipped `spaces`.
- Agent project = terminal label `herdr.project` (manual), else repo name of its cwd (else folder name),
  through renames in shared `"projects".alias`. Colors in shared `"projects".colors`.
  `my-agents` computes and publishes `{address: project}` in shared `"projects.of"`; my-tabs/my-pane read it.
- `project-pick` popup (props `{terminal}`) sets/clears the label. Opened by right-click on agent row,
  click on the project chip in pane headers or tab pills.
- Agents list sort "Grouped by project" is default (shared `"my-agents.sort"`). Group header: click folds,
  double-/right-click or pencil renames, color dot cycles color.
- Person's projects often share one folder, so manual tags matter.

## Claude Code status → Herdr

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
- `agent-menu` popup (right-click agent row): "Start new session with same tag" (tab.new in same space/folder,
  same agent; my-agents labels the new terminal via shared `"projects.launch"`), "Change project…", "Copy session ID" (Claude only: newest claude-status/*.json whose `terminal` matches, written by ~/.claude/statusline.ps1; Set-Clipboard), "Close session" (confirm, then pane.close).
- Tab close asks first: my-tabs × and `ctrl-shift-w` (`my-tabs.close-tab`, keys.json) and `my-menu`
  (clone of `menu`, used for tab right-click) open the shipped `confirm` dialog, then `tab.close {confirmed:true}`.
  Pane close (pane header ×, ctrl-shift-x) does not ask.
- `editor` mod (mine): pane mod `{file, line?}`, editable EditorState, Ctrl+S saves (keys.json `"mod:editor"` → `editor.save`),
  writeTextFile with the loaded text as `expected` (refuses if changed on disk; Reload button). Opened by:
  Ctrl+click on a text-file path (`link.js`, in my-layout `link_handlers`; Herdr skips backslash and bare-name paths, so backslash C: paths never reach it), and agent-menu "Open <file>" (3 most recent files) from
  the Claude transcript tail (Write/Edit file_path, C:\ paths in replies, bare names matched to a full path the session used
  or found in its cwd; `hc read` is unreliable for Claude's fullscreen
  view), else last path on screen. Split opens right of the agent's pane, unless the tab already has an editor
  without unsaved changes: then openers set shared `"editor.open" {pane, file, line, at}` and that editor switches
  file (and renames its pane to the file name). Editors publish shared `"editor.state" {[pane]: {file, orig, dirty}}`;
  a mod isn't told its pane id, so each copy claims one (focused editor pane > state.orig match > only one).
  Editor copies in hidden tabs don't run until shown.
  Editor panel: my-layout `panel-body` stack has an `editor` block (props `{panel:true}`, pane id "panel"), toggled by
  my-tabs' "Editor" button like Files/Changes. Link clicks and agent-menu Open go there first (shared `"editor.open"
  {pane:"panel"}` + layout.select/show), falling back to tab editor/split only when the panel has unsaved changes.
- `my-spaces` (clone of `spaces`, used in my-layout): only change is its right-click menu opens `my-menu`
  (height 290) instead of `menu`; `my-menu`'s space items start with "New tab" (`tab.new {space}`).
- my-agents rows: icon is the space's avatar (program icon when grouped by space) (letter on its `space.colors` color, as my-spaces draws it), name is
  the agent's description (title); space and program are in the tooltip. Falls back to program/space name when the
  title is empty or just a tab number.
- my-agents "Grouped by space": space header (avatar tile + name, like my-spaces rows) > project subheaders (same projectHeader: fold, color, rename; indented
  10px) > agents. A project can head several spaces, so rename edits only the header it started from (`editingGroup`).
- `my-files` (clone of `files`, used in my-layout's panel): a file picker only, list and scroll kept. Clicking a local
  file opens it in an editor pane in the shown tab (the tab's clean editor switches via shared `"editor.open" {pane}`,
  else `pane.split` right of its terminal), beside the list. A focused mod pane doesn't change the listed folder
  (uses its tab's terminal folder). Search box: whitespace words matched in paths over `git ls-files --cached --others
  --exclude-standard` (else a recursive listing skipping .git/node_modules/bin/obj), list prefetched per folder (refreshed after 30 s, kept if unchanged), sorted by length and lowercased once; filter memoized, typing more narrows at once, other edits debounce 120 ms; results in a v_virtual_list (no cap; on_item_click opens); folder refresh paused while searching. Esc/x clears.
  Remote spaces keep the shipped read-only preview (the editor reads local files only).
- Git from mods: stale Scoop shims (`C:\ProgramData\scoop\shims\git.*`, target uninstalled) used to come first on
  Herdr's PATH, so `exec("git", ...)` exited 2 with no output. Removed 2026-12-03; `git` is now
  `C:\Program Files\Git\cmd\git.exe`. `my-files` keeps a fallback to that path (`git()` helper) as a safety net.
