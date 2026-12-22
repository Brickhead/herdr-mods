# editor-panel

A small built-in editor with syntax colors and line numbers, for files your agents mention.

## Where it shows

- **Side panel:** a block with `{panel: true}`. In this setup it's the `editor` child of
  `panel-body`, toggled by the tab bar's Editor button.
- **Pane:** split beside a terminal with `pane.split {mod: "editor-panel", props: {file, line?}}`.
- **Ctrl+click** a text-file link in a terminal opens it in the panel, or in an editor pane if the
  panel has unsaved changes. Only some paths are clickable; see
  [Make your agents print clickable file links](#make-your-agents-print-clickable-file-links).

```json
{ "id": "editor", "type": "block", "content": { "mod": "editor-panel", "props": { "panel": true } } }
"link_handlers": ["editor-panel"]
```

## Using it

- Header: file name, ● when unsaved, full path, **Reload** and **Save**.
- **Follows the disk:** when an agent (or anything else) changes the open file, the editor updates within
  about a second and its border pulses blue once. With unsaved changes yours are kept and the header
  says "Changed on disk"; Reload takes the version on disk.
- **Ctrl+S** saves. A save is refused (toast) if the file changed on disk since it was loaded:
  Reload, then save again.

In [keys.json](keys.json): merge it into your `~/.config/herdr-app/keys.json`.

```json
"mod:editor-panel": { "ctrl-s": "editor-panel.save" }
```

## Make your agents print clickable file links

Herdr only hands a path to link handlers when it can resolve it to a real file. It **skips**:

| Agent prints | Clickable? | Why |
|---|---|---|
| `C:\Dev\app\src\main.ts` | no | backslash paths are skipped |
| `main.ts` | no | a bare file name has no folder to resolve against |
| `src/main.ts` | sometimes | only if it exists relative to the terminal's current folder |
| `C:/Dev/app/src/main.ts` | usually | plain forward-slash absolute path; a `:line` suffix is understood |
| `[main.ts](file:///C:/Dev/app/src/main.ts)` | yes (recommended) | a file URI; renders as just `main.ts` in Markdown-aware agents like Claude Code |

Agents on Windows naturally print backslash paths or bare names, so most of their file mentions
aren't clickable. The fix is to tell them how to write paths. Add this to your agent's instructions
file: `~/.claude/CLAUDE.md` for Claude Code (all projects), or a project's `AGENTS.md` /
`CLAUDE.md` for one repo:

```markdown
- Every time you mention a file to the user, write it as a markdown link with its name as the text
  and its full path as a file URI with forward slashes:
  `[main.ts](file:///C:/Dev/app/src/main.ts)`. Never a bare file name and never a backslash path.
  This applies to every mention, not only the first, and in tables and lists too. The terminal
  shows only the name, and Ctrl+click opens the file in the Herdr app's editor.
- Inside code blocks (commands, scripts) write plain paths as the code needs them; links don't
  render there.
```

On macOS / Linux the same rule works with `file:///Users/me/app/src/main.ts`; backslashes aren't an
issue there, but bare names still are.

## For other mods

Open a file in an existing editor instead of a new split:

- shared `"editor.state"` `{[pane]: {file, orig, dirty}}`: every editor's file. The panel's pane id is `"panel"`.
- set shared `"editor.open"` `{pane, file, line, at: Date.now()}`: that editor switches to the file.

[files-searchable](../files-searchable/README.md) and [project-tags](../project-tags/README.md)
(Open recent files) use this.

## Files

- `main.js` the editor.
- `link.js` the Ctrl+click handler.
- `mod.json` the link pattern (text and code file extensions).
