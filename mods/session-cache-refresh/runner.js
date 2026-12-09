// The runner: an invisible floating block in the layout (add it to any layout; see README.md). Every 20 s it
//   - wakes snoozes that are due: a toast (click: go to the agent) and a sound; nothing is sent to the agent
//   - pings kept-warm sessions shortly before their prompt cache expires, so it never goes cold
//
// A ping is sent only when all of these hold:
//   the session's own rule allows it (before its "until" time, or fewer than N pings since your last message); the session is marked warm; it's Claude and its cache is still warm (never
//   revives an expired one) and expires within `lead` minutes (at most 40% of the TTL); this expiry wasn't
//   tried yet (one attempt each); the agent is idle (not working, blocked or done = unseen news); it isn't
//   waiting in the form-questions dialog; its last reply doesn't end with a question; and its screen shows
//   the input box (not a picker or dialog), empty or with only Claude's suggestion in it (box.ps1).
// Before typing, the terminal's `herdr.seen` label is set to the next turn, so the ping's reply doesn't
// count as unseen news ("finished" sound and toast). If the send fails, the label goes back. A send waits
// for an unfinished draft (up to 60 s), so it gets 90 s.

import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { agents, shared, setShared, exec, notify, playSound, checking, nextCommand, focused, openOverlay, panes, appHome, theme } from "herdr";
import * as fs from "fs/promises";
import { KEY, state, update, ruleOf, clock, PING_PREFIX } from "./core.js";
import { expiries, pingsSinceMine } from "./expiry.js";

const TICK = 20000;
// For testing: ping when this many minutes are left (bypasses the lead setting and its 40% cap).
// 55 pings ~5 minutes after each request. null = off (normal).
const TEST_LEAD_MIN = null;
const HEARTBEAT = 60000; // menu.js warns after 3 missed beats
const WARN = 5 * 60000; // the pill shows for the session you're viewing when its cache expires within this
const STALE = 7 * 86400000; // a kept-warm session whose status file is this old (or gone) is forgotten

