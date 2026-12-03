// Ctrl+click on a text file path in a terminal: show it in the Editor panel; if that has
// unsaved changes, in the tab's editor (main.js explains
// shared "editor.open" / "editor.state"), or split a new one beside that pane when the tab has
// none, or only one with unsaved changes.
import { run, panes, shared, setShared, focused } from "herdr";

export function handleLink({ link, source }) {
  if (link.kind !== "file" || !link.path || source.machine) return "pass";
  const file = link.path, line = link.line ?? null;
  const tab = source.tab ?? panes().find((p) => p.pane === source.pane)?.tab ?? focused()?.tab ?? null;
  const st = shared("editor.state") ?? {};
  // The Editor panel (next to Files) takes it, unless it has unsaved changes.
  if (!st.panel?.dirty) {
    setShared("editor.open", { pane: "panel", file, line, at: Date.now() });
    run("layout.select", { stack: "panel-body", child: "editor" });
    run("layout.show", { id: "panel" });
    return "handled";
  }
  const ed = panes().find((p) => p.mod === "editor-panel" && p.tab === tab && st[p.pane] && !st[p.pane].dirty);
  if (ed) {
    setShared("editor.open", { pane: ed.pane, file, line, at: Date.now() });
    return "handled";
  }
  run("pane.split", {
    direction: "right",
    ...(source.pane ? { pane: source.pane } : {}),
    mod: "editor-panel",
    props: { file, ...(line ? { line } : {}) },
  });
  return "handled";
}
