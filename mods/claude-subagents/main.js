// Claude Code subagents (the Agent tool, foreground and background), read-only.
// Two parts, picked from props:
//   { file }   viewer: one subagent's conversation as it runs (a pane beside its agent). One per tab:
//              opening another subagent in that tab shows it in the same pane: shared
//              "claude-subagents.open" { pane, file, at }. panes() doesn't give a mod pane's props and
//              a mod isn't told its pane id, so a viewer finds it (identify) and keeps it in shared
//              "claude-subagents.panes" { [slot]: pane }; "claude-subagents.shown" { [pane]: file }.
//   (none)     list: the subagents of every Claude agent on this computer; click opens a viewer
// Data: see scan.js. Needs the Claude statusLine script that writes claude-status/<session>.json.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle, TextView } from "gpui-base";
import { props, theme, agents, panes, focused, run, checking, shared, setShared } from "herdr";
import * as fs from "fs/promises";
import { claudeSessions, subagents } from "./scan.js";

const CLAIMED = new Set(); // viewer pane ids taken by copies of this source version
const MAX = 400; // entries shown in the viewer (the newest)

// One-line summary of a tool call: its name and the input that says most.
function toolLine(c) {
  const i = c.input ?? {};
  const what = i.description ?? i.command ?? i.file_path ?? i.pattern ?? i.url ?? i.query ?? i.prompt ?? "";
  return { name: c.name ?? "tool", what: String(what).replace(/\s+/g, " ").slice(0, 200) };
}

// The transcript (JSONL) as entries: task, text, tool, result.
function parse(text) {
  const out = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let j; try { j = JSON.parse(line); } catch { continue; }
    const c = j.message?.content;
    if (j.type === "user") {
      if (typeof c === "string") {
        if (!c.startsWith("<")) out.push({ kind: out.length ? "text" : "task", text: c });
      } else for (const x of c ?? []) {
        if (x.type === "tool_result") {
          const body = typeof x.content === "string" ? x.content : (x.content ?? []).map((y) => y.text ?? "").join(" ");
          const first = body.trim().split("\n")[0] ?? "";
          if (first) out.push({ kind: "result", text: first.slice(0, 160), error: Boolean(x.is_error) });
        } else if (x.type === "text" && x.text && !x.text.startsWith("<")) out.push({ kind: out.length ? "text" : "task", text: x.text });
      }
    } else if (j.type === "assistant") {
      for (const x of c ?? []) {
        if (x.type === "text" && x.text?.trim()) out.push({ kind: "text", text: x.text });
        else if (x.type === "tool_use") out.push({ kind: "tool", ...toolLine(x) });
      }
    }
  }
  return out;
}

export default class ClaudeSubagents extends View {
  init(_props, cx) {
    this.file = props()?.file ?? null;
    this.slot = props()?.slot ?? this.file;
    this.pane = null;
    this.reqAt = shared("claude-subagents.open")?.at ?? 0;
    if (checking()) return;
    if (this.file) {
      this.identify();
      if (this.pane) this.file = shared("claude-subagents.shown")?.[this.pane] ?? this.file; // switched before a restart
      this.meta = null; this.entries = []; this.size = -1; this.scroll = ScrollHandle.new();
      this.load(cx);
      cx.timer.every(2000, (cx) => { if (!this.meta?.finished) this.load(cx); });
    } else {
      this.rows = []; // [{ agent, subs }]
      this.scan(cx);
      cx.timer.every(4000, (cx) => this.scan(cx));
    }
  }

  // ---- viewer ----

  // This copy's pane: the one saved for its slot, else the focused viewer pane (a new split is
  // focused), else the only unclaimed one.
  identify() {
    if (this.pane) return;
    const views = panes().filter((p) => p.mod === "claude-subagents");
    const saved = (shared("claude-subagents.panes") ?? {})[this.slot];
    let pane = saved && views.some((p) => p.pane === saved) && !CLAIMED.has(saved) ? saved : null;
    const free = views.filter((p) => !CLAIMED.has(p.pane));
    if (!pane) { const f = focused()?.pane; if (free.some((p) => p.pane === f)) pane = f; }
    if (!pane && free.length === 1) pane = free[0].pane;
    if (!pane) return;
    this.pane = pane; CLAIMED.add(pane);
    if (saved !== pane) setShared("claude-subagents.panes", { ...(shared("claude-subagents.panes") ?? {}), [this.slot]: pane });
  }

  // Another subagent asked for in this pane: show it from scratch.
  follow(cx) {
    this.identify();
    const req = shared("claude-subagents.open");
    if (!this.pane || req?.pane !== this.pane || req.at === this.reqAt) return;
    this.reqAt = req.at;
    if (req.file === this.file) return;
    this.file = req.file; this.meta = null; this.entries = []; this.size = -1; this.cut = 0; this.scrolled = false; this.error = null;
    this.load(cx);
  }

