// Prompt-cache expiry per Claude terminal, worked out here so this mod needs no other mod.
//
// Claude Code passes `prompt_cache` to its status line ({ ttl: "1h" | "5m", expires_at (epoch s), ... }).
// The status line script from this repo (claude/statusline.ps1) saves it in
// ~/.config/herdr-app/claude-status/<session_id>.json with the Herdr terminal it runs in. A session that
// hasn't sent a request since it started (just resumed) has none: then its transcript says when the last
// reply came and which TTL that reply's cache writes used.
//
// Module scope on purpose: the transcript fallback is read once per status-file change, shared by copies.

import { appHome, agents } from "herdr";
import * as fs from "fs/promises";

const fromTranscript = new Map(); // session id -> { key: updated, info }

// { [terminal]: { session, expires (ms), ttl, transcript, updated } } for every terminal with a Claude
// status file; with `only` (a Set of session ids), just those sessions (no transcript reads for others).
export async function expiries(only = null) {
  const dir = `${appHome()}/claude-status`, best = {};
  let names = [];
  try { names = await fs.readdir(dir); } catch { return {}; }
  for (const name of names) {
    if (!name.endsWith(".json") || name.startsWith(".")) continue;
    try {
      const j = JSON.parse(await fs.readFile(`${dir}/${name}`, "utf8"));
      if (!j.terminal || !j.session_id) continue;
      if (!best[j.terminal] || (j.updated ?? 0) > best[j.terminal].updated) best[j.terminal] = j;
    } catch {}
  }
  const out = {};
  for (const [terminal, j] of Object.entries(best)) {
    if (only && !only.has(j.session_id)) continue;
    const info = await cacheOf(j, agents().find((x) => x.address === terminal));
    if (info) out[terminal] = { session: j.session_id, expires: info.expires, ttl: info.ttl, transcript: j.raw?.transcript_path ?? null, updated: j.updated ?? 0 };
  }
  return out;
}

// Claude Code doesn't always run the status line after a turn's last reply, so its expires_at can be
// a turn old (seen: a timer at 39m minutes after a reply). Herdr's agent status is fresh: an agent that
// is working keeps its cache warm, and one that stopped did so (since) right after its last request.
// Only for sessions whose status line has a prompt_cache, i.e. that sent a request in this run; a just
// resumed session (transcript fallback) went idle without one.
function turnFloor(info, agent, now = Date.now()) {
  if (!info || !agent || (info.ttl !== "1h" && info.ttl !== "5m")) return info;
  const ttl = info.ttl === "1h" ? 3600000 : 300000;
  const last = agent.status === "working" ? now : agent.since;
  return last && last + ttl > info.expires ? { ...info, expires: last + ttl } : info;
}

async function cacheOf(j, agent) {
  const c = j.raw?.prompt_cache;
  if (c?.expires_at) return turnFloor({ expires: c.expires_at * 1000, ttl: c.ttl ?? null }, agent);
  const transcript = j.raw?.transcript_path;
  if (!transcript) return null;
  const seen = fromTranscript.get(j.session_id);
  if (seen && seen.key === j.updated) return seen.info;
  let info = null;
  try { info = lastReply(await fs.readFile(transcript, "utf8")); } catch {}
  fromTranscript.set(j.session_id, { key: j.updated, info });
  return info;
}

// The newest assistant line with usage: its time + the TTL of the newest cache write (1h or 5m).
function lastReply(text) {
  let end = text.length, at = null;
  for (let n = 0; end > 0 && n < 400; n++) {
    const i = text.lastIndexOf('"type":"assistant"', end);
    if (i < 0) break;
    const a = text.lastIndexOf("\n", i) + 1, b = text.indexOf("\n", i);
    end = a - 1;
    let j;
    try { j = JSON.parse(text.slice(a, b < 0 ? text.length : b)); } catch { continue; }
    const u = j.message?.usage;
    if (!u || !j.timestamp) continue;
    if (at === null) at = Date.parse(j.timestamp);
    const h1 = u.cache_creation?.ephemeral_1h_input_tokens ?? 0, m5 = u.cache_creation?.ephemeral_5m_input_tokens ?? 0;
    if (h1 > 0 || m5 > 0) {
      const ttl = h1 > 0 ? "1h" : "5m";
      return { expires: at + (ttl === "1h" ? 3600000 : 300000), ttl };
    }
  }
  return at === null ? null : { expires: at + 300000, ttl: "5m" };
}

// How many pings went in since your last real message (for a session's "extend ×N" rule), from its
// transcript: walk back over user lines, skipping tool results and meta lines, counting ping texts,
// until a message you typed. Read once per cache expiry (it only moves with a new request), shared by copies.
const pingCount = new Map(); // session -> { expires, n }
export async function pingsSinceMine(c, pingText, prefix) {
  if (!c?.transcript) return 0;
  const seen = pingCount.get(c.session);
  if (seen && seen.expires === c.expires) return seen.n;
  let text;
  try { text = await fs.readFile(c.transcript, "utf8"); } catch { return 0; }
  let n = 0, end = text.length;
  for (let k = 0; end > 0 && k < 5000; k++) {
    const i = text.lastIndexOf('"type":"user"', end);
    if (i < 0) break;
    const a = text.lastIndexOf("\n", i) + 1, b = text.indexOf("\n", i);
    end = a - 1;
    let j;
    try { j = JSON.parse(text.slice(a, b < 0 ? text.length : b)); } catch { continue; }
    if (j.type !== "user" || j.isMeta || j.isSidechain) continue;
    const content = j.message?.content;
    if (Array.isArray(content) && content.some((x) => x.type === "tool_result")) continue;
    const said = (typeof content === "string" ? content : Array.isArray(content) ? content.filter((x) => x.type === "text").map((x) => x.text).join("\n") : "").trim();
    if (!said) continue;
    if (said === pingText.trim() || said.startsWith(prefix)) { n++; continue; }
    break; // your message
  }
  pingCount.set(c.session, { expires: c.expires, n });
  return n;
}
