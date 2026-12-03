# editor-panel

A small built-in editor with syntax colors and line numbers, for files your agents mention.

## Where it shows

- **Side panel:** a block with `{panel: true}`. In this setup it's the `editor` child of
  `panel-body`, toggled by the tab bar's Editor button.
- **Pane:** split beside a terminal with `pane.split {mod: "editor-panel", props: {file, line?}}`.
- **Ctrl+click** a text-file link in a terminal opens it in the panel, or in an editor pane if the
  panel has unsaved changes. Herdr skips backslash and bare-name paths, so links must look like
  `[name](file:///C:/path/name)` or `C:/path/name`.

```json
{ "id": "editor", "type": "block", "content": { "mod": "editor-panel", "props": { "panel": true } } }
"link_handlers": ["editor-panel"]
```

## Using it

- Header: file name, ● when unsaved, full path, **Reload** and **Save**.
- **Ctrl+S** saves. A save is refused (toast) if the file changed on disk since it was loaded:
  Reload, then save again.

```json
"mod:editor-panel": { "ctrl-s": "editor-panel.save" }
```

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
