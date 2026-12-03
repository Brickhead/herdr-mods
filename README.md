# Project herd: a Herdr layout

My [Herdr](https://herdr.dev) setup: the agents list grouped by project tag, a per-agent right-click menu,
a Files panel with fast search, and a small built-in editor for files agents mention.

## Mods

| Mod | What it does |
|---|---|
| [project-tags](mods/project-tags/README.md) | Agents grouped by project tag; project chips on tabs and panes; agent right-click menu |
| [files-searchable](mods/files-searchable/README.md) | Files panel as a fast searchable picker; right-click Show in Explorer |
| [editor-panel](mods/editor-panel/README.md) | Small editor in the side panel or a pane; Ctrl+click file links |
| [spaces-rightclick-menu](mods/spaces-rightclick-menu/README.md) | Spaces sidebar whose menu adds New tab and asks before closing |

Each works on its own in a layout.

See [RECIPE.md](RECIPE.md) for what it does and how it's built.

## Install

Tell your agent in Herdr:

> Read ~/.config/herdr-app/AGENTS.md, then add this layout: github.com/Brickhead/herdr-mods

Or copy `layouts/my-layout.json` and the `mods/` folders into `~/.config/herdr-app/`, merge `keys.json`,
and switch with `ctrl-shift-l`.
