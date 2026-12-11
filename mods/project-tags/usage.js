// Token usage per project, from Claude Code's transcripts:
//   ~/.claude/projects/<folder>/<session>.jsonl                 a session (archived ones: ~/.claude/archive/…)
//   ~/.claude/projects/<folder>/<session>/subagents/agent-*.jsonl its subagents (count toward the session)
// Each assistant line carries message.usage; one reply spans several lines with the same message id,
// so rows are deduplicated by id (also across files: a forked session copies its parent's history).
//
// A session's project: its tag in data/project-tags/sessions.json (tagstore.js), else the repo of its
// folder (else the folder name), through shared "projects".alias, as in the agents list.
//
// Deleted sessions (forget) are listed in usage.json's "deleted" and skipped from then on.
// Per-file rows are kept in data/project-tags/usage.json, so a file is read again only when its size
// or time changes. Entries stay when their file goes (deleted, archived, cleaned up by Claude Code), so
// spending stays counted; the agents part runs refresh() every 10 minutes so short-lived sessions are
// recorded even when the Usage tab isn't open.
// Module scope on purpose: every copy of the usage part shares one cache and one scan.

import { appHome, home, exec, shared, readTextFile, writeTextFile } from "herdr";
import * as fs from "fs/promises";
import { loadTags } from "./tagstore.js";

const cacheFile = () => `${appHome()}/data/project-tags/usage.json`;
const st = { files: null, deleted: null, text: null, scanning: null, repo: new Map(), scannedAt: 0, scanStarted: 0, version: 0 };

// $ per million tokens: [input, output, cache read]. Cache writes: 1.25x input (5 min), 2x input (1 h).
// Anthropic API list prices; a subscription doesn't pay these, so the panel says "API-equivalent".
const PRICE = {
  "claude-fable-5-2": [8, 40, 0.2], "claude-fable-5-1": [10, 50, 1], "claude-fable-5": [10, 50, 1],
  "claude-opus-5-5": [4, 20, 0.2], "claude-opus-5": [5, 25, 0.5], "claude-opus-4-8": [5, 25, 0.5],
  "claude-opus-4-7": [5, 25, 0.5], "claude-opus-4-6": [5, 25, 0.5],
  "claude-sonnet-5-5": [2, 10, 0.1], "claude-sonnet-5": [2, 10, 0.2], "claude-sonnet-4-6": [3, 15, 0.3],
  "claude-haiku-5-5": [0.1, 0.5, 0.01], "claude-haiku-4-5": [1, 5, 0.1],
};
function priceOf(model) {
  if (PRICE[model]) return PRICE[model];
  const m = String(model);
  if (/fable|mythos/.test(m)) return PRICE["claude-fable-5-2"];
  if (/sonnet/.test(m)) return PRICE["claude-sonnet-5-5"];
  if (/haiku/.test(m)) return PRICE["claude-haiku-5-5"];
  return PRICE["claude-opus-5-5"];
}

// A row: [msgId, ms, model, input, output, cacheWrite5m, cacheWrite1h, cacheRead, fast].
export function rowCost(r) {
  const [inp, out, cr] = priceOf(r[2]);
  const usd = (r[3] * inp + r[4] * out + r[5] * inp * 1.25 + r[6] * inp * 2 + r[7] * cr) / 1e6;
  return r[8] ? usd * 2 : usd;
}
export const rowTokens = (r) => r[3] + r[4] + r[5] + r[6] + r[7];

const base = (p) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p;
const repoName = (common) => {
  const c = common.replace(/[\\/]+$/, "");
  if (/[\\/]\.git$/.test(c)) return base(c.slice(0, -5));
  const own = base(c);
  return own === ".bare" ? base(c.slice(0, -own.length - 1)) : own.replace(/\.git$/, "");
};

async function loadCache() {
  if (st.files) return;
  try {
    st.text = await readTextFile(cacheFile());
    const j = JSON.parse(st.text);
    st.files = j?.v === 1 && j.files && typeof j.files === "object" ? j.files : {};
    st.deleted = j?.v === 1 && j.deleted && typeof j.deleted === "object" ? j.deleted : {};
  } catch { st.files = {}; st.deleted = {}; st.text = null; }
}

