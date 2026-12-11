// Usage part (props.part "usage"): what each project has cost, from Claude Code's transcripts (usage.js).
// Opened as a tab (palette "Token usage by project", or the chart button in the agents list header).
//   - project dropdown (header button): search, pick one or several, hide, or delete a project's usage
//   - a line per project, running total over the range; the pointer snaps to the nearest line
//   - hidden projects are left out of everything until shown again; deleted ones never count again
//   - totals per shown project; with one project picked, its sessions, biggest first
// Metric: API-equivalent cost (list prices), all tokens (cache reads included), or output tokens.

import { div, svg, PathBuilder, Background } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { theme, settings, shared, checking, window as win } from "herdr";
import { MARK } from "./core.js";
import { refresh, sessions, scanning, forget, rowCost, rowTokens } from "./usage.js";

const METRICS = [
  { id: "cost", label: "Cost", col: 1 },
  { id: "tokens", label: "Tokens", col: 2 },
  { id: "output", label: "Output", col: 3 },
];
const RANGES = [{ id: 1, label: "Today" }, { id: 7, label: "7 days" }, { id: 30, label: "30 days" }, { id: 90, label: "90 days" }, { id: 0, label: "All" }];
const MAX_LINES = 8;

// Categorical palette for projects without a color of their own (fixed order, by all-time cost rank).
const SERIES = {
  light: ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"],
  dark: ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"],
};

const DAY = 86400000;
const dayStart = (ms) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
// Dates are slow in the mod engine: a reply's day is looked up per hour, so a few thousand Dates
// stand for every reply. (Render has a time limit; thousands of Dates per render overran it.)
const hourDay = new Map();
const dayOfReply = (ms) => {
  const h = Math.floor(ms / 3600000);
  let d = hourDay.get(h);
  if (d === undefined) hourDay.set(h, (d = dayStart(h * 3600000)));
  return d;
};
// Each reply once, when loaded: [day, cost, tokens, output].
function prepare(list) {
  for (const s of list) {
    s.pts = s.rows.map((r) => [dayOfReply(r[1]), rowCost(r), rowTokens(r), r[4]]);
    s.cost = s.pts.reduce((a, x) => a + x[1], 0);
  }
  return list;
}
const WEEK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayLabel = (ms) => { const d = new Date(ms); return `${d.getDate()} ${MONTH[d.getMonth()]}`; };
const clock = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, "0")}:00`; };
const dayLong = (ms) => { const d = new Date(ms); return `${WEEK[d.getDay()]} ${d.getDate()} ${MONTH[d.getMonth()]} ${d.getFullYear()}`; };

function fmt(metric, v) {
  if (metric === "cost") return v >= 1000 ? `$${(v / 1000).toFixed(1)}k` : v >= 100 ? `$${v.toFixed(0)}` : `$${v.toFixed(2)}`;
  if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(0)}k`;
  return String(Math.round(v));
}

// A round top for the axis: 1, 2, 2.5, 5 x 10^n.
function niceMax(v) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

