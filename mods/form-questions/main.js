// Questions as a form: a dialog with clickable options instead of answering in the terminal.
// Anyone can ask by writing a question file; Claude Code does it through its PreToolUse hook
// (~/.claude/hooks/form-questions.ps1) for its AskUserQuestion tool. See README.md.
//
// Files in ~/.config/herdr-app/questions/:
//   <id>.json         the request { id, terminal, at, questions: [{ question, header, options:
//                     [{ label, description, preview? }], multiSelect }] }   (written by the asker)
//   <id>.alive        a timestamp the asker refreshes while it waits (stale = it's gone)
//   <id>.seen         written here at once, so the asker knows a form will come
//   <id>.answer.json  written here: { answers: { "<question>": "<label>[, <label>]" } } or { cancel: true }
//
// Two parts, picked from props:
//   (none)   the watcher: an invisible floating block. A request from the agent whose tab is on
//            screen opens the dialog; one from elsewhere posts a toast that goes to that agent
//            (then the dialog opens). One dialog at a time.
//   { id }   the form for one request: a movable window (drag its header) with a minimize button

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { props, theme, agents, focused, window, settings, shared, setShared, openOverlay, closeOverlay, notify, watchFolder, appHome, checking } from "herdr";
import * as fs from "fs/promises";

const dir = () => `${appHome()}/questions`;
const REQUEST = /^(q-\d+-\d+)\.json$/;
const RECOMMENDED = /\s*\(recommended\)\s*$/i;
// Requests answered or sent back in this app run: the watcher won't reopen them while the asker
// cleans up. Module scope is shared by every copy of this mod, which is what's wanted here.
const ANSWERED = new Set();
// Minimized requests (shared "form-questions.minimized": [id]): their window is closed and the
// watcher's corner pill brings them back.
// Answers entered before minimizing, per request: { pick: [[label]], other: [text] } (module scope:
// the reopened window is a new copy).
const DRAFTS = new Map();
const minimized = () => shared("form-questions.minimized") ?? [];
const setMinimized = (ids) => setShared("form-questions.minimized", ids);

async function writeAnswer(id, body) {
  ANSWERED.add(id);
  try { await fs.writeFile(`${dir()}/${id}.answer.json`, JSON.stringify(body)); } catch {}
}

// Window width and question-area height for a request: room for each question's options, the
// Other field and any preview (the area scrolls past that).
function size(req) {
  const qs = req.questions ?? [];
  const previews = qs.some((q) => (q.options ?? []).some((o) => o.preview));
  let h = 70 + 66;
  for (const q of qs) h += 58 + (q.options?.length ?? 0) * 54 + 46 + ((q.options ?? []).some((o) => o.preview) ? 180 : 0);
  return { width: previews ? 720 : 600, body: Math.max(150, Math.min(840, h) - 110) };
}

function agentName(a) {
  return (a?.title ?? "").trim() || a?.program?.name || "An agent";
}

// ---- watcher ----

class Watcher {
  init(_p, cx) {
    this.pending = new Map(); // id -> { req, overlay, toast }
    if (checking()) return;
    cx.spawn(async (cx) => {
      try { await fs.mkdir(dir(), { recursive: true }); } catch {}
      for (;;) {
        await this.refresh();
        cx.notify();
        try { await watchFolder(dir()); } catch { return; }
      }
    });
    // Backup poll, the "is the asker still there" check, and opening when its tab shows.
    cx.timer.every(1000, (cx) => cx.spawn(async (cx) => { await this.refresh(); await this.reap(); this.show(); cx.notify(); }));
  }

  async refresh() {
    if (this.busy) return;
    this.busy = true;
    try {
      const names = await fs.readdir(dir());
      const ids = new Set(names.map((n) => REQUEST.exec(n)?.[1]).filter(Boolean));
      for (const id of ids) {
        if (this.pending.has(id) || ANSWERED.has(id)) continue;
        try {
          const req = JSON.parse(await fs.readFile(`${dir()}/${id}.json`, "utf8"));
          await fs.writeFile(`${dir()}/${id}.seen`, "1");
          this.pending.set(id, { req, overlay: null, toast: null });
        } catch {}
      }
      for (const id of [...this.pending.keys()]) if (!ids.has(id)) this.drop(id);
      this.publish();
    } catch {}
    finally { this.busy = false; }
  }

