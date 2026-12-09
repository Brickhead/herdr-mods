// Shared by session-cache-refresh's parts. No mutable state here: module scope is shared by every copy.
//
// Everything lives in shared "session-cache-refresh" (saved by Herdr across restarts):
//   warm:   { <session_id>: rule }   sessions kept warm, each with its own rule:
//             { until: ms }      ping until this moment, then the rule is cleared (one-shot)
//             { extends: N }     up to N pings since your last real message: stays warm while you work,
//                                runs out about N cache lives after you leave; kept until you turn it off
//             { infinite: true } extend with MAX_PINGS: past that many pings, letting the cache go cold and
//                                re-writing it costs less (1h write = 2x input, a read = 0.1x: 20 pings)
//             true               an older project-tags' left-click: the runner turns it into ∞
// Left-click on the clock cycles off -> until -> extend -> ∞ -> off (cycleRule; project-tags copies it).
//   snooze: { <terminal>: { due (ms), label } }
//   config: the values a left-click (or picking a rule in the menu) starts from: end (minutes after
//             midnight, for "until"), extends (N, for "extend"); plus lead (minutes before the cache
//             expires to ping), text (what the ping says)
// No days or start time: a cache is only warm if you used the session, so the only question is when to stop.
// The cache expiry per agent is worked out in expiry.js from the Claude status files (no other mod needed).
// project-tags, when installed, draws the clock on its agent rows and reads/writes this same state.

import { shared, setShared } from "herdr";

export const KEY = "session-cache-refresh";

export const MAX_PINGS = 18; // ∞: about 18 h after your last message, under the 20-ping break-even

export const DEFAULTS = {
  end: 17 * 60,
  extends: 4,
  lead: 4,
  text: "Keep-alive ping from Herdr (automated, keeps your prompt cache warm). No action needed: reply with only: ok",
};
// Ping texts that count as pings (not your messages) when counting extends: the current text, and any
// text starting like the default one (an earlier wording).
export const PING_PREFIX = "Keep-alive ping from Herdr";

export const state = () => {
  const s = shared(KEY) ?? {};
  return { warm: s.warm ?? {}, snooze: s.snooze ?? {}, config: { ...DEFAULTS, ...(s.config ?? {}) } };
};

// Saves only settings that differ from DEFAULTS (so a later change to a default still reaches people who
// never touched that setting), and only known ones (old days / useHours / start drop out).
export function update(fn) {
  const s = state();
  fn(s);
  const config = {};
  for (const k of Object.keys(DEFAULTS)) if (JSON.stringify(s.config[k]) !== JSON.stringify(DEFAULTS[k])) config[k] = s.config[k];
  setShared(KEY, { warm: s.warm, snooze: s.snooze, config });
}

// Today at the default stop time; once that has passed, two hours from now.
export function defaultUntil(cfg = state().config, now = new Date()) {
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, cfg.end).getTime();
  return at > now.getTime() ? at : now.getTime() + 2 * 3600000;
}

// A session's rule as { until } | { extends } | { extends: MAX_PINGS, infinite: true } | null.
export function ruleOf(session, warm = state().warm) {
  const r = session && warm[session];
  if (!r) return null;
  if (typeof r.until === "number") return { until: r.until };
  if (typeof r.extends === "number") return { extends: r.extends };
  return { extends: MAX_PINGS, infinite: true }; // { infinite: true }, or an old `true`
}

export const modeOf = (rule) => (!rule ? "off" : rule.infinite ? "infinite" : rule.until !== undefined ? "until" : "extend");

// The rule for a mode, from the defaults.
export function ruleFor(mode, cfg = state().config) {
  return mode === "infinite" ? { infinite: true } : mode === "until" ? { until: defaultUntil(cfg) } : mode === "extend" ? { extends: cfg.extends } : null;
}

const CYCLE = ["off", "until", "extend", "infinite"];
export const cycleRule = (rule, cfg = state().config) => ruleFor(CYCLE[(CYCLE.indexOf(modeOf(rule)) + 1) % CYCLE.length], cfg);

export const isWarm = (session) => Boolean(ruleOf(session));

export function setRule(session, rule) {
  if (!session) return;
  update((s) => { if (rule) s.warm[session] = rule; else delete s.warm[session]; });
}

// Left-click: the next mode in the cycle.
export function toggleWarm(session) {
  if (!session) return;
  setRule(session, cycleRule(ruleOf(session)));
}

export function setSnooze(terminal, due, label) {
  update((s) => { if (due) s.snooze[terminal] = { due, label: label ?? terminal }; else delete s.snooze[terminal]; });
}

export const hhmm = (min) => (min >= 24 * 60 ? "24:00" : `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`);
export const clock = (ms) => { const d = new Date(ms); return hhmm(d.getHours() * 60 + d.getMinutes()); };

// Snooze's "Tomorrow 08:00".
export function tomorrowMorning(now = new Date()) {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 8, 0).getTime();
}

export const left = (ms) => {
  const m = Math.max(1, Math.ceil(ms / 60000));
  return m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`;
};
