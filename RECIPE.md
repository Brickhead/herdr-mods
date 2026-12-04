# Project herd

A Herdr layout for people running many coding agents across a few repos. It is a clone of
Herdr's `main` layout. The agents list groups agents by **project**, a tag you set per agent,
which falls back to the repo name. Each agent row shows the agent's own description, not
"Claude". Files in the side panel is a fast file picker with search. Clicking a file, or
Ctrl+clicking a file link in a terminal, opens it in a small built-in editor next to your
shell. Right-clicking an agent gives you per-agent actions: a new session with the same tag,
change project, open the files it just wrote, copy its Claude session ID, and close.


## What you see

Left to right:

1. **Sidebar** (268px, `chrome`), top to bottom:
   - Herdr's brand bar (`workspace-chrome`, 46px).
   - **Spaces** (`spaces-rightclick-menu`, weight 1): Herdr's spaces list. The only change is its
     right-click menu, which starts with **New tab** in that space.
   - **Agents** (`project-tags` (agents), weight 1). A sort button in the header picks one of:
     - **Grouped by project** (default). Each project header is a colored dot (6 colors:
       `#22a99a #e3814f #5b8def #8b7cf6 #3fae6a #d9649a`), the name and a count. Agents
       sit under it.
     - **Priority**: blocked, done, working, idle sections.
     - **Grouped by space**. Each space header looks like its row in Spaces: an 18px
       rounded tile in the space's color with its first letter, then the name at 13px
       medium. Project subheaders are indented 10px under it, and agents under those.
   - Each agent row has:
     - A 16px tile: the space's avatar, or the program icon when grouped by space.
     - The agent's description (its terminal title) as the name. If the title is empty or
       only a tab number, the program or space name is shown instead.
     - Age, and a status ring or spinner.
     - A tooltip with space · program · project.
   - Herdr's footer (`workspace-chrome`, 69px).
2. **Work column**:
   - **Tab bar** (`project-tags` (tabs), 42px):
     - Tabs are pills with a program icon, the name, and a project chip tinted in the
       project's color.
     - The right side has **Files**, **Changes** and **Editor** buttons, which toggle the
       side panel.
     - Window buttons are drawn here (`titlebar: "none"`).
   - **Main area**: the active tab's panes as cards. Each card has a `project-tags` (pane) header with
     the program icon, the name, a project chip, the folder, status, and split, zoom and
     close buttons.
   - **Side panel** (368px, hidden until toggled). It is a stack with three children:
     - **Files** (`files-searchable`):
       - A "Search files…" input and the folder tree below it. Git status letters
         (M/A/D/U) appear at each row's right.
       - Typing replaces the tree with a flat list: name, then folder (dim).
     - **Changes**: Herdr's shipped `changes` panel.
     - **Editor** (`editor-panel` with `{panel: true}`):
       - A 30px header with the file name, a ● when there are unsaved changes, the full
         path (dim), and **Reload** and **Save** buttons.
       - Below the header is the editable file with syntax colors and line numbers.
3. **Status bar** (`workspace-status`, 28px).

## How it behaves

- **Agent status:**
  - Working agents show a spinning ring.
  - Blocked and done agents show a dot in `blocked` / `done` colors on rows, tab pills and
    pane headers.
  - A project header or space header folded shut shows the most urgent status of its
    agents.
  - Navigating agents with alt-↑/↓ follows the list's order (`setAgentOrder`).
- **Project tags:**
  - Right-click an agent and pick **Change project…**, or click the project chip on a tab
    pill or pane header. Either opens `project-tags` (picker).
  - Picking a project writes the terminal label `herdr.project`. "From folder" removes the
    label.
  - Project headers: click folds, double-click or right-click renames, the dot cycles the
    color.
- **Agent menu** (right-click a row, `project-tags` (menu)):
  - **Start new session with same tag**: a new tab in the same space and folder, running
    the same agent, tagged with the same project.
  - **Fork session** (Claude only): a new tab in the session's folder running
    `claude --resume <id> --fork-session -n "<title> (fork)"`, tagged with the same project.
  - **Change project…** opens the project picker described above.
  - **Open <file>** (up to 3): the files the agent most recently wrote or named, read from
    the Claude transcript tail. Bare file names resolve to a path the session used or to a
    file in its folder.
  - **Subagents** (Claude only, with `claude-subagents`): running ones, then up to 3 finished; click
    opens the viewer beside the agent. The row shows a branch icon and count while any run.
  - **Copy session ID** (Claude only) copies the ID to the clipboard.
  - **Close session** asks first, then closes the pane.
- **Files panel:**
  - Clicking a folder expands it. Clicking a file opens it in an editor pane split to the
    right of the tab's terminal. Later clicks reuse that editor unless it has unsaved
    changes.
  - Right-click a file or folder (tree or search results): **Show in Explorer** (`files-searchable` (menu)
    popup, `explorer.exe /select,`).
  - The list keeps its scroll and open folders. Focusing the editor pane does not change
    the listed folder.
  - Search:
    - Each word you type must appear in the path. Name matches come first, shortest first.
    - Typing more narrows instantly. Backspace waits 120ms.
    - Esc or × clears the search.
- **Ctrl+click** a text-file link in a terminal (the `editor-panel` link handler) opens it in the
  **Editor panel**. If that panel has unsaved changes, the file goes to an editor pane
  instead.
- **Editor saving:**
  - Ctrl+S saves (`mod:editor-panel`).
  - A save is refused with a toast if the file changed on disk since it was loaded. Reload,
    then save again.
