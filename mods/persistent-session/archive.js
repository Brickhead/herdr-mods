// Session archive: archived Claude Code sessions (~/.claude/archive), searchable, with Resume and Delete.
// Opened from the command palette ("Session archive": mod.open, so props are null).
//
// Typing filters by name, first message, project and folder at once; from 3 characters it also
// searches inside the conversations (ops.ps1 search, after a pause). Resume moves the transcript
// back to ~/.claude/projects and opens `claude --resume <id>` in a new tab of the space in its
// folder (else the shown space). Delete sends it to the Recycle Bin (click twice).

import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { props, closeOverlay, theme, spaces, panes, run, notify, checking } from "herdr";
import { ops } from "./core.js";

const norm = (p) => String(p ?? "").replace(/[\\/]+$/, "").replace(/\//g, "\\").toLowerCase();
const when = (ms) => {
  const d = new Date(ms);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[d.getMonth()]} ${d.getDate()}, ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};
const size = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
// "C--Work-acme-app" -> "app" (when no folder was saved)
const projectName = (s) => (s.cwd ? s.cwd.split(/[\\/]/).filter(Boolean).pop() : s.project.split("-").filter(Boolean).pop());

export default class Archive {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.sessions = null; // null while loading
    this.error = null;
    this.query = "";
    this.hits = {}; // { id: snippet } from the full-text search for this.hitsFor
    this.hitsFor = "";
    this.searching = false;
    this.busy = null; // id being resumed or deleted
    this.confirmDelete = null;
    this.typed = 0;
    this.search = InputState.new({ placeholder: "Search archived sessions…" });
    this.search.on("change", (_e, cx) => {
      this.query = this.search.value().trim();
      const n = ++this.typed;
      cx.notify();
      if (this.query.length < 3) { this.searching = false; return; }
      cx.timer.after(450, (cx) => { if (n === this.typed) this.fullText(this.query, cx); });
    });
    this.search.focus();
    if (checking()) return;
    this.load(cx);
  }

  load(cx) {
    cx.spawn(async (cx) => {
      const r = await ops(["-Action", "list"]).catch((e) => ({ ok: false, error: String(e) }));
      if (r.ok) this.sessions = r.sessions ?? []; else { this.sessions = []; this.error = r.error; }
      cx.notify();
    });
  }

  fullText(q, cx) {
    this.searching = true;
    cx.notify();
    cx.spawn(async (cx) => {
      const r = await ops(["-Action", "search", `-Query:${q}`]).catch(() => ({ ok: false }));
      if (q !== this.query) return; // a newer search (or a shorter query) owns the state now
      this.hits = {};
      for (const h of (r.ok ? r.hits : []) ?? []) this.hits[h.id] = h.hit;
      this.hitsFor = q;
      this.searching = false;
      cx.notify();
    });
  }

  shown() {
    const all = this.sessions ?? [];
    const q = this.query.toLowerCase();
    if (!q) return all;
    const words = q.split(/\s+/).filter(Boolean);
    return all.filter((s) => {
      const text = `${s.name} ${s.first} ${s.project} ${s.cwd} ${s.id}`.toLowerCase();
      return words.every((w) => text.includes(w)) || (this.hitsFor === this.query && this.hits[s.id] !== undefined);
    });
  }

  resume(s, cx) {
    if (this.busy) return;
    this.busy = s.id;
    cx.notify();
    cx.spawn(async (cx) => {
      const r = await ops(["-Action", "unarchive", `-Transcript:${s.transcript}`]).catch((e) => ({ ok: false, error: String(e) }));
      this.busy = null;
      if (!r.ok) { notify({ title: "Couldn't unarchive", body: r.error, level: "error" }); cx.notify(); return; }
      // The space that works in its folder, else the shown one.
      const local = spaces().filter((x) => !x.machine);
      const inFolder = s.cwd && local.find((x) => panes().some((p) => (x.tabs ?? []).some((t) => t.id === p.tab) && norm(p.cwd) === norm(s.cwd)));
      const space = inFolder || local.find((x) => x.active) || local[0];
      closeOverlay(props()?.overlay);
      run("tab.new", { ...(space ? { space: space.id } : {}), ...(s.cwd ? { folder: s.cwd } : {}), argv: ["claude", "--resume", s.id] });
    });
  }

  remove(s, cx) {
    if (this.busy) return;
    if (this.confirmDelete !== s.id) { this.confirmDelete = s.id; cx.notify(); return; }
    this.busy = s.id;
    cx.notify();
    cx.spawn(async (cx) => {
      const r = await ops(["-Action", "delete", `-Transcript:${s.transcript}`]).catch((e) => ({ ok: false, error: String(e) }));
      this.busy = null;
      this.confirmDelete = null;
      if (r.ok) this.sessions = (this.sessions ?? []).filter((x) => x.id !== s.id);
      else notify({ title: "Couldn't delete", body: r.error, level: "error" });
      cx.notify();
    });
  }

  row(s, t) {
    const name = s.name || s.first || s.id;
    const hit = this.hitsFor === this.query && this.query ? this.hits[s.id] : null;
    const busy = this.busy === s.id;
    const confirming = this.confirmDelete === s.id;
    const button = (id, label, fg, onClick) => div().id(id).flex_none().px(10).h(26).flex().items_center().rounded(6)
      .border_1().border_color(confirming && id.startsWith("del") ? t.blocked : t.input).text_size(12).text_color(fg)
      .when(!this.busy, (el) => el.cursor_pointer().hover((st) => st.bg(t.hover)).on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); }))
      .when(Boolean(this.busy) && !busy, (el) => el.opacity(0.5))
      .child(label);
    return h_flex().id(`row-${s.id}`).px(12).py(8).gap(12).items_center().rounded(8).hover((st) => st.bg(t.hover))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().truncate().text_color(t.foreground).font_medium().child(name))
        .when(Boolean(s.name && s.first), (el) => el.child(div().truncate().text_size(12).text_color(t.muted).child(s.first)))
        .when(Boolean(hit), (el) => el.child(div().truncate().text_size(11.5).text_color(t.accent).child(`…${hit}…`)))
        .child(div().truncate().text_size(11).text_color(t.dim).child(`${projectName(s)} · archived ${when(s.archived_at)} · ${size(s.size)} · ${s.id.slice(0, 8)}`)))
      .child(button(`del-${s.id}`, busy && confirming ? "Deleting…" : confirming ? "Delete for real" : "Delete", t.blocked, (cx) => this.remove(s, cx)))
      .child(button(`res-${s.id}`, busy && !confirming ? "Resuming…" : "Resume", t.foreground, (cx) => this.resume(s, cx)));
  }

  render(cx) {
    const t = theme();
    const list = this.shown();
    const total = this.sessions?.length ?? 0;
    const status = this.sessions === null ? "Loading…"
      : this.error ? this.error
      : !total ? "Nothing archived yet. Close a Claude pane and choose Archive."
      : this.query ? `${list.length} of ${total}${this.searching ? " · searching conversations…" : this.query.length >= 3 ? " · conversations searched" : ""}`
      : `${total} archived ${total === 1 ? "session" : "sessions"}`;
    return v_flex().id("ps-archive").track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        if (this.confirmDelete) { this.confirmDelete = null; cx.notify(); }
        else if (this.query) { this.search.set_value(""); this.query = ""; cx.notify(); }
        else closeOverlay(props()?.overlay);
        cx.stop_propagation();
      })
      .size_full().min_h(0).bg(t.popover).rounded(8).text_size(13)
      .child(v_flex().p(16).pb(10).gap(10)
        .child(h_flex().items_center()
          .child(div().flex_1().text_size(15).font_semibold().text_color(t.foreground).child("Session archive"))
          .child(div().id("ps-archive-close").p(4).rounded(5).text_color(t.dim).cursor_pointer()
            .hover((st) => st.bg(t.hover).text_color(t.foreground))
            .on_click(() => closeOverlay(props()?.overlay))
            .tooltip("Close (Esc)")
            .child(svg("mods/workspace-chrome/x.svg").size(14))))
        .child(Input.new(this.search).h(32).px(10).rounded(7).border_1().border_color(this.query ? t.accent : t.border).bg(t.surface).text_size(13).text_color(t.foreground))
        .child(div().text_size(11.5).text_color(this.error ? t.blocked : t.dim).child(status)))
      .child(div().id("ps-list").flex_1().min_h(0).px(6).pb(8).overflow_y_scrollbar()
        .child(v_flex().gap(2).children(list.map((s) => this.row(s, t)))));
  }
}