  // An asker that stopped refreshing <id>.alive was interrupted: close its form, clear its files.
  async reap() {
    for (const [id] of this.pending) {
      let beat = 0;
      try { beat = Number(await fs.readFile(`${dir()}/${id}.alive`, "utf8")) || 0; } catch {}
      if (Date.now() - beat < 10000) continue;
      this.drop(id);
      for (const ext of [".json", ".seen", ".alive", ".answer.json"]) { try { await fs.unlink(`${dir()}/${id}${ext}`); } catch {} }
    }
  }

  // Which terminals wait on a question, for other mods (project-tags shows a "?" on the agent):
  // shared "form-questions.waiting" { terminal: count }.
  publish() {
    const waiting = {};
    for (const [, p] of this.pending) if (p.req.terminal) waiting[p.req.terminal] = (waiting[p.req.terminal] ?? 0) + 1;
    const key = JSON.stringify(waiting);
    if (key !== this.published) { this.published = key; setShared("form-questions.waiting", waiting); }
  }

  drop(id) {
    const p = this.pending.get(id);
    if (!p) return;
    if (p.overlay) closeOverlay(p.overlay);
    if (p.toast) { try { closeOverlay(p.toast); } catch {} }
    this.pending.delete(id);
    if (minimized().includes(id)) setMinimized(minimized().filter((x) => x !== id));
    this.publish();
  }

  // Rule: the dialog opens when the asking agent's tab is on screen; otherwise a toast (once)
  // that goes to the agent, and the dialog opens when its tab shows. Oldest request first.
  show() {
    const mini = minimized();
    for (const [id, p] of this.pending) if (p.overlay && (ANSWERED.has(id) || mini.includes(id))) p.overlay = null;
    const list = [...this.pending.entries()].filter(([id]) => !ANSWERED.has(id) && !mini.includes(id)).sort((a, b) => (a[1].req.at ?? 0) - (b[1].req.at ?? 0));
    if (list.some(([, p]) => p.overlay)) return;
    const tab = focused()?.tab, visible = window()?.visible !== false;
    for (const [id, p] of list) {
      const a = agents().find((x) => x.address === p.req.terminal);
      if (!a || p.force || (visible && a.tab === tab)) {
        if (p.toast) { try { closeOverlay(p.toast); } catch {} p.toast = null; }
        // A window, not a modal: it can be dragged by its header (Herdr remembers the spot under
        // the key) and minimized to the corner pill, and the terminal behind it stays usable.
        // No width: the window takes the dialog's own size, so its corner grip can resize it.
        const { width, body } = size(p.req);
        p.overlay = openOverlay({ mod: "form-questions", kind: "window", key: "form-questions", props: { id, body, width } });
        return;
      }
      if (!p.toast) {
        const n = p.req.questions?.length ?? 0;
        p.toast = notify({
          title: `${agentName(a)} asks ${n === 1 ? "a question" : `${n} questions`}`,
          body: `${p.req.questions?.[0]?.question ?? ""}\nClick to answer.`,
          level: "info", timeout: 120000,
          action: { name: "agent.focus", args: { terminal: a.address } },
        });
      }
    }
  }

  // Bring back the oldest minimized request (from the corner pill), whatever tab is shown.
  restore(cx) {
    const mini = minimized().filter((id) => this.pending.has(id));
    const id = mini.sort((a, b) => (this.pending.get(a).req.at ?? 0) - (this.pending.get(b).req.at ?? 0))[0];
    if (!id) return;
    this.pending.get(id).force = true;
    setMinimized(minimized().filter((x) => x !== id));
    this.show();
    cx.notify();
  }

