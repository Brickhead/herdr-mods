# claude-subagents

See what Claude Code's subagents (the Agent tool, foreground and background) are doing, read-only.
They run inside Claude's process, not as terminals, so Herdr can't see them by itself; this mod
reads the files Claude Code writes for each one.

## Parts

| props | What |
|---|---|
| `{file}` | **Viewer:** one subagent's conversation, live while it runs. The task it got, its messages as Markdown, tool calls folded to one line (`▸ Bash  git status`), the first line of each result. Header: description, type · model · background/foreground · running/done. |
| *(none)* | **List:** every Claude agent on this computer with its subagents (running ones, then the last 5 finished). Click one to open its viewer beside that agent. |

```json
{ "id": "subagents", "type": "block", "content": { "mod": "claude-subagents" } }
```

Open a viewer from another mod:

```js
run("pane.split", { direction: "right", pane, mod: "claude-subagents", props: { file } });
```

[project-tags](../project-tags/README.md) uses it: a branch icon on the agent's row (count while
subagents run) that drops their list down under the row.

## Where the data comes from

- `~/.claude/projects/<project>/<session>/subagents/agent-<id>.meta.json`: `description`,
  `agentType`, `model`, `requestShape` (`background`), and `finished: true` once done (missing
  while it runs).
- `agent-<id>.jsonl` beside it: the conversation, written as it goes.
- Which session a terminal runs: `~/.config/herdr-app/claude-status/<session_id>.json`, written by
  a Claude Code `statusLine` script with `{updated, terminal: $env:HC_TERMINAL_ID, session_id, cwd}`.
  **Without that script the list is empty** (the viewer still works on a file).

## Limits

- Read-only: you can't message a subagent; only its parent can.
- Local Claude agents only.
- If Claude Code is killed while a subagent runs, its file never gets `finished` and it shows as
  running until that session is gone.
- The viewer shows the newest 400 entries and polls every 2 s until the subagent is done; the
  list polls every 4 s.
- These file formats are Claude Code's internals and may change between versions.

## Files

- `main.js` both parts.
- `scan.js` reads the files. An identical copy is in `project-tags` (mods can't import across
  folders): keep them the same.