export default class Usage {
  init(_props, cx) {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem("usage.view") ?? "{}") ?? {}; } catch {}
    this.metric = METRICS.some((m) => m.id === saved.metric) ? saved.metric : "cost";
    this.range = RANGES.some((r) => r.id === saved.range) ? saved.range : 30;
    this.sel = new Set(Array.isArray(saved.sel) ? saved.sel : []); // empty: every project
    this.hidden = new Set(Array.isArray(saved.hidden) ? saved.hidden : []); // left out everywhere
    this.hover = null; // { i: day index, line: snapped project or null }
    this.open = false; // the project dropdown
    this.confirm = null; // project (or "s:<session>") waiting for a second click to delete
    this.query = "";
    this.search = InputState.new({ value: "", placeholder: "Filter projects…" });
    this.search.on("change", (_e, cx) => { this.query = this.search.value(); cx.notify(); });
    this.list = null; // sessions() once loaded
    this.error = null;
    this.width = 900;
    if (checking()) { this.list = []; return; }
    this.load(cx);
    // Transcripts grow while agents work: look again every minute while the window shows.
    cx.timer.every(60000, (cx) => { if (win()?.visible !== false) this.load(cx); });
  }

  save() {
    try { localStorage.setItem("usage.view", JSON.stringify({ metric: this.metric, range: this.range, sel: [...this.sel], hidden: [...this.hidden] })); } catch {}
  }

  load(cx) {
    cx.spawn(async (cx) => {
      try {
        if (this.list) cx.notify();
        await refresh();
        this.list = prepare(await sessions());
        this.loadedAt = Date.now();
        this.error = null;
      } catch (e) { this.error = String(e?.message ?? e); this.list = this.list ?? []; }
      cx.notify();
    });
  }

  // Colors follow the project, not the view: user color if set, else a palette slot by all-time cost.
  colors(t) {
    const key = JSON.stringify([this.list.length, this.loadedAt, shared("projects")?.colors ?? null, settings()?.dark, t.muted]);
    if (this.colorMemo?.key === key) return this.colorMemo.fn;
    const set = shared("projects")?.colors ?? {};
    const pal = SERIES[settings()?.dark === false ? "light" : "dark"];
    const total = new Map();
    for (const s of this.list) total.set(s.project, (total.get(s.project) ?? 0) + s.cost);
    const map = new Map();
    let slot = 0;
    for (const [p] of [...total].sort((a, b) => b[1] - a[1])) {
      const c = set[p];
      const own = MARK[c] ?? (typeof c === "string" && c.startsWith("#") ? c : null);
      map.set(p, own ?? (slot < pal.length ? pal[slot++] : t.muted));
    }
    const fn = (p) => map.get(p) ?? t.muted;
    this.colorMemo = { key, fn };
    return fn;
  }

  compute() {
    const key = JSON.stringify([this.loadedAt, this.metric, this.range, [...this.sel], [...this.hidden], dayStart(Date.now())]);
    if (this.dataMemo?.key === key) return this.dataMemo.data;
    const data = this.computeNow();
    this.dataMemo = { key, data };
    return data;
  }

  computeNow() {
    const col = METRICS.find((m) => m.id === this.metric).col;
    const today = dayStart(Date.now());
    let first = today;
    if (this.range) first = today - (this.range - 1) * DAY;
    else for (const s of this.list) for (const x of s.pts) if (x[0] < first) first = x[0];
    // Today: one point per hour so far (each holds everything up to the end of that hour); else per day.
    const hourly = this.range === 1;
    const days = [];
    if (hourly) for (let h = 0; h <= Math.floor((Date.now() - today) / 3600000); h++) days.push(today + (h + 1) * 3600000);
    else for (let d = first; d <= today; d = dayStart(d + DAY * 1.5)) days.push(d);
    const index = new Map(days.map((d, i) => [d, i]));
    const projects = new Map(); // name -> { value, cost, sessions, tagged, days[] }
    const sess = [];
    for (const s of this.list) {
      let sv = 0, sc = 0, lo = Infinity, hi = 0;
      for (let k = 0; k < s.pts.length; k++) {
        const x = s.pts[k];
        if (x[0] < first) continue;
        const r = s.rows[k];
        const i = hourly ? Math.floor((r[1] - today) / 3600000) : index.get(x[0]);
        if (i === undefined || i < 0 || i >= days.length) continue;
        const v = x[col];
        let p = projects.get(s.project);
        if (!p) projects.set(s.project, (p = { name: s.project, value: 0, cost: 0, sessions: 0, tagged: 0, days: new Array(days.length).fill(0) }));
        p.value += v; p.cost += x[1]; p.days[i] += v;
        sv += v; sc += x[1];
        lo = Math.min(lo, r[1]); hi = Math.max(hi, r[1]);
      }
      if (sv > 0) {
        const p = projects.get(s.project);
        p.sessions++; if (s.tagged) p.tagged++;
        sess.push({ ...s, value: sv, cost: sc, from: lo, to: hi });
      }
    }
    // Running totals: day i holds everything up to the end of that day.
    for (const p of projects.values()) {
      let run = 0;
      p.cum = p.days.map((v) => (run += v));
    }
    const all = [...projects.values()].sort((a, b) => b.value - a.value);
    const ranked = all.filter((p) => !this.hidden.has(p.name));
    const shown = this.sel.size ? ranked.filter((p) => this.sel.has(p.name)) : ranked;
    const total = shown.reduce((a, p) => a + p.value, 0);
    // Every project ever, biggest all-time cost first, with its sessions (for the dropdown and delete).
    const ever = new Map();
    for (const s of this.list) {
      let e = ever.get(s.project);
      if (!e) ever.set(s.project, (e = { name: s.project, cost: 0, ids: [] }));
      e.ids.push(s.id);
      e.cost += s.cost;
    }
    const every = [...ever.values()].sort((a, b) => b.cost - a.cost);
    return { days, hourly, ranked, all, shown, every, sess: sess.filter((x) => !this.hidden.has(x.project)), total };
  }

  hide(name, on) {
    if (on) { this.hidden.add(name); this.sel.delete(name); } else this.hidden.delete(name);
    this.hover = null;
    this.save();
  }

  toggle(name) {
    if (name === null) this.sel.clear();
    else if (this.sel.has(name)) this.sel.delete(name);
    else this.sel.add(name);
    this.save();
  }

  seg(t, items, current, pick) {
    return h_flex().p(2).gap(2).rounded(7).bg(t.surface).border(1).border_color(t.border).children(items.map((it) =>
      div().id(`seg-${it.id}`).px(10).h(24).flex().items_center().rounded(5).text_size(12).cursor_pointer()
        .text_color(it.id === current ? t.foreground : t.muted)
        .when(it.id === current, (el) => el.bg(t.selected))
        .when(it.id !== current, (el) => el.hover((s) => s.bg(t.hover)))
        .on_click((_e, cx) => { pick(it.id); this.save(); cx.notify(); })
        .child(it.label)));
  }

  // The project filter: a button in the header opens a dropdown (search, pick several, hide, delete).
  filterButton(t, data) {
    const label = this.sel.size === 0 ? "All projects" : this.sel.size === 1 ? [...this.sel][0] : `${this.sel.size} projects`;
    return h_flex().id("pj-filter").h(30).px(10).gap(8).items_center().max_w(260).rounded(7).cursor_pointer()
      .bg(this.open ? t.selected : t.surface).border(1).border_color(this.open ? t.input : t.border)
      .text_size(12).text_color(t.foreground).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { this.open = !this.open; this.confirm = null; if (this.open) this.search.focus(); cx.notify(); })
      .child(svg("mods/workspace-chrome/folder.svg").size(13).flex_none().text_color(t.muted))
      .child(div().min_w(0).truncate().child(label))
      .when(this.hidden.size > 0, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(`${this.hidden.size} hidden`)))
      .child(svg("mods/workspace-chrome/chevron-down.svg").size(12).flex_none().text_color(t.muted));
  }

  // Picked projects as small chips under the header, × to unpick (the list itself is in the dropdown).
  picked(t, color) {
    return h_flex().gap(6).flex_wrap().children([...this.sel].map((n) => h_flex().id(`pk-${n}`).h(24).pl(9).pr(4).gap(6).items_center()
      .rounded(12).bg(t.surface).border(1).border_color(t.border).text_size(11.5).text_color(t.foreground)
      .child(div().size(8).rounded(4).bg(color(n)))
      .child(n)
      .child(div().id(`pk-${n}-x`).size(18).flex().items_center().justify_center().rounded(9).text_color(t.dim).cursor_pointer()
        .hover((s) => s.bg(t.raised).text_color(t.foreground)).tooltip("Unpick")
        .on_click((_e, cx) => { this.toggle(n); cx.notify(); })
        .child(svg("mods/workspace-chrome/x.svg").size(11)))));
  }

  dropdown(t, color, data) {
    const q = this.query.trim().toLowerCase();
    const match = (n) => !q || n.toLowerCase().includes(q);
    const inRange = new Map(data.all.map((p) => [p.name, p.value]));
    const visible = data.every.filter((p) => !this.hidden.has(p.name) && match(p.name));
    const hidden = data.every.filter((p) => this.hidden.has(p.name) && match(p.name));
    const icon = (id, file, tip, act, danger) => div().id(id).size(24).flex_none().flex().items_center().justify_center().rounded(5)
      .text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.raised).text_color(danger ? t.blocked : t.foreground)).tooltip(tip)
      .on_click((_e, cx) => { cx.stop_propagation(); act(); cx.notify(); })
      .child(svg(`mods/project-tags/${file}.svg`).size(13));
    const confirmRow = (p) => v_flex().px(8).py(7).gap(6).rounded(6).bg(t.raised)
      .child(div().text_size(12).text_color(t.foreground).child(`Delete the usage of “${p.name}” for good?`))
      .child(div().text_size(11).text_color(t.dim).child(`${p.ids.length} session${p.ids.length === 1 ? "" : "s"}, ${fmt("cost", p.cost)} in all. Their transcripts stay; they're just never counted again. New sessions in this project still count.`))
      .child(h_flex().gap(6).justify_end()
        .child(div().id(`del-no-${p.name}`).px(10).h(24).flex().items_center().rounded(5).cursor_pointer().text_size(12).text_color(t.muted)
          .hover((s) => s.bg(t.hover)).on_click((_e, cx) => { this.confirm = null; cx.notify(); }).child("Cancel"))
        .child(div().id(`del-yes-${p.name}`).px(10).h(24).flex().items_center().rounded(5).cursor_pointer().text_size(12)
          .bg(t.blocked).text_color(t.background).on_click((_e, cx) => this.forgetProject(p, cx)).child("Delete")));
    const row = (p, isHidden) => {
      if (this.confirm === p.name) return confirmRow(p);
      const on = this.sel.has(p.name);
      return h_flex().id(`dd-${p.name}`).h(30).px(8).gap(8).items_center().rounded(6).cursor_pointer()
        .hover((s) => s.bg(t.hover)).when(Boolean(isHidden), (el) => el.opacity(0.65))
        .on_click((_e, cx) => { if (isHidden) this.hide(p.name, false); else this.toggle(p.name); cx.notify(); })
        .child(isHidden ? div().size(14).flex_none()
          : div().size(14).flex_none().rounded(3).border(1).border_color(on ? t.accent : t.input).bg(on ? t.accent : t.surface)
            .flex().items_center().justify_center().text_color(t.accent_foreground)
            .when(on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(11))))
        .child(div().size(8).flex_none().rounded(4).bg(color(p.name)))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(p.name))
        .child(div().flex_none().text_size(11.5).text_color(t.dim).child(inRange.has(p.name) ? fmt(this.metric, inRange.get(p.name)) : "–"))
        .child(isHidden ? icon(`dd-show-${p.name}`, "eye", "Show again", () => this.hide(p.name, false))
          : icon(`dd-hide-${p.name}`, "eye-off", "Hide (leave out everywhere)", () => this.hide(p.name, true)))
        .child(icon(`dd-del-${p.name}`, "trash", "Delete its usage for good…", () => { this.confirm = p.name; }, true));
    };
    return v_flex().id("pj-dropdown").absolute().top(60).right(16).w(380).max_h(460).rounded(9).bg(t.popover)
      .border(1).border_color(t.border).shadow_lg().p(6).gap(4)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(Input.new(this.search).h(30).px(8).rounded(6).bg(t.surface).border(1).border_color(t.input).text_size(12.5))
      .child(h_flex().id("dd-all").h(30).px(8).gap(8).items_center().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { this.toggle(null); cx.notify(); })
        .child(div().size(14).flex_none().rounded(7).border(1).border_color(this.sel.size ? t.input : t.accent).bg(this.sel.size ? t.surface : t.accent))
        .child(div().flex_1().text_color(t.foreground).child("All projects"))
        .child(div().text_size(11).text_color(t.dim).child(`${data.every.length - this.hidden.size} shown`)))
      .child(div().h(1).bg(t.border))
      .child(v_flex().id("dd-list").flex_1().min_h(0).overflow_y_scrollbar().gap(1)
        .children(visible.map((p) => row(p, false)))
        .when(visible.length === 0, (el) => el.child(div().px(8).py(6).text_size(12).text_color(t.dim).child(q ? "No project matches." : "No projects.")))
        .when(hidden.length > 0, (el) => el
          .child(div().px(8).pt(8).pb(3).text_size(11).text_color(t.dim).child(`Hidden (${hidden.length}): click to show again`))
          .children(hidden.map((p) => row(p, true)))));
  }

  forgetProject(p, cx) {
    this.confirm = null;
    this.sel.delete(p.name);
    this.hidden.delete(p.name);
    this.save();
    cx.spawn(async (cx) => {
      try { await forget(p.ids); this.list = prepare(await sessions()); this.loadedAt = Date.now(); }
      catch (e) { this.error = String(e?.message ?? e); }
      cx.notify();
    });
  }

  forgetSession(s, cx) {
    this.confirm = null;
    cx.spawn(async (cx) => {
      try { await forget([s.id]); this.list = prepare(await sessions()); this.loadedAt = Date.now(); }
      catch (e) { this.error = String(e?.message ?? e); }
      cx.notify();
    });
  }

  lineChart(t, color, data) {
    const H = 240, axis = 52;
    const n = data.days.length;
    const plot = Math.max(100, this.width - 32 - axis - 12);
    const lines = data.shown.slice(0, MAX_LINES);
    const max = niceMax(Math.max(0, ...lines.map((p) => p.cum[n - 1] ?? 0)));
    const xAt = (i) => (n <= 1 ? 0 : (i / (n - 1)) * plot);
    const yAt = (v) => H - (v / max) * H;
    const hv = this.hover && this.hover.i < n ? this.hover : null;
    const snapped = hv?.line ? lines.find((p) => p.name === hv.line) : null;
    const pathOf = (p, width) => {
      // Percent of the plot box, as the shipped mods paint paths.
      const px = (x) => `${(x / plot) * 100}%`, py = (y) => `${(y / H) * 100}%`;
      let b = PathBuilder.stroke(width).move_to(px(xAt(0)), py(yAt(p.cum[0])));
      if (n <= 1) b = b.line_to("100%", py(yAt(p.cum[0])));
      for (let i = 1; i < n; i++) b = b.line_to(px(xAt(i)), py(yAt(p.cum[i])));
      return b.build();
    };
    // The snapped line is drawn last, thicker; the others fade behind it.
    const order = snapped ? [...lines.filter((p) => p !== snapped), snapped] : lines;
    const paths = order.map((p) => {
      const on = !snapped || p === snapped;
      const bg = on ? Background.solid(color(p.name)) : Background.solid(color(p.name)).opacity(0.25);
      return globalThis.window.paint_path(pathOf(p, p === snapped ? 3 : 2), bg).absolute().top(0).left(0).size_full();
    });
    // Pointer: nearest day by x; the line under it (within 14 px, between the day points) snaps.
    const move = (e, cx) => {
      const z = Number(settings()?.zoom) || 1;
      const x = (e.local_position?.x ?? -1) / z, y = (e.local_position?.y ?? -1) / z;
      if (x < 0 || y < 0 || x > plot || y > H) return;
      const f = n <= 1 ? 0 : (x / plot) * (n - 1);
      const i = Math.max(0, Math.min(n - 1, Math.round(f)));
      const a = Math.floor(f), b = Math.min(n - 1, a + 1), w = f - a;
      let line = null, best = 14;
      for (const p of lines) {
        const v = n <= 1 ? p.cum[0] : p.cum[a] * (1 - w) + p.cum[b] * w;
        const d = Math.abs(yAt(v) - y);
        if (d < best) { best = d; line = p.name; }
      }
      if (this.hover?.i !== i || this.hover?.line !== line) { this.hover = { i, line }; cx.notify(); }
    };
    const every = Math.max(1, Math.ceil(64 / (n <= 1 ? plot : plot / (n - 1))));
    // The hover card: one project's total when snapped, else every line's at that day.
    let card = null;
    if (hv) {
      const i = hv.i, x = xAt(i);
      const rows = snapped ? [snapped] : [...lines].sort((p, q) => q.cum[i] - p.cum[i]);
      const W = 230;
      card = v_flex().absolute().w(W).left(x + 14 + W > plot ? Math.max(0, x - 14 - W) : x + 14)
        .top(snapped ? Math.max(0, Math.min(H - 70, yAt(snapped.cum[i]) - 34)) : 4)
        .p(8).gap(3).rounded(7).bg(t.popover).border(1).border_color(t.border).text_size(11.5)
        .child(div().text_color(t.dim).child(data.hourly ? (i === data.days.length - 1 ? "Today, up to now" : `Today, up to ${clock(data.days[i])}`) : `Up to ${dayLong(data.days[i])}`))
        .children(rows.map((p) => h_flex().gap(7).items_center()
          .child(div().size(8).flex_none().rounded(4).bg(color(p.name)))
          .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(p.name))
          .child(div().flex_none().text_color(t.foreground).child(fmt(this.metric, p.cum[i])))
          .when(snapped !== null || rows.length <= 4, (el) => el.child(div().w(54).flex_none().text_right().text_color(t.dim).child(p.days[i] ? `+${fmt(this.metric, p.days[i])}` : "")))))
        .when(!snapped && rows.length > 1, (el) => el.child(h_flex().pt(3).border_t(1).border_color(t.border)
          .child(div().flex_1().text_color(t.muted).child("Total"))
          .child(div().text_color(t.foreground).child(fmt(this.metric, rows.reduce((a, p) => a + p.cum[i], 0))))));
    }
    const dots = hv ? (snapped ? [snapped] : lines).map((p) => div().absolute().size(snapped ? 9 : 7).rounded(5)
      .bg(color(p.name)).border(2).border_color(t.background)
      .left(xAt(hv.i) - (snapped ? 4.5 : 3.5)).top(yAt(p.cum[hv.i]) - (snapped ? 4.5 : 3.5))) : [];
    return v_flex().gap(4)
      .child(h_flex()
        .child(div().w(axis).h(H).flex_none().relative()
          .children([1, 0.75, 0.5, 0.25, 0].map((f) => div().absolute().right(8).top(H - f * H - 7).text_size(10.5).text_color(t.dim).child(fmt(this.metric, max * f)))))
        .child(div().id("plot").w(plot).h(H).relative().flex_none()
          .on_mouse_move(move)
          .on_hover((on, cx) => { if (!on && this.hover) { this.hover = null; cx.notify(); } })
          .children([1, 0.75, 0.5, 0.25, 0].map((f) => div().absolute().left(0).w(plot).top(H - f * H).h(1).bg(t.border).opacity(f === 0 ? 1 : 0.45)))
          .when(Boolean(hv), (el) => el.child(div().absolute().top(0).h(H).w(1).left(xAt(hv.i)).bg(t.muted).opacity(0.5)))
          .children(paths)
          .when(!hv, (el) => el.children(lines.map((p) => div().absolute().size(7).rounded(4).bg(color(p.name)).border(1).border_color(t.background)
            .left(plot - 3.5).top(yAt(p.cum[n - 1]) - 3.5))))
          .children(dots)
          .when(Boolean(card), (el) => el.child(card))))
      .child(div().w(axis + plot).relative().h(14).children(data.days.map((d, i) => (i % every !== 0 || n - 1 - i < every) && i !== n - 1 ? null
        : div().absolute().top(0).left(axis + Math.min(plot - 44, Math.max(0, xAt(i) - 22))).w(44)
          .text_size(10.5).text_color(t.dim).whitespace_nowrap().child(data.hourly ? (i === n - 1 ? "now" : clock(d)) : dayLabel(d))).filter(Boolean)))
      .when(data.shown.length > MAX_LINES, (el) => el.child(div().pl(axis).text_size(11).text_color(t.dim)
        .child(`Showing the ${MAX_LINES} biggest of ${data.shown.length}; pick projects above to compare others.`)));
  }

  totals(t, color, data) {
    return v_flex().gap(2).children(data.shown.map((p) => {
      const share = data.total ? Math.round((p.value / data.total) * 100) : 0;
      return h_flex().id(`pj-${p.name}`).h(26).px(8).gap(10).items_center().rounded(6).hover((s) => s.bg(t.hover))
        .tooltip(`${p.name}: ${fmt("cost", p.cost)} API-equivalent\n${p.sessions} session${p.sessions === 1 ? "" : "s"}${p.tagged < p.sessions ? `, ${p.sessions - p.tagged} untagged (project from folder)` : ""}`)
        .child(div().size(9).flex_none().rounded(5).bg(color(p.name)))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(p.name))
        .child(div().w(90).flex_none().text_right().text_color(t.foreground).child(fmt(this.metric, p.value)))
        .child(div().w(50).flex_none().text_right().text_color(t.muted).child(`${share}%`))
        .child(div().w(80).flex_none().text_right().text_color(t.dim).child(`${p.sessions} sess.`));
    }));
  }

  sessionRows(t, data, project) {
    const list = data.sess.filter((s) => s.project === project).sort((a, b) => b.value - a.value);
    return v_flex().gap(2).children(list.map((s) => {
      const name = s.title || s.first || s.id;
      const when = dayStart(s.from) === dayStart(s.to) ? dayLabel(s.from) : `${dayLabel(s.from)} – ${dayLabel(s.to)}`;
      if (this.confirm === `s:${s.id}`) return h_flex().id(`se-${s.id}`).h(30).px(8).gap(8).items_center().rounded(6).bg(t.raised)
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.foreground).child(`Delete the usage of “${name}” for good? Its transcript stays.`))
        .child(div().id(`se-no-${s.id}`).px(10).h(24).flex().items_center().rounded(5).cursor_pointer().text_size(12).text_color(t.muted)
          .hover((st) => st.bg(t.hover)).on_click((_e, cx) => { this.confirm = null; cx.notify(); }).child("Cancel"))
        .child(div().id(`se-yes-${s.id}`).px(10).h(24).flex().items_center().rounded(5).cursor_pointer().text_size(12)
          .bg(t.blocked).text_color(t.background).on_click((_e, cx) => this.forgetSession(s, cx)).child("Delete"));
      return h_flex().id(`se-${s.id}`).h(26).px(8).gap(10).items_center().rounded(6).hover((st) => st.bg(t.hover))
        .tooltip(`${s.title ? `${s.title}\n` : ""}${s.first ?? ""}\n${s.id}${s.cwd ? `\n${s.cwd}` : ""}\n${fmt("cost", s.cost)} API-equivalent`)
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(name))
        .child(div().w(120).flex_none().text_right().text_color(t.dim).child(when))
        .child(div().w(90).flex_none().text_right().text_color(t.foreground).child(fmt(this.metric, s.value)))
        .child(div().id(`se-del-${s.id}`).size(24).flex_none().flex().items_center().justify_center().rounded(5).cursor_pointer()
          .text_color(t.dim).hover((st) => st.bg(t.raised).text_color(t.blocked)).tooltip("Delete this session's usage for good…")
          .on_click((_e, cx) => { this.confirm = `s:${s.id}`; cx.notify(); })
          .child(svg("mods/project-tags/trash.svg").size(13)));
    }));
  }

  render() {
    const t = theme();
    const root = v_flex().id("usage-root").size_full().min_h(0).bg(t.background).text_size(12.5)
      .on_size_change((size, cx) => {
        // Window px: divide by zoom to get the px the layout is written in.
        const w = size.width / (Number(settings()?.zoom) || 1);
        if (Math.abs(w - this.width) > 1) { this.width = w; cx.notify(); }
      });
    if (!this.list) return root.items_center().justify_center().child(div().text_color(t.dim).child("Reading Claude Code transcripts…"));
    const color = this.colors(t);
    const data = this.compute();
    const label = this.metric === "cost" ? "API-equivalent cost" : this.metric === "tokens" ? "Tokens (input, cache and output)" : "Output tokens";
    const range = RANGES.find((r) => r.id === this.range).label.toLowerCase();
    const one = data.shown.length === 1 ? data.shown[0].name : null;
    const head = (text, note) => h_flex().gap(8).items_center()
      .child(div().text_size(12).font_medium().text_color(t.muted).child(text))
      .when(Boolean(note), (el) => el.child(div().text_size(11).text_color(t.dim).child(note)));
    const body = root.relative().child(v_flex().id("usage-scroll").flex_1().min_h(0).overflow_y_scrollbar().p(16).gap(18)
      .child(h_flex().gap(12).items_center().flex_wrap()
        .child(v_flex().flex_1().min_w(200)
          .child(div().text_size(16).font_semibold().text_color(t.foreground).child("Usage by project"))
          .child(div().text_size(11.5).text_color(t.dim).child(`${label}, running total over ${this.range === 1 ? "today, by hour" : this.range ? `the last ${range}` : "all recorded days"}. From Claude Code transcripts; cost at API list prices.`)))
        .child(this.seg(t, METRICS, this.metric, (id) => (this.metric = id)))
        .child(this.seg(t, RANGES, this.range, (id) => (this.range = id)))
        .child(div().id("usage-reload").size(28).flex().items_center().justify_center().rounded(6).cursor_pointer()
          .text_color(scanning() ? t.accent : t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip(scanning() ? "Reading transcripts…" : "Read transcripts again")
          .on_click((_e, cx) => this.load(cx))
          .child(scanning() ? svg("mods/workspace-chrome/spinner.svg").size(14).spin(900) : svg("mods/project-tags/refresh.svg").size(14)))
        .child(this.filterButton(t, data)))
      .when(Boolean(this.error), (el) => el.child(div().text_color(t.blocked).child(`Couldn't read everything: ${this.error}`)))
      .when(this.sel.size > 0, (el) => el.child(this.picked(t, color)))
      .child(h_flex().gap(24).items_end()
        .child(v_flex().child(div().text_size(11).text_color(t.dim).child(one ?? (this.sel.size ? `${data.shown.length} picked projects` : this.hidden.size ? `All projects but ${this.hidden.size} hidden` : "All projects")))
          .child(div().text_size(26).font_semibold().text_color(t.foreground).child(fmt(this.metric, data.total))))
        .child(v_flex().child(div().text_size(11).text_color(t.dim).child("Sessions"))
          .child(div().text_size(18).text_color(t.muted).child(String(data.shown.reduce((a, p) => a + p.sessions, 0))))))
      .when(data.shown.length === 0, (el) => el.child(div().text_color(t.dim).child("No Claude Code usage for these projects in this range.")))
      .when(data.shown.length > 0, (el) => el
        .child(v_flex().gap(8).child(head("Running total", "point at a line to see it alone")).child(this.lineChart(t, color, data)))
        .child(v_flex().gap(6).child(head("Totals", null)).child(this.totals(t, color, data)))
        .when(Boolean(one), (el) => el.child(v_flex().gap(6).child(head(`Sessions in ${one}`, "biggest first; hover for the first prompt and session ID")).child(this.sessionRows(t, data, one))))));
    if (!this.open) return body;
    // Open dropdown: a clear backdrop closes it on a click outside.
    return body
      .child(div().id("dd-backdrop").absolute().top(0).left(0).size_full()
        .on_mouse_down("left", (_e, cx) => { this.open = false; this.confirm = null; this.search.blur(); cx.notify(); }))
      .child(this.dropdown(t, color, data));
  }
}
