// A small text editor pane. props: { file, line? }.
// Opened by Ctrl+click on a file path (link.js), or the agent menu's "Open <file>". Openers reuse
// the tab's editor: they set shared "editor.open" { pane, file, line, at } and this copy loads
// it. Each copy publishes shared "editor.state" { [pane]: { file, orig, dirty } } so openers
// know which panes answer and skip one with unsaved changes. A mod isn't told its pane id,
// so a copy finds it: the focused editor pane (a new split is focused), else the one whose
// state.orig is its props file, else the only one.
// With props { panel: true } it is the Editor panel next to Files/Changes (my-layout's
// "editor" block): pane id "panel", starts empty, keeps its last file in "editor.state".panel.
// Ctrl+S saves (keys.json "mod:editor-panel": "editor-panel.save"); a save refuses if the file
// changed on disk since it was loaded (Reload, then save again).

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState } from "gpui-base";
import { props, readTextFile, writeTextFile, theme, notify, checking, nextCommand, settings, panes, shared, setShared, run } from "herdr";

const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", cjs: "js", toml: "yaml", yml: "yaml",
  jsonc: "json", svelte: "html", vue: "html", htm: "html", markdown: "md", ps1: "powershell", psm1: "powershell" };

const base = (p) => String(p ?? "").split(/[\\/]/).filter(Boolean).pop() ?? "";

const CLAIMED = new Set(); // pane ids taken by copies of this source version

