// Agents as cards in three columns: Needs you, Working, Done.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, run, theme } from "herdr";

// Strip the status glyph/separator an agent puts before its title ("✦  Working", "⠋ - Thinking").
const clean = (s) =>
  (s ?? "")
    .replace(/^(?:\[ [!.] \] |[✋⏳]️?(?=\s)|(?!(?:\p{Emoji}️|[#*]⃣))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "")
    .trim();

const COLUMNS = [
  { id: "blocked", label: "Needs you" },
  { id: "working", label: "Working" },
  { id: "done", label: "Done" },
];

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

export default class AgentBoard extends View {
  // A short one-line detail under the space name: the agent's own title, unless it
  // just repeats the program or tab name.
  detail(a) {
    const live = clean(a.title);
    if (!live) return a.tab_name || "";
    if (live === a.program?.name || live === a.tab_name || live === a.address) return a.tab_name || "";
    return live;
  }

  statusMark(t, status) {
    if (status === "working") return svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900);
    if (status === "blocked") return div().flex_none().px(6).h(18).rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).flex().items_center().child("Needs you");
    if (status === "done") return div().size(7).mx(2).flex_none().rounded(4).bg(t.done);
    return div().size(7).mx(2).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim);
  }

  card(t, a) {
    const pic = icon(a.program, 18, t.foreground);
    const more = this.detail(a);
    const color = t[a.status] ?? t.dim;
    return h_flex()
      .id(`card-${a.address}`)
      .flex_none()
      .rounded(10)
      .bg(t.surface)
      .border(1)
      .border_color(t.border)
      .overflow_hidden()
      .cursor_pointer()
      .hover((s) => s.bg(t.raised).border_color(t.input))
      .on_click(() => {
        run("pane.focus", { pane: a.pane });
        run("layout.switch", { name: "main" });
      })
      .child(div().w(3).flex_none().bg(color))
      .child(
        v_flex()
          .flex_1()
          .min_w(0)
          .p(10)
          .gap(6)
          .child(
            h_flex()
              .gap(8)
              .items_center()
              .when(Boolean(pic), (el) => el.child(pic))
              .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(t.foreground).child(a.space_name || a.address))
              .child(this.statusMark(t, a.status)),
          )
          .when(Boolean(more), (el) =>
            el.child(div().w_full().truncate().text_size(11.5).text_color(t.dim).child(more)),
          ),
      );
  }

  column(t, col, members) {
    return v_flex()
      .flex_1()
      .min_w(0)
      .h_full()
      .child(
        h_flex()
          .px(12)
          .h(40)
          .flex_none()
          .gap(8)
          .items_center()
          .child(div().text_size(12).font_medium().text_color(t[col.id] ?? t.foreground).child(col.label))
          .child(div().text_size(12).text_color(t.dim).child(String(members.length))),
      )
      .child(
        v_flex()
          .id(`col-${col.id}`)
          .flex_1()
          .min_h(0)
          .px(12)
          .pb(12)
          .gap(8)
          .overflow_y_scrollbar()
          .mode("always")
          .when(members.length === 0, (el) =>
            el.child(div().pt(4).text_size(12).text_color(t.dim).child("None")),
          )
          .children(members.map((a) => this.card(t, a))),
      );
  }

  render() {
    const t = theme();
    const list = agents();
    // Idle agents share the Done column (nothing to act on); the card's ring vs dot tells them apart.
    const col = (s) => (s === "idle" ? "done" : s);
    const buckets = { blocked: [], working: [], done: [] };
    for (const a of list) if (buckets[col(a.status)]) buckets[col(a.status)].push(a);

    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.canvas)
      .child(
        h_flex()
          .px(16)
          .h(46)
          .flex_none()
          .items_center()
          .child(div().text_size(13).font_semibold().text_color(t.foreground).child("Agents")),
      )
      .when(list.length === 0, (el) =>
        el.child(div().px(16).text_size(12).text_color(t.dim).child("No agent status yet. Agents show up here when they report their status.")),
      )
      .child(
        h_flex()
          .flex_1()
          .min_h(0)
          .items_stretch()
          .children(COLUMNS.map((col) => this.column(t, col, buckets[col.id]))),
      );
  }
}
