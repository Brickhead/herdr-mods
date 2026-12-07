// Right-click menu for an agent in the agents part. props: { terminal, overlay }.
// "Fork session" (Claude): the same, running claude --resume <id> --fork-session.
// "Start new session with same tag": a new tab in the agent's space and folder, running
// the same agent, tagged with the same project. This popup closes at once, so it leaves
// shared "projects.launch" { space, project, known, at }; the agents part watches for the new
// terminal in that space and labels it `herdr.project`.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, theme, shared, setShared, agents, panes, spaces, run, openOverlay, knownAgents, notify, exec, appHome, home, checking, readTextFile } from "herdr";
import * as fs from "fs/promises";
import { askClose } from "./core.js";

// Claude's session for a terminal ({id, cwd}): ~/.claude/statusline.ps1 saves each session's
// status to claude-status/<session_id>.json with the terminal it runs in; newest file wins.
async function claudeSession(terminal) {
  const dir = `${appHome()}/claude-status`;
  let best = null;
  for (const name of await fs.readdir(dir)) {
    if (!name.endsWith(".json") || name.startsWith(".")) continue;
    try {
      const j = JSON.parse(await fs.readFile(`${dir}/${name}`, "utf8"));
      if (j.terminal === terminal && j.session_id && (!best || (j.updated ?? 0) > best.updated)) best = { id: j.session_id, cwd: j.cwd ?? null, updated: j.updated ?? 0 };
    } catch {}
  }
  return best;
}

