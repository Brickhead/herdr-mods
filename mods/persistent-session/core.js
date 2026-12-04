// Shared by the parts. No mutable state here: module scope is shared by every copy.
//
// Where things are (under ~/.config/herdr-app):
//   claude-status/<session_id>.json    written by ~/.claude/statusline.ps1 on every status line:
//                                       { updated, terminal, session_id, cwd, raw.workspace.project_dir, raw.transcript_path }
//   persistent-session/live/<t>.json   SessionStart hook: the session terminal <t> runs now { session_id, cwd, transcript, at }
//   persistent-session/ended/<id>.json SessionEnd hook, or the close dialog: { session_id, reason, at }
//   persistent-session/snapshot.json   restore.js: { <t>: { id, cwd, transcript, at } } Claude seen running in <t> since `at`
//   ~/.claude/archive/<project>/       archived transcripts (ops.ps1)
// Shared state: "persistent-session.jobs" [job] (close dialog -> runner), "persistent-session.runner" (heartbeat ms).

import { appHome, exec, panes, terminals, shared, setShared, notify, readTextFile, writeTextFile } from "herdr";
import * as fs from "fs/promises";

export const statusDir = () => `${appHome()}/claude-status`;
export const stateDir = () => `${appHome()}/persistent-session`;

export const isClaude = (p) => Boolean(p?.terminal && p.program?.agent && /claude/i.test(`${p.program?.key} ${p.program?.name}`));
export const norm = (p) => String(p ?? "").replace(/[\\/]+$/, "").replace(/\//g, "\\").toLowerCase();
export const plural = (n, one, many) => (n === 1 ? one : many ?? `${one}s`);

async function readJson(path) {
  try { return JSON.parse(await fs.readFile(path, "utf8")); } catch { return null; }
}

export async function writeJson(path, value) {
  await fs.mkdir(path.replace(/[\\/][^\\/]+$/, ""), { recursive: true });
  // Atomic replace (writeTextFile), retried once if the file changed between read and write.
  const text = JSON.stringify(value, null, 1);
  for (let i = 0; ; i++) {
    const cur = await readTextFile(path).catch(() => null);
    try { await writeTextFile(path, text, cur ?? null); return; } catch (e) { if (i >= 1) throw e; }
  }
}

// The session each local terminal runs (or ran last): { [terminal]: { id, cwd, transcript, at } }.
// The SessionStart hook's live file is exact and immediate; the status line covers sessions started
// before the hook existed. Whichever is newer wins.
export async function currentSessions() {
  const by = {};
  const offer = (t, s) => { if (t && !t.includes("/") && s.id && (!by[t] || s.at > by[t].at)) by[t] = s; };
  let names = [];
  try { names = await fs.readdir(statusDir()); } catch {}
  for (const name of names) {
    if (!name.endsWith(".json") || name.startsWith(".")) continue;
    const j = await readJson(`${statusDir()}/${name}`);
    // A status file outlives its session; one that ended after its last status line is history.
    const end = j?.session_id ? await ended(j.session_id) : null;
    if (end && end.reason !== "other" && end.at >= (j.updated ?? 0)) continue;
    if (j?.session_id) offer(j.terminal, { id: j.session_id, cwd: j.raw?.workspace?.project_dir ?? j.cwd ?? null, transcript: j.raw?.transcript_path ?? null, at: j.updated ?? 0 });
  }
  try { names = await fs.readdir(`${stateDir()}/live`); } catch { names = []; }
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const j = await readJson(`${stateDir()}/live/${name}`);
    if (j?.session_id) offer(name.slice(0, -5), { id: j.session_id, cwd: j.cwd || null, transcript: j.transcript || null, at: j.at ?? 0 });
  }
  return by;
}

export const ended = (id) => readJson(`${stateDir()}/ended/${id}.json`);

export async function markEnded(id, reason) {
  try { await writeJson(`${stateDir()}/ended/${id}.json`, { session_id: id, reason, at: Date.now() }); } catch {}
}

export async function exists(path) {
  try { return Boolean(await fs.exists(path)); } catch { return false; }
}

// Runs ops.ps1; resolves with its JSON ({ ok, ... }).
export async function ops(args, timeout = 90000) {
  const script = `${appHome()}/mods/persistent-session/ops.ps1`;
  try {
    const r = await exec("pwsh", ["-NoProfile", "-NonInteractive", "-File", script, ...args], { timeout });
    try { return JSON.parse(r.stdout.trim().split(/\r?\n/).pop()); }
    catch { return { ok: false, error: (r.stderr || r.stdout || `exit ${r.code}`).trim() }; }
  } catch (e) { return { ok: false, error: String(e?.message ?? e) }; }
}

// The Claude panes a close would end: one pane, or every pane of a tab.
export const claudePanes = ({ pane, tab }) => panes().filter((p) => (pane ? p.pane === pane : p.tab === tab) && isClaude(p));

// ---- jobs: archive / delete after the pane is gone ----
// A job: { id, kind: "archive" | "delete", items: [{ terminal, transcript, label, cwd }] }.
// The close dialog queues it in shared state and closes; the restore part (always in the layout) runs it,
// so Esc or a layout redraw can't cut it short. Without a runner the dialog runs it itself.

export const runnerAlive = () => Date.now() - (shared("persistent-session.runner") ?? 0) < 15000;

export function queueJob(job) {
  setShared("persistent-session.jobs", [...(shared("persistent-session.jobs") ?? []), job]);
}

export function takeJobs() {
  const jobs = shared("persistent-session.jobs") ?? [];
  if (jobs.length) setShared("persistent-session.jobs", []);
  return jobs;
}

const sleep = (cx, ms) => new Promise((resolve) => cx.timer.after(ms, () => resolve()));

// Waits (up to 20 s) until the job's terminals are gone, then moves or recycles the transcripts.
// A terminal still alive means the close didn't happen: nothing is touched.
export async function runJob(job, cx) {
  const live = () => new Set(terminals().filter((t) => t.state === "live").map((t) => t.address));
  for (let i = 0; i < 40 && job.items.some((it) => live().has(it.terminal)); i++) await sleep(cx, 500);
  const errors = [];
  let n = 0;
  const alive = live();
  for (const it of job.items) {
    if (alive.has(it.terminal)) { errors.push(`${it.label}: its pane didn't close, so nothing was moved`); continue; }
    const r = await ops(job.kind === "archive"
      ? ["-Action", "archive", `-Transcript:${it.transcript}`, `-Name:${it.label}`, `-Cwd:${it.cwd ?? ""}`]
      : ["-Action", "delete", `-Transcript:${it.transcript}`]);
    if (r.ok) n++; else errors.push(`${it.label}: ${r.error}`);
  }
  if (errors.length) notify({ title: job.kind === "archive" ? "Archive failed" : "Delete failed", body: errors.join("\n"), level: "error" });
  else if (n) notify({ title: job.kind === "archive" ? `Archived ${n} ${plural(n, "session")}` : `Moved ${n} ${plural(n, "session")} to the Recycle Bin`, body: job.kind === "archive" ? "Find it in Session archive (command palette)." : undefined, level: "success" });
}
