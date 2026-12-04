# Persistent sessions

Claude Code sessions survive reboots, and closing one asks what to keep.

- **Restore.** After a reboot (or a herdr-core crash) every pane that was running Claude Code gets
  `claude --resume <id>` in the same pane, a few seconds after Herdr starts. A toast says how many.
- **Close dialog.** Closing a pane or tab that runs Claude (pane header ×, Ctrl+Shift+X, tab ×,
  Ctrl+Shift+W, agent menu "Close session", right-click Close pane / Close) asks:
  - **Close**: ends it; the transcript stays where `claude --resume` finds it.
  - **Archive**: ends it and moves the transcript to `~/.claude/archive/<project>/`.
  - **Delete**: ends it and sends the transcript to the Recycle Bin (click twice).
  Panes and tabs without Claude close as before.
- **Session archive** (command palette): archived sessions, filtered as you type; from 3 characters
  it also searches inside the conversations. Resume moves one back and opens it in a new tab;
  Delete sends it to the Recycle Bin.

## How it knows

- Which session a terminal runs: `persistent-session/live/<terminal>.json` from the SessionStart hook
  (exact, immediate), else the newest `claude-status/<session_id>.json` from `~/.claude/statusline.ps1`.
- `persistent-session/snapshot.json`: every 5 s the restore part notes, per pane running Claude, its
  session and since when (`at`). A pane that now runs a plain shell **whose process started after `at`**
  was lost (reboot, core crash) and gets `claude --resume <id>` (with a `cd` first if the shell is
  elsewhere). A shell older than `at` is the one Claude ran in, so Claude ended there and nothing
  happens. A herdr-core update keeps the shells, so it never resumes anything.
- Sessions ended on purpose: `persistent-session/ended/<id>.json`, written by the SessionEnd hook and by
  the close dialog. It blocks a resume only if newer than `at` and its reason isn't `other` (a shutdown
  ends sessions that way). A later `other` never replaces a deliberate reason.
- Hook script: `claude/session-hook.ps1`, installed as `~/.claude/hooks/persistent-session-hook.ps1` for
  SessionStart and SessionEnd. Sessions started before the hook existed rely on the status line only.
- Archive/Delete: the dialog queues a job (shared `persistent-session.jobs`); the restore part waits
  until the pane's terminal has ended, then runs `ops.ps1`. Nothing is overwritten; a failed folder
  move puts the transcript back; the Recycle Bin call shows no dialogs.

## Parts (props.part)

- `restore`: invisible floating block (my-layout `floating`, id `persistent-session`)
- `close`: the dialog `{ pane | tab, label? }`, opened by project-tags' and spaces-rightclick-menu's `askClose`
- none: Session archive panel (`mod.open`)

`ops.ps1` does the file work (archive, delete, unarchive, list, search) and prints JSON.
