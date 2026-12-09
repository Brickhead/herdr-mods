// Session cache refresh: keeps chosen Claude sessions' prompt cache warm (each by its own rule), and snoozes agents.
// Parts by props.part:
//   "runner"  invisible floating block in the layout: pings and wakes snoozes (runner.js)
//   "menu"    the clock menu popup { terminal, session, label } (menu.js), opened from project-tags'
//             agent rows (right-click the cache clock; left-click toggles keep-warm)
//   "snooze"  the snooze popup { terminal, label } (snooze.js), from "Snooze…" in an agent's right-click menu
// State: shared "session-cache-refresh" (core.js). Row looks (snoozed, kept warm) are drawn by project-tags.

import { View } from "gpui-kit";
import { props } from "herdr";
import Runner from "./runner.js";
import Menu from "./menu.js";
import Snooze from "./snooze.js";

const PARTS = { runner: Runner, menu: Menu, snooze: Snooze };

export default class SessionCacheRefresh extends View {
  init(p, cx) {
    const pr = props() ?? p ?? {};
    this.part = new (PARTS[pr.part] ?? Menu)(); // no part (mod.open): the settings menu, never a second runner
    this.part.init?.(pr, cx);
  }

  render(cx) { return this.part.render(cx); }
}