  // Nothing while idle (the floating block then has no size); a pulsing pill while questions wait minimized.
  render() {
    const mini = minimized().filter((id) => this.pending.has(id));
    if (!mini.length) return div();
    const t = theme(), p = this.pending.get(mini[0]);
    const a = agents().find((x) => x.address === p.req.terminal);
    const n = mini.reduce((sum, id) => sum + (this.pending.get(id).req.questions?.length ?? 0), 0);
    return h_flex().id("fq-pill").h(34).px(12).gap(9).items_center().cursor_pointer().text_size(12.5).text_color(t.foreground)
      .on_click((_e, cx) => this.restore(cx))
      .tooltip("Open the questions")
      // A "?" on a pulsing accent glow.
      .child(div().size(16).flex_none().relative().flex().items_center().justify_center()
        .child(div().size(16).rounded(8).bg(t.accent).absolute().top(0).left(0).loop("opacity", { from: 0.1, to: 0.55, period: 2200 }))
        .child(div().text_size(12).font_bold().text_color(t.foreground).child("?")))
      .child(div().child(`${mini.length > 1 ? "Agents ask" : `${agentName(a)} asks`} ${n === 1 ? "a question" : `${n} questions`}`))
      .child(svg("mods/workspace-chrome/chevron-left.svg").size(12).text_color(t.muted));
  }
}

// ---- dialog ----

const MIN_BODY = 120;
const clampW = (w) => Math.max(420, Math.min(1600, Math.round(w)));

class Dialog {
  init(pr, cx) {
    this.id = pr.id;
    this.req = null; this.pick = []; this.other = []; this.hover = []; this.done = false;
    // Size: fitted to the request, then the person's resize (shared "form-questions.size":
    // { w: width, extra: px added to the fitted question area }), kept for the next dialogs.
    const saved = shared("form-questions.size") ?? {};
    this.w = clampW(saved.w ?? pr.width ?? 600);
    this.body = Math.max(MIN_BODY, (pr.body ?? 480) + (saved.extra ?? 0)); // question area height (px)
    this.fit = pr.body ?? 480;
    this.drag = null; // { x, y, w, body } while the corner grip is dragged
    this.folded = false;
    this.handle = cx.focus_handle();
    this.handle.focus();
    if (checking()) return;
    cx.spawn(async (cx) => {
      try {
        this.req = JSON.parse(await fs.readFile(`${dir()}/${this.id}.json`, "utf8"));
        (this.req.questions ?? []).forEach((q, i) => {
          this.pick[i] = new Set();
          const s = InputState.new({ placeholder: q.multiSelect ? "Other (added to your picks)…" : "Other…" });
          s.on("change", (_e, cx) => { if (s.value().trim() && !q.multiSelect) this.pick[i].clear(); cx.notify(); });
          this.other[i] = s;
        });
        // Back from minimized: what was entered before.
        const draft = DRAFTS.get(this.id);
        if (draft) {
          draft.pick.forEach((labels, i) => { if (this.pick[i]) this.pick[i] = new Set(labels); });
          draft.other.forEach((text, i) => { if (text) this.other[i]?.set_value(text); });
          DRAFTS.delete(this.id);
        }
      } catch (e) { this.error = "This question is gone (answered or cancelled)."; }
      cx.notify();
    });
  }

  answers() {
    const out = {};
    (this.req?.questions ?? []).forEach((q, i) => {
      const labels = [...(this.pick[i] ?? [])], other = this.other[i]?.value().trim();
      if (other) labels.push(other);
      if (labels.length) out[q.question] = labels.join(", ");
    });
    return out;
  }

  complete() {
    const qs = this.req?.questions ?? [];
    return qs.length > 0 && Object.keys(this.answers()).length === qs.length;
  }

  async finish(body) {
    if (this.done) return;
    this.done = true;
    await writeAnswer(this.id, body);
    closeOverlay(props()?.overlay);
  }

  choose(i, q, label, cx) {
    const set = this.pick[i];
    if (q.multiSelect) set.has(label) ? set.delete(label) : set.add(label);
    else { set.clear(); set.add(label); this.other[i]?.set_value(""); }
    cx.notify();
  }

