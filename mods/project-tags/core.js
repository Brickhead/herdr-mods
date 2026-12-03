// Shared by every part of project-tags. Keep it free of mutable state: module scope is shared
// by all copies (agents list, tab bar, every pane header, popups).
import { shared } from "herdr";

// Project colors: theme-independent marks, cycled by clicking a project's dot.
export const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };
export const PALETTE = Object.keys(MARK);

// A project's color: shared "projects".colors holds a MARK key or a #hex.
export function projectColor(name, t) {
  const c = shared("projects")?.colors?.[name];
  return MARK[c] ?? (typeof c === "string" && c.startsWith("#") ? c : t.dim);
}