  load(cx) {
    if (this.loading) return;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        try { this.meta = JSON.parse(await fs.readFile(this.file.replace(/\.jsonl$/, ".meta.json"), "utf8")); } catch {}
        const text = await fs.readFile(this.file, "utf8");
        if (text.length !== this.size) {
          this.size = text.length;
          const all = parse(text);
          this.cut = Math.max(0, all.length - MAX);
          this.entries = all.slice(this.cut);
          if (!this.meta?.finished || !this.scrolled) { this.scroll.scroll_to_item(this.entries.length + 1); this.scrolled = true; }
        }
        this.error = null;
      } catch (e) { this.error = String(e); }
      finally { this.loading = false; cx.notify(); }
    });
  }

  entry(e, i, t) {
    if (e.kind === "tool") return h_flex().gap(6).items_center().px(10).py(2).text_size(12).min_w(0)
      .child(div().flex_none().text_color(t.accent).child(`▸ ${e.name}`))
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(e.what));
    if (e.kind === "result") return div().px(10).pl(24).pb(2).text_size(11.5).truncate().text_color(e.error ? t.ansi1 : t.dim).child(e.text);
    const md = TextView.markdown(`sa-${this.cut + i}`, e.text).selectable(true);
    if (e.kind === "task") return v_flex().m(8).p(10).gap(4).rounded(8).bg(t.surface).border_1().border_color(t.border)
      .child(div().text_size(11).text_color(t.dim).child("Task")).child(div().text_size(13).child(md));
    return div().px(10).py(6).text_size(13).child(md);
  }

  viewer(t) {
    const m = this.meta ?? {}, done = Boolean(m.finished);
    return v_flex().size_full().min_h(0).bg(t.background).text_color(t.foreground)
      .child(h_flex().h(34).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border)
        .child(done ? svg("mods/workspace-chrome/circle-check.svg").size(13).flex_none().text_color(t.idle)
          : svg("mods/workspace-chrome/spinner.svg").size(13).flex_none().text_color(t.working).spin(900))
        .child(div().flex_1().min_w(0).truncate().font_semibold().text_size(13).child(m.description ?? "Subagent"))
        .child(div().flex_none().text_size(11).text_color(t.dim)
          .child([m.agentType, m.model, m.requestShape === "background" ? "background" : "foreground", done ? "done" : "running"].filter(Boolean).join(" · "))))
      .child(v_flex().id("sa-body").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll).py(4)
        .when(this.cut > 0, (el) => el.child(div().px(10).py(4).text_size(11).text_color(t.dim).child(`${this.cut} earlier entries not shown`)))
        .children(this.entries.map((e, i) => this.entry(e, i, t)))
        .when(!this.entries.length, (el) => el.child(div().p(14).text_size(12).text_color(t.dim).child(this.error ? `Can't read: ${this.error}` : "Loading…"))));
  }

  // ---- list ----

  scan(cx) {
    if (this.scanning) return;
    this.scanning = true;
    cx.spawn(async (cx) => {
      try {
        const sessions = await claudeSessions(), rows = [];
        for (const a of agents()) {
          if (a.address.includes("/") || !sessions[a.address]) continue;
          const subs = await subagents(sessions[a.address]);
          if (subs.length) rows.push({ agent: a.address, subs: subs.filter((s, i) => !s.finished || i < 5) });
        }
        const key = JSON.stringify(rows.map((r) => [r.agent, r.subs.map((s) => [s.id, s.finished])]));
        if (key !== this.key) { this.key = key; this.rows = rows; cx.notify(); }
      } catch {}
      finally { this.scanning = false; }
    });
  }

  list(t) {
    const live = agents();
    return v_flex().id("sa-list").size_full().min_h(0).overflow_y_scrollbar().p(6).bg(t.background).text_color(t.foreground).text_size(12.5)
      .child(div().px(8).py(6).font_semibold().text_size(13).child("Subagents"))
      .children(this.rows.map((r) => {
        const a = live.find((x) => x.address === r.agent);
        return v_flex().pb(6)
          .child(div().px(8).py(3).text_size(11).text_color(t.dim).truncate().child(a ? `${a.title || a.program?.name || "Claude"} · ${a.space_name ?? ""}` : r.agent))
          .children(r.subs.map((s) => subRow(s, a?.pane ?? null, t)));
      }))
      .when(!this.rows.length, (el) => el.child(div().px(8).py(4).text_size(12).text_color(t.dim).child("No subagents in your Claude sessions.")));
  }

  render(cx) {
    const t = theme();
    if (checking()) return div();
    if (this.file) this.follow(cx);
    return this.file ? this.viewer(t) : this.list(t);
  }
}

// A subagent row: status, description; click opens its viewer.
function subRow(s, pane, t) {
  return h_flex().id(`sa-${s.id}`).h(28).px(8).gap(8).items_center().rounded(7).cursor_pointer().hover((st) => st.bg(t.hover))
    .on_click(() => openViewer(s.file, pane))
    .child(s.finished ? svg("mods/workspace-chrome/circle-check.svg").size(12).flex_none().text_color(t.dim)
      : svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900))
    .child(div().flex_1().min_w(0).truncate().text_color(s.finished ? t.muted : t.foreground).child(s.description))
    .child(div().flex_none().text_size(11).text_color(t.dim).child(s.background ? "bg" : ""));
}

// Opens a subagent's viewer: in the viewer pane already in `pane`'s tab (it switches to this
// subagent), else a new pane split right of `pane`. project-tags/agents.js does the same.
export function openViewer(file, pane) {
  const tab = panes().find((p) => p.pane === pane)?.tab ?? null;
  const viewers = panes().filter((p) => p.mod === "claude-subagents");
  const open = viewers.find((p) => p.tab === tab) ?? (tab ? null : viewers[0]);
  if (open) {
    setShared("claude-subagents.open", { pane: open.pane, file, at: Date.now() });
    setShared("claude-subagents.shown", { ...(shared("claude-subagents.shown") ?? {}), [open.pane]: file });
    return run("pane.focus", { pane: open.pane });
  }
  run("pane.split", { direction: "right", ...(pane ? { pane } : {}), mod: "claude-subagents", props: { file, slot: `v${Date.now()}` } });
}
