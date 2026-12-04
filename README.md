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

Each works on its own in a layout.

**Tip:** for Ctrl+click on file names in agent output, tell your agent to print file links as
`[name](file:///C:/full/path)`. Herdr can't click backslash paths or bare names. The instruction to
paste into your `CLAUDE.md` / `AGENTS.md` is in
[editor-panel's README](mods/editor-panel/README.md#make-your-agents-print-clickable-file-links).

See [RECIPE.md](RECIPE.md) for what it does and how it's built.

## Install

Tell your agent in Herdr:

> Read ~/.config/herdr-app/AGENTS.md, then add this layout: github.com/Brickhead/herdr-mods

Or copy `layouts/my-layout.json` and the `mods/` folders into `~/.config/herdr-app/`, merge `keys.json`,
and switch with `ctrl-shift-l`.
