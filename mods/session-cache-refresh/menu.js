// The menu: a popup from right-clicking an agent row's cache clock (project-tags), or the palette's
// "Session cache refresh" entry (no props: it targets the focused agent, if it's a Claude session; with
// none focused, settings only). props: { part: "menu", terminal?, session?, label?, overlay }.
//   Keep warm   this session on/off (also: left-click the clock)
//   Work hours  Start / End typed as HH:MM, days; ping lead time; the ping text
// Changes apply at once (shared "session-cache-refresh"); Esc or a click outside closes it.
// Snooze is in the agent's right-click menu instead (snooze.js).

import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { props, closeOverlay, theme, shared, focused, agents, panes, checking } from "herdr";
import { KEY, state, update, toggleWarm, hhmm } from "./core.js";
import { expiries } from "./expiry.js";

const DAYS = [[1, "M"], [2, "T"], [3, "W"], [4, "T"], [5, "F"], [6, "S"], [0, "S"]];

// "8", "8:30", "08:30", "0830", "17.15" -> minutes after midnight, or null.
function parseTime(v) {
  const m = String(v).trim().match(/^(\d{1,2})(?:[:.h]?(\d{2}))?$/);
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2] ?? 0);
  if (h > 24 || min > 59 || (h === 24 && min > 0)) return null;
  return h * 60 + min;
}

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
      cx.spawn(async (cx) => { this.target.session = (await expiries())[t]?.session ?? null; cx.notify(); });
    }
    const cfg = state().config;
    this.bad = {}; // field -> true while its text isn't a valid time (or start isn't before end)
    this.text = InputState.new({ value: cfg.text, placeholder: "What the ping says" });
    this.text.on("change", () => {
      const v = this.text.value().trim();
      if (v) update((s) => { s.config.text = v; });
    });
    this.start = InputState.new({ value: hhmm(cfg.start), placeholder: "08:00" });
    this.end = InputState.new({ value: hhmm(cfg.end), placeholder: "17:00" });
    const onTime = (field, input) => input.on("change", (_e, cx) => {
      const v = parseTime(input.value()), c = state().config;
      const ok = v !== null && (field === "start" ? v < c.end : v > c.start);
      this.bad[field] = !ok;
      if (ok) update((s) => { s.config[field] = v; });
      cx.notify();
    });
    onTime("start", this.start);
    onTime("end", this.end);
  }

  render(cx) {
    const t = theme(), p = { ...(props() ?? {}), ...(this.target ?? {}) }, { warm, config } = state();
    shared(KEY); // re-render when it changes
    const on = Boolean(p.session && warm[p.session]);
    const close = () => closeOverlay(p.overlay);

    const heading = (text) => div().text_size(10.5).font_medium().text_color(t.dim).child(text.toUpperCase());
    const chip = (id, label, active, onClick, enabled = true) => div().id(id).px(8).h(24).flex().items_center().justify_center().rounded(6)
      .text_size(12).border_1().border_color(active ? t.accent : t.border).bg(active ? t.accent + "26" : t.surface)
      .text_color(enabled ? (active ? t.foreground : t.muted) : t.dim)
      .when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => { onClick(); cx.notify(); }))
      .child(label);
    const hoursOn = config.useHours !== false;
    const field = (input, bad) => Input.new(input).w(64).h(26).px(8).rounded(6).border_1().border_color(bad ? t.blocked : t.border)
      .bg(t.surface).text_size(12.5).text_color(t.foreground).when(!hoursOn, (el) => el.opacity(0.4));
    const stepper = (id, value, step, min, max, set, fmt) => h_flex().gap(4).items_center()
      .child(chip(`${id}-dn`, "–", false, () => set(Math.max(min, value - step))))
      .child(div().w(36).text_center().text_size(12.5).text_color(t.foreground).child(fmt(value)))
      .child(chip(`${id}-up`, "+", false, () => set(Math.min(max, value + step))));

    return v_flex().id("scr-menu").track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "escape") { close(); cx.stop_propagation(); } })
      .size_full().min_h(0).p(12).gap(10).bg(t.popover).rounded(8).text_size(12.5).text_color(t.foreground)
      .child(v_flex().gap(1)
        .child(div().truncate().font_semibold().child("Refresh cache settings"))
        .when(Boolean(p.terminal), (el) => el.child(div().truncate().text_size(11.5).text_color(t.dim).child(p.label ?? p.terminal))))
      // No runner heartbeat (shared "<KEY>.runner", every 20 s): nothing pings or wakes snoozes.
      .when(!checking() && Date.now() - (shared(`${KEY}.runner`) ?? 0) > 60000, (el) => el.child(div().text_size(11.5).text_color(t.blocked)
        .child("The runner isn't in your layout, so nothing is pinged and snoozes won't wake. See the mod's README.")))

      // Keep this session warm: a switch. Without a Claude session (none focused, or not Claude) it's off.
      .when(Boolean(p.terminal), (el) => el.child(h_flex().id("warm").gap(8).items_center()
        .when(Boolean(p.session), (el) => el.cursor_pointer().on_click((_e, cx) => { toggleWarm(p.session); cx.notify(); }))
        .child(div().relative().w(30).h(16).flex_none().rounded(8).bg(on ? t.accent : t.raised).border_1().border_color(on ? t.accent : t.border)
          .when(!p.session, (el) => el.opacity(0.4))
          .child(div().absolute().top(1).left(on ? 15 : 1).size(12).rounded(6).bg(on ? t.accent_foreground : t.muted)))
        .child(div().text_color(p.session ? t.foreground : t.dim).child(!p.session ? "No Claude session" : on ? "Enabled" : "Disabled"))))

      .child(v_flex().gap(6)
        .child(heading("Work hours (all sessions)"))
        .child(h_flex().gap(8).items_center()
          // Checkbox: Start/End on. Off: all day on the checked days.
          .child(div().id("hours").size(16).flex_none().rounded(4).border_1().cursor_pointer()
            .border_color(hoursOn ? t.accent : t.input).bg(hoursOn ? t.accent : t.surface).text_color(t.accent_foreground)
            .flex().items_center().justify_center()
            .on_click((_e, cx) => { update((s) => { s.config.useHours = !hoursOn; }); cx.notify(); })
            .when(hoursOn, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(11))))
          .child(h_flex().gap(8).items_center().when(!hoursOn, (el) => el.opacity(0.5))
            .child(div().text_color(t.muted).child("Start"))
          .child(field(this.start, this.bad.start))
            .child(div().text_color(t.muted).child("End"))
            .child(field(this.end, this.bad.end))))
        .when(Boolean(this.bad.start || this.bad.end), (el) => el.child(div().text_size(11).text_color(t.blocked).child("Type a time like 08:00; start before end.")))
        .child(h_flex().gap(4).children(DAYS.map(([d, l]) => chip(`day-${d}`, l, config.days.includes(d),
          () => update((s) => { s.config.days = s.config.days.includes(d) ? s.config.days.filter((x) => x !== d) : [...s.config.days, d]; }))))))

      .child(v_flex().gap(6)
        .child(heading("Ping"))
        .child(h_flex().gap(8).items_center()
          .child(stepper("lead", config.lead, 1, 1, 20, (v) => update((s) => { s.config.lead = v; }), (v) => `${v}m`))
          .child(div().text_size(11.5).text_color(t.dim).child("before it expires")))
        .child(Input.new(this.text).h(28).px(8).rounded(6).border_1().border_color(t.border).bg(t.surface).text_size(12)));
  }
}
