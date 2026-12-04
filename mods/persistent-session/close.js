// Close dialog for panes and tabs running Claude Code. props: { part: "close", pane | tab, label?, overlay }.
// Opened by project-tags (pane header ×, ctrl-shift-x, tab ×, ctrl-shift-w, agent menu "Close session")
// and spaces-rightclick-menu (Close pane, tab Close) when the target has a Claude pane; otherwise they
// close as before.
//
//   Close    ends it; the transcript stays in ~/.claude/projects (claude --resume can still find it)
//   Archive  ends it and moves the transcript to ~/.claude/archive (the Session archive panel finds it)
//   Delete   ends it and sends the transcript to the Recycle Bin (asks once more)
// All three mark the session ended, so it is never resumed after a reboot.
// Enter = Close, Esc = Cancel.

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, theme, panes, spaces, run, checking } from "herdr";
import { claudePanes, currentSessions, markEnded, plural, queueJob, runnerAlive, runJob, takeJobs } from "./core.js";

export default class Close {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.busy = null; // "close" | "archive" | "delete" while working
    this.confirmDelete = false;
    const p = props() ?? {};
    // Snapshot now: the panes go away when the close runs.
    this.items = claudePanes({ pane: p.pane, tab: p.tab }).map((x) => ({ pane: x.pane, terminal: x.terminal, label: x.name || x.title || x.program?.name || x.terminal, cwd: x.cwd, session: null }));
    this.loaded = false;
    if (checking()) return;
    cx.spawn(async (cx) => {
      try {
        const by = await currentSessions();
        for (const it of this.items) it.session = by[it.terminal] ?? null;
      } catch {}
      this.loaded = true;
      cx.notify();
    });
  }

  // What else closes with it.
  extra() {
    const p = props() ?? {};
    const tabId = p.tab ?? panes().find((x) => x.pane === p.pane)?.tab;
    const space = spaces().find((s) => (s.tabs ?? []).some((t) => t.id === tabId));
    const tab = space?.tabs?.find((t) => t.id === tabId);
    const lastTab = (space?.tabs ?? []).length === 1;
    if (p.tab) {
      const others = panes().filter((x) => x.tab === p.tab && x.terminal).length - this.items.length;
      return `${others > 0 ? `${others} other ${plural(others, "terminal")} in the tab end${others === 1 ? "s" : ""} too. ` : ""}${lastTab ? `It's the last tab, so the space “${space?.name}” closes too.` : ""}`;
    }
    const alone = panes().filter((x) => x.tab === tabId).length === 1;
    return alone ? (lastTab ? `It's the only pane in the last tab, so the space “${space?.name}” closes too.` : `It's the only pane, so the tab “${tab?.name ?? ""}” closes too.`) : "";
  }

  cancel() {
    if (this.busy) return;
    closeOverlay(props()?.overlay);
  }

  act(kind, cx) {
    if (this.busy) return;
    if (kind === "delete" && !this.confirmDelete) { this.confirmDelete = true; cx.notify(); return; }
    this.busy = kind;
    cx.notify();
    const p = props() ?? {};
    const sessions = this.items.map((it) => it.session).filter(Boolean);
    // Archive/Delete happen after the panes are gone (runJob waits for their terminals to end),
    // run by the always-present restore part so closing this dialog can't cut them short.
    const job = kind === "close" ? null : {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, kind,
      items: this.items.map((it) => ({ terminal: it.terminal, transcript: it.session.transcript, label: it.label, cwd: it.session.cwd ?? it.cwd ?? "" })),
    };
    cx.spawn(async (cx) => {
      for (const s of sessions) await markEnded(s.id, kind === "close" ? "closed" : kind === "archive" ? "archived" : "deleted");
      // Always queued: if this dialog is closed (Esc) mid-way, the restore part still finds the job.
      if (job) queueJob(job);
      if (p.tab) run("tab.close", { id: p.tab, confirmed: true });
      else run("pane.close", { pane: p.pane });
      if (job && !runnerAlive()) for (const j of takeJobs()) await runJob(j, cx);
      closeOverlay(props()?.overlay);
    });
  }

  render(cx) {
    const t = theme();
    const p = props() ?? {};
    const n = this.items.length;
    const title = p.tab ? `Close tab${p.label ? ` “${p.label}”` : ""}?` : `Close ${plural(n, "Claude session")}?`;
    const button = (id, label, bg, fg, border, enabled, onClick) =>
      h_flex().id(id).h(32).px(14).items_center().rounded(8).border_1().border_color(border).bg(bg).text_color(fg)
        .when(enabled, (el) => el.cursor_pointer().hover((s) => s.opacity(0.88)).on_click((_e, cx) => onClick(cx)))
        .when(!enabled, (el) => el.opacity(0.5))
        .child(label);
    const ready = this.loaded && !this.busy;
    const withTranscripts = this.items.every((it) => it.session?.transcript);
    const working = { close: "Closing…", archive: "Archiving…", delete: "Deleting…" }[this.busy];
    return v_flex()
      .id("ps-close")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "enter") { if (this.loaded) this.act("close", cx); }
        else if (e.key === "escape") this.cancel();
        else return;
        cx.stop_propagation();
      })
      .size_full().min_h(0).p(18).gap(10).rounded(8).bg(t.popover).text_size(13)
      .child(h_flex().items_center()
        .child(div().flex_1().text_size(15).font_semibold().text_color(t.foreground).child(title))
        .child(div().text_size(11).text_color(t.dim).child("Esc")))
      .child(v_flex().gap(3).children(this.items.map((it, i) => h_flex().id(`ps-item-${i}`).gap(8).items_center()
        .child(svg_dot(t))
        .child(div().flex_1().truncate().text_color(t.foreground).child(it.label))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(it.session ? it.session.id.slice(0, 8) : this.loaded ? "no session id" : "…")))))
      .child(div().flex_1().min_h(0).text_color(t.muted).child(
        this.confirmDelete
          ? `The ${plural(n, "transcript")} will go to the Recycle Bin. Click Delete again to confirm.`
          : `${this.extra()}`.trim() || "Archive keeps the conversation out of the resume list but searchable."))
      .child(h_flex().gap(8).text_size(12).items_center()
        .child(div().flex_1().text_size(11.5).text_color(t.dim).child(working ?? (this.loaded && !withTranscripts ? "Archive and Delete need the session's transcript." : "")))
        .child(button("ps-cancel", "Cancel", t.raised, t.foreground, t.input, !this.busy, () => this.cancel()))
        .child(button("ps-delete", this.confirmDelete ? "Delete for real" : "Delete", this.confirmDelete ? t.blocked : t.raised, this.confirmDelete ? t.solid_foreground : t.blocked, this.confirmDelete ? t.blocked : t.input, ready && withTranscripts, (cx) => this.act("delete", cx)))
        .child(button("ps-archive", "Archive", t.raised, t.foreground, t.input, ready && withTranscripts, (cx) => this.act("archive", cx)))
        .child(button("ps-close-btn", "Close", t.solid, t.solid_foreground, t.solid, ready, (cx) => this.act("close", cx))));
  }
}

function svg_dot(t) {
  return div().size(7).flex_none().rounded(4).bg(t.accent);
}
