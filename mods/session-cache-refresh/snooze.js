// Snooze popup: from "Snooze…" in an agent's right-click menu (project-tags).
// props: { part: "snooze", terminal, label, overlay }.
// 30m / 1h / 2h / 4h / the next work-day start, or Cancel when snoozed. The row turns dim yellow with
// a countdown (project-tags); when due the runner posts a toast and plays a sound. Nothing goes to the agent.

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, theme, shared } from "herdr";
import { KEY, state, setSnooze, hhmm, nextWorkStart, left } from "./core.js";

export default class Snooze {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  render() {
    const t = theme(), p = props() ?? {}, { snooze, config } = state();
    shared(KEY);
    const sn = snooze[p.terminal];
    const close = () => closeOverlay(p.overlay);
    const pick = (due) => { setSnooze(p.terminal, due, p.label); close(); };
    const row = (id, label, hint, onClick) => h_flex().id(id).h(28).px(10).gap(8).items_center().rounded(6).cursor_pointer()
      .hover((s) => s.bg(t.hover)).on_click(() => onClick())
      .child(div().flex_1().text_color(t.foreground).child(label))
      .child(div().text_size(11.5).text_color(t.dim).child(hint));
    const at = (ms) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const next = nextWorkStart(config);
    return v_flex().id("scr-snooze").track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "escape") { close(); cx.stop_propagation(); } })
      .size_full().p(6).gap(1).bg(t.popover).rounded(8).text_size(12.5)
      .child(div().px(10).pt(4).pb(4).text_size(11).text_color(t.dim).truncate()
        .child(sn ? `Snoozed · wakes in ${left(sn.due - Date.now())}` : `Snooze ${p.label ?? ""}`))
      .child(row("sz-30", "30 minutes", at(Date.now() + 30 * 60000), () => pick(Date.now() + 30 * 60000)))
      .child(row("sz-1h", "1 hour", at(Date.now() + 60 * 60000), () => pick(Date.now() + 60 * 60000)))
      .child(row("sz-2h", "2 hours", at(Date.now() + 2 * 60 * 60000), () => pick(Date.now() + 2 * 60 * 60000)))
      .child(row("sz-4h", "4 hours", at(Date.now() + 4 * 60 * 60000), () => pick(Date.now() + 4 * 60 * 60000)))
      .child(row("sz-next", "Next work start", `${new Date(next).toLocaleDateString([], { weekday: "short" })} ${hhmm(config.start)}`, () => pick(next)))
      .when(Boolean(sn), (el) => el.child(row("sz-cancel", "Cancel snooze", "", () => pick(null))));
  }
}
