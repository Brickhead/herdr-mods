# form-questions

Questions from your agents as a **form**: a Herdr dialog with clickable options instead of typing
"1, 2b" in the terminal. Built for Claude Code's question tool (`AskUserQuestion`), but anything
that can write a JSON file can ask through it.

## What you see

- A dialog in your theme: who asks (agent name, program, space), then one block per question:
  - its header chip and question
  - option cards with a description; the *(Recommended)* option gets a badge
  - single choice (round marks) or *pick any* (square marks)
  - an **Other…** field for your own answer
  - a monospace preview under the options when the asker provides one (follows the hovered option)
- **Submit** (or Enter) when every question has an answer. **Answer in terminal** hands the
  questions back to the agent's own terminal form.
- It's a **window, not a modal**: drag it by its header (Herdr remembers where you left it). The
  terminal behind stays usable, so you can scroll back and read before answering.
- **Minimize** hides it: a pill with a pulsing **?** appears in the bottom-right corner
  ("<agent> asks 2 questions"); click it to bring the window back, with what you'd already picked
  or typed.

**Waiting agents:** the watcher publishes shared `"form-questions.waiting"` `{terminal: count}`.
[project-tags](../project-tags/README.md) uses it to show the same pulsing **?** instead of the
working spinner on the agent's row, tab pill and pane header (Claude reports "working" while it waits).

**When it opens:** at once if the asking agent's tab is on screen. Otherwise a toast
"<agent> asks 2 questions"; clicking it goes to that agent and the dialog opens. One dialog at a time,
oldest first.

## Setup

1. **The mod** in your layout as an invisible floating block (it only watches for questions):

   ```json
   "floating": [ { "id": "form-questions", "content": { "mod": "form-questions" }, "edge": "bottom", "align": "end" } ]
   ```

2. **For Claude Code:** copy [claude/form-questions.ps1](claude/form-questions.ps1) to
   `~/.claude/hooks/` and add to `~/.claude/settings.json`:

   ```json
   "hooks": {
     "PreToolUse": [
       { "matcher": "AskUserQuestion",
         "hooks": [ { "type": "command", "command": "pwsh -NoProfile -File C:/Users/<you>/.claude/hooks/form-questions.ps1", "timeout": 1800 } ] }
     ]
   }
   ```

   Then open `/hooks` once in a running session, or start a new one: Claude Code only picks up
   new hooks after you've seen them. Needs PowerShell 7 (`pwsh`).

## How it works

1. Claude calls `AskUserQuestion`. Before drawing its terminal form, Claude Code runs the hook with
   the questions on stdin.
2. The hook writes `~/.config/herdr-app/questions/<id>.json` with the questions and the asking
   terminal (`HC_TERMINAL_ID`), then waits.
3. This mod sees it, writes `<id>.seen` at once, and shows the dialog (or the toast).
4. Submit writes `<id>.answer.json`: `{ "answers": { "<question>": "<label>" } }` (several picks
   joined with `", "`; Other text as typed).
5. The hook returns it to Claude as `permissionDecision: "allow"` with
   `updatedInput: { questions, answers }`, so Claude Code skips its own form and Claude gets the
   answers as if you'd clicked in the terminal.

**Falls back to the terminal form** (the hook exits without output) when the terminal isn't
Herdr's, nothing writes `<id>.seen` within 3 s (Herdr closed, mod not in the layout), you choose
*Answer in terminal*, the hook errors, or about 30 minutes pass.

While waiting the hook rewrites `<id>.alive` every 2 s. If you interrupt Claude, the hook is killed;
the mod notices the stale heartbeat within ~10 s, closes the dialog and clears the files.

## Asking from anything else

Write the request, keep `<id>.alive` fresh, wait for the answer:

```json
// ~/.config/herdr-app/questions/q-<ms>-<n>.json   (id must match q-<digits>-<digits>)
{ "id": "q-1733312000000-42", "terminal": "t7", "at": 1733312000000,
  "questions": [ { "question": "Deploy where?", "header": "Deploy",
                   "options": [ { "label": "Staging (Recommended)", "description": "safe" },
                                { "label": "Production" } ],
                   "multiSelect": false } ] }
```

`terminal` (optional) names the asking terminal for the title and the "is its tab on screen" rule.
Delete your files when done.

## Files

- `main.js` the watcher (no props) and the dialog (`{id}`).
- `claude/form-questions.ps1` the Claude Code hook (a copy; the live one is in `~/.claude/hooks/`).
