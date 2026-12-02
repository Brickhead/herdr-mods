// Pick an agent's project. props: { terminal, overlay }.
// A pick writes the terminal label `herdr.project`; "From folder" removes it, so the
// project goes back to the repo/folder name (my-agents works that out and publishes
// every agent's project in shared "projects.of"). Typing a new name and Enter makes one.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { props, closeOverlay, theme, shared, terminals, hc, notify } from "herdr";

// Same colors as my-agents / my-pane / my-tabs.
export const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };

export default class ProjectPick extends View {
  init(_props, cx) {
    this.text = "";
    this.input = InputState.new({ value: "", placeholder: "New project, or filter…" });
    this.input.on("change", (_e, cx) => { this.text = this.input.value(); cx.notify(); });
    this.input.on("submit", (_e, cx) => { if (this.text.trim()) this.pick(this.text.trim(), cx); });
    this.input.focus();
    cx.timer.after(200, () => this.input.focus());
  }

  pick(name, cx) {
    const { terminal, overlay } = props() ?? {};
    closeOverlay(overlay);
    if (!terminal) return;
    cx.spawn(async () => {
      try {
        const r = await hc(["label", terminal, `herdr.project=${name ?? ""}`]);
        if (r.code !== 0) notify({ title: "Couldn't set the project", body: r.stderr || r.stdout, level: "error" });
      } catch (e) {
        notify({ title: "Couldn't set the project", body: String(e?.message ?? e), level: "error" });
      }
    });
  }

  render() {
    const t = theme();
    const { terminal } = props() ?? {};
    const of = shared("projects.of") ?? {};
    const colors = shared("projects")?.colors ?? {};
    const term = terminals().find((x) => x.address === terminal);
    const manual = term?.labels?.["herdr.project"] || null;
    const current = of[terminal] ?? manual;
    const names = [...new Set(Object.values(of).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const typed = this.text.trim();
    const shown = typed ? names.filter((n) => n.toLowerCase().includes(typed.toLowerCase())) : names;
    const dot = (n) => div().size(8).flex_none().rounded(4).bg(MARK[colors[n]] ?? colors[n] ?? t.dim);
    const item = (id, label, lead, on, action) => h_flex().id(id).h(30).px(8).gap(9).flex_none().items_center().rounded(7)
      .text_color(t.foreground).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(action)
      .child(lead).child(div().flex_1().min_w(0).truncate().child(label))
      .when(on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(13).flex_none().text_color(t.foreground)));
    return v_flex().size_full().min_h(0).p(6).bg(t.popover).text_size(12.8)
      .child(div().px(8).pt(4).pb(6).text_size(11).text_color(t.dim).child("Project"))
      .child(Input.new(this.input).h(30).mx(2).mb(6).px(8).rounded(7).border_1().border_color(t.input).bg(t.background)
        .text_size(12.5).text_color(t.foreground))
      .child(v_flex().id("pp-list").max_h(250).overflow_y_scrollbar()
        .when(Boolean(typed) && !names.some((n) => n.toLowerCase() === typed.toLowerCase()), (el) => el.child(
          item("pp-new", `Create “${typed}”`, svg("mods/workspace-chrome/plus.svg").size(12).flex_none().text_color(t.muted), false, (_e, cx) => this.pick(typed, cx))))
        .children(shown.map((n, i) => item(`pp-${i}`, n, dot(n), n === current && Boolean(manual), (_e, cx) => this.pick(n, cx))))
        .child(item("pp-auto", "From folder (automatic)", svg("mods/workspace-chrome/folder.svg").size(12).flex_none().text_color(t.muted), !manual, (_e, cx) => this.pick(null, cx))));
  }
}
