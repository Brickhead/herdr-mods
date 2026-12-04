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
//   { id }   the dialog for one request

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { props, theme, agents, focused, window, settings, openOverlay, closeOverlay, notify, watchFolder, appHome, checking } from "herdr";
import * as fs from "fs/promises";

const dir = () => `${appHome()}/questions`;
const REQUEST = /^(q-\d+-\d+)\.json$/;
const RECOMMENDED = /\s*\(recommended\)\s*$/i;
// Requests answered or sent back in this app run: the watcher won't reopen them while the asker
// cleans up. Module scope is shared by every copy of this mod, which is what's wanted here.
const ANSWERED = new Set();

async function writeAnswer(id, body) {
  ANSWERED.add(id);
  try { await fs.writeFile(`${dir()}/${id}.answer.json`, JSON.stringify(body)); } catch {}
}

// Dialog size for a request: room for each question's options, the Other field and any preview.
function size(req) {
  const qs = req.questions ?? [];
  const previews = qs.some((q) => (q.options ?? []).some((o) => o.preview));
  let h = 70 + 66;
  for (const q of qs) h += 58 + (q.options?.length ?? 0) * 54 + 46 + ((q.options ?? []).some((o) => o.preview) ? 180 : 0);
  return { width: previews ? 720 : 600, height: Math.max(260, Math.min(840, h)) };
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

  drop(id) {
    const p = this.pending.get(id);
    if (!p) return;
    if (p.overlay) closeOverlay(p.overlay);
    if (p.toast) { try { closeOverlay(p.toast); } catch {} }
    this.pending.delete(id);
  }

  // Rule: the dialog opens when the asking agent's tab is on screen; otherwise a toast (once)
  // that goes to the agent, and the dialog opens when its tab shows. Oldest request first.
  show() {
    const list = [...this.pending.entries()].filter(([id]) => !ANSWERED.has(id)).sort((a, b) => (a[1].req.at ?? 0) - (b[1].req.at ?? 0));
    for (const [id, p] of this.pending) if (p.overlay && ANSWERED.has(id)) p.overlay = null;
    if (list.some(([, p]) => p.overlay)) return;
    const tab = focused()?.tab, visible = window()?.visible !== false;
    for (const [id, p] of list) {
      const a = agents().find((x) => x.address === p.req.terminal);
      if (!a || (visible && a.tab === tab)) {
        if (p.toast) { try { closeOverlay(p.toast); } catch {} p.toast = null; }
        p.overlay = openOverlay({ mod: "form-questions", kind: "dialog", ...size(p.req), props: { id } });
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

  render() { return div(); }
}

// ---- dialog ----

class Dialog {
  init(pr, cx) {
    this.id = pr.id;
    this.req = null; this.pick = []; this.other = []; this.hover = []; this.done = false;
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
    return v_flex().id("form-questions").track_focus(this.handle).size_full().min_h(0).bg(t.popover).text_color(t.foreground)
      .on_key_down((e) => { if (e.key === "enter" && ok && !e.modifiers?.shift) this.finish({ answers: this.answers() }); })
      .child(h_flex().h(52).flex_none().px(18).gap(10).items_center().border_b(1).border_color(t.border)
        .child(svg("mods/workspace-chrome/square-pen.svg").size(16).flex_none().text_color(t.accent))
        .child(v_flex().flex_1().min_w(0)
          .child(div().text_size(14).font_semibold().truncate().child(a ? `${agentName(a)} asks` : "A question for you"))
          .when(Boolean(a), (el) => el.child(div().text_size(11).text_color(t.dim).truncate().child(`${a.program?.name ?? ""} · ${a.space_name ?? ""}`)))))
      .child(v_flex().id("fq-body").flex_1().min_h(0).overflow_y_scrollbar().px(18).py(14).gap(18)
        .when(Boolean(this.error), (el) => el.child(div().text_size(12.5).text_color(t.dim).child(this.error)))
        .children((req?.questions ?? []).map((q, i) => this.question(q, i, t))))
      .child(h_flex().h(58).flex_none().px(18).gap(8).items_center().border_t(1).border_color(t.border)
        .child(div().flex_1().text_size(11).text_color(t.dim).child(ok ? "Enter to submit" : "Answer every question"))
        .child(button("fq-terminal", "Answer in terminal", false, Boolean(req), () => this.finish({ cancel: true })))
        .child(button("fq-submit", "Submit", true, ok, () => this.finish({ answers: this.answers() }))));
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
