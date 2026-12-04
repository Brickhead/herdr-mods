// Persistent sessions: Claude Code sessions survive reboots, and closing one asks Close / Archive / Delete.
// One mod, three parts, picked with props.part:
//   "restore"  invisible floating block in the layout: after a reboot, resumes each Claude session
//              in the pane it ran in (restore.js)
//   "close"    the close dialog { pane | tab, label? } (close.js)
//   (none)     Session archive panel: search, resume and delete archived sessions (archive.js);
//              mod.open from the command palette
// A Claude Code SessionEnd hook (claude/session-end.ps1) records sessions ended on purpose.

import { View } from "gpui-kit";
import { props } from "herdr";
import Restore from "./restore.js";
import Close from "./close.js";
import Archive from "./archive.js";

const PARTS = { restore: Restore, close: Close };

export default class PersistentSession extends View {
  init(p, cx) {
    const pr = props() ?? p ?? {};
    this.part = new (PARTS[pr.part] ?? Archive)();
    this.part.init?.(pr, cx);
  }

  render(cx) { return this.part.render(cx); }
}
