# Project herd: a Herdr layout

My [Herdr](https://herdr.dev) setup: the agents list grouped by project tag, a per-agent right-click menu,
a Files panel with fast search, and a small built-in editor for files agents mention.

## Mods

| Mod | What it does |
|---|---|
| [project-tags](mods/project-tags/README.md) | Agents grouped by project tag; project chips on tabs and panes; agent right-click menu |
| [files-searchable](mods/files-searchable/README.md) | Files panel as a fast searchable picker; right-click Show in Explorer |
| [editor-panel](mods/editor-panel/README.md) | Small editor in the side panel or a pane; Ctrl+click file links |
| [claude-subagents](mods/claude-subagents/README.md) | See what Claude Code's subagents are doing: a live, read-only viewer and a list |
| [form-questions](mods/form-questions/README.md) | Agents' questions as a clickable dialog instead of the terminal form (Claude Code hook included) |
| [spaces-rightclick-menu](mods/spaces-rightclick-menu/README.md) | Spaces sidebar whose menu adds New tab and asks before closing |
| [persistent-session](mods/persistent-session/README.md) | Claude sessions come back after a reboot; closing one asks Close / Archive / Delete; searchable session archive |
| [session-cache-refresh](mods/session-cache-refresh/README.md) | Keeps chosen Claude sessions' prompt cache warm in your work hours; snooze agents with a reminder |

Each works on its own in a layout.

**Tip:** for Ctrl+click on file names in agent output, tell your agent to print file links as
`[name](file:///C:/full/path)`. Herdr can't click backslash paths or bare names. The instruction to
paste into your `CLAUDE.md` / `AGENTS.md` is in
[editor-panel's README](mods/editor-panel/README.md#make-your-agents-print-clickable-file-links).

See [RECIPE.md](RECIPE.md) for what it does and how it's built.

## Install

Tell your agent in Herdr:

> Read ~/.config/herdr-app/AGENTS.md, then add this layout: github.com/Brickhead/herdr-mods

Or copy `layouts/my-layout.json` and the `mods/` folders into `~/.config/herdr-app/`, merge each mod's
`keys.json` (project-tags, editor-panel) into your own, and switch with `ctrl-shift-l`.

### Claude Code part (Windows, PowerShell 7)

Several mods read what Claude Code writes: which session runs in which terminal (project tags, subagents,
resume after reboot) and questions for the dialog. That needs a status line script and two hooks in
`~/.claude`. Copy the `claude/` folder too, then run:

```powershell
pwsh -NoProfile -File ~/.config/herdr-app/claude/install.ps1
```

It copies [statusline.ps1](claude/statusline.ps1) and the hook scripts to `~/.claude`, and registers
them in `~/.claude/settings.json` (backed up first). A status line of your own is kept unless you add
`-Force`. Running it again updates the scripts and adds only what's missing. Start new Claude sessions
afterwards; Claude Code loads new hooks only then.