  // Closed without an answer (Esc, ×): hand the question back to the terminal.
  // Minimize: close the window without answering; the watcher's corner pill brings it back.
  minimize() {
    this.done = true; // not a cancel
    DRAFTS.set(this.id, { pick: this.pick.map((set) => [...set]), other: this.other.map((st) => st?.value() ?? "") });
    setMinimized([...minimized().filter((x) => x !== this.id), this.id]);
    closeOverlay(props()?.overlay);
  }

  async close() {
    if (!this.done && this.id) { this.done = true; await writeAnswer(this.id, { cancel: true }); }
  }

  question(q, i, t) {
    const opts = q.options ?? [];
    const shown = opts.find((o) => o.label === this.hover[i] && o.preview)
      ?? opts.find((o) => this.pick[i]?.has(o.label) && o.preview)
      ?? opts.find((o) => o.preview);
    const mono = settings().font_family ?? "JetBrains Mono";
    return v_flex().gap(6)
      .child(h_flex().gap(8).items_center()
        .when(Boolean(q.header), (el) => el.child(div().px(6).py(1).rounded(5).bg(t.raised).text_size(10.5).text_color(t.muted).child(q.header)))
        .child(div().flex_1().min_w(0).text_size(14).font_semibold().child(q.question))
        .when(Boolean(q.multiSelect), (el) => el.child(div().text_size(11).text_color(t.dim).child("pick any"))))
      .children(opts.map((o, j) => {
        const on = this.pick[i]?.has(o.label), rec = RECOMMENDED.test(o.label);
        return h_flex().id(`fq-${i}-${j}`).gap(10).px(11).py(8).rounded(8).border_1().cursor_pointer()
          .border_color(on ? t.accent : t.border).bg(on ? t.selected : t.surface).hover((s) => s.border_color(on ? t.accent : t.input))
          .on_click((_e, cx) => this.choose(i, q, o.label, cx))
          .on_hover((h, cx) => { this.hover[i] = h ? o.label : (this.hover[i] === o.label ? null : this.hover[i]); cx.notify(); })
          .child(div().size(14).flex_none().rounded(q.multiSelect ? 3 : 7).border_1().border_color(on ? t.accent : t.input)
            .when(on, (el) => el.bg(t.accent)))
          .child(v_flex().flex_1().min_w(0).gap(1)
            .child(h_flex().gap(6).items_center()
              .child(div().min_w(0).truncate().text_size(13).child(o.label.replace(RECOMMENDED, "")))
              .when(rec, (el) => el.child(div().px(5).rounded(4).bg(t.accent).text_color(t.accent_foreground).text_size(10).child("Recommended"))))
            .when(Boolean(o.description), (el) => el.child(div().text_size(11.5).text_color(t.muted).child(o.description))));
      }))
      .child(Input.new(this.other[i]).h(32).px(10).rounded(8).border_1().border_color(this.other[i]?.value().trim() ? t.accent : t.border)
        .bg(t.surface).text_size(12.5).text_color(t.foreground))
      .when(Boolean(shown), (el) => el.child(v_flex().p(10).rounded(8).bg(t.background).border_1().border_color(t.border)
        .font_family(mono).text_size(11.5).text_color(t.foreground).max_h(170).overflow_hidden()
        .children(String(shown.preview).split("\n").slice(0, 12).map((line) => div().h(14).child(line || " ")))));
  }

