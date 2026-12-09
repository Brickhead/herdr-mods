// The menu: a popup from right-clicking an agent row's cache clock (project-tags), or the palette's
// "Session cache refresh" entry (no props: it targets the focused agent, if it's a Claude session; with
// none focused, settings only). props: { part: "menu", terminal?, session?, label?, overlay }.
//   This session  Off / Until a time (one-shot) / Extend ×N (pings since your last message) / ∞ (extend
//                 capped at MAX_PINGS). Left-click on the clock cycles the same: off -> until -> extend -> ∞.
//   Defaults      where Until (today at that time; past it: +2 h) and Extend start from
//   Ping          lead time before expiry; the ping text
// Changes apply at once (shared "session-cache-refresh"); Esc or a click outside closes it.
// Snooze is in the agent's right-click menu instead (snooze.js).

import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea } from "gpui-base";
import { props, closeOverlay, theme, shared, focused, agents, panes, checking } from "herdr";
import { KEY, state, update, ruleOf, modeOf, setRule, defaultUntil, hhmm, clock, PING_PREFIX, MAX_PINGS } from "./core.js";
import { expiries, pingsSinceMine } from "./expiry.js";

// "8", "8:30", "08:30", "0830", "17.15" -> minutes after midnight, or null.
function parseTime(v) {
  const m = String(v).trim().match(/^(\d{1,2})(?:[:.h]?(\d{2}))?$/);
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2] ?? 0);
  if (h > 24 || min > 59 || (h === 24 && min > 0)) return null;
  return h * 60 + min;
}

// The next moment at that time of day: today, or tomorrow if it has passed ("01:00" at 15:00 = tonight).
function nextAt(min, now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, min).getTime();
  return d > now.getTime() ? d : d + 86400000;
}
const isTomorrow = (ms) => new Date(ms).toDateString() !== new Date().toDateString();

