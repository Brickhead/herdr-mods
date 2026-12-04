// Shared by every part of project-tags. Keep it free of mutable state: module scope is shared
// by all copies (agents list, tab bar, every pane header, popups).
import { div } from "gpui-kit";
import { shared, panes, openOverlay } from "herdr";

// Project colors: theme-independent marks, cycled by clicking a project's dot.
export const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };
export const PALETTE = Object.keys(MARK);

// A project's color: shared "projects".colors holds a MARK key or a #hex.
export function projectColor(name, t) {
  const c = shared("projects")?.colors?.[name];
  return MARK[c] ?? (typeof c === "string" && c.startsWith("#") ? c : t.dim);
}

// Terminals waiting on a question in form-questions' window (shared "form-questions.waiting").
// Claude reports "working" meanwhile; the parts show askMark() in place of the spinner.
export const asking = (terminal) => Boolean(terminal && shared("form-questions.waiting")?.[terminal]);

// A "?" on a slow pulsing accent glow, as in form-questions' minimized pill.
export function askMark(t, size = 14) {
  return div().size(size).flex_none().relative().flex().items_center().justify_center()
    .child(div().size(size).rounded(size / 2).bg(t.accent).absolute().top(0).left(0).loop("opacity", { from: 0.1, to: 0.55, period: 2200 }))
    .child(div().text_size(size * 0.75).font_bold().text_color(t.foreground).child("?"));
}

// Closing a pane or tab that runs Claude Code: the persistent-session mod's dialog (Close / Archive /
// Delete). target is { pane } or { tab }. Returns false when nothing there runs Claude, so the caller
// closes as before.
const isClaude = (p) => Boolean(p?.terminal && p.program?.agent && /claude/i.test(`${p.program?.key} ${p.program?.name}`));
export function askClose(target, label) {
  const n = panes().filter((p) => (target.pane ? p.pane === target.pane : p.tab === target.tab) && isClaude(p)).length;
  if (!n) return false;
  openOverlay({ mod: "persistent-session", kind: "dialog", width: 480, height: 200 + 22 * n, props: { part: "close", ...target, label: label ?? null } });
  return true;
}
