// Project tags per Claude session: data/project-tags/sessions.json { session_id: project, "" = no tag }.
// A session keeps its tag wherever it runs: the agents part (syncTags) puts it back on the terminal a
// session shows up in; the picker and group rename write it here directly when the person changes it.
//
// Module scope on purpose: every copy of project-tags shares one cache, so copies don't overwrite
// each other's entries. (core.js stays free of state; this file is the one exception.)

import { appHome, readTextFile, writeTextFile } from "herdr";
import * as fs from "fs/promises";
import { claudeSessions } from "./scan.js";

const file = () => `${appHome()}/data/project-tags/sessions.json`;
const store = { map: null, text: null, dirty: false, saving: null };

// The map, read once. A missing file is empty; an unreadable or invalid one throws, so the caller
// skips this round instead of starting over with {} (which would forget every closed session's tag).
export async function loadTags() {
  if (store.map) return store.map;
  if (!(await fs.exists(file()))) { store.map = {}; store.text = null; return store.map; }
  const text = await readTextFile(file());
  const map = JSON.parse(text);
  if (!map || typeof map !== "object" || Array.isArray(map)) throw new Error("sessions.json is not an object");
  store.map = map; store.text = text;
  return map;
}

// Atomic write; stays dirty (retried on the next save) if it fails.
export async function saveTags() {
  store.dirty = true;
  if (store.saving) return store.saving;
  store.saving = (async () => {
    try {
      while (store.dirty) {
        store.dirty = false;
        const text = JSON.stringify(store.map, null, 1);
        await fs.mkdir(`${appHome()}/data/project-tags`, { recursive: true });
        try { await writeTextFile(file(), text, store.text); }
        catch { await writeTextFile(file(), text, (await readTextFile(file()).catch(() => null)) ?? null); }
        store.text = text;
      }
    } catch { store.dirty = true; }
    finally { store.saving = null; }
  })();
  return store.saving;
}

export const tagsDirty = () => store.dirty;

export async function setSessionTag(id, project) {
  const map = await loadTags();
  if (map[id] === project) return;
  map[id] = project;
  await saveTags();
}

// A group renamed: every session tagged with the old name, running or not.
export async function renameTag(old, name) {
  const map = await loadTags();
  let n = 0;
  for (const k of Object.keys(map)) if (map[k] === old) { map[k] = name; n++; }
  if (n) await saveTags();
}

// The session each local terminal runs now: { [terminal]: { id, at } }. The status line
// (claudeSessions) plus, newer when present, persistent-session's SessionStart hook file
// persistent-session/live/<terminal>.json, which is written the moment a session starts.
export async function currentSessions() {
  const by = {};
  for (const [t, s] of Object.entries(await claudeSessions())) {
    // Skip a status file whose session ended after it was written (persistent-session's ended/ records).
    try {
      const end = JSON.parse(await fs.readFile(`${appHome()}/persistent-session/ended/${s.id}.json`, "utf8"));
      if (end.reason !== "other" && end.at >= (s.updated ?? 0)) continue;
    } catch {}
    by[t] = { id: s.id, at: s.updated ?? 0 };
  }
  let names = [];
  try { names = await fs.readdir(`${appHome()}/persistent-session/live`); } catch {}
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    try {
      const j = JSON.parse(await fs.readFile(`${appHome()}/persistent-session/live/${name}`, "utf8"));
      const t = name.slice(0, -5);
      if (j.session_id && (!by[t] || (j.at ?? 0) > by[t].at)) by[t] = { id: j.session_id, at: j.at ?? 0 };
    } catch {}
  }
  return by;
}
