import { View, div, svg, image } from "gpui-kit";
import { h_flex, ScrollHandle } from "gpui-base";
import { spaces, panes, run, openOverlay, theme, window, shared, layout, settings, nextCommand, checking, readTextFile, appHome, focused } from "herdr";
import { MARK, projectColor, asking, askMark, askClose } from "./core.js";

// Ask before closing a tab (the tab bar' ×, its "project-tags.close-tab" key, the right-click menu's Close).
function confirmCloseTab(id, label) {
  const space = spaces().find((s) => (s.tabs ?? []).some((t) => t.id === id));
  const tab = space?.tabs.find((t) => t.id === id);
  if (!tab) return;
  if (askClose({ tab: id }, label ?? tab.name)) return;
  const n = panes().filter((p) => p.tab === id && p.terminal).length;
  const last = (space.tabs ?? []).length === 1;
  const ends = n ? ` and its ${n === 1 ? "terminal" : `${n} terminals`} will end` : " will close";
  openOverlay({ mod: "confirm", kind: "dialog", width: 400, height: 170, props: {
    title: "Close tab?",
    detail: `“${label ?? tab.name}”${ends}.${last ? ` It's the last tab, so the space “${space.name}” closes too.` : ""}`,
    command: { name: "tab.close", args: { id, confirmed: true } },
  } });
}


// Project colors (same table in the agents part, the tab bar, the picker). the agents part publishes
// every agent's project in shared "projects.of" { address: name }; colors in shared "projects".


function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// Same as the agents mod: drops a status glyph, keeps a leading bracket or quote.
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();

