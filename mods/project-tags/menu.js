// Right-click menu for an agent in the agents part. props: { terminal, overlay }.
// "Fork session" (Claude): the same, running claude --resume <id> --fork-session.
// "Start new session with same tag": a new tab in the agent's space and folder, running
// the same agent, tagged with the same project. This popup closes at once, so it leaves
// shared "projects.launch" { space, project, known, at }; the agents part watches for the new
// terminal in that space and labels it `herdr.project`.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, theme, shared, setShared, agents, panes, spaces, run, openOverlay, knownAgents, notify, exec, appHome, checking } from "herdr";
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
    if (a && !on && !checking()) cx.spawn(async (cx) => {
      try { const s = await claudeSession(a.address); this.session = s?.id ?? null; this.sessionCwd = s?.cwd ?? null; } catch {}
      cx.notify();
    });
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
