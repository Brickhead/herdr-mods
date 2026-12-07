// Shared by session-cache-refresh's parts. No mutable state here: module scope is shared by every copy.
//
// Everything lives in shared "session-cache-refresh" (saved by Herdr across restarts):
//   warm:   { <session_id>: true }   sessions kept warm (left-click a row's cache clock)
//   snooze: { <terminal>: { due (ms), label } }
//   config: { days: [1..5] (0 = Sunday), useHours (false: all day on those days), start / end (minutes
//             after midnight), lead (minutes before the cache expires to ping), text (what the ping says) }
// The cache expiry per agent is worked out in expiry.js from the Claude status files (no other mod needed).
// project-tags, when installed, draws the clock on its agent rows and reads/writes this same state.

import { shared, setShared } from "herdr";

export const KEY = "session-cache-refresh";

export const DEFAULTS = {
  days: [1, 2, 3, 4, 5],
  useHours: true,
  start: 8 * 60,
  end: 17 * 60,
  lead: 4,
  text: "Keep-alive ping from Herdr (automated, keeps your prompt cache warm). No action needed: reply with only: ok",
};

export const state = () => {
  const s = shared(KEY) ?? {};
  return { warm: s.warm ?? {}, snooze: s.snooze ?? {}, config: { ...DEFAULTS, ...(s.config ?? {}) } };
};

// Saves only settings that differ from DEFAULTS, so a later change to a default still reaches people
// who never touched that setting.
export function update(fn) {
  const s = state();
  fn(s);
  const config = {};
  for (const [k, v] of Object.entries(s.config)) if (JSON.stringify(v) !== JSON.stringify(DEFAULTS[k])) config[k] = v;
  setShared(KEY, { warm: s.warm, snooze: s.snooze, config });
}

export const isWarm = (session) => Boolean(session && state().warm[session]);

export function toggleWarm(session) {
  if (!session) return;
  update((s) => { if (s.warm[session]) delete s.warm[session]; else s.warm[session] = true; });
}

export function setSnooze(terminal, due, label) {
  update((s) => { if (due) s.snooze[terminal] = { due, label: label ?? terminal }; else delete s.snooze[terminal]; });
}

export const hhmm = (min) => (min >= 24 * 60 ? "24:00" : `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`);

// On a checked day, and (with useHours) between start and end. useHours off: all day on checked days.
export function inHours(cfg, now = new Date()) {
  if (!cfg.days.includes(now.getDay())) return false;
  if (cfg.useHours === false) return true;
  const m = now.getHours() * 60 + now.getMinutes();
  return m >= cfg.start && m < cfg.end;
}

// The next start of work hours after now ("Next work day" in the snooze menu): today's if it's still
// ahead (07:00 on a work day -> 08:00 today), else the next work day's.
export function nextWorkStart(cfg, now = new Date()) {
  for (let i = 0; i <= 8; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i, 0, cfg.start);
    if (cfg.days.includes(d.getDay()) && d.getTime() > now.getTime()) return d.getTime();
  }
  return now.getTime() + 86400000;
}

export const left = (ms) => {
  const m = Math.max(1, Math.ceil(ms / 60000));
  return m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`;
};
