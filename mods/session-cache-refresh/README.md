# Session cache refresh

Keeps chosen Claude Code sessions' prompt cache warm during your work hours, and snoozes agents.

- **Keep warm.** Claude Code caches a session's context for 1 hour (or 5 minutes). When it expires, your
  next message re-reads the whole context at full price. For a session you mark, this mod sends a short
  keep-alive message a few minutes before the cache expires, so the cache stays warm. A cache read costs
  about a tenth of normal input, so a ping costs far less than letting a big session go cold.
- **Snooze.** Snooze an agent for 30 minutes to 4 hours, or until the next work day starts. When it's due,
  you get a toast (click it to go to the agent) and a sound. Nothing is sent to the agent.

## When it pings

Only when all of these hold:

- it's a checked weekday and, with Start/End on, inside those hours (switch Start/End off to keep
  sessions warm all day on the checked days);
- the session is marked to keep warm, and its cache is **still warm**: an expired cache is never revived;
- the cache expires within the lead time (default 4 minutes; at most 40% of a 5-minute cache);
- the agent is idle or `done` (finished while you weren't looking): not working, not waiting on a
  permission prompt (`blocked`), and not waiting in the [form-questions](../form-questions/README.md) dialog.
  A `done` session gets its unread mark back once the ping's reply is in, so you still notice its result;
- its last reply doesn't end with a question;
- Claude's input box is showing (not a picker, dialog or shell) and holds nothing you typed. Your draft
  and Claude's suggestion look the same in plain screen text, so `box.ps1` reads the box **with styling**
  (`hc attach --observe`, watch-only): suggestions and placeholders are drawn dim (or in the theme's subtle
  color, the box border's), your typing isn't. Empty or suggestion-only: ping. Any typed text, even after
  deleting some of it: no ping. It doesn't depend on the theme, light or dark.

The ping's own reply doesn't count as news: no "finished" sound or toast. It's sent once per expiry.

## Install

1. Copy `mods/session-cache-refresh/` into `~/.config/herdr-app/mods/`.
2. Add the runner to the layout you use. It's an invisible floating block, so it needs a layout of your own:
   Herdr's shipped layouts are read-only, so duplicate yours first if needed
   (`herdr-app do layout.clone '{"name":"main","as":"my-layout"}'`). Then add to the layout's root:

   ```json
   "floating": [
     { "id": "session-cache-refresh", "content": { "mod": "session-cache-refresh", "props": { "part": "runner" } },
       "edge": "bottom", "align": "start" }
   ]
   ```

   (If the root already has `"floating"`, add the entry to it.)
3. It needs the Claude Code status line script that writes `~/.config/herdr-app/claude-status/<session>.json`
   with the terminal it runs in: install it with [claude/install.ps1](../../claude/install.ps1).
4. `herdr-app check ~/.config/herdr-app/mods/session-cache-refresh`

Or tell your agent in Herdr: *Read ~/.config/herdr-app/AGENTS.md, then add the session-cache-refresh mod
from github.com/Brickhead/herdr-mods.*

## Use

From the command palette (any layout, once the runner is in it: without the runner nothing is pinged,
snoozes don't wake, and the menu says so):

- **Session cache refresh**: for the focused agent, keep warm on/off; plus work hours (Start / End, or
  all day with the toggle), weekdays, how many minutes before expiry to ping, and the ping text.
- **Snooze this agent…**: snooze the focused agent.

With [project-tags](../project-tags/README.md) as your agents list, the same is on each agent row: a cache
clock left of the age (left-click: keep warm on/off, right-click: the menu; a clock waving through blue,
purple and pink while kept warm), **Snooze…** in the agent's right-click menu, and snoozed rows in dim
yellow with their countdown.

## Troubleshooting

The runner records why it skipped each kept-warm session in shared state `session-cache-refresh.why`
(in `~/.config/herdr-app/shared.json`), e.g. `waiting: 12 min to the ping`, `agent is working`,
`input box has a draft (or no box)`, `cache expired (not revived)`. For a quick test, set
`TEST_LEAD_MIN = 55` in `runner.js` (pings about 5 minutes after each request), then back to `null`.

## Files

- `runner.js`: the invisible block: wakes snoozes, sends pings (every 20 s; each ping on its own, so one
  waiting on a draft doesn't hold up others). Only one should be in a layout.
- `box.ps1`: reads a session's input box with styling: empty, suggestion, draft, or none (PowerShell 7).
- `expiry.js`: each terminal's cache expiry, from the Claude status files (else the transcript).
- `menu.js`, `snooze.js`: the two popups. `core.js`: settings and state (shared `"session-cache-refresh"`).