- **Closing tabs:** closing a tab asks first. This applies to the ×, `ctrl-shift-w`, and the
  tab menu. Closing a pane doesn't ask.

## Built from

- **`layouts/my-layout.json`** (cloned from `main` 0.1.18):
  - Tree: row [sidebar column [brand, column [spaces, agents], footer], work column [tabs,
    row [main tab block with `pane.header: project-tags {part: pane}`, panel column [stack `panel-body`
    [files, changes, editor]]], status]].
  - `link_handlers: ["editor-panel"]`.
- **Mods** (6; each works on its own in a layout. Several are clones of shipped mods; one mod can
  fill several blocks: `main.js` picks a part from `props`, like the shipped `win98`):
  - `project-tags`, parts by `props.part`:
    - none: the agents list (null props, so it keeps one localStorage). It computes each agent's
      project and publishes it in shared `"projects.of"` `{address: project}`. It owns the colors and
      renames in shared `"projects"` `{colors, alias}`, the sort in `"project-tags.sort"` (its popup:
      `{sortMenu: true}`), and launches in `"projects.launch"`.
    - `"tabs"`: tab bar (clone of `tabs`) with project chips, panel toggles (`layout.select` /
      `layout.show` on `panel-body`; Editor only when the layout has an `editor` block) and window
      buttons. Handles `project-tags.close-tab`.
    - `"pane"`: pane header (clone of `pane`) with a project chip, as the tab block's `pane.header`.
    - `"picker"` (popup, `{terminal}`, 260×340) and `"menu"` (agent right-click popup, `{terminal}`,
      260×290).
    - `core.js`: the shared color table. Parts are plain classes; only `main.js` extends `View`.
  - `spaces-rightclick-menu` (clones of `spaces` + `menu`): the spaces list (null props) and the
    right-click menu for spaces and tab pills (`{tab, target}`), with "New tab" (`tab.new {space}`) and
    close confirmation through the shipped `confirm` dialog.
  - `files-searchable` (clone of `files`):
    - The full file list comes from `git ls-files --cached --others --exclude-standard`,
      else a recursive listing.
    - Results render in a `v_virtual_list` with `on_item_click` / `on_item_secondary_click`.
    - `{menu: path}`: its right-click popup, Show in Explorer / Finder.
    - Opens files in `editor-panel` when that mod exists, else in its own read-only preview.
  - `claude-subagents`: `{file}` = viewer of one subagent's `agent-<id>.jsonl` (live, polls 2 s
    until its `.meta.json` says `finished`); no props = list of every Claude agent's subagents.
    Reads `~/.claude/projects/<project>/<session>/subagents/`.
  - `form-questions`: invisible floating block (root `floating`, bottom/end) watching
    `~/.config/herdr-app/questions/`; `{id}` = the question dialog. A Claude Code `PreToolUse` hook on
    `AskUserQuestion` (`claude/form-questions.ps1`) writes the request and returns the answers via
    `updatedInput`. Opens at once when the asking agent's tab shows, else a toast with `agent.focus`.
  - `editor-panel`:
    - A pane mod `{file, line?}`, or the panel `{panel: true}`, built on
      `EditorState` / `Editor`. Ctrl+S: keys `"mod:editor-panel": {"ctrl-s": "editor-panel.save"}`.
    - Openers set shared `"editor.open" {pane, file, line, at}`. Editors publish
      `"editor.state" {[pane]: {file, orig, dirty}}`.
- **Programs it runs:** `git`, `powershell` (listing fallback, transcript tail,
  Set-Clipboard), and `hc read` (screen fallback for Open).

## Watch out

- **Fork session** and **Copy session ID** need a Claude Code `statusLine` script that writes
  `~/.config/herdr-app/claude-status/<session_id>.json` containing at least
  `{updated, terminal: $env:HC_TERMINAL_ID, session_id, cwd}`. Without it, these items are
  hidden.
- **Open <file>** reads `~/.claude/projects/<slug>/<session>.jsonl`, so it is Claude Code
  only.
- **Mod panes aren't told their pane id.** Each editor copy claims one: the focused editor
  pane, else the pane whose saved state matches its file, else the only one. Editor copies
  in hidden tabs don't run until shown.
- **Herdr skips backslash and bare-name paths** for Ctrl+click, and agents on Windows print
  mostly those, so few file mentions are clickable out of the box. Tell the agent to print file
  links as markdown `[name](file:///C:/path/name)`: add the instruction from
  [editor-panel's README](mods/editor-panel/README.md#make-your-agents-print-clickable-file-links)
  to `~/.claude/CLAUDE.md` or the project's `AGENTS.md`.
- **Virtual list rows can't have handlers.** Use `on_item_click`. A plain list of
  thousands of rows re-renders on every app change and lags.
- **`git` on Windows:** a stale Scoop shim on PATH makes `exec("git")` exit 2 with no
  output. `files-searchable` falls back to `C:\Program Files\Git\cmd\git.exe`.
- **Windows-leaning.** It is built and tested on Windows: PowerShell is used for
  listings, the clipboard and the transcript tail.

## Done when

- Grouped by project shows each project header with its agents. Right-click → Change
  project… moves an agent to another header.
- Right-click → Start new session with same tag opens a new tab whose agent appears under
  the same project.
- Clicking **Files** opens the panel. Clicking a file splits an editor pane beside the
  terminal while the list stays put. Clicking a second file switches the same editor.
- Typing in "Search files…" in a ~10k-file repo shows matches as you type.
- Ctrl+click a `file:///` link in Claude's output opens the Editor panel with that file.
  Editing it and pressing Ctrl+S writes the file.
- Closing a tab with × asks for confirmation.