async function saveCache() {
  const text = JSON.stringify({ v: 1, files: st.files, deleted: st.deleted });
  if (text === st.text) return;
  await fs.mkdir(`${appHome()}/data/project-tags`, { recursive: true });
  try { await writeTextFile(cacheFile(), text, st.text); }
  catch { await writeTextFile(cacheFile(), text, (await readTextFile(cacheFile()).catch(() => null)) ?? null); }
  st.text = text;
}

// Every transcript with its size and time, one PowerShell call (fs has no stat).
async function listFiles() {
  const roots = [`${home()}/.claude/projects`, `${home()}/.claude/archive`].map((p) => p.replace(/\//g, "\\"));
  const script = `$ErrorActionPreference='SilentlyContinue'; foreach ($r in @(${roots.map((r) => `'${r.replace(/'/g, "''")}'`).join(",")})) { if (Test-Path -LiteralPath $r) { Get-ChildItem -LiteralPath $r -Recurse -File -Filter *.jsonl | ForEach-Object { "$($_.FullName)\`t$($_.Length)\`t$($_.LastWriteTimeUtc.Ticks)" } } }`;
  const r = await exec("powershell", ["-NoProfile", "-NonInteractive", "-Command", `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${script}`], { timeout: 60000 });
  const out = [];
  for (const line of r.stdout.split(/\r?\n/)) {
    const [path, size, mtime] = line.split("\t");
    if (path && size) out.push({ path: path.replace(/\\/g, "/"), size: Number(size), mtime: String(mtime) });
  }
  return out;
}

// The session a transcript belongs to: its own name, or for a subagent the folder two levels up.
function sessionOf(path) {
  const parts = path.split("/");
  const name = parts.pop().replace(/\.jsonl$/, "");
  if (parts[parts.length - 1] === "subagents") return { session: parts[parts.length - 2], sub: true };
  return { session: name, sub: false };
}

// Reads one transcript into { session, sub, cwd, title, first, rows, done }. Transcripts only grow, so
// a file that got longer is parsed from where the last read stopped (done: after its last full line).
async function readTranscript(f, old) {
  const { session, sub } = sessionOf(f.path);
  const text = await fs.readFile(f.path, "utf8");
  const grew = old && f.size > old.size && old.done > 0 && old.done <= text.length && text[old.done - 1] === "\n";
  const byId = new Map(grew ? old.rows.map((r) => [r[0], r]) : []);
  let cwd = grew ? old.cwd : null, title = grew ? old.title : null, first = grew ? old.first : null;
  let i = grew ? old.done : 0, done = i, lines = 0;
  while (i < text.length) {
    // Let the rest of the app run now and then: one long synchronous stretch gets interrupted.
    if (++lines % 400 === 0) await fs.exists(f.path);
    let j = text.indexOf("\n", i);
    if (j < 0) break; // a line still being written: next time
    const line = text.slice(i, j);
    i = j + 1;
    done = i;
    if (!cwd) { const m = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(line); if (m) { try { cwd = JSON.parse(`"${m[1]}"`); } catch {} } }
    if (line.includes('"type":"custom-title"')) { try { title = JSON.parse(line).customTitle || title; } catch {} continue; }
    if (!first && !sub && line.includes('"type":"user"') && line.length < 200000) {
      try {
        const u = JSON.parse(line);
        const c = u.message?.content;
        const s = typeof c === "string" ? c : Array.isArray(c) ? c.find((b) => b?.type === "text")?.text : null;
        if (u.type === "user" && !u.isMeta && s && !s.startsWith("<") && !s.startsWith("Caveat:")) first = s.replace(/\s+/g, " ").trim().slice(0, 140);
      } catch {}
      continue;
    }
    if (!line.includes('"usage":') || !line.includes('"type":"assistant"')) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    const m = o.message, u = m?.usage;
    if (o.type !== "assistant" || !u || !m.id || !m.model || m.model === "<synthetic>") continue;
    const ms = Date.parse(o.timestamp);
    if (!ms) continue;
    const c5 = u.cache_creation?.ephemeral_5m_input_tokens, c1 = u.cache_creation?.ephemeral_1h_input_tokens;
    const cw = u.cache_creation_input_tokens ?? 0;
    const w1 = c1 ?? 0, w5 = c5 ?? Math.max(0, cw - w1);
    // Streamed replies repeat the id; the last line has the final counts.
    byId.set(m.id, [m.id, ms, m.model, u.input_tokens ?? 0, u.output_tokens ?? 0, w5, w1, u.cache_read_input_tokens ?? 0, u.speed === "fast" ? 1 : 0]);
  }
  return { size: f.size, mtime: f.mtime, session, sub, cwd, title, first, done, rows: [...byId.values()] };
}

