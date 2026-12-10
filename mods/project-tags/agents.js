// Agents in grouped or priority views; parents take their most urgent sub-agent's place.
//
// the agents part: adds "Grouped by project" (the default). An agent's project is its
// terminal label `herdr.project` (set with the the picker popup: right-click a row),
// else its repo's name (else its folder's), through any rename. Every agent's project
// is published in shared "projects.of" { address: name } for the pane part and the tab bar;
// colors and renames of automatic names live in shared "projects" { colors, alias }.
// Group header: click folds, double-/right-click or the pencil renames, the dot recolors.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { agents, terminals, panes, focused, spaces, run, theme, shared, setShared, setAgentOrder, openOverlay, closeOverlay, props, window, layout, exec, hc, checking } from "herdr";
import { MARK, PALETTE, asking, askMark } from "./core.js";
import { claudeSessions, subagents } from "./scan.js";
import { cacheInfo } from "./cache.js";
import { refresh as refreshUsage } from "./usage.js";
import { loadTags, saveTags, tagsDirty, renameTag, currentSessions } from "./tagstore.js";

// Project colors (same table in the pane part, the tab bar, the picker).
const base = (path) => path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path;
// A repo's name from its git folder: the folder holding .git, a bare repo's own
// name, or the folder holding a hidden bare repo (<project>/.bare).
const repoName = (common) => {
  const c = common.replace(/[\\/]+$/, "");
  if (/[\\/]\.git$/.test(c)) return base(c.slice(0, -5));
  const own = base(c);
  return own === ".bare" ? base(c.slice(0, -own.length - 1)) : own.replace(/\.git$/, "");
};
const projectsConf = () => {
  const p = shared("projects");
  return { colors: p?.colors && typeof p.colors === "object" ? p.colors : {}, alias: p?.alias && typeof p.alias === "object" ? p.alias : {} };
};

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// To the rail (on macOS wide enough for the traffic lights), or back to the width it had.
function toggleSidebar() {
  const width = find(layout(), "sidebar")?.size?.px;
  if (!narrow()) setShared("sidebar.width", width);
  // Mods edited before the rail went by width still read the flag.
  setShared("sidebar.collapsed", !narrow());
  run("layout.resize", { id: "sidebar", px: narrow() ? (shared("sidebar.width") ?? 268) : window()?.platform === "macos" ? 76 : 44 });
}

// Drops what an agent puts before its title: a status glyph or spinner and the separator
// after it ("✦  Working", "⠋ - Thinking"), and Codex's blinking "[ ! ] " / "[ . ] " mark.
// Stops at an opening bracket or quote, so a title that starts with one ("[web] login") keeps it,
// and at an emoji ("🔴 login", "❤️ deploy"), except for known status marks.
const clean = (s) => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

function leadPanes(all) {
  const leads = new Map();
  for (const p of all) {
    if (!p.terminal) continue;
    const current = leads.get(p.tab);
    // First agent, else first focused terminal, else first terminal in the tab.
    if (!current || (!current.program?.agent && (p.program?.agent || (!current.focused && p.focused)))) leads.set(p.tab, p);
  }
  return leads;
}