export default class EditorPane extends View {
  init(_props, cx) {
    this.panel = Boolean(props()?.panel);
    this.orig = props()?.file ?? null;
    this.file = this.orig;
    this.pane = null;
    this.reqAt = shared("editor.open")?.at ?? 0;
    this.state = null;   // EditorState
    this.saved = null;   // text on disk when loaded/saved
    this.dirty = false;
    this.error = null;
    this.saving = false;
    if (checking()) return;
    let line = props()?.line;
    if (this.panel) {
      this.pane = "panel";
      // A copy starts when first shown: take a request made before that.
      const req = shared("editor.open");
      if (req?.pane === "panel" && req.file) { this.file = req.file; line = req.line; }
      else this.file = shared("editor.state")?.panel?.file ?? null;
    } else {
      this.identify();
      const was = this.pane ? shared("editor.state")?.[this.pane] : null;
      if (was?.file && was.orig === this.orig) this.file = was.file; // switched before a restart
    }
    if (this.file) this.load(cx, line);
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "save") this.save(cx);
        else if (c === "reload") this.load(cx);
        else if (c === "focus") this.state?.focus();
        cx.notify();
      }
    });
  }

  identify() {
    if (this.pane || this.panel) return;
    const eds = panes().filter((p) => p.mod === "editor-panel" && !CLAIMED.has(p.pane));
    const st = shared("editor.state") ?? {};
    const me = eds.find((p) => p.focused)
      ?? eds.find((p) => this.orig && st[p.pane]?.orig === this.orig)
      ?? (eds.length === 1 ? eds[0] : null);
    if (!me) return;
    this.pane = me.pane;
    CLAIMED.add(me.pane);
    this.publish();
  }

  publish() {
    if (!this.pane) return;
    const live = new Set(panes().map((p) => p.pane));
    const st = Object.fromEntries(Object.entries(shared("editor.state") ?? {}).filter(([k]) => k === "panel" || live.has(k)));
    const mine = { file: this.file, orig: this.orig, dirty: this.dirty };
    const old = st[this.pane];
    if (old && old.file === mine.file && old.orig === mine.orig && old.dirty === mine.dirty) return;
    st[this.pane] = mine;
    setShared("editor.state", st);
  }

  load(cx, line) {
    const file = this.file;
    if (!file) { this.error = "No file given"; return; }
    cx.spawn(async (cx) => {
      try {
        const text = await readTextFile(file);
        if (text === null) { this.error = "File not found"; return; }
        if (text.includes("\0")) { this.error = "Binary file, not shown"; return; }
        this.state?.release();
        const t = theme(), ext = (base(file).split(".").pop() ?? "").toLowerCase();
        const state = EditorState.new({
          language: LANG[ext] ?? ext, value: text, font_family: settings().font_family,
          syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 },
        });
        state.on("change", (_e, cx) => {
          const d = state.value() !== this.saved;
          if (d !== this.dirty) { this.dirty = d; this.publish(); cx.notify(); }
        });
        if (line > 1) {
          const lines = text.split("\n");
          let at = 0;
          for (let i = 0; i < Math.min(line - 1, lines.length); i++) at += lines[i].length + 1;
          state.set_selected_range({ start: at, end: at });
        }
        this.state = state;
        this.saved = text;
        this.dirty = false;
        this.error = null;
        this.publish();
        if (this.pane && !this.panel) run("pane.rename", { pane: this.pane, name: base(file) });
      } catch (e) {
        this.error = `Can't open: ${e?.message ?? e}`;
      } finally { cx.notify(); }
    });
  }

  save(cx) {
    if (!this.state || this.saving || !this.dirty) return;
    const text = this.state.value();
    this.saving = true;
    cx.spawn(async (cx) => {
      try {
        await writeTextFile(this.file, text, this.saved);
        this.saved = text;
        this.dirty = this.state?.value() !== text;
        this.publish();
      } catch (e) {
        notify({ title: "Not saved", body: `${base(this.file)} changed on disk (or can't be written). Reload, then save again.\n${e?.message ?? e}`, level: "warning" });
      } finally { this.saving = false; cx.notify(); }
    });
  }

  async close() {
    if (this.pane && !this.panel) CLAIMED.delete(this.pane);
    this.state?.release();
  }

  render(cx) {
    const t = theme();
    if (!this.pane && !this.panel && !checking()) this.identify();
    const req = shared("editor.open");
    if (this.pane && req?.pane === this.pane && req.at !== this.reqAt) {
      this.reqAt = req.at;
      if (req.file !== this.file || req.line) { this.file = req.file; this.error = null; this.load(cx, req.line); }
    }
    const btn = (id, label, action, on = true) => div().id(id).px(8).h(22).flex().items_center().rounded(5).text_size(11.5)
      .text_color(on ? t.foreground : t.dim).when(on, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => { if (on) action(cx); }).child(label);
    return v_flex().id("editor").size_full().min_h(0).bg(t.background)
      .child(h_flex().h(30).flex_none().px(8).gap(6).items_center().border_b(1).border_color(t.border).bg(t.surface)
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted)
          .child(div().flex().gap(6)
            .child(div().text_color(t.foreground).child(base(this.file)))
            .child(div().when(this.dirty, (el) => el.text_color(t.blocked)).child(this.dirty ? "●" : ""))
            .child(div().truncate().text_color(t.dim).child(String(this.file ?? "")))))
        .child(btn("ed-reload", "Reload", (cx) => this.load(cx)))
        .child(btn("ed-save", this.saving ? "Saving…" : "Save", (cx) => this.save(cx), this.dirty && !this.saving))
        // Panel only: hides the side panel, like the tab bar's Editor toggle. The editor stays open behind
        // it (unsaved changes too). An editor pane has the pane header's × instead.
        .when(this.panel, (el) => el.child(div().id("ed-close").p(4).rounded(5).text_color(t.dim).cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip("Close the editor panel")
          .on_click(() => run("layout.hide", { id: "panel" }))
          .child(svg("mods/workspace-chrome/x.svg").size(13)))))
      .child(this.error
        ? div().p(16).text_size(12.5).text_color(t.muted).child(this.error)
        : !this.file
          ? div().p(16).text_size(12.5).text_color(t.dim).child("No file open. Ctrl+click a file link in a terminal, or use an agent's Open item.")
        : this.state
          ? div().flex_1().min_h(0).child(Editor.new(this.state))
          : div().p(16).text_size(12.5).text_color(t.dim).child("Loading…"));
  }
}