  render() {
    const t = theme();
    const req = this.req, a = req ? agents().find((x) => x.address === req.terminal) : null, ok = this.complete();
    const button = (id, label, solid, enabled, action) => div().id(id).px(14).h(32).flex().items_center().rounded(8).text_size(13)
      .when(solid, (el) => el.bg(enabled ? t.solid : t.raised).text_color(enabled ? t.solid_foreground : t.dim))
      .when(!solid, (el) => el.border_1().border_color(t.border).text_color(t.muted))
      .when(enabled, (el) => el.cursor_pointer().hover((s) => s.opacity(0.88)).on_click(() => action()))
      .child(label);
    // Presses on controls stop here; the rest of the header drags the window.
    const keep = (el) => el.on_mouse_down("left", (_e, cx) => cx.stop_propagation());
    const n = req?.questions?.length ?? 0;
    const title = a ? `${agentName(a)} asks${this.folded ? ` ${n === 1 ? "a question" : `${n} questions`}` : ""}` : "A question for you";
    const fold = keep(div().id("fq-fold").size(28).flex_none().flex().items_center().justify_center().rounded(7).cursor_pointer()
      .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click(() => this.minimize())
      .child(svg(`mods/workspace-chrome/${this.folded ? "chevron-down" : "minus"}.svg`).size(14)))
      .tooltip(this.folded ? "Show the questions" : "Minimize");
    // Corner grip: drag to resize (width, and the question area's height). Window px / zoom.
    const zoom = settings()?.zoom ?? 1;
    const grip = div().id("fq-grip").size(16).flex_none().flex().items_end().justify_end().cursor_nwse_resize()
      .text_size(11).text_color(t.dim).hover((s) => s.text_color(t.foreground)).child("◢")
      .tooltip("Drag to resize")
      .on_mouse_down("left", (e, cx) => {
        cx.stop_propagation();
        this.drag = { x: e.position?.x ?? 0, y: e.position?.y ?? 0, w: this.w, body: this.body };
      });
    const endDrag = () => {
      if (!this.drag) return;
      this.drag = null;
      setShared("form-questions.size", { w: this.w, extra: this.body - this.fit });
    };
    return v_flex().id("form-questions").track_focus(this.handle).w(this.w).bg(t.popover).text_color(t.foreground)
      .on_window_mouse_move((e, cx) => {
        if (!this.drag) return;
        if (e.pressed_button !== "left") { endDrag(); cx.notify(); return; }
        this.w = clampW(this.drag.w + (e.position.x - this.drag.x) / zoom);
        if (!this.folded) this.body = Math.max(MIN_BODY, Math.round(this.drag.body + (e.position.y - this.drag.y) / zoom));
        cx.notify();
      })
      .on_window_mouse_up("left", (_e, cx) => { endDrag(); cx.notify(); })
      .on_key_down((e) => { if (e.key === "enter" && ok && !this.folded && !e.modifiers?.shift) this.finish({ answers: this.answers() }); })
      .child(h_flex().h(this.folded ? 44 : 52).flex_none().px(14).gap(10).items_center().cursor_move()
        .when(!this.folded, (el) => el.border_b(1).border_color(t.border))
        .child(svg("mods/workspace-chrome/square-pen.svg").size(16).flex_none().text_color(t.accent))
        .child(v_flex().flex_1().min_w(0)
          .child(div().text_size(14).font_semibold().truncate().child(title))
          .when(Boolean(a) && !this.folded, (el) => el.child(div().text_size(11).text_color(t.dim).truncate().child(`${a.program?.name ?? ""} · ${a.space_name ?? ""} · drag to move`))))
        .child(fold))
      .when(!this.folded, (el) => el
        .child(keep(v_flex().id("fq-body").h(this.body).overflow_y_scrollbar().px(18).py(14).gap(18)
          .when(Boolean(this.error), (el) => el.child(div().text_size(12.5).text_color(t.dim).child(this.error)))
          .children((req?.questions ?? []).map((q, i) => this.question(q, i, t)))))
        .child(keep(h_flex().h(58).flex_none().px(18).gap(8).items_center().border_t(1).border_color(t.border)
          .child(div().flex_1().text_size(11).text_color(t.dim).child(ok ? "Enter to submit" : "Answer every question"))
          .child(button("fq-terminal", "Answer in terminal", false, Boolean(req), () => this.finish({ cancel: true })))
          .child(button("fq-submit", "Submit", true, ok, () => this.finish({ answers: this.answers() })))
          .child(div().mr(-12).self_end().mb(4).child(grip)))));
  }
}

export default class FormQuestions extends View {
  init(p, cx) {
    const pr = props() ?? p ?? {};
    this.part = pr.id ? new Dialog() : new Watcher();
    this.part.init(pr, cx);
  }

  render(cx) { return this.part.render(cx); }

  async close(cx) { await this.part?.close?.(cx); }
}