export default class Menu {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    // Who it's for: the row it was opened from, else the focused agent (palette).
    const p = props() ?? {};
    this.target = p.terminal ? { terminal: p.terminal, session: p.session ?? null, label: p.label } : null;
    const t = !p.terminal && focused()?.terminal, a = t && agents().find((x) => x.address === t);
    if (a && !checking()) {
      this.target = { terminal: t, session: null, label: panes().find((x) => x.pane === a.pane)?.name || a.title || a.program?.name || t };
    }
    this.used = null; // pings since your last message, for "×N · n left"
    if (this.target && !checking()) cx.spawn(async (cx) => {
      const c = (await expiries())[this.target.terminal];
      if (!this.target.session) this.target.session = c?.session ?? null;
      if (c) this.used = await pingsSinceMine(c, state().config.text, PING_PREFIX);
      cx.notify();
    });
    const cfg = state().config;
    this.bad = {}; // field -> true while its text isn't a valid time
    this.text = TextareaState.new({ value: cfg.text, placeholder: "What the ping says", rows: 2 });
    this.text.on("change", () => {
      const v = this.text.value().trim();
      if (v) update((s) => { s.config.text = v; });
    });
    // Default "until" for a left-click.
    this.end = InputState.new({ value: hhmm(cfg.end), placeholder: "17:00" });
    this.end.on("change", (_e, cx) => {
      const v = parseTime(this.end.value());
      this.bad.end = v === null || v === 0;
      if (!this.bad.end) update((s) => { s.config.end = v; });
      cx.notify();
    });
    // This session's "until" time.
    const r = ruleOf(this.target?.session);
    this.until = InputState.new({ value: clock(r?.until ?? defaultUntil()), placeholder: "18:00" });
    this.until.on("change", (_e, cx) => {
      if (this.settingUntil) return;
      const v = parseTime(this.until.value()), session = this.target?.session;
      this.bad.until = v === null;
      if (!this.bad.until && session) { this.shownUntil = nextAt(v); setRule(session, { until: this.shownUntil }); }
      cx.notify();
    });
  }

  render(cx) {
    const t = theme(), p = { ...(props() ?? {}), ...(this.target ?? {}) }, { config } = state();
    shared(KEY); // re-render when it changes
    const rule = ruleOf(p.session);
    const mode = modeOf(rule);
    const close = () => closeOverlay(p.overlay);
    const setUntilText = (ms) => { this.shownUntil = ms; this.settingUntil = true; this.until.set_value(clock(ms)); this.settingUntil = false; this.bad.until = false; };
    // The time box follows a rule changed elsewhere (a left-click on the clock while this is open).
    if (mode === "until" && rule.until !== this.shownUntil) setUntilText(rule.until);

    const accent = "#8b6cff"; // the kept-warm purple of the agent rows
    const heading = (text) => div().text_size(11).font_semibold().text_color(t.muted).child(text.toUpperCase());
    const sub = (text, color = t.muted) => div().text_size(12).text_color(color).child(text);
    const divider = () => div().h(1).w_full().bg(t.border).my(12);
    const session = p.session;

    // One connected control: Off | Until | Extend | ∞.
    const segment = (id, label, active, onClick) => div().id(id).flex_1().h(26).flex().items_center().justify_center().rounded(6)
      .text_size(12.5).when(active, (el) => el.bg(accent).text_color("#ffffff").font_medium())
      .when(!active, (el) => el.text_color(session ? t.foreground : t.dim))
      .when(Boolean(session) && !active, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)))
      .when(Boolean(session), (el) => el.on_click((_e, cx) => { onClick(); cx.notify(); }))
      .child(label);
    const segmented = h_flex().w_full().p(2).gap(2).rounded(8).bg(t.surface).border_1().border_color(t.border)
      .child(segment("m-off", "Off", mode === "off", () => setRule(session, null)))
      .child(segment("m-until", "Until", mode === "until", () => { const u = defaultUntil(); setUntilText(u); setRule(session, { until: u }); }))
      .child(segment("m-extend", "Extend", mode === "extend", () => setRule(session, { extends: config.extends })))
      .child(segment("m-inf", "∞", mode === "infinite", () => setRule(session, { infinite: true })));

    const field = (input, bad) => Input.new(input).w(64).h(28).px(8).rounded(6).border_1().border_color(bad ? t.blocked : t.border)
      .bg(t.surface).text_size(13).text_color(t.foreground);
    // – value + in one bordered box.
    const stepper = (id, value, min, max, set, fmt) => {
      const btn = (bid, label, next, enabled) => div().id(bid).w(26).h_full().flex().items_center().justify_center().text_size(14)
        .text_color(enabled ? t.foreground : t.dim)
        .when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => { set(next); cx.notify(); }))
        .child(label);
      return h_flex().h(28).flex_none().rounded(6).border_1().border_color(t.border).bg(t.surface).overflow_hidden()
        .child(btn(`${id}-dn`, "−", value - 1, value > min))
        .child(div().w(40).h_full().flex().items_center().justify_center().border_l_1().border_r_1().border_color(t.border)
          .text_size(13).font_medium().text_color(t.foreground).child(fmt(value)))
        .child(btn(`${id}-up`, "+", value + 1, value < max));
    };
    // A label (with an optional line under it) on the left, its control on the right.
    const row = (label, note, control) => h_flex().w_full().gap(10).items_center().justify_between()
      .child(v_flex().gap(1).min_w(0).child(div().text_size(13).text_color(t.foreground).child(label)).when(Boolean(note), (el) => el.child(div().text_size(11.5).text_color(t.muted).child(note))))
      .child(control);

    // What the rule does now, with its own control when it has one.
    const left = (n) => (this.used === null ? null : Math.max(0, n - this.used));
    const pingsLeft = (n) => (left(n) === null ? "Pings after your last message" : `${left(n)} of ${n} pings left`);
    const status = !session ? sub("No Claude session in this terminal.", t.dim)
      : mode === "off" ? sub("Not kept warm: the cache expires on its own.")
      : mode === "until" ? row(this.bad.until ? "Type a time like 18:30" : isTomorrow(rule.until) ? "Until tomorrow" : "Until today",
          "Pings stop after it, then it turns off", field(this.until, this.bad.until))
      : mode === "extend" ? row(pingsLeft(rule.extends), "Starts over when you write", stepper("ext", rule.extends, 1, MAX_PINGS, (v) => setRule(session, { extends: v }), (v) => `×${v}`))
      : row(pingsLeft(MAX_PINGS), `About ${MAX_PINGS} h after your last message`, div().text_size(18).text_color(accent).child("∞"));

    return v_flex().id("scr-menu").track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "escape") { close(); cx.stop_propagation(); } })
      .size_full().min_h(0).p(14).bg(t.popover).rounded(8).text_size(13).text_color(t.foreground)
      // Header: what this is and which session.
      .child(h_flex().gap(10).items_center().mb(12)
        .child(div().size(28).flex_none().rounded(7).flex().items_center().justify_center().bg(accent + "2e")
          .child(svg("mods/workspace-chrome/clock.svg").size(14).text_color(accent)))
        .child(v_flex().min_w(0).gap(1)
          .child(div().truncate().text_size(13.5).font_semibold().child("Keep cache warm"))
          .child(div().truncate().text_size(12).text_color(t.muted).child(p.terminal ? (p.label ?? p.terminal) : "Defaults and ping"))))
      // No runner heartbeat (shared "<KEY>.runner", every 60 s): nothing pings or wakes snoozes.
      .when(!checking() && Date.now() - (shared(`${KEY}.runner`) ?? 0) > 180000, (el) => el.child(div().mb(12).p(8).rounded(6).bg(t.blocked + "22")
        .text_size(12).text_color(t.blocked).child("The runner isn't in your layout, so nothing is pinged and snoozes won't wake. See the mod's README.")))
      .when(Boolean(p.terminal), (el) => el
        .child(v_flex().gap(8).child(heading("This session")).child(segmented).child(status))
        .child(divider()))
      .child(v_flex().gap(8)
        .child(heading("Defaults"))
        .child(row("Until", this.bad.end ? "Type a time like 17:00" : "Once past: 2 h from the click", field(this.end, this.bad.end)))
        .child(row("Extend", "Pings after your last message", stepper("dext", config.extends, 1, MAX_PINGS, (v) => update((s) => { s.config.extends = v; }), (v) => `×${v}`))))
      .child(divider())
      .child(v_flex().gap(8)
        .child(heading("Ping"))
        .child(row("Before expiry", null, stepper("lead", config.lead, 1, 20, (v) => update((s) => { s.config.lead = v; }), (v) => `${v}m`)))
        .child(Textarea.new(this.text).w_full().h(58).px(8).py(6).rounded(6).border_1().border_color(t.border).bg(t.surface).text_size(12).text_color(t.foreground)))
      .child(div().mt(12).text_size(11.5).text_color(t.muted).child("Left-click the clock: off → until → extend → ∞"));
  }
}
