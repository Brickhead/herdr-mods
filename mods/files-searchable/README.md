# files-searchable

Herdr's Files panel as a fast, searchable file picker. The list stays put while you open files.

## Using it

- **Click a folder** to expand it. **Click a file** to open it beside your terminal in
  [editor-panel](../editor-panel/README.md); later clicks reuse that editor unless it has unsaved
  changes. Without editor-panel installed, files open in a read-only preview inside the panel.
- **Search:** type in *Search files…*. Every word must appear in the path; name matches first,
  shortest first. Typing more narrows instantly; Esc or × clears. Stays fast on 100k+ file repos.
- **Right-click** a file or folder (tree or results): *Show in Explorer* (Finder on macOS).
- Git status letters (M / A / D / U) at the right of each row.

## Layout

```json
{ "id": "files", "type": "block", "content": { "mod": "files-searchable" } }
```

In this setup it's the `files` child of the side panel's `panel-body` stack, toggled by the tab
bar's Files button.

## How it works

- The listed folder is the focused terminal's folder (a focused mod pane uses its tab's terminal).
- The full file list comes from `git ls-files --cached --others --exclude-standard`, else a
  recursive listing skipping `.git`, `node_modules`, `bin`, `obj`. It's prefetched per folder and
  refreshed after 30 s if it changed.
- Results are a `v_virtual_list`: only visible rows are built, however many match.
- If `git` on PATH can't start (a stale shim), it falls back to `C:\Program Files\Git\cmd\git.exe`.
- `{menu: absolutePath}` props open the same mod as its right-click popup.
- Remote spaces: list and read-only preview only (no editor, no Explorer).

## Runs

`git`, `powershell` (listing fallback on Windows), `explorer.exe` / `open` / `xdg-open`.
