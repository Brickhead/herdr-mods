// Prompt-cache expiry per Claude session, for the timer on agent rows.
//
// Claude Code passes `prompt_cache` to the status line ({ ttl: "1h" | "5m", expires_at (epoch s), warm,
// recache_tokens_if_cold, ... }); statusline.ps1 saves it in claude-status/<session>.json and scan.js
// returns it as `cache`. A session that hasn't sent a request since it started (just resumed) has none:
// then the transcript says when the last reply came and which TTL its cache writes used.
//
// Module scope on purpose: the transcript fallback is read once per status-file change, shared by copies.

import * as fs from "fs/promises";

const fromTranscript = new Map(); // session id -> { key: updated, info }

// { expires (ms), ttl, recache (tokens a cold resume re-reads) } or null when unknown.
export async function cacheInfo(s) {
  if (!s) return null;
  const c = s.cache;
  if (c?.expires_at) return { expires: c.expires_at * 1000, ttl: c.ttl ?? null, recache: c.recache_tokens_if_cold ?? null };
  if (!s.transcript) return null;
  const seen = fromTranscript.get(s.id);
  if (seen && seen.key === s.updated) return seen.info;
  let info = null;
  try { info = lastReply(await fs.readFile(s.transcript, "utf8")); } catch {}
  fromTranscript.set(s.id, { key: s.updated, info });
  return info;
}

// The newest assistant line with usage: its time + the TTL of the newest cache write (1h or 5m).
function lastReply(text) {
  let end = text.length, at = null, recache = null;
  for (let n = 0; end > 0 && n < 400; n++) {
    const i = text.lastIndexOf('"type":"assistant"', end);
    if (i < 0) break;
    const a = text.lastIndexOf("\n", i) + 1, b = text.indexOf("\n", i);
    end = a - 1;
    let j;
    try { j = JSON.parse(text.slice(a, b < 0 ? text.length : b)); } catch { continue; }
    const u = j.message?.usage;
    if (!u || !j.timestamp) continue;
    if (at === null) {
      at = Date.parse(j.timestamp);
      recache = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
    }
    const h1 = u.cache_creation?.ephemeral_1h_input_tokens ?? 0, m5 = u.cache_creation?.ephemeral_5m_input_tokens ?? 0;
    if (h1 > 0 || m5 > 0) {
      const ttl = h1 > 0 ? "1h" : "5m";
      return { expires: at + (ttl === "1h" ? 3600000 : 300000), ttl, recache };
    }
  }
  return at === null ? null : { expires: at + 300000, ttl: "5m", recache };
}
