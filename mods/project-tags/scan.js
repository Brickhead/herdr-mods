// Claude Code subagents (the Agent tool), read from the files Claude Code writes:
//   ~/.claude/projects/<project>/<session>/subagents/agent-<id>.meta.json   {description, agentType, model, requestShape, finished?}
//   ~/.claude/projects/<project>/<session>/subagents/agent-<id>.jsonl       its conversation, written live
// `finished` is missing while it runs and true when done.
// A terminal's session comes from ~/.config/herdr-app/claude-status/<session_id>.json, written by the
// person's Claude Code statusLine script: {updated, terminal, session_id, cwd}. Newest per terminal wins.
//
// The same file is in mods/claude-subagents and mods/project-tags (mods can't import across folders):
// keep both copies identical.
import * as fs from "fs/promises";
import { home, appHome } from "herdr";

// Caches of facts that don't change: session id -> its project folder; subagent file -> start time.
const projectOf = new Map();
const startOf = new Map();

// terminal address -> { id, cwd, updated, cache, transcript } for every terminal with a Claude status file
// (cache = Claude Code's prompt_cache: { ttl, expires_at (s), warm, recache_tokens_if_cold, ... } or null).
export async function claudeSessions() {
  const dir = `${appHome()}/claude-status`, best = {};
  let names = [];
  try { names = await fs.readdir(dir); } catch { return best; }
  for (const name of names) {
    if (!name.endsWith(".json") || name.startsWith(".")) continue;
    try {
      const j = JSON.parse(await fs.readFile(`${dir}/${name}`, "utf8"));
      if (!j.terminal || !j.session_id) continue;
      const b = best[j.terminal];
      if (!b || (j.updated ?? 0) > b.updated) best[j.terminal] = { id: j.session_id, cwd: j.cwd ?? null, updated: j.updated ?? 0, cache: j.raw?.prompt_cache ?? null, transcript: j.raw?.transcript_path ?? null };
    } catch {}
  }
  return best;
}

// The ~/.claude/projects/<folder> holding a session: the folder named after its cwd (every
// non-alphanumeric character becomes "-"), else whichever folder has <id>.jsonl.
async function projectDir(id, cwd) {
  if (projectOf.has(id)) return projectOf.get(id);
  const root = `${home()}/.claude/projects`;
  let found = null;
  const guess = cwd ? `${root}/${cwd.replace(/[^A-Za-z0-9]/g, "-")}` : null;
  if (guess && await fs.exists(`${guess}/${id}.jsonl`)) found = guess;
  else {
    try {
      for (const d of await fs.readdir(root)) if (await fs.exists(`${root}/${d}/${id}.jsonl`)) { found = `${root}/${d}`; break; }
    } catch {}
  }
  if (found) projectOf.set(id, found);
  return found;
}

// When a subagent started (ms), from its transcript's first line; read once.
async function started(file) {
  if (startOf.has(file)) return startOf.get(file);
  let at = 0;
  try {
    const text = await fs.readFile(file, "utf8");
    const first = text.slice(0, text.indexOf("\n") > 0 ? text.indexOf("\n") : undefined);
    at = Date.parse(JSON.parse(first).timestamp) || 0;
  } catch {}
  if (at) startOf.set(file, at);
  return at;
}

// A session's subagents, newest first: { id, description, type, model, background, finished, at, file }.
export async function subagents(session) {
  if (!session?.id) return [];
  const proj = await projectDir(session.id, session.cwd);
  if (!proj) return [];
  const dir = `${proj}/${session.id}/subagents`;
  if (!(await fs.exists(dir))) return [];
  const out = [];
  for (const name of await fs.readdir(dir)) {
    if (!name.endsWith(".meta.json")) continue;
    try {
      const m = JSON.parse(await fs.readFile(`${dir}/${name}`, "utf8"));
      const file = `${dir}/${name.replace(/\.meta\.json$/, ".jsonl")}`;
      out.push({
        id: name.replace(/^agent-/, "").replace(/\.meta\.json$/, ""),
        description: m.description || m.agentType || "Subagent",
        type: m.agentType ?? null,
        model: m.model ?? null,
        background: m.requestShape === "background",
        finished: Boolean(m.finished),
        at: await started(file),
        file,
      });
    } catch {}
  }
  return out.sort((a, b) => b.at - a.at);
}