// Whether the agent's last reply asks something (from its transcript). Read once per cache expiry: the
// expiry only moves when a new request is made, which is also when a new reply can appear.
const lastAsk = new Map(); // session -> { expires, asks }
async function endsWithQuestion(c) {
  if (!c.transcript) return false;
  const seen = lastAsk.get(c.session);
  if (seen && seen.expires === c.expires) return seen.asks;
  let text;
  try { text = await fs.readFile(c.transcript, "utf8"); } catch { return false; }
  let asks = false;
  let end = text.length;
  for (let n = 0; end > 0 && n < 50; n++) {
    const i = text.lastIndexOf('"type":"assistant"', end);
    if (i < 0) break;
    const a = text.lastIndexOf("\n", i) + 1, b = text.indexOf("\n", i);
    end = a - 1;
    let j;
    try { j = JSON.parse(text.slice(a, b < 0 ? text.length : b)); } catch { continue; }
    const content = j.message?.content;
    const parts = Array.isArray(content) ? content.filter((c) => c.type === "text").map((c) => c.text) : typeof content === "string" ? [content] : [];
    const reply = parts.join("\n").trim();
    if (!reply) continue; // a tool call; look further back for the words
    const tail = reply.split(/\n\s*\n/).pop().trim();
    asks = /\?\s*[*_`)\]]*\s*$/.test(tail) || /^(shall|should|want me|do you want|would you|can i|may i|ok to)\b/i.test(tail);
    break;
  }
  lastAsk.set(c.session, { expires: c.expires, asks });
  return asks;
}

// A SessionEnd marker newer than the session's last status: Claude has exited in that terminal.
// (persistent-session's hook writes persistent-session/ended/<id>.json; without it this finds nothing.)
async function endedSince(c) {
  try {
    const end = JSON.parse(await fs.readFile(`${appHome()}/persistent-session/ended/${c.session}.json`, "utf8"));
    return end.reason !== "other" && end.at >= (c.updated ?? 0);
  } catch { return false; }
}

export default class Runner {
  init(_props, cx) {
    this.pinged = {}; // session -> the expiry it was pinged for
    this.inFlight = new Set(); // sessions with a ping on its way (a send can wait up to 60 s for a draft)
    // Once: settings saved under this mod's old name ("nudger") move to its key.
    if (!checking() && !shared(KEY) && shared("nudger")) { setShared(KEY, shared("nudger")); setShared("nudger", null); }
    this.busy = false;
    if (checking()) return;
    cx.timer.after(5000, (cx) => this.tick(cx));
    // Palette "Snooze this agent…" (mod.json: session-cache-refresh.snooze): the snooze list for the
    // focused agent. Works on any layout, with or without project-tags' agent menu.
    cx.spawn(async () => {
      for (;;) {
        const c = await nextCommand();
        if (c !== "snooze") continue;
        const t = focused()?.terminal;
        const a = t && agents().find((x) => x.address === t);
        if (!a) { notify({ title: "No agent focused", body: "Focus an agent's pane, then snooze it.", level: "info" }); continue; }
        const label = panes().find((p) => p.pane === a.pane)?.name || a.title || a.program?.name || t;
        openOverlay({ mod: KEY, kind: "popup", width: 240, height: 230, props: { part: "snooze", terminal: t, label } });
      }
    });
    cx.timer.every(TICK, (cx) => this.tick(cx));
  }

  tick(cx) {
    // Heartbeat: the menu warns when no runner is in the layout. Once a minute, not every tick: each
    // setShared redraws every mod in the window.
    if (Date.now() - (shared(`${KEY}.runner`) ?? 0) >= HEARTBEAT) setShared(`${KEY}.runner`, Date.now());
    if (this.busy) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      try { await this.prune(); await this.snoozes(); await this.pings(cx); }
      catch (e) { console.log(`session-cache-refresh: ${e?.message ?? e}`); }
      finally { this.busy = false; }
    });
  }

  // Every tick: project-tags' left-click `true` becomes { until: default time }, and "until" rules whose
  // time has passed are cleared (one-shot). Hourly: forget kept-warm sessions that are long over (status
  // file gone or untouched for STALE; status files are never deleted, so "exists" alone keeps them forever).
  async prune() {
    const now = Date.now(), warm = state().warm, fix = {}, drop = [];
    for (const [id, r] of Object.entries(warm)) {
      if (r === true || (typeof r?.until !== "number" && typeof r?.extends !== "number" && r?.infinite !== true)) fix[id] = { infinite: true };
      else if (typeof r.until === "number" && r.until <= now) drop.push([id, `until ${clock(r.until)} passed`]);
    }
    if (now - (this.pruned ?? 0) >= 3600000) {
      this.pruned = now;
      // The status file's own "updated" (ms); the mod's fs has no stat. Dropped only when the file surely
      // is gone or old: a read or parse error keeps the rule.
      for (const id of Object.keys(warm)) {
        const file = `${appHome()}/claude-status/${id}.json`;
        try {
          const updated = JSON.parse(await fs.readFile(file, "utf8")).updated;
          if (typeof updated === "number" && now - updated > STALE) drop.push([id, "status file older than 7 days"]);
        } catch { if ((await fs.exists(file).catch(() => true)) === false) drop.push([id, "status file gone"]); }
      }
    }
    if (drop.length || Object.keys(fix).length) update((s) => { Object.assign(s.warm, fix); for (const [id] of drop) delete s.warm[id]; });
    // What was forgotten and why (shared "<KEY>.dropped", the last 20), for troubleshooting.
    if (drop.length) setShared(`${KEY}.dropped`, [...drop.map(([id, why]) => ({ id, why, at: new Date(now).toLocaleString() })), ...(shared(`${KEY}.dropped`) ?? [])].slice(0, 20));
  }

  // Shared "<KEY>.why" only when a reason changed: each setShared redraws every mod in the window.
  setWhy(why) {
    const key = JSON.stringify(why);
    if (key === this.lastWhy) return;
    this.lastWhy = key;
    setShared(`${KEY}.why`, { at: Date.now(), ...why });
  }

  async snoozes() {
    const { snooze } = state(), now = Date.now();
    const due = Object.entries(snooze).filter(([, s]) => s.due <= now);
    if (!due.length) return;
    update((s) => { for (const [t] of due) delete s.snooze[t]; });
    const live = new Set(agents().map((a) => a.address));
    let n = 0;
    for (const [terminal, s] of due) {
      if (!live.has(terminal)) continue; // its agent is gone
      notify({ title: `Snooze is up: ${s.label}`, body: "Click to go to it.", level: "info", action: { name: "agent.focus", args: { terminal } } });
      n++;
    }
    if (n) playSound("done");
  }

  async pings(cx) {
    const { warm, config } = state();
    if (!Object.keys(warm).length) { this.setPill(null, cx); return; }
    const focusedT = focused()?.terminal ?? null;
    let pill = null; // for the session you're viewing (see setPill)
    const ready = new Map(); // terminal -> promptReady result, read at most once per round
    const boxReady = async (t) => { if (!ready.has(t)) ready.set(t, await this.promptReady(t)); return ready.get(t); };
    const caches = await expiries(new Set(Object.keys(warm))), asking = shared("form-questions.waiting") ?? {}, now = Date.now();
    // Why each kept-warm terminal wasn't pinged this round (shared "<KEY>.why"), for troubleshooting.
    const why = {};
    const skip = (t, reason) => { why[t] = reason; };
    const left = {}; // extend-rule sessions: pings left (shared "<KEY>.left", for the agent row's time left)
    for (const a of agents()) {
      const c = caches[a.address];
      if (!c?.session || !warm[c.session] || a.address.includes("/")) continue;
      // Claude only: the expiry comes from Claude's status files, which outlive the session in that terminal.
      if (!/claude/i.test(`${a.app} ${a.program?.key} ${a.program?.name}`)) { skip(a.address, "not Claude"); continue; }
      // The session's own rule: until a time, or up to N pings since your last message.
      const rule = ruleOf(c.session, warm);
      if (rule.until !== undefined && now >= rule.until) { skip(a.address, `past its stop time (${clock(rule.until)})`); continue; }
      const used = rule.extends !== undefined ? await pingsSinceMine(c, config.text, PING_PREFIX) : 0;
      if (rule.extends !== undefined) left[c.session] = Math.max(0, rule.extends - used);
      if (rule.extends !== undefined && used >= rule.extends) {
        skip(a.address, rule.infinite ? `used its ${rule.extends} pings (∞ cap; starts over when you send a message)` : `used its ${rule.extends} extends (starts over when you send a message)`); continue;
      }
      // Lead time: at most 40% of the TTL, so a 5-minute cache gets pinged 2 minutes before it expires.
      const ttl = c.ttl === "5m" ? 5 : 60;
      const lead = (TEST_LEAD_MIN !== null ? Math.min(TEST_LEAD_MIN, ttl * 0.95) : Math.min(config.lead, ttl * 0.4)) * 60000;
      const remaining = c.expires - now;
      if (remaining <= 0) { skip(a.address, "cache expired (not revived)"); continue; }
      // The pill: you're viewing this session and its cache expires soon. A ping on its way: "Refreshing";
      // idle with an empty box: when the ping comes ("hold typing"); a draft (or no box): it will expire.
      if (a.address === focusedT && remaining <= WARN) {
        const m = Math.max(1, Math.ceil(remaining / 60000));
        if (this.inFlight.has(c.session)) pill = { text: "Refreshing cache…", level: "info" };
        else if ((a.status === "idle" || a.status === "done") && this.pinged[c.session] !== c.expires) {
          if (!(await boxReady(a.address))) pill = { text: `Cache expires in ${m}m · your draft blocks the refresh`, level: "warn" };
          else if (remaining > lead) pill = { text: `Refreshing cache in ~${Math.max(1, Math.ceil((remaining - lead) / 60000))}m · hold typing`, level: "info" };
          else pill = { text: "Refreshing cache…", level: "info" };
        }
      }
      if (remaining > lead) { skip(a.address, `waiting: ${Math.round((remaining - lead) / 60000)} min to the ping`); continue; }
      if (this.pinged[c.session] === c.expires || this.inFlight.has(c.session)) { skip(a.address, "already pinged for this expiry"); continue; }
      // idle, or done = finished while you weren't looking (unread). A done one is pinged too, and its
      // unread mark is put back once the ping's reply is in (ping()).
      if (a.status !== "idle" && a.status !== "done") { skip(a.address, `agent is ${a.status}`); continue; }
      if ((asking[a.address] ?? 0) > 0) { skip(a.address, "waiting in the question dialog"); continue; }
      if (await endsWithQuestion(c)) { skip(a.address, "last reply asks a question"); continue; }
      if (await endedSince(c)) { skip(a.address, "Claude exited"); continue; } // SessionEnd marker: a shell now
      if (!(await boxReady(a.address))) { skip(a.address, "input box has a draft (or no box)"); continue; }
      skip(a.address, "pinging");
      // Each ping on its own task, so one send waiting for a draft doesn't hold up the others. One
      // attempt per expiry, except a send that was clearly refused (nothing typed): that retries next tick.
      // A timeout counts as tried, since the text may still arrive.
      this.pinged[c.session] = c.expires;
      this.inFlight.add(c.session);
      cx.spawn(async () => {
        try { if ((await this.ping(a.address, config.text, a.status === "done")) === "refused") delete this.pinged[c.session]; }
        finally { this.inFlight.delete(c.session); }
      });
    }
    this.setWhy(why);
    this.setPill(pill, cx);
    // Only when it changed: each setShared redraws every mod in the window.
    if (JSON.stringify(left) !== JSON.stringify(shared(`${KEY}.left`) ?? {})) setShared(`${KEY}.left`, left);
  }

  // Safe to type: Claude's input box is there (not a picker, dialog or shell) and holds nothing the
  // person typed. box.ps1 reads the screen WITH styling (hc attach --observe): Claude's suggestion and
  // placeholder are dim (or in the theme's subtle color), typed text isn't. So an empty box or one with
  // only a suggestion is fine; a draft, even half-deleted, is left alone. Works with any theme.
  async promptReady(terminal) {
    try {
      const script = `${appHome()}/mods/session-cache-refresh/box.ps1`;
      const r = await exec("pwsh", ["-NoProfile", "-NonInteractive", "-File", script, "-Terminal", terminal], { timeout: 15000 });
      const box = JSON.parse(r.stdout.trim().split(/\r?\n/).pop()).box;
      return box === "empty" || box === "suggestion";
    } catch { return false; }
  }

  // "sent", "refused" (hc said no; nothing typed) or "unknown" (timed out or failed to run).
  // No `--if idle`: herdr-core reports a Claude that finished its turn as "done" (Herdr shows it as idle
  // once you've seen it), so `--if idle` refuses exactly the sessions we want. pings() has already
  // checked the agent is idle, its input box empty and no dialog open.
  // unread: the agent was "done" (a result you haven't seen). The ping's turn is still pre-marked seen (no
  // sound or toast for the ping's "ok"); once that reply is in, herdr.seen goes back to its old value, so the
  // agent shows as done/unread again and you still notice the real result.
  async ping(terminal, text, unread = false) {
    let before = null, turn = null;
    try {
      const g = JSON.parse((await exec("hc", ["get", terminal, "--json"], { timeout: 10000 })).stdout);
      turn = g.turn ?? null; before = g.labels?.["herdr.seen"] ?? null;
      const st = g.status?.state;
      if (st !== "idle" && st !== "done") return "refused"; // working, blocked, or no agent (a shell) now
    } catch { return "refused"; }
    if (turn === null) return "refused";
    await exec("hc", ["label", terminal, `herdr.seen=${turn + 1}`], { timeout: 10000 }).catch(() => null);
    let result = "unknown";
    // A send waits up to 60 s for an unfinished draft (hc's draft_wait), so allow longer than that.
    // Refused = hc stopped before typing (3 not_found, 9 blocked, 11 finished). Any other failure may
    // still have typed it ("unknown"): no retry, and the seen label stays so its reply makes no noise.
    try {
      const code = (await exec("hc", ["send", terminal, text], { timeout: 90000 })).code;
      result = code === 0 ? "sent" : [3, 9, 11].includes(code) ? "refused" : "unknown";
    } catch {}
    const ok = result === "sent";
    if (result === "refused") await exec("hc", ["label", terminal, `herdr.seen=${before ?? turn}`], { timeout: 10000 }).catch(() => null);
    if (ok) {
      // Wait (up to ~4 min) until the ping's turn has started and finished: turn past `turn`, not working.
      // Right after `hc send` the turn hasn't moved yet, so the label can only be judged after this.
      const get = async () => JSON.parse((await exec("hc", ["get", terminal, "--json"], { timeout: 10000 }).catch(() => ({ stdout: "{}" }))).stdout || "{}");
      let now = {};
      for (let i = 0; i < 120; i++) {
        now = await get();
        if ((now.turn ?? 0) > turn && now.status?.state !== "working") break;
        await exec("hc", ["wait", terminal, "--timeout", "2"], { timeout: 10000 }).catch(() => null); // ≤2 s pause
      }
      const settled = now.status?.state !== "working";
      // You sent a message while the send waited for your draft: your turn and the ping's both ran (turn past
      // turn+1). Put the label back so your reply still brings its sound and toast.
      if ((now.turn ?? 0) > turn + 1) await exec("hc", ["label", terminal, `herdr.seen=${before ?? turn}`], { timeout: 10000 }).catch(() => null);
      // Was unread (done) and only the ping's turn ran: back to the old label, so it shows done/unread again.
      else if (unread && before !== null && now.turn === turn + 1 && settled) await exec("hc", ["label", terminal, `herdr.seen=${before}`], { timeout: 10000 }).catch(() => null);
      // Shared "session-cache-refresh.pinged" { terminal: ms } (last hour): agent lists can show that it was
      // refreshed (project-tags makes the row glow).
      const recent = Object.entries(shared(`${KEY}.pinged`) ?? {}).filter(([, t]) => Date.now() - t < 3600000);
      setShared(`${KEY}.pinged`, { ...Object.fromEntries(recent), [terminal]: Date.now() });
    }
    if (!ok) console.log(`session-cache-refresh: ping to ${terminal} ${result}`);
    return result;
  }

  // The pill (this floating block's only content; nothing when null). Redrawn only when its text changes.
  setPill(pill, cx) {
    if (JSON.stringify(pill) === JSON.stringify(this.pill ?? null)) return;
    this.pill = pill;
    cx.notify();
  }

  render() {
    const p = this.pill;
    if (!p) return div();
    const t = theme(), color = p.level === "warn" ? t.blocked : "#8b6cff";
    return h_flex().id("scr-pill").gap(6).items_center().px(10).h(24).text_size(12).text_color(t.foreground)
      .child(svg("mods/workspace-chrome/clock.svg").size(11).text_color(color))
      .child(div().child(p.text));
  }
}
