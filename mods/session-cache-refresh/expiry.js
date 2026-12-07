// Prompt-cache expiry per Claude terminal, worked out here so this mod needs no other mod.
//
// Claude Code passes `prompt_cache` to its status line ({ ttl: "1h" | "5m", expires_at (epoch s), ... }).
// The status line script from this repo (claude/statusline.ps1) saves it in
// ~/.config/herdr-app/claude-status/<session_id>.json with the Herdr terminal it runs in. A session that
// hasn't sent a request since it started (just resumed) has none: then its transcript says when the last
// reply came and which TTL that reply's cache writes used.
//
// Module scope on purpose: the transcript fallback is read once per status-file change, shared by copies.

import { appHome } from "herdr";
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
    const info = await cacheOf(j);
    if (info) out[terminal] = { session: j.session_id, expires: info.expires, ttl: info.ttl, transcript: j.raw?.transcript_path ?? null, updated: j.updated ?? 0 };
  }
  return out;
}

async function cacheOf(j) {
  const c = j.raw?.prompt_cache;
  if (c?.expires_at) return { expires: c.expires_at * 1000, ttl: c.ttl ?? null };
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