// Rescans changed transcripts; at most one scan at a time, shared by copies.
// A scan cut off by a mod reload (its task stops mid-await) never settles; one older than 2 minutes
// is taken for dead, else every later refresh would wait on it forever.
export function refresh() {
  if (st.scanning && Date.now() - st.scanStarted < 120000) return st.scanning;
  st.scanStarted = Date.now();
  const scan = (st.scanning = (async () => {
    try {
      await loadCache();
      const list = await listFiles();
      let changed = false;
      for (const f of list) {
        if (st.deleted[sessionOf(f.path).session]) continue;
        const old = st.files[f.path];
        if (old && old.size === f.size && old.mtime === f.mtime) continue;
        try { st.files[f.path] = await readTranscript(f, old); changed = true; st.version++; } catch {}
      }
      if (changed) await saveCache().catch(() => {});
      st.scannedAt = Date.now();
    } finally { if (st.scanning === scan) st.scanning = null; }
  })());
  return scan;
}

const live = () => Boolean(st.scanning) && Date.now() - st.scanStarted < 120000;
export const scanning = live;
export const scannedAt = () => st.scannedAt;

// The repo name of a folder (cached; null while unknown).
async function lookRepo(cwd) {
  if (st.repo.has(cwd)) return st.repo.get(cwd);
  let name = base(cwd);
  try {
    if (await fs.exists(cwd)) {
      const r = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, timeout: 10000 });
      if (r.code === 0 && r.stdout.trim()) name = repoName(r.stdout.trim());
    }
  } catch {}
  st.repo.set(cwd, name);
  return name;
}

// Sessions with their project and deduplicated rows:
// [{ id, project, tagged, title, first, cwd, rows: [row…] }], oldest first.
export async function sessions() {
  await loadCache();
  let tags = {};
  try { tags = await loadTags(); } catch {}
  const alias = shared("projects")?.alias ?? {};
  const by = new Map();
  // Files by their first reply, so a fork's copied history counts for the session it came from.
  const files = Object.values(st.files).sort((a, b) => (a.rows[0]?.[1] ?? Infinity) - (b.rows[0]?.[1] ?? Infinity));
  const seen = new Set();
  for (const f of files) {
    let s = by.get(f.session);
    if (!s) by.set(f.session, (s = { id: f.session, title: null, first: null, cwd: null, rows: [] }));
    if (!f.sub) { s.title = f.title ?? s.title; s.first = s.first ?? f.first; s.cwd = s.cwd ?? f.cwd; }
    else s.cwd = s.cwd ?? f.cwd;
    for (const r of f.rows) if (!seen.has(r[0])) { seen.add(r[0]); s.rows.push(r); }
    await null;
  }
  const out = [];
  for (const s of by.values()) {
    if (!s.rows.length || st.deleted[s.id]) continue;
    const tag = typeof tags[s.id] === "string" && tags[s.id].trim() ? tags[s.id].trim() : null;
    let project = tag;
    if (!project) {
      const auto = s.cwd ? await lookRepo(s.cwd) : "(unknown folder)";
      project = alias[auto] ?? auto;
    }
    out.push({ ...s, project, tagged: Boolean(tag) });
  }
  return out;
}

// Deletes sessions' usage for good: their rows go, and the ids are remembered in usage.json's
// "deleted" so the transcripts (left where they are) are never counted again.
export async function forget(ids) {
  if (live()) await st.scanning.catch(() => {});
  await loadCache();
  const set = new Set(ids);
  for (const id of set) st.deleted[id] = Date.now();
  for (const [path, f] of Object.entries(st.files)) if (set.has(f.session)) delete st.files[path];
  st.version++;
  await saveCache();
}
