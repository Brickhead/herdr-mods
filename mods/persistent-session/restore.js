// Restore: after a reboot (or a herdr-core crash), resume each Claude session in the pane it ran in.
// An invisible floating block in the layout, always running. It also runs the close dialog's
// archive/delete jobs (core.js runJob).
//
// Every 5 s it keeps snapshot.json: for each local pane running Claude, which session runs there and
// since when (`at`). A terminal is "lost" when its pane now runs a plain shell whose process started
// after `at`: the shell Claude ran in is gone, replaced by a new one (reboot, core crash). A shell
// that's older than `at` is the one Claude ran in, so Claude ended there (/exit, crash) and the entry
// is dropped. A herdr-core update keeps the shells, so it never triggers a resume.
// A lost terminal gets `claude --resume <id>` unless the session was ended on purpose after `at`
// (ended/<id>.json with a reason other than "other") or its transcript is gone.

import { div } from "gpui-kit";
import { panes, terminals, hc, exec, notify, checking, setShared, shared } from "herdr";
import { currentSessions, ended, exists, isClaude, norm, plural, stateDir, writeJson, takeJobs, runJob } from "./core.js";
import * as fs from "fs/promises";

const TICK = 5000;

export default class Restore {
  init(_props, cx) {
    this.snap = null; // loaded on the first tick
    this.missing = {}; // terminal -> ticks its terminal hasn't been there
    this.tries = {}; // terminal -> failed resume sends
    this.startOf = {}; // pid -> process start (ms)
    this.ticking = false;
    this.working = false;
    if (checking()) return;
    cx.timer.after(3000, (cx) => this.tick(cx));
    cx.timer.every(TICK, (cx) => this.tick(cx));
    cx.timer.every(1000, (cx) => this.runJobs(cx)); // close-dialog jobs start within a second
  }

  // Start times of these processes (ms). Not cached: Windows reuses pids.
  async starts(pids) {
    const want = pids.filter(Boolean);
    this.startOf = {};
    if (want.length) {
      const script = `Get-Process -Id ${want.join(",")} -ErrorAction SilentlyContinue | ForEach-Object { "$($_.Id) $([DateTimeOffset]::new($_.StartTime).ToUnixTimeMilliseconds())" }`;
      const r = await exec("pwsh", ["-NoProfile", "-NonInteractive", "-Command", script], { timeout: 20000 });
      for (const line of r.stdout.split(/\r?\n/)) {
        const [pid, ms] = line.trim().split(" ");
        if (pid && ms) this.startOf[pid] = Number(ms);
      }
    }
    return Object.fromEntries(pids.map((p) => [p, this.startOf[p] ?? null]));
  }

  tick(cx) {
    setShared("persistent-session.runner", Date.now());
    this.runJobs(cx);
    if (this.ticking) return;
    this.ticking = true;
    cx.spawn(async (cx) => {
      try { await this.check(cx); } catch (e) { console.log(`persistent-session restore: ${e?.message ?? e}`); }
      finally { this.ticking = false; }
    });
  }

  runJobs(cx) {
    if (this.working || !(shared("persistent-session.jobs") ?? []).length) return;
    this.working = true;
    cx.spawn(async (cx) => {
      try { for (const job of takeJobs()) await runJob(job, cx); }
      finally { this.working = false; }
    });
  }

  async check(cx) {
    const file = `${stateDir()}/snapshot.json`;
    if (!this.snap) {
      const text = await fs.readFile(file, "utf8").catch(() => null);
      try { this.snap = text ? JSON.parse(text) : {}; } catch { this.snap = {}; }
      if (!this.snap || typeof this.snap !== "object" || Array.isArray(this.snap)) this.snap = {};
    }
    const snap = this.snap;
    const terms = terminals();
    if (!terms.length) return; // the core isn't there yet
    const live = new Map(terms.filter((t) => t.state === "live").map((t) => [t.address, t]));
    let changed = false;

    // 1. Claude running now: remember which session, since when.
    const sessions = await currentSessions();
    for (const p of panes()) {
      if (!isClaude(p) || p.terminal.includes("/")) continue;
      const s = sessions[p.terminal];
      if (!s) continue;
      const e = snap[p.terminal];
      // `at` moves forward (at most once a minute) while the session is active, so a session that was
      // ended and then resumed in the same pane isn't blocked by that older end.
      const at = e?.id !== s.id ? Date.now() : s.at > e.at + 60000 ? s.at : e.at;
      if (!e || e.id !== s.id || e.cwd !== s.cwd || e.transcript !== s.transcript || e.at !== at) {
        snap[p.terminal] = { id: s.id, cwd: s.cwd, transcript: s.transcript, at };
        changed = true;
      }
    }

    // 2. Entries whose terminal is gone for a while (pane closed): forget them.
    for (const t of Object.keys(snap)) {
      if (live.has(t)) { delete this.missing[t]; continue; }
      if ((this.missing[t] = (this.missing[t] ?? 0) + 1) >= 6) { delete snap[t]; delete this.missing[t]; changed = true; }
    }

    // 3. Panes now running a plain shell where Claude was seen.
    const cands = panes().filter((p) => p.terminal && snap[p.terminal] && !p.program?.agent && p.program?.shell && live.has(p.terminal));
    if (cands.length) {
      const pids = {};
      for (const p of cands) {
        try { pids[p.terminal] = String(JSON.parse((await hc(["get", p.terminal, "--json"])).stdout).pid ?? ""); } catch {}
      }
      const start = await this.starts(Object.values(pids).filter(Boolean));
      const resumed = [];
      for (const p of cands) {
        const e = snap[p.terminal], began = start[pids[p.terminal]];
        if (!began) continue;
        if (began <= e.at) { delete snap[p.terminal]; changed = true; continue; } // Claude ended in this shell
        const end = await ended(e.id);
        const gone = e.transcript && !(await exists(e.transcript));
        if ((end && end.reason !== "other" && end.at > e.at) || gone) { delete snap[p.terminal]; changed = true; continue; }
        // Still a plain shell right before typing (the person may have started something).
        const now = panes().find((x) => x.pane === p.pane);
        if (!now || now.program?.agent || !now.program?.shell) continue;
        // PowerShell (this machine's shell): a literal path, quotes doubled.
        const cd = e.cwd && norm(e.cwd) !== norm(p.cwd) ? `Set-Location -LiteralPath '${e.cwd.replace(/'/g, "''")}'; ` : "";
        let ok = false;
        try { ok = (await hc(["send", p.terminal, `${cd}claude --resume ${e.id}`])).code === 0; } catch {}
        if (ok || (this.tries[p.terminal] = (this.tries[p.terminal] ?? 0) + 1) >= 3) {
          delete snap[p.terminal]; delete this.tries[p.terminal]; changed = true;
          if (ok) resumed.push(p.terminal);
        }
      }
      if (resumed.length) notify({ title: `Resumed ${resumed.length} Claude ${plural(resumed.length, "session")}`, body: "Each one is back in the pane it ran in.", level: "info" });
    }

    if (changed) await writeJson(file, snap).catch(() => {});
  }

  render() {
    return div();
  }
}