const PATH = /(?<![\w\/\\])[A-Za-z]:[\\/][^\s`"'<>|*?()\[\]]+\.[A-Za-z0-9]{1,8}/g;
const paths = (text) => (String(text ?? "").replace(/file:\/\/\//gi, " ").match(PATH) ?? []).map((x) => x.replace(/[.,:;]+$/, ""));
// Most recent first, no repeats (case-insensitive, either slash), at most n.
const recent = (list, n = 3) => {
  const seen = new Set(), out = [];
  for (const f of [...list].reverse()) {
    const k = f.replace(/\\/g, "/").toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k); out.push(f);
    if (out.length === n) break;
  }
  return out;
};

// Bare file names in a reply ("Run `m3_test.sql`"), text-like extensions only.
const BARE = /(?<![\w\/\\.:-])[\w][\w.-]*\.(?:sql|json|jsonc|md|txt|log|csv|ya?ml|toml|xml|html?|css|js|mjs|ts|tsx|jsx|py|ps1|psm1|sh|cs|csproj|config|ini|bat|cmd)\b(?![\/\\])/gi;
const baseOf = (p) => p.split(/[\\/]/).pop().toLowerCase();

// Claude session: the recent files in its transcript's tail, from a Write/Edit or a path in a
// reply. A bare name is matched to a full path the session wrote, edited or read (newest), else
// looked for in the session's folder. (The screen is unreliable there: Claude's fullscreen view
// shows wherever it's scrolled.)
async function transcriptFiles(id) {
  const root = `${home()}/.claude/projects`;
  for (const dir of await fs.readdir(root)) {
    const file = `${root}/${dir}/${id}.jsonl`;
    const r = await exec("powershell", ["-NoProfile", "-Command",
      `if (Test-Path -LiteralPath '${file}') { Get-Content -LiteralPath '${file}' -Tail 400 -Encoding UTF8 }`]);
    if (!r.stdout?.trim()) continue;
    const mentions = [];   // { path } or { bare }, oldest first
    const full = new Map(); // basename -> newest full path seen
    let cwd = null;
    for (const line of r.stdout.split(/\r?\n/)) {
      let j; try { j = JSON.parse(line); } catch { continue; }
      if (j.cwd) cwd = j.cwd;
      if (j.type !== "assistant") continue;
      for (const c of j.message?.content ?? []) {
        const fp = c.type === "tool_use" ? (c.input?.file_path ?? c.input?.notebook_path) : null;
        if (fp) {
          full.set(baseOf(fp), fp);
          if (/^(Write|Edit|MultiEdit|NotebookEdit)$/.test(c.name)) mentions.push({ path: fp });
        } else if (c.type === "text") {
          const text = String(c.text ?? "").replace(/file:\/\/\//gi, " "); // [name](file:///C:/...) links
          for (const p of paths(text)) { full.set(baseOf(p), p); mentions.push({ path: p }); }
          for (const b of text.replace(PATH, " ").match(BARE) ?? []) mentions.push({ bare: b });
        }
      }
    }
    const out = [], seen = new Set();
    for (const m of mentions.reverse()) {
      let p = m.path ?? full.get(m.bare.toLowerCase()) ?? null;
      if (!p && m.bare && cwd) {
        const guess = `${cwd}\\${m.bare}`;
        try { if ((await readTextFile(guess)) !== null) p = guess; } catch { p = guess; } // too big still exists
      }
      if (!p) continue;
      const k = p.replace(/\\/g, "/").toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k); out.push(p);
      if (out.length === 3) break;
    }
    return out;
  }
  return [];
}

// Anything else: the recent paths on its screen.
async function screenFiles(terminal) {
  return recent(paths((await exec("hc", ["read", terminal, "--lines", "400"])).stdout));
}

export default class AgentMenu {
  init(_props, cx) {
    this.at = 0;
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.known = null; // knownAgents() for the agent's machine, once it answers
    const a = this.agent();
    const on = a && a.address.includes("/") ? a.address.split("/")[0] : null;
    cx.spawn(async (cx) => {
      try { this.known = await knownAgents({ on }); } catch {}
      cx.notify();
    });
    this.session = null; // Claude session id, if this terminal runs Claude Code
    this.sessionCwd = null; // the folder it was started in (resume finds the session from there)
    this.files = []; // recent files the agent wrote or named, for "Open <file>"
    if (a && !on && !checking()) cx.spawn(async (cx) => {
      try { const s = await claudeSession(a.address); this.session = s?.id ?? null; this.sessionCwd = s?.cwd ?? null; } catch {}
      try { this.files = this.session ? await transcriptFiles(this.session) : await screenFiles(a.address); } catch {}
      cx.notify();
    });
  }

  openFile(file) {
    const a = this.agent();
    closeOverlay(props()?.overlay);
    if (!a || !file) return;
    // Reuse the tab's editor (see mods/editor-panel/main.js), unless it has unsaved changes.
    const st = shared("editor.state") ?? {};
    if (!st.panel?.dirty) {
      setShared("editor.open", { pane: "panel", file, line: null, at: Date.now() });
      run("layout.select", { stack: "panel-body", child: "editor" });
      run("layout.show", { id: "panel" });
      return;
    }
    const ed = panes().find((p) => p.mod === "editor-panel" && p.tab === a.tab && st[p.pane] && !st[p.pane].dirty);
    if (ed) { setShared("editor.open", { pane: ed.pane, file, line: null, at: Date.now() }); return; }
    run("pane.split", { direction: "right", ...(a.pane ? { pane: a.pane } : {}), mod: "editor-panel", props: { file } });
  }

  copySession() {
    const id = this.session;
    closeOverlay(props()?.overlay);
    if (!id) return;
    exec("powershell", ["-NoProfile", "-Command", `Set-Clipboard -Value '${id}'`])
      .then(() => notify({ title: "Session ID copied", body: `${id}\nResume it with: claude --resume ${id}`, level: "info" }))
      .catch(() => notify({ title: "Couldn't copy", body: id, level: "warning" }));
  }

  agent() {
    return agents().find((x) => x.address === props()?.terminal);
  }

  // How to start the same agent: the menu's entry for its program, else nothing (a shell).
  argvFor(a) {
    const key = a.program?.key;
    const on = a.address.includes("/") ? a.address.split("/")[0] : "";
    const cached = shared("new-menu.agents")?.[on] ?? [];
    const entry = (this.known ?? []).find((k) => k.key === key) ?? cached.find((k) => k.key === key);
    return entry?.run ?? null;
  }

  newSame() {
    const a = this.agent();
    closeOverlay(props()?.overlay);
    if (!a) return;
    const project = (shared("projects.of") ?? {})[a.address] ?? null;
    const cwd = panes().find((p) => p.pane === a.pane)?.cwd ?? null;
    const argv = this.argvFor(a);
    if (!argv) notify({ title: "Started a shell", body: `Couldn't tell how to start ${a.program?.name ?? "this agent"}; opened a shell with the same tag instead.`, level: "warning" });
    const space = spaces().find((s) => s.id === a.space);
    const tabs = new Set((space?.tabs ?? []).map((t) => t.id));
    const known = panes().filter((p) => p.terminal).map((p) => p.terminal);
    if (project) setShared("projects.launch", { space: a.space, project, known, tabs: [...tabs], at: Date.now() });
    run("tab.new", { space: a.space, ...(cwd ? { folder: cwd } : {}), ...(argv ? { argv } : {}) });
  }

  // A copy of this Claude conversation in a new tab of the same space, same folder and project
  // tag: claude --resume <id> --fork-session. The original keeps running, untouched.
  forkSession() {
    const a = this.agent(), id = this.session;
    closeOverlay(props()?.overlay);
    if (!a || !id) return;
    const project = (shared("projects.of") ?? {})[a.address] ?? null;
    const cwd = this.sessionCwd ?? panes().find((p) => p.pane === a.pane)?.cwd ?? null;
    const base = this.argvFor(a) ?? ["claude"];
    const name = `${(a.title ?? "").trim() || a.program?.name || "Claude"} (fork)`;
    const space = spaces().find((s) => s.id === a.space);
    const tabs = (space?.tabs ?? []).map((t) => t.id);
    const known = panes().filter((p) => p.terminal).map((p) => p.terminal);
    if (project) setShared("projects.launch", { space: a.space, project, known, tabs, at: Date.now() });
    run("tab.new", { space: a.space, ...(cwd ? { folder: cwd } : {}), argv: [...base, "--resume", id, "--fork-session", "-n", name] });
  }

  // Names the agent's pane (pane.rename); the agents list shows that name. Empty: back to automatic.
  rename() {
    const a = this.agent();
    closeOverlay(props()?.overlay);
    if (!a?.pane) return;
    const current = panes().find((p) => p.pane === a.pane)?.name ?? "";
    openOverlay({ mod: "prompt", kind: "dialog", width: 420, height: 210, props: {
      title: "Rename agent", value: current, hint: "Leave empty for the automatic name.",
      command: { name: "pane.rename", args: { pane: a.pane } },
    } });
  }

  snooze() {
    const terminal = props()?.terminal, a = this.agent();
    closeOverlay(props()?.overlay);
    const label = panes().find((p) => p.pane === a?.pane)?.name || a?.title || a?.program?.name || terminal;
    openOverlay({ mod: "session-cache-refresh", kind: "popup", width: 240, height: 230, props: { part: "snooze", terminal, label } });
  }

  changeProject() {
    const terminal = props()?.terminal;
    closeOverlay(props()?.overlay);
    openOverlay({ mod: "project-tags", kind: "popup", width: 260, height: 340, props: { part: "picker", terminal } });
  }

  // Ends the agent's terminal by closing its pane, after asking.
  closeSession() {
    const a = this.agent();
    closeOverlay(props()?.overlay);
    if (!a) return;
    if (a.pane && askClose({ pane: a.pane })) return;
    const space = spaces().find((s) => s.id === a.space);
    const tab = space?.tabs?.find((t) => t.id === a.tab);
    const alone = panes().filter((p) => p.tab === a.tab).length === 1;
    const lastTab = (space?.tabs ?? []).length === 1;
    const who = `${a.program?.name ?? "Agent"} in “${a.space_name}”${a.title ? ` (${a.title})` : ""}`;
    const extra = alone ? (lastTab ? ` It's the only pane in the last tab, so the space “${a.space_name}” closes too.` : ` It's the only pane, so the tab “${tab?.name ?? ""}” closes too.`) : "";
    openOverlay({ mod: "confirm", kind: "dialog", width: 420, height: 180, props: {
      title: "Close session?",
      detail: `${who} will end.${extra}`,
      command: { name: "pane.close", args: { pane: a.pane } },
    } });
  }

  items() {
    return [
      ["Start new session with same tag", "plus", () => this.newSame()],
      ...(this.session ? [["Fork session", "git-branch", () => this.forkSession()]] : []),
      ...(this.agent()?.pane ? [["Rename…", "square-pen", () => this.rename()]] : []),
      ["Change project…", "folder", () => this.changeProject()],
      // Snooze (session-cache-refresh): the row turns dim yellow with a countdown; a toast when it's due.
      [shared("session-cache-refresh")?.snooze?.[props()?.terminal] ? "Snoozed…" : "Snooze…", "clock", () => this.snooze()],
      ...this.files.map((f) => [`Open ${f.split(/[\\/]/).pop()}`, "file-text", () => this.openFile(f)]),
      ...(this.session ? [["Copy session ID", "layers", () => this.copySession()]] : []),
      ["Close session", "x", () => this.closeSession()],
    ];
  }

  render() {
    const t = theme();
    const list = this.items();
    const a = this.agent();
    const project = a ? (shared("projects.of") ?? {})[a.address] : null;
    return v_flex().id("agent-menu").track_focus(this.handle).w_full().min_h(0).p(5).bg(t.popover).text_size(12.8)
      .on_key_down((e, cx) => {
        if (e.key === "down") this.at = (this.at + 1) % list.length;
        else if (e.key === "up") this.at = (this.at + list.length - 1) % list.length;
        else if (e.key === "enter") list[this.at]?.[2]();
        else if (e.key === "escape") closeOverlay(props()?.overlay);
        else return;
        cx.notify();
      })
      .when(Boolean(project), (el) => el.child(div().px(8).pt(3).pb(5).text_size(11).text_color(t.dim).truncate().child(`Project: ${project}`)))
      .children(list.map(([label, icon, action], i) => h_flex().id(`am-${i}`).h(31).px(8).gap(9).rounded(7).items_center()
        .text_color(t.foreground).cursor_pointer().when(i === this.at, (el) => el.bg(t.hover)).hover((s) => s.bg(t.hover))
        .on_click(() => action())
        .child(svg(`mods/workspace-chrome/${icon}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().truncate().child(label))));
  }
}