// A tab Herdr named (unnamed, or after its program) follows its agent's live
// title, as the agents list does; a name the person gave stays.
function label(tab, lead) {
  const prog = lead?.program?.name;
  // A name given to the lead pane (Rename in the agent menu) wins over Herdr's names.
  if (lead?.name && (!tab.named || tab.name === prog)) return lead.name;
  const base = tab.named ? tab.name : prog ?? "Terminal";
  if (!lead?.program?.agent) return base;
  const live = clean(lead.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return (tab.name === prog || !tab.named) && telling ? live : base;
}

export default class Tabs {
  init(_props, cx) {
    // keys.json: "ctrl-shift-w": "project-tags.close-tab" (asks first, unlike tab.close),
    // "ctrl-shift-x": "project-tags.close-pane" (asks only for a Claude pane)
    cx.spawn(async () => {
      for (;;) {
        const c = await nextCommand();
        if (c === "close-pane") {
          const f = focused();
          if (f?.pane && !askClose({ pane: f.pane })) run("pane.close", { pane: f.pane });
          continue;
        }
        if (c !== "close-tab") continue;
        const tab = spaces().find((s) => s.active)?.tabs?.find((t) => t.active);
        if (tab) confirmCloseTab(tab.id, label(tab, panes().find((p) => p.tab === tab.id && p.program?.agent) ?? panes().find((p) => p.tab === tab.id)));
      }
    });
    this.pressed = null;
    this.scroll = ScrollHandle.new();
    try { this.panels = JSON.parse(localStorage.getItem("panels") ?? "{}"); } catch { this.panels = {}; }
    // Once: take the open panels per space from the old my-tabs mod's store.
    if (localStorage.getItem("panels") === null && !checking()) cx.spawn(async cx => {
      try {
        const old = JSON.parse(await readTextFile(`${appHome()}/data/my-tabs/store.json`) ?? "{}").panels;
        if (old && localStorage.getItem("panels") === null) { this.panels = JSON.parse(old); localStorage.setItem("panels", old); cx.notify(); }
      } catch {}
    });
    if (!this.panels || typeof this.panels !== "object" || Array.isArray(this.panels)) this.panels = {};
    this.swipe = { acc: 0, steps: 0, at: 0, last: 0 };
  }

  // One tab per wheel notch. A touchpad or smooth-scrolling mouse sends many
  // small events per gesture: a short swipe or one smoothed notch (about
  // 25 px) switches one tab, a longer swipe keeps going a tab per 60 px, at
  // most one every 100 ms so each shows.
  wheel(e) {
    if (e.delta_lines) {
      if (e.delta_lines.y) run(e.delta_lines.y > 0 ? "tab.prev" : "tab.next");
      return;
    }
    const s = this.swipe, now = Date.now();
    // Phases often arrive only as moves (a macOS touchpad included): a pause
    // or a turn starts a new gesture.
    if (e.touch_phase === "started" || now - s.at > 250 || e.delta.y * s.acc < 0) Object.assign(s, { acc: 0, steps: 0 });
    s.at = now;
    s.acc += e.delta.y;
    const need = s.steps ? 60 : 20;
    if (Math.abs(s.acc) < need || now - s.last < 100) return;
    s.acc -= Math.sign(s.acc) * need;
    s.steps++;
    s.last = now;
    run(e.delta.y > 0 ? "tab.prev" : "tab.next");
  }

  // The side panel is remembered per space: switching shows that space's choice
  // (closed if it never had one), and opening or closing it records it.
  syncPanel(space, panel, body, enabled) {
    if (!space || !panel) return;
    const now = panel.hidden ? null : body?.active ?? null;
    if (space.id !== this.space) {
      const first = this.space === undefined;
      this.space = space.id; this.pending = null;
      if (!(first && !(space.id in this.panels))) {
        const stored = this.panels[space.id] ?? null, want = enabled.includes(stored) ? stored : null;
        if (want !== now) {
          this.pending = { want, until: Date.now() + 1000 };
          if (want) { run("layout.select", { stack: "panel-body", child: want }); run("layout.show", { id: "panel" }); }
          else run("layout.hide", { id: "panel" });
          return;
        }
      }
    }
    // Until the restore lands (or something else won), the old state isn't a choice.
    if (this.pending) {
      if (this.pending.want !== now && Date.now() < this.pending.until) return;
      this.pending = null;
    }
    if (this.panels[space.id] === now) return;
    this.panels[space.id] = now;
    localStorage.setItem("panels", JSON.stringify(this.panels));
  }

  render() {
    const t = theme();
    const space = spaces().find(p => p.active);
    const shown = space?.tabs ?? [];
    const active = shown.findIndex(tab => tab.active);
    const selected = shown[active]?.id;
    if (selected !== this.selected || active !== this.selectedIndex) {
      this.selected = selected;
      this.selectedIndex = active;
      if (active >= 0) this.scroll.scroll_to_item(active);
    }
    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, label, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(action).child(label);
    const item = (c, i) => {
      const lead = panes().find(p => p.tab === c.id && p.program?.agent) ?? panes().find(p => p.tab === c.id);
      const program = lead?.program;
      const name = label(c, lead);
      // The tab's projects (its agents'), the lead agent's first.
      const of = shared("projects.of") ?? {};
      const tabPanes = panes().filter(p => p.tab === c.id && p.terminal && of[p.terminal]);
      const projects = [...new Set([lead?.terminal, ...tabPanes.map(p => p.terminal)].map(x => of[x]).filter(Boolean))];
      const pickFor = tabPanes.find(p => p.terminal === lead?.terminal) ?? tabPanes[0];
      return h_flex().id(`tab-${c.id}`).h(29).px(10).gap(7).rounded(7).items_center().flex_none().text_size(12.8)
        // A rename or status dot on this or an earlier tab can push the active one out.
        .when(i <= active, el => el.on_size_change((_size, cx) => { this.scroll.scroll_to_item(active); cx.notify(); }))
        .border(1).border_color(c.active ? t.border : t.chrome).bg(c.active ? t.raised : t.chrome).text_color(c.active ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover))
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = i; if (e.click_count === 2) run("tab.rename", { id: c.id }); })
        .on_mouse_up("left", () => {
          const from = this.pressed; this.pressed = null;
          if (from !== null && from !== i) run("tab.move", { id: shown[from].id, index: space.tabs.findIndex(x => x.id === c.id) + 1 });
          else run("tab.select", { id: c.id });
        })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "spaces-rightclick-menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } }); })
        .when(Boolean(program?.icon), el => el.child(program.tint ? svg(program.icon).size(14).text_color(t.muted) : image(program.icon).size(14)))
        .child(div().max_w(170).truncate().child(c.zoomed ? `${name} Z` : name))
        .when(projects.length > 0, el => el.child(h_flex().id(`tab-proj-${c.id}`).flex_none().h(17).px(5).gap(4).items_center().rounded(4)
          .bg(projectColor(projects[0], t) + "26").text_size(10.5).font_medium().text_color(projectColor(projects[0], t))
          .tooltip(`Project: ${projects.join(", ")} · click to change`)
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => { cx.stop_propagation(); if (pickFor) openOverlay({ mod: "project-tags", kind: "popup", width: 260, height: 340, props: { part: "picker", terminal: pickFor.terminal } }); })
          .child(div().size(5).rounded(3).bg(projectColor(projects[0], t)))
          .child(div().max_w(90).truncate().child(projects[0]))
          .when(projects.length > 1, el => el.child(div().text_color(t.dim).child(`+${projects.length - 1}`)))))
        .when(panes().some((p) => p.tab === c.id && asking(p.terminal)), el => el.child(askMark(t)))
        .when(c.status === "working" && !panes().some((p) => p.tab === c.id && asking(p.terminal)), el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
        .when(c.status === "blocked" || c.status === "done", el => el.child(div().size(6).rounded(3).bg(t[c.status])))
        .when(c.active, el => el.child(div().id(`close-${c.id}`).text_color(t.dim).on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); confirmCloseTab(c.id, name); }).child(svg("mods/pane/close.svg").size(12))));
    };
    const root = layout(), sidebar = find(root, "sidebar"), w = window();
    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(10, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 10;
    const panel = find(root, "panel"), body = find(root, "panel-body");
    // Editor shows only when the layout has an editor block (editor-panel in the side panel).
    const enabled = [...(shared("workspace.panels") ?? ["files", "changes"]), ...(find(root, "editor") ? ["editor"] : [])];
    this.syncPanel(space, panel, body, enabled);
    const panelButton = (id, label, icon) => {
      const on = panel && !panel.hidden && body?.active === id;
      return h_flex().id(`panel-${id}`).h(26).px(8).gap(5).flex_none().items_center().rounded(6)
        .text_size(12).bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
        .on_click(() => {
          if (on) run("layout.hide", { id: "panel" });
          else { run("layout.select", { stack: "panel-body", child: id }); run("layout.show", { id: "panel" }); }
        }).child(svg(icon).size(14)).child(label);
    };
    return h_flex().size_full().min_w(0).px(10).pl(lightsPadding).gap(3).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .on_mouse_up("left", () => { this.pressed = null; })
      .on_scroll_wheel(e => this.wheel(e))
      .child(h_flex().id("tab-scroll").flex_1().min_w(0).h_full().items_center().gap(3).overflow_x_scrollbar().track_scroll(this.scroll)
        .on_size_change((_size, cx) => { if (active >= 0) { this.scroll.scroll_to_item(active); cx.notify(); } })
        .children(shown.map(item)))
      .child(button("tab-new", "+", () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 })))
      .when(enabled.includes("files"), el => el.child(panelButton("files", "Files", "mods/files/file.svg")))
      .when(enabled.includes("changes"), el => el.child(panelButton("changes", "Changes", "mods/changes/changes.svg")))
      .when(enabled.includes("editor"), el => el.child(panelButton("editor", "Editor", "mods/workspace-chrome/file-text.svg")))
      .when(w?.buttons, el => el.child(button("minimize", w.platform === "windows" ? svg("mods/project-tags/win-min.svg").size(16) : "−", () => run("window.minimize")))
        .child(button("maximize", w.platform === "windows" ? svg(`mods/project-tags/${w.maximized ? "win-restore" : "win-max"}.svg`).size(16) : "□", () => run("window.maximize")))
        .child(button("close-window", w.platform === "windows" ? svg("mods/project-tags/win-close.svg").size(16) : svg("mods/pane/close.svg").size(13), () => run("window.close"))));
  }
}