function title(tab, l) {
  const prog = l?.program?.name;
  const live = clean(l?.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((l?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== (l?.terminal ?? l?.address) && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== l?.program?.key;
  return (tab.name === prog || !tab.named) && telling ? live : tab.name;
}
const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
// A sub-agent without a pane isn't in agents(): its raw word, error counting as
// blocked. It's never done: it reports to its parent, and the parent's done is the news.
// A kept sub-agent (one with a pane) is in agents() too: it keeps its own status, done included.
const kidStatus = (k, listed) => {
  if (listed.has(k.address)) return listed.get(k.address);
  const s = k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};
const SORTS = [
  { id: "project", label: "Grouped by project", icon: "folder" },
  { id: "priority", label: "Priority", icon: "clock" },
  { id: "grouped", label: "Grouped by space", icon: "layers" },
];
const sortOf = () => SORTS.find((s) => s.id === (shared("project-tags.sort") ?? shared("my-agents.sort"))) ?? SORTS[0];
const SECTION = { 4: "Needs you", 3: "Done", 2: "Working", 1: "Idle" };
const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working" };

function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

// The agent's icon from the app's program table: a one-color glyph or a picture.
function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

// Kept-warm icon: the clock itself, slowly changing color in blue, purple and pink. A purple clock sits
// underneath; blue and pink copies sweep over it from different sides (each copy in a box that grows
// from one edge and shrinks back), on 6-9 s cycles that drift apart, so one color phases into the next.
// Cloudy edges: each sweep is three see-through layers reaching different distances, so the color is
// strongest where they overlap and thins out toward its leading edge; each color also breathes slowly.
// Native loops only (no timers).
function warmClock(id) {
  const icon = (color) => svg("mods/workspace-chrome/clock.svg").size(10).flex_none().text_color(color);
  const sweep = (color, side, period, breathe) => {
    const layer = (reach, alpha) => {
      const box = div().absolute().overflow_hidden().flex().opacity(alpha);
      const el = side === "left" ? box.left(0).top(0).h(10).justify_start()
        : side === "right" ? box.right(0).top(0).h(10).justify_end()
        : side === "top" ? box.left(0).top(0).w(10).flex_col().justify_start()
        : box.left(0).bottom(0).w(10).flex_col().justify_end();
      return el.loop(side === "left" || side === "right" ? "width" : "height", { from: 0, to: reach, period }).child(icon(color));
    };
    return div().absolute().left(0).top(0).size(10).loop("opacity", { from: 0.55, to: 1, period: breathe })
      .child(layer(10, 0.35)).child(layer(8, 0.4)).child(layer(6, 0.5));
  };
  return div().id(`warm-${id}`).relative().size(10).flex_none()
    .child(div().absolute().left(0).top(0).child(icon("#8b6cff")))
    .child(sweep("#4d8dff", "left", 6800, 5300))
    .child(sweep("#ff5fa2", "bottom", 8300, 6100))
    .child(sweep("#6fb6ff", "right", 9400, 7300))
    .child(sweep("#c46bff", "top", 7600, 5900));
}

// Refresh glow, for GLOW_MS after a keep-warm ping: one slow swell (in for a second, out for a second)
// of a faint wash behind the row, and a faint pop behind the row's cache clock (refreshHalo), so it's
// clear the clock is what was refreshed. Each loop's period equals GLOW_MS: exactly one there-and-back.
// The wash is absolute and first among the row's children, so it sits behind the row's content.
const GLOW_MS = 2000;
function refreshGlow(id) {
  const swell = (el, to) => el.absolute().top(0).left(0).right(0).bottom(0).rounded(8).loop("opacity", { from: 0, to, period: GLOW_MS });
  return div().id(`glow-${id}`).absolute().top(0).left(0).right(0).bottom(0)
    .child(swell(div().bg("#8b6cff26"), 1))
    .child(swell(div().bg("#4d8dff1a"), 1))
    .child(swell(div().border_1().border_color("#8b6cff4d"), 1));
}

// The clock's pop while the row glows: one faint disc behind the 10 px clock, swelling once.
function refreshHalo(id, icon) {
  return div().id(`halo-${id}`).relative().size(10).flex_none()
    .child(div().absolute().size(16).rounded(8).left(-3).top(-3).bg("#8b6cff40").loop("opacity", { from: 0, to: 1, period: GLOW_MS }))
    .child(div().absolute().left(0).top(0).child(icon));
}

const snoozeLeft = (ms) => {
  const m = Math.max(1, Math.ceil(ms / 60000));
  return m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`;
};

export default class Agents {
  init(_props, cx) {
    if (props()?.sortMenu) return;
    this.folded = new Set();
    // Each agent's last state and when it changed (ms), kept across restarts.
    try { this.changed = JSON.parse(localStorage.getItem("changed") ?? "{}"); } catch { this.changed = {}; }
    if (!this.changed || typeof this.changed !== "object" || Array.isArray(this.changed)) this.changed = {};
    try { this.pendingPins = JSON.parse(localStorage.getItem("pins") ?? "[]"); } catch { this.pendingPins = []; }
    if (!Array.isArray(this.pendingPins)) this.pendingPins = [];
    if (!this.pendingPins.length) localStorage.removeItem("pins");
    this.migratingPins = new Set();
    this.repo = {}; // JSON [machine, cwd] -> repo name, null: not a repo
    this.looking = new Set();
    this.autos = new Set(); // automatic project names seen at the last render
    this.editing = null; // project being renamed
    this.input = null;
    this.dead = [];
    this.hoverGroup = null;
    cx.timer.every(30000, (cx) => cx.notify());
    // Token usage (usage.js): record transcripts every 10 minutes, so a session deleted before anyone
    // opened the Usage tab still counts. Unchanged files cost one directory listing.
    if (!checking()) {
      cx.spawn(async () => { try { await refreshUsage(); } catch {} });
      cx.timer.every(600000, (cx) => cx.spawn(async () => { try { await refreshUsage(); } catch {} }));
    }
    cx.timer.every(400, (cx) => this.checkLaunch(cx));
    // Look at folders again now and then (a repo made or moved).
    cx.timer.every(120000, (cx) => { this.repo = {}; cx.notify(); });
    // Claude Code subagents per agent (badge, tooltip), from the files Claude writes (scan.js).
    this.claudeSubs = {}; // address -> its Claude subagents, newest first [{ description, finished, file, ... }]
    this.subsOpen = new Set(); // agents whose subagent list is dropped down
    // Refresh glow: while a row glows (session-cache-refresh just pinged it), redraw once a second so the
    // glow ends on time; otherwise nothing.
    cx.timer.every(1000, (cx) => {
      const at = Object.values(shared("session-cache-refresh.pinged") ?? {});
      const glowing = at.some((t) => Date.now() - t < GLOW_MS);
      if (glowing || this.wasGlowing) cx.notify();
      this.wasGlowing = glowing;
    });
    // Subagents (every 4 s) and prompt-cache expiry for the row timers (every 15 s), both paused while the
    // window is hidden. A 2 s check rescans both at once when it shows again: otherwise a row keeps the
    // expiry from before it was hidden, and a kept-warm session pinged meanwhile looks expired (its purple
    // gone) until the next scan.
    if (!checking()) {
      this.scanSubs(cx); this.scanCaches(cx);
      this.lastScan = { subs: Date.now(), caches: Date.now() };
      this.wasVisible = window()?.visible !== false;
      cx.timer.every(2000, (cx) => {
        const visible = window()?.visible !== false, back = visible && !this.wasVisible, now = Date.now();
        this.wasVisible = visible;
        if (!visible) return;
        if (back || now - this.lastScan.subs >= 4000) { this.lastScan.subs = now; this.scanSubs(cx); }
        if (back || now - this.lastScan.caches >= 15000) { this.lastScan.caches = now; this.scanCaches(cx); }
      });
    }
  }

  scanSubs(cx) {
    if (this.scanningSubs || window()?.visible === false) return;
    this.scanningSubs = true;
    cx.spawn(async (cx) => {
      try {
        const sessions = await claudeSessions(), next = {};
        await this.syncTags();
        for (const a of agents()) {
          if (a.address.includes("/") || !sessions[a.address]) continue;
          const subs = await subagents(sessions[a.address]);
          if (subs.length) next[a.address] = subs;
        }
        const key = JSON.stringify(Object.entries(next).map(([k, v]) => [k, v.map((s) => [s.id, s.finished])]));
        if (key !== this.subsKey) { this.subsKey = key; this.claudeSubs = next; cx.notify(); }
      } catch {}
      finally { this.scanningSubs = false; }
    });
  }

  // Prompt-cache expiry per Claude agent (cache.js), for the timer left of the age on its row.
  // (session-cache-refresh works out its own; the two only share its "session-cache-refresh" state.)
  scanCaches(cx) {
    if (this.scanningCaches || window()?.visible === false) return;
    this.scanningCaches = true;
    cx.spawn(async (cx) => {
      try {
        const sessions = await claudeSessions(), caches = {};
        for (const a of agents()) {
          if (a.address.includes("/") || !sessions[a.address]) continue;
          const c = await cacheInfo(sessions[a.address], a);
          if (c) caches[a.address] = { ...c, session: sessions[a.address].id, transcript: sessions[a.address].transcript ?? null };
        }
        const cacheKey = JSON.stringify(caches);
        if (cacheKey !== this.cacheKey) { this.cacheKey = cacheKey; this.caches = caches; cx.notify(); }
      } catch {}
      finally { this.scanningCaches = false; }
    });
  }

  // A Claude session keeps its project tag wherever it runs (resumed after a reboot, in another pane).
  // The tags live in tagstore.js (data/project-tags/sessions.json). The picker and group rename write
  // them directly; this scan (every 4 s) handles the rest. Per Claude terminal:
  //   - a session not seen before: it keeps whatever the terminal has (a new session in an old pane)
  //   - another session than last look (or the first look since Herdr started): put its tag back on
  //     the terminal, and count it as seen only once the label write succeeded
  //   - the same session, label changed by something else: remember the new label, unless it's our
  //     own write still on its way (this.wrote)
  async syncTags() {
    let map;
    try { map = await loadTags(); } catch { return; } // unreadable: try again next round, never start over
    const sessions = await currentSessions();
    this.lastSession ??= {};
    this.wrote ??= {};
    const labels = new Map(terminals().map((x) => [x.address, x.labels?.["herdr.project"] ?? ""]));
    let changed = false;
    for (const a of agents()) {
      const t = a.address, s = sessions[t];
      if (t.includes("/") || !s || !labels.has(t) || !/claude/i.test(`${a.program?.key} ${a.program?.name} ${a.app}`)) continue;
      const label = labels.get(t), want = map[s.id];
      const w = this.wrote[t];
      if (w && (label === w.value || Date.now() - w.at > 15000)) delete this.wrote[t];
      else if (w) continue; // our label write isn't visible yet
      if (this.lastSession[t] === s.id || want === undefined) {
        if (want !== label) { map[s.id] = label; changed = true; }
        this.lastSession[t] = s.id;
      } else if (want !== label) {
        let ok = false;
        try { ok = (await hc(["label", t, `herdr.project=${want}`])).code === 0; } catch {}
        if (ok) { this.wrote[t] = { value: want, at: Date.now() }; this.lastSession[t] = s.id; }
      } else this.lastSession[t] = s.id;
    }
    if (changed || tagsDirty()) await saveTags();
  }

  // Prompt-cache timer: minutes until the session's cache expires, then the clock icon (so the icons line
  // up). Five colors by how much of the TTL is left, green to red, kept soft; just a dim icon once it has
  // expired (a message then re-reads the whole context at full price).
  // Kept warm (session-cache-refresh pings it before it expires): the minutes in a steady purple and a clock
  // waving through colors (a still purple clock while Herdr isn't the active window).
  // Left-click: cycle off -> until -> extend -> ∞. Right-click: session-cache-refresh's menu
  // (this session's rule: until a time or extend ×N; the default time; ping).
  cacheTimer(t, a, now, name) {
    const c = this.caches[a.address], left = c.expires - now;
    const warm = left > 0;
    const rule = c.session ? shared("session-cache-refresh")?.warm?.[c.session] : null, kept = Boolean(rule);
    // { until } | { extends } | { infinite } (or true from an older left-click: ∞)
    const pingedAt = (shared("session-cache-refresh.pinged") ?? {})[a.address];
    const glowing = Boolean(pingedAt && now - pingedAt < GLOW_MS); // just refreshed: the clock gets a halo
    const clock = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
    const ruleText = typeof rule?.until === "number" ? `until ${clock(rule.until)}` : typeof rule?.extends === "number" ? `×${rule.extends} after your last message` : "∞ (up to 18 h after your last message)";
    const k = (n) => (n >= 1000 ? `${Math.round(n / 1000)}K` : String(n));
    const ttl = c.ttl === "5m" ? 300000 : 3600000, share = Math.max(0, Math.min(1, left / ttl));
    const STEPS = ["#d9534f", "#e3814f", "#d9b33a", "#9cc24a", "#3fae6a"]; // red, orange, yellow, light green, green
    const color = kept && warm ? "#8b6cff" : warm ? STEPS[Math.min(4, Math.floor(share * 5))] : t.dim;
    // The text by the clock: the cache's minutes left; kept warm "until": the stop time ("17:00"); kept
    // warm "extend ×N": how long it stays warm = the cache's time left + each ping left adds a TTL minus the
    // lead (the runner publishes the pings left in shared "session-cache-refresh.left").
    const dur = (ms) => { const m = Math.max(1, Math.ceil(ms / 60000)); return m >= 60 ? `${Math.floor(m / 60)}h` : `${m}m`; };
    let label = dur(left);
    if (kept && typeof rule?.until === "number") label = clock(rule.until);
    else if (kept && typeof rule?.extends !== "number") label = "∞";
    else if (kept) {
      const pingsLeft = (shared("session-cache-refresh.left") ?? {})[c.session] ?? rule.extends;
      const lead = Math.min(shared("session-cache-refresh")?.config?.lead ?? 4, (ttl / 60000) * 0.4) * 60000;
      label = dur(left + pingsLeft * (ttl - lead));
    }
    const tip = (warm
      ? `Prompt cache (${c.ttl ?? "?"}) expires at ${clock(c.expires)}${c.recache ? ` · until then a message re-reads ${k(c.recache)} tokens from cache` : ""}`
      : `Prompt cache expired at ${clock(c.expires)}${c.recache ? ` · a message now re-reads ${k(c.recache)} tokens at full price` : ""}`)
      + (kept ? (warm ? ` · kept warm ${ruleText}` : " · kept warm (expired: not revived)") : "")
      + " · click: off → until → extend → ∞ · right-click: keep-warm rule";
    return h_flex().id(`cache-${a.address}`).flex_none().gap(3).items_center().justify_end().text_size(11).cursor_pointer()
      .text_color(color).opacity(kept && warm ? 0.9 : warm ? 0.75 : 0.45)
      .tooltip(tip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (!c.session) return;
        // Cycle off -> until -> extend -> ∞ -> off (session-cache-refresh's core.js cycleRule(), copied: mods
        // can't import each other). Until: today at the default time, or 2 h from now once that has passed.
        const st = shared("session-cache-refresh") ?? {}, w = { ...(st.warm ?? {}) }, cfg = st.config ?? {}, r = w[c.session];
        const mode = !r ? "off" : typeof r.until === "number" ? "until" : typeof r.extends === "number" ? "extend" : "infinite";
        if (mode === "off") {
          const d = new Date(), at = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, cfg.end ?? 17 * 60).getTime();
          w[c.session] = { until: at > Date.now() ? at : Date.now() + 2 * 3600000 };
        } else if (mode === "until") w[c.session] = { extends: cfg.extends ?? 4 };
        else if (mode === "extend") w[c.session] = { infinite: true };
        else delete w[c.session];
        setShared("session-cache-refresh", { ...st, warm: w });
      })
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        openOverlay({ mod: "session-cache-refresh", kind: "popup", width: 340, height: 510, props: { part: "menu", terminal: a.address, session: c.session ?? null, label: name } });
      })
      .when(warm, (el) => el.child(div().child(label)))
      // Animated only while Herdr is the active window: otherwise a still purple clock (no redraws while
      // you work elsewhere). window() is live data, so this re-renders when focus changes.
      .child(((icon) => (glowing ? refreshHalo(a.address, icon) : icon))(kept && warm
        ? (window()?.active !== false ? warmClock(a.address) : svg("mods/workspace-chrome/clock.svg").size(10).text_color("#8b6cff"))
        : svg("mods/workspace-chrome/clock.svg").size(10)));
  }

  // ---- projects ----

  lookRepo(key, cx) {
    if (this.looking.has(key)) return;
    this.looking.add(key);
    const [on, cwd] = JSON.parse(key);
    cx.spawn(async (cx) => {
      try {
        const r = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on, timeout: 10000 });
        this.repo[key] = r.code === 0 ? repoName(r.stdout.trim()) : null;
      } catch { this.repo[key] = null; }
      this.looking.delete(key);
      cx.notify();
    });
  }

  pick(a) {
    openOverlay({ mod: "project-tags", kind: "popup", width: 260, height: 350, props: { part: "menu", terminal: a.address } });
  }

  // the agent menu's "Start new session with same tag" leaves shared "projects.launch":
  // label the new tab's terminal in that space once it shows up (15 s at most).
  checkLaunch(cx) {
    const l = shared("projects.launch");
    if (!l) return;
    if (Date.now() - (l.at ?? 0) > 15000) { setShared("projects.launch", null); return; }
    if (this.launching === l.at) return;
    const space = spaces().find((s) => s.id === l.space);
    const before = new Set(l.tabs ?? []), known = new Set(l.known ?? []);
    const fresh = new Set((space?.tabs ?? []).map((t) => t.id).filter((id) => !before.has(id)));
    const pane = panes().find((p) => fresh.has(p.tab) && p.terminal && !known.has(p.terminal));
    if (!pane) return;
    this.launching = l.at;
    setShared("projects.launch", null);
    cx.spawn(async () => {
      try { await hc(["label", pane.terminal, `herdr.project=${l.project}`]); } catch {}
    });
  }

  startRename(name, cx) {
    this.finishRename(true, cx);
    this.editing = name;
    this.editStarted = Date.now();
    const input = InputState.new({ value: name });
    this.input = input;
    input.set_selected_range({ start: 0, end: name.length });
    input.on("submit", (_e, cx) => this.finishRename(true, cx));
    input.on("blur", (_e, cx) => { if (this.input === input && Date.now() - this.editStarted > 300) this.finishRename(true, cx); });
    input.focus();
    cx.timer.after(60, () => { if (this.input === input) input.focus(); });
    cx.notify();
  }

  finishRename(save, cx) {
    if (this.editing === null) return;
    const old = this.editing, input = this.input;
    this.editing = null;
    this.input = null;
    if (input) this.dead.push(input);
    if (save && input) this.renameProject(old, input.value().trim(), cx);
    cx?.notify();
  }

  // Manual labels move to the new name; automatic names get an alias; the color follows.
  renameProject(old, name, cx) {
    if (!name || name === old) return;
    const { colors, alias } = projectsConf();
    const nextAlias = {};
    for (const [k, v] of Object.entries(alias)) nextAlias[k] = v === old ? name : v;
    for (const auto of this.autos) if ((alias[auto] ?? auto) === old) nextAlias[auto] = name;
    for (const k of Object.keys(nextAlias)) if (nextAlias[k] === k) delete nextAlias[k];
    const nextColors = { ...colors };
    if (colors[old]) { nextColors[name] = colors[old]; delete nextColors[old]; }
    setShared("projects", { colors: nextColors, alias: nextAlias });
    const tagged = terminals().filter((x) => x.labels?.["herdr.project"] === old).map((x) => x.address);
    // Sessions keep their tag across terminals (tagstore.js): rename it there too, running or not.
    if (cx) cx.spawn(async () => {
      // Labels first: a scan in between then sees the new label and records it, never the old one.
      for (const address of tagged) { try { await hc(["label", address, `herdr.project=${name}`]); } catch {} }
      try { await renameTag(old, name); } catch {}
    });
  }

  cycleColor(name) {
    const { colors, alias } = projectsConf();
    const now = PALETTE.indexOf(colors[name]);
    setShared("projects", { alias, colors: { ...colors, [name]: PALETTE[(now + 1) % PALETTE.length] } });
  }

  colorOf(name, t) {
    const c = projectsConf().colors[name];
    return MARK[c] ?? (typeof c === "string" && c.startsWith("#") ? c : t.dim);
  }

  // One project's header: color dot, name (or the rename field), count, rename button.
  projectHeader(t, g, open, top) {
    const editing = this.editing === g.project && (!this.editingGroup || this.editingGroup === g.id);
    const hovered = this.hoverGroup === g.id;
    return h_flex()
      .id(g.id)
      .px(8)
      .mt(8)
      .h(24)
      .flex_none()
      .gap(7)
      .items_center()
      .rounded(6)
      .text_size(11.5)
      .font_medium()
      .when(!editing, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)))
      .on_hover((h, cx) => {
        const next = h ? g.id : this.hoverGroup === g.id ? null : this.hoverGroup;
        if (next !== this.hoverGroup) { this.hoverGroup = next; cx.notify(); }
      })
      .on_click((e, cx) => {
        if (editing) return;
        // The first click of a double-click already folded it: the second undoes that, then renames.
        open ? this.folded.add(g.id) : this.folded.delete(g.id);
        if (e.click_count >= 2) (this.editingGroup = g.id, this.startRename(g.project, cx));
        cx.notify();
      })
      .on_mouse_down("right", (_e, cx) => { if (!editing) (this.editingGroup = g.id, this.startRename(g.project, cx)); })
      .on_key_down((e, cx) => { if (editing && e.key === "escape") { this.finishRename(false, cx); cx.stop_propagation(); } })
      .child(div().id(`${g.id}-color`).size(14).flex_none().flex().items_center().justify_center().rounded(4)
        .hover((s) => s.bg(t.raised)).tooltip("Change color")
        .on_click((_e, cx) => { cx.stop_propagation(); this.cycleColor(g.project); })
        .child(div().size(8).rounded(4).bg(this.colorOf(g.project, t))))
      .when(editing && Boolean(this.input), (el) => el.child(Input.new(this.input).flex_1().h(22).px(6).rounded(5)
        .border_1().border_color(t.accent).bg(t.background).text_size(12).text_color(t.foreground)))
      .when(!editing, (el) => el
        .child(div().min_w(0).truncate().text_color(t.foreground).child(g.label))
        .child(div().text_color(t.dim).child(String(g.members.length)))
        .child(div().flex_1())
        .when(hovered, (el) => el.child(div().id(`${g.id}-rename`).p(2).rounded(4).flex_none().text_color(t.dim)
          .hover((s) => s.bg(t.raised).text_color(t.foreground)).tooltip("Rename project")
          .on_click((_e, cx) => { cx.stop_propagation(); (this.editingGroup = g.id, this.startRename(g.project, cx)); })
          .child(svg("mods/workspace-chrome/square-pen.svg").size(12))))
        .when(!open && Boolean(top) && top !== "idle", (el) => el.child(this.status(t, { status: top }, true)))
        .when(!open, (el) => el.child(svg("mods/workspace-chrome/chevron-right.svg").size(11).flex_none().text_color(t.dim))));
  }

  // Stamps agents whose state changed. Done and idle count as one: looking at a
  // finished agent turns done into idle, and looking isn't the agent doing anything.
  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const s = a.status === "done" ? "idle" : a.status;
      if (this.changed[a.address]?.s === s) continue;
      this.changed[a.address] = { s, at: now };
      dirty = true;
    }
    if (!dirty) return;
    // Gone and old: the list alone is empty right after a start.
    const listed = new Set(list.map((a) => a.address));
    for (const [k, c] of Object.entries(this.changed)) if (!listed.has(k) && now - c.at > 30 * 86400000) delete this.changed[k];
    localStorage.setItem("changed", JSON.stringify(this.changed));
  }

  // Keep offline pins until their terminal returns, and keep each pending until
  // core echoes the label so a failed write doesn't erase the old pin.
  migratePins(all) {
    const listed = new Map(all.filter((t) => t.state === "live").map((t) => [t.address, t]));
    const pending = this.pendingPins.filter((address) => {
      const terminal = listed.get(address);
      if (!terminal) return true;
      if (terminal.labels?.["herdr.pinned"]) return false;
      if (!this.migratingPins.has(address)) {
        this.migratingPins.add(address);
        run("terminal.pin", { terminal: address, pinned: true });
      }
      return true;
    });
    if (pending.length === this.pendingPins.length) return;
    this.pendingPins = pending;
    if (pending.length) localStorage.setItem("pins", JSON.stringify(pending));
    else localStorage.removeItem("pins");
  }

  since(a) {
    return this.changed[a.address]?.at ?? 0;
  }

  rank(a) {
    return RANK[a.status] ?? 0;
  }

  sortMenu(t) {
    const on = sortOf().id;
    return v_flex()
      .w_full()
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .child(div().px(8).pt(4).pb(6).text_size(11).text_color(t.dim).child("Sort agents"))
      .children(SORTS.map((s) => h_flex()
        .id(`sort-${s.id}`)
        .h(31)
        .px(8)
        .gap(9)
        .rounded(7)
        .items_center()
        .text_color(t.foreground)
        .hover((el) => el.bg(t.hover))
        .on_click(() => {
          setShared("project-tags.sort", s.id);
          closeOverlay(props().overlay);
        })
        .child(svg(`mods/workspace-chrome/${s.icon}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().child(s.label))
        .when(s.id === on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(14).flex_none().text_color(t.foreground)))));
  }

  peek(addr) {
    run("terminal.peek", { terminal: addr });
  }

  // Live sub-agents of `addr`, depth first, each with the tree lines in front of it.
  tree(all, addr, lead = []) {
    const kids = all.filter((k) => k.parent === addr && k.state === "live");
    return kids.flatMap((k, i) => {
      const last = i === kids.length - 1;
      return [
        { t: k, lines: [...lead, last ? "└" : "├"] },
        ...this.tree(all, k.address, [...lead, last ? "" : "│"]),
      ];
    });
  }

  // An agent's Claude subagents under its row: newest first, 5 rows tall, scrolls past that.
  // A row opens claude-subagents' viewer beside the agent (the tab's viewer pane, if it has one).
  claudeList(t, a) {
    const subs = this.claudeSubs[a.address] ?? [];
    // An exact height (a scroll area would grow to a max height): one row each, up to 5.
    return v_flex().id(`csl-${a.address}`).flex_none().h(Math.min(subs.length, 5) * 26).overflow_y_scrollbar()
      .children(subs.map((s) => h_flex().id(`cs-${s.id}`).pl(39).pr(8).h(26).flex_none().gap(7).items_center().rounded(8)
        .text_size(12.5).cursor_pointer().hover((st) => st.bg(t.hover))
        .tooltip(`${s.type ?? "subagent"}${s.model ? ` · ${s.model}` : ""} · ${s.background ? "background" : "foreground"} · ${s.finished ? "done" : "running"} · click to open`)
        .on_click((_e, cx) => { cx.stop_propagation(); this.openSub(a, s.file); })
        .child(s.finished ? svg("mods/workspace-chrome/circle-check.svg").size(12).flex_none().text_color(t.dim)
          : svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900))
        .child(div().flex_1().min_w(0).truncate().text_color(s.finished ? t.muted : t.foreground).child(s.description))));
  }

  // One viewer per tab: an open one switches to this subagent (claude-subagents' openViewer).
  openSub(a, file) {
    const open = panes().find((p) => p.mod === "claude-subagents" && p.tab === a.tab);
    if (open) {
      setShared("claude-subagents.open", { pane: open.pane, file, at: Date.now() });
      setShared("claude-subagents.shown", { ...(shared("claude-subagents.shown") ?? {}), [open.pane]: file });
      return run("pane.focus", { pane: open.pane });
    }
    run("pane.split", { direction: "right", ...(a.pane ? { pane: a.pane } : {}), mod: "claude-subagents", props: { file, slot: `v${Date.now()}` } });
  }

  subRow(t, s, shown, compact) {
    const k = s.t;
    const st = kidStatus(k, this.listed);
    const pic = icon(k.program, 14, t.foreground);
    const on = k.address === shown;
    return h_flex()
      .id(`sub-${k.address}`)
      .pl(39)
      .pr(8)
      .rounded(8)
      .h(26)
      .flex_none()
      .gap(0)
      .items_center()
      .text_size(12.5)
      .when(on, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover))
      .on_click(() => (this.listed.has(k.address) ? run("pane.focus", { terminal: k.address }) : this.peek(k.address)))
      .children(s.lines.map(l => div().self_start().mt(-4).w(9).h(17).mr(4).flex_none()
        .when(Boolean(l), el => el.border_l(1.5).border_color(t.input))
        .when(l === "└" || l === "├", el => el.border_b(1.5).rounded_bl(6))))
      .when(Boolean(pic), el => el.child(div().mr(8).child(pic)))
      .child(div().flex_1().truncate().text_color(on ? t.foreground : t.muted).child(k.name || k.template || k.program?.name || k.address))
      .child(this.status(t, { status: st }, compact));
  }

  // compact: a ! for blocked where a header already says "Needs you".
  status(t, a, compact = false) {
    const color = t[a.status] ?? t.dim;
    // Waiting on a question in form-questions' window (Claude still reports "working" meanwhile):
    // a "?" on a slow pulsing glow, like the minimized pill.
    if (asking(a.address)) return askMark(t).mx(-1).id(`ask-${a.address}`).tooltip("Waiting for your answer");
    if (a.status === "working") return svg("mods/workspace-chrome/spinner.svg").size(12).mx(1).flex_none().text_color(t.working).spin(900);
    if (a.status === "blocked" && compact) return div().size(14).flex_none().rounded(4).bg(t.blocked + "26").text_size(10.5).font_bold().text_color(t.blocked).flex().items_center().justify_center().child("!");
    if (a.status === "blocked") return div().flex_none().px(6).h(18).rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).flex().items_center().child("Needs you");
    // Idle: a ring; done: a dot.
    if (a.status === "idle") return div().size(7).mx(3).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim);
    return div().size(7).mx(3).flex_none().rounded(4).bg(a.status === "done" ? color : t.dim + "00");
  }

  render(cx) {
    const t = theme();
    if (props()?.sortMenu) return this.sortMenu(t);
    const collapsed = narrow();
    const sort = sortOf();
    let list = agents();
    this.listed = new Map(list.map((a) => [a.address, a.status]));
    const all = terminals();
    this.migratePins(all);
    const shown = focused()?.agent;
    const now = Date.now();
    this.track(list, now);
    // A kept sub-agent (one with a pane) is in agents() too: where a tree shows
    // it, it gets no row of its own, unless it's pinned.
    const nested = new Set(collapsed ? [] : list.flatMap((a) => this.tree(all, a.address).map((s) => s.t.address)));
    list = list.filter((a) => a.pinned || !nested.has(a.address));
    const tabCounts = new Map();
    for (const a of list) tabCounts.set(a.tab, (tabCounts.get(a.tab) ?? 0) + 1);
    const byPriority = sort.id === "priority";
    const byProject = sort.id === "project";
    const bySpace = sort.id === "grouped";
    if (this.dead.length) for (const d of this.dead.splice(0)) { try { d.release(); } catch {} }
    // Each agent's project: its label, else its repo (else folder), through an alias.
    const conf = projectsConf();
    const termOf = new Map(all.map((x) => [x.address, x]));
    const paneOf = new Map(panes().map((p) => [p.pane, p]));
    const projOf = new Map();
    this.autos = new Set();
    for (const a of agents()) {
      const manual = termOf.get(a.address)?.labels?.["herdr.project"];
      if (manual) { projOf.set(a.address, manual); continue; }
      const cwd = paneOf.get(a.pane)?.cwd;
      let auto = "No folder";
      if (cwd) {
        const key = JSON.stringify([a.address.includes("/") ? a.address.split("/")[0] : null, cwd]);
        if (!(key in this.repo)) this.lookRepo(key, cx);
        auto = this.repo[key] ?? base(cwd);
      }
      this.autos.add(auto);
      projOf.set(a.address, conf.alias[auto] ?? auto);
    }
    const ofObj = Object.fromEntries(projOf);
    if (JSON.stringify(ofObj) !== JSON.stringify(shared("projects.of") ?? {})) setShared("projects.of", ofObj);
    const missing = [...new Set(projOf.values())].filter((n) => !conf.colors[n]);
    if (missing.length) {
      const colors = { ...conf.colors };
      for (const n of missing) {
        const uses = (c) => Object.values(colors).filter((v) => v === c).length;
        colors[n] = PALETTE.reduce((best, c) => (uses(c) < uses(best) ? c : best));
      }
      setShared("projects", { ...conf, colors });
    }
    // A helper's done is its own row's news: it doesn't pull a working parent out of Working.
    const kidRank = (k) => { const s = kidStatus(k, this.listed); return RANK[s === "done" ? "idle" : s] ?? 0; };
    const urgency = new Map(list.map((a) => [a.address, Math.max(this.rank(a), ...this.tree(all, a.address).map((s) => kidRank(s.t)))]));
    const rankOf = (a) => urgency.get(a.address);
    if (byPriority || byProject) list = [...list].sort((x, y) => rankOf(y) - rankOf(x) || this.since(y) - this.since(x) || y.seq - x.seq);
    const pinned = list.filter((a) => a.pinned);
    const rest = list.filter((a) => !a.pinned);
    list = [...pinned, ...rest];
    setAgentOrder(list.map((a) => a.address));

    const withKids = (a, i) => {
      const subs = collapsed ? [] : this.tree(all, a.address);
      const r = row(a, i, subs);
      const claude = !collapsed && this.subsOpen.has(a.address) && this.claudeSubs[a.address] ? [this.claudeList(t, a)] : [];
      if (this.folded.has(a.address)) return [r, ...claude];
      return [r, ...claude, ...subs.map((s) => this.subRow(t, s, shown, byPriority))];
    };

    // The fold chevron; folded, the count too, colored by the most urgent one.
    const fold = (a, subs) => {
      const sts = subs.map((s) => kidStatus(s.t, this.listed));
      const top = sts.reduce((m, s) => ((RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m), null);
      const open = !this.folded.has(a.address);
      return div()
        .id(`fold-${a.address}`)
        .h(18)
        .px(3)
        .gap(3)
        .flex()
        .items_center()
        .rounded(4)
        .text_size(11)
        .text_color(open ? t.dim : (t[top] ?? t.dim))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          open ? this.folded.add(a.address) : this.folded.delete(a.address);
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none())
        .when(!open, (el) => el.child(String(subs.length)));
    };

    // A row reads "space \u00b7 detail": the detail is a tab someone named or the
    // agent's own title, never an automatic tab number unless two rows would
    // otherwise read the same.
    // Read the pane snapshot once: every host read copies the whole list into JS.
    const allPanes = panes();
    const leads = leadPanes(allPanes);
    const paneNames = new Map(allPanes.filter((p) => p.name).map((p) => [p.pane, p.name]));
    const tabs = new Map(spaces().flatMap(s => s.tabs).map(tab => [tab.id, tab]));
    const labels = new Map(list.map(a => {
      const tab = tabs.get(a.tab);
      const many = tabCounts.get(a.tab) > 1;
      return [a.address, tab ? title(many ? { ...tab, named: false } : tab, many ? a : leads.get(a.tab)) : (a.title || a.program?.name || "")];
    }));
    const label = (a) => labels.get(a.address);
    const detail = new Map(list.map(a => [a.address, /^\d+$/.test(label(a)) ? null : label(a)]));
    const seen = {};
    for (const a of list) { const k = `${a.space_name}\u0000${detail.get(a.address) ?? ""}`; seen[k] = (seen[k] ?? 0) + 1; }
    for (const a of list) {
      if (detail.get(a.address) == null && seen[`${a.space_name}\u0000`] > 1) detail.set(a.address, label(a));
    }

    const spaceColors = shared("space.colors") ?? {};
    const running = (a) => (this.claudeSubs[a.address] ?? []).filter((s) => !s.finished);
    const row = (a, i, subs = []) => {
      // The space's avatar (as the Spaces sidebar draws it) instead of the program icon; under a
      // space header (grouped by space) the program icon, since the header shows the space.
      const sp = spaces().find((s) => s.id === a.space);
      const sc = spaceColors[a.space] ?? "ansi6";
      const pic = bySpace ? icon(a.program, 16, t.foreground) : h_flex().size(16).flex_none().rounded(4).bg(sc.startsWith("#") ? sc : (MARK[sc] ?? t[sc]))
        .items_center().justify_center().text_size(9.5).font_bold().text_color("#ffffff")
        .child([...(sp?.name ?? a.space_name ?? "?")][0]?.toUpperCase() ?? "?");
      const more = detail.get(a.address);
      // An agent on another machine (`vps/t7`) says which.
      const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
      if (collapsed) {
        return h_flex()
          .id(`ag-${a.address}`)
          .h(26)
          .mx(6)
          .px(2)
          .rounded(6)
          .flex_none()
          .items_center()
          .gap(4)
          .when(a.focused, (el) => el.bg(t.selected))
          .hover((s) => s.bg(t.hover))
          .on_click(() => run("pane.focus", { pane: a.pane }))
          .child(div().flex_1().min_w(0).whitespace_nowrap().text_right().text_color(a.focused ? t.foreground : t.muted).child(String(i + 1)))
          .child(h_flex().w(14).flex_none().items_center().justify_center().child(this.status(t, a, true)));
      }
      const when = this.since(a);
      const idle = a.status === "idle" && !a.focused;
      const isPinned = a.pinned;
      const pin = div()
        .id(`pin-${a.address}`)
        .flex_none()
        .p(2)
        .rounded(4)
        .text_color(t.dim)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(isPinned ? "Unpin" : "Pin to the top")
        .on_click((_e, cx) => {
          cx.stop_propagation();
          run("terminal.pin", { terminal: a.address, pinned: !isPinned });
          // The row moves away from under the pointer, and no hover-out comes.
          this.hovered = null;
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/${isPinned ? "pin-off" : "pin"}.svg`).size(13));
      // Under a space header the space goes without saying; an automatic tab number says nothing.
      // Without a space header above (priority, pinned) the row names its space.
      const full = byPriority || byProject || isPinned;
      // The agent's description (its title) is the name; the avatar says the space.
      const desc = more ?? label(a);
      // A name given with Rename (the pane's name) wins.
      const named = paneNames.get(a.pane);
      const name = named || (desc && !/^\d+$/.test(desc) ? desc : a.program?.name || a.space_name || desc);
      // Snoozed (session-cache-refresh): a dim yellow row with its countdown, kept in place.
      const snoozed = shared("session-cache-refresh")?.snooze?.[a.address] ?? null;
      // Just refreshed (session-cache-refresh pinged it to keep its cache warm): the row glows for a few seconds.
      const pingedAt = (shared("session-cache-refresh.pinged") ?? {})[a.address];
      const glowing = Boolean(pingedAt && now - pingedAt < GLOW_MS);
      return h_flex()
        .id(`ag-${a.address}`)
        .when(Boolean(snoozed) && !a.focused, (el) => el.bg("#d9b33a14"))
        .when(glowing, (el) => el.relative().child(refreshGlow(a.address)))
        .px(8)
        .h(30)
        .flex_none()
        .rounded(8)
        .items_center()
        .gap(9)
        .when(a.focused, (el) => el.bg(t.selected))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_hover((on, cx) => {
          if (on) this.hovered = a.address;
          else if (this.hovered === a.address) this.hovered = null;
          cx.notify();
        })
        .on_click(() => run("pane.focus", { pane: a.pane }))
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.pick(a); })
        .tooltip(`${sp?.name ?? a.space_name ?? ""} · ${a.program?.name ?? "agent"} · Project: ${projOf.get(a.address) ?? "none"}`
          + (running(a).length ? ` · Subagents running: ${running(a).map((s) => s.description).join(", ")}` : "")
          + " · right-click for options")
        .when(!byProject && !bySpace && projOf.has(a.address), el => el.child(div().size(6).flex_none().rounded(3)
          .bg(this.colorOf(projOf.get(a.address), t))))
        .when(Boolean(pic), el => el.child(div().id(`agent-fold-${a.address}`)
          .when(subs.length > 0, el => el.on_click((_e, cx) => {
            cx.stop_propagation();
            this.folded.has(a.address) ? this.folded.delete(a.address) : this.folded.add(a.address);
            cx.notify();
          })).child(pic)))
        .child(h_flex().flex_1().min_w(0).gap(5).items_center()
          .child(div().flex_1().min_w(0).truncate().text_color(idle ? t.muted : t.foreground).child(name)))
        .when(Boolean(machine), el => el.child(div().text_size(10).text_color(t.dim).child(machine)))
        // Claude subagents: the icon stays once it has had any; colored with a count while some run,
        // gray otherwise. Click drops the list down under the row.
        .when(Boolean(this.claudeSubs[a.address]), el => el.child(h_flex().id(`csubs-${a.address}`).flex_none().h(18).px(3).gap(3).items_center()
          .rounded(4).text_size(11).cursor_pointer().text_color(running(a).length ? t.working : t.dim)
          .hover((s) => s.bg(t.hover).text_color(running(a).length ? t.working : t.foreground))
          .tooltip(this.subsOpen.has(a.address) ? "Hide subagents" : "Show subagents")
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => {
            cx.stop_propagation();
            this.subsOpen.has(a.address) ? this.subsOpen.delete(a.address) : this.subsOpen.add(a.address);
            cx.notify();
          })
          .child(svg("mods/workspace-chrome/git-branch.svg").size(11))
          .when(running(a).length > 0, (el) => el.child(div().child(String(running(a).length))))))
        .when(subs.length > 0, el => el.child(fold(a, subs)))
        .when(Boolean(snoozed), el => el.child(div().flex_none().text_size(11).text_color("#d9b33a").opacity(0.85)
          .tooltip(`Snoozed until ${new Date(snoozed.due).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · right-click the agent to change`)
          .child(`zz ${snoozeLeft(snoozed.due - now)}`)))
        .when(Boolean(this.caches?.[a.address]), el => el.child(this.cacheTimer(t, a, now, name)))
        // The age (or the pin, on hover) in a fixed-width slot, so the cache clocks to its left line up.
        .child(h_flex().w(24).flex_none().justify_end()
          .when(this.hovered === a.address, el => el.child(pin))
          .when(this.hovered !== a.address && Boolean(when), el => el.child(div().text_size(11).text_color(t.dim).child(duration(now - when)))))
        .child(this.status(t, a, byPriority && !isPinned));
    };

    // Groups in list order: spaces (grouped) or priority sections. Agents of a
    // space are next to each other in agents(), so neighbours make a group.
    const groups = pinned.length ? [{ id: "pinned", label: "Pinned", status: null, members: pinned }] : [];
    if (byProject) {
      const by = new Map();
      for (const a of rest) {
        const p = projOf.get(a.address) ?? "No folder";
        if (!by.has(p)) by.set(p, []);
        by.get(p).push(a);
      }
      for (const [p, members] of [...by].sort((x, y) => x[0].localeCompare(y[0]))) groups.push({ id: `pj-${p}`, label: p, project: p, status: null, members });
      setAgentOrder([...pinned, ...groups.filter((g) => g.project !== undefined).flatMap((g) => g.members)].map((a) => a.address));
    }
    for (const a of byProject ? [] : rest) {
      const r = rankOf(a) || RANK.idle;
      const id = byPriority ? `sec-${r}` : `sp-${a.space}`;
      if (groups.at(-1)?.id === id) groups.at(-1).members.push(a);
      else groups.push({ id, label: byPriority ? SECTION[r] : a.space_name || "", status: byPriority ? SECTION_STATUS[r] : null, members: [a] });
    }
    // Grouped by space: each space's agents again by project (alphabetical), as in project mode.
    if (bySpace) {
      for (const g of groups) {
        if (g.id === "pinned") continue;
        const by = new Map();
        for (const a of g.members) {
          const p = projOf.get(a.address) ?? "No folder";
          if (!by.has(p)) by.set(p, []);
          by.get(p).push(a);
        }
        g.subs = [...by].sort((x, y) => x[0].localeCompare(y[0]))
          .map(([p, members]) => ({ id: `${g.id}-pj-${p}`, label: p, project: p, status: null, members }));
      }
      setAgentOrder(groups.flatMap((g) => g.subs ? g.subs.flatMap((s) => s.members) : g.members).map((a) => a.address));
    }

    // A group's header; it folds the group. Folded, it says how many and the most urgent state.
    const header = (g) => {
      const open = !this.folded.has(g.id);
      const top = g.members.reduce((m, a) => ((RANK[a.status] ?? 0) > (RANK[m] ?? 0) ? a.status : m), null);
      if (g.project !== undefined) return this.projectHeader(t, g, open, top);
      // A space header looks like its row in the Spaces sidebar: avatar tile and name.
      const space = g.id.startsWith("sp-") ? spaces().find((s) => `sp-${s.id}` === g.id) : null;
      if (space) {
        const sc = spaceColors[space.id] ?? "ansi6";
        return h_flex()
          .id(g.id)
          .px(8)
          .mt(8)
          .h(30)
          .flex_none()
          .gap(9)
          .items_center()
          .rounded(8)
          .text_size(13)
          .cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => {
            open ? this.folded.add(g.id) : this.folded.delete(g.id);
            cx.notify();
          })
          .child(h_flex().size(18).flex_none().rounded(5).bg(sc.startsWith("#") ? sc : (MARK[sc] ?? t[sc]))
            .items_center().justify_center().text_size(10.5).font_bold().text_color("#ffffff")
            .child([...(space.name ?? "?")][0]?.toUpperCase() ?? "?"))
          .child(div().min_w(0).truncate().font_medium().text_color(t.foreground).child(space.name || g.label))
          .when(!open, (el) => el.child(div().text_size(11).text_color(t.dim).child(String(g.members.length))))
          .child(div().flex_1())
          .when(!open, (el) => el
            .when(top && top !== "idle", (el) => el.child(this.status(t, { status: top }, true)))
            .child(svg("mods/workspace-chrome/chevron-right.svg").size(11).flex_none().text_color(t.dim)));
      }
      return h_flex()
        .id(g.id)
        .px(8)
        .pt(8)
        .h(30)
        .flex_none()
        .gap(6)
        .items_center()
        .text_size(11)
        .font_medium()
        .cursor_pointer()
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => {
          open ? this.folded.add(g.id) : this.folded.delete(g.id);
          cx.notify();
        })
        .child(div().truncate().text_color(t[g.status] ?? t.dim).child(g.label))
        .when(byPriority || !open, (el) => el.child(div().text_color(t.dim).child(String(g.members.length))))
        .child(div().flex_1())
        .when(!open, (el) => el
          .when(!byPriority && top && top !== "idle", (el) => el.child(this.status(t, { status: top }, true)))
          .child(svg("mods/workspace-chrome/chevron-right.svg").size(11).flex_none().text_color(t.dim)));
    };
    const sub = (s) => {
      const open = !this.folded.has(s.id);
      const top = s.members.reduce((m, a) => ((RANK[a.status] ?? 0) > (RANK[m] ?? 0) ? a.status : m), null);
      return [div().pl(10).flex_none().child(this.projectHeader(t, s, open, top)),
        ...(open ? s.members.flatMap(withKids).map((r) => div().pl(10).flex_none().child(r)) : [])];
    };
    const rows = collapsed
      ? list.flatMap(withKids)
      : groups.flatMap((g) => [header(g), ...(this.folded.has(g.id) ? [] : g.subs ? g.subs.flatMap(sub) : g.members.flatMap(withKids))]);

    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(13)
      .when(!collapsed, (el) =>
        el.child(
          h_flex()
            .px(16)
            .h(41)
            .pt(14)
            .pb(5)
            .flex_none()
            .items_center()
            .justify_between()
            .child(div().text_size(11.5).font_medium().text_color(t.dim).child("Agents"))
            .child(h_flex().gap(8).items_center()
            .child(
              div()
                .id("ag-sort")
                .text_size(11)
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(() => openOverlay({ mod: "project-tags", kind: "popup", width: 210, height: 175, props: { sortMenu: true } }))
                .tooltip(`Sort agents: ${sort.label}`)
                .child(svg(`mods/workspace-chrome/${sort.icon}.svg`).size(14)),
            )
            // Token usage by project (the usage part, in a tab named "Usage"; goes to it when open).
            .child(div().id("ag-usage").text_color(t.dim).cursor_pointer()
              .hover((s) => s.text_color(t.foreground))
              .on_click(() => {
                const tabs = new Set(spaces().flatMap((s) => s.tabs).filter((x) => x.name === "Usage").map((x) => x.id));
                const open = panes().find((p) => p.mod === "project-tags" && tabs.has(p.tab));
                if (open) run("pane.focus", { pane: open.pane });
                else run("tab.new", { name: "Usage", mod: "project-tags", props: { part: "usage" } });
              })
              .tooltip("Token usage by project")
              .child(svg("mods/project-tags/chart.svg").size(14)))
            // Session archive (the persistent-session mod): archived Claude sessions, searchable.
            .child(div().id("ag-archive").text_color(t.dim).cursor_pointer()
              .hover((s) => s.text_color(t.foreground))
              .on_click(() => run("mod.open", { name: "persistent-session" }))
              .tooltip("Session archive")
              .child(svg("mods/workspace-chrome/archive.svg").size(14)))),
        ),
      )
      .when(list.length === 0 && !collapsed, (el) =>
        el.child(div().px(12).text_size(12).text_color(t.dim).child("No agent status yet. Agents show up here when they report their status. Older versions and agents inside tmux may not.")),
      )
      .child(v_flex().id("ag-list").flex_1().min_h(0).px(collapsed ? 0 : 8).overflow_y_scrollbar().mode("always").children(rows))
      .when(collapsed, (el) =>
        el.child(
          h_flex()
            .h(28)
            .items_center()
            .justify_center()
            .child(
              div()
                .id("collapse")
                .text_size(13)
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(toggleSidebar)
                .child("»"),
            ),
        ),
      );
  }
}
