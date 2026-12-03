// A lazy file browser for the focused pane's folder (clone of Herdr's `files`).
// Local files open in an editor pane in the shown tab (mods/editor): the tab's editor without unsaved
// changes switches file (shared "editor.open" {pane}), else a new split right of its terminal.
// The list stays as it was. Remote spaces keep the read-only preview (the editor reads local files only).
// The search box filters every file under the folder (git ls-files, else a recursive listing).
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, InputState, Input, Scrollbar, v_virtual_list } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, watchFolder, theme, settings, window, shared, setShared, run, openOverlay, closeOverlay, props, appHome } from "herdr";

// Git, locally: "git" when it starts, else Git for Windows' own git.exe. Here a stale Scoop shim
// (shims\git.exe -> an uninstalled scoop\apps\git) comes first on Herdr's PATH and exits 2 with no output.
const GITS = ["git", "C:/Program Files/Git/cmd/git.exe", "C:/Program Files (x86)/Git/cmd/git.exe"];
let gitExe = null;
async function git(args, opts = {}) {
  if (opts.on) return exec("git", args, opts);
  if (gitExe) return exec(gitExe, args, opts);
  let last;
  for (const exe of GITS) {
    try {
      const r = await exec(exe, args, opts);
      if (r.code !== 2 || r.stdout || r.stderr) { gitExe = exe; return r; }
      last = r;
    } catch (e) { last = { code: -1, stdout: "", stderr: String(e) }; }
  }
  return last;
}

// The panels share data in one VM, but their host tasks belong to separate copies.
const scans = globalThis[Symbol.for("herdr.repoStatus.v2")] ??= new Map();

async function repoStatus(root, on, { after, visiting, urgent, allowInactive }, cx, current) {
  const repo = JSON.stringify([on, root]), now = Date.now();
  for (const [key, scan] of scans) {
    if (scan.pollAt <= now || (!scan.pollAt && scan.task.is_done())) scans.delete(key);
  }
  while (current()) {
    let scan = scans.get(repo);
    const pending = scan && !scan.pollAt && !scan.task.is_done();
    const reusable = scan?.status?.code === 0 && Date.now() < scan.pollAt
      && (scan.started >= after || (!urgent && Date.now() < scan.watchAt));
    if (!reusable && (!pending || (visiting && scan.started !== undefined && scan.started < after))) {
      if (!allowInactive && window()?.active === false) return null;
      const next = {};
      next.task = cx.spawn(async cx => {
        await cx.sleep(25); // Let both listeners for a watch batch join before starting Git.
        if (!allowInactive && window()?.active === false) return;
        next.started = Date.now();
        try {
          next.status = await git(["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], { cwd: root, on });
        } catch (error) {
          next.error = error;
        } finally {
          const finished = Date.now(), duration = finished - next.started;
          const delay = duration < 500 ? 0 : Math.min(60000, 5 * duration);
          next.watchAt = finished + delay;
          next.pollAt = finished + Math.max(10000, delay);
          if (next.status?.code !== 0 && scans.get(repo) === next) scans.delete(repo);
        }
      });
      scans.set(repo, next);
      scan = next;
    }
    // Resume through our own host task, so another copy's close cannot cancel our follow-up work.
    while (current() && !scan.pollAt && !scan.task.is_done()) await cx.sleep(50);
    if (!current()) return null;
    if (!scan.pollAt) continue; // The scanning copy closed or reloaded.
    return scan;
  }
  return null;
}

function location() {
  const space = spaces().find(s => s.active), f = focused();
  let pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  if (pane?.mod) pane = panes().find(p => p.tab === pane.tab && !p.mod && p.cwd) ?? pane;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on, space: space?.id };
}
const key = () => JSON.stringify(location());
const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };
const PER_FOLDER = 500, TOTAL = 5000, ALL = 50000, STALE = 30000;

// Every file under root, relative with "/": Git's (tracked + untracked, not ignored), else a listing.
async function allFiles(root, on) {
  const ls = await git(["ls-files", "--cached", "--others", "--exclude-standard", "-z"], { cwd: root, on, timeout: 20000 }).catch(() => null);
  if (ls?.code === 0) return ls.stdout.split("\0").filter(Boolean).slice(0, ALL);
  if (!on && window()?.platform === "windows") {
    const r = await exec("powershell", ["-NoProfile", "-Command",
      "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); & { param($p) $r = (Resolve-Path -LiteralPath $p).Path.TrimEnd('\\') + '\\'; Get-ChildItem -LiteralPath $r -Recurse -File -Force -ErrorAction SilentlyContinue | Where-Object { $_.FullName -notmatch '\\\\(\\.git|node_modules|bin|obj)\\\\' } | Select-Object -First " + ALL + " | ForEach-Object { $_.FullName.Substring($r.Length).Replace('\\', '/') } } '" + root.replace(/['‘’‚‛]/g, "$&$&") + "'"],
      { timeout: 30000 });
    return r.stdout.split(/\r?\n/).filter(Boolean);
  }
  const r = await exec("sh", ["-c", 'cd "$1" && find . -type d \\( -name .git -o -name node_modules \\) -prune -o -type f -print | head -n ' + ALL, "files", root], { on, timeout: 30000 });
  return r.stdout.split("\n").filter(Boolean).map(f => f.replace(/^\.\//, ""));
}

async function directory(path, on) {
  const windowsDirectory = async () => {
    // Windows PowerShell otherwise uses the console code page; exec decodes UTF-8.
    // Links keep directory attributes even when dangling; check their target.
    // Other reparse points (OneDrive's folders) have no LinkType and are folders.
    // PowerShell reads curly single quotes as quotes too, so they're doubled like '.
    const r = await exec("powershell", ["-NoProfile", "-Command", "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); & { param($p) @(Get-ChildItem -LiteralPath $p -Force -ErrorAction Stop | Where-Object Name -ne '.git' | Select-Object -First 501 | ForEach-Object { @{ name=$_.Name; dir=($_.PSIsContainer -and (-not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or -not $_.LinkType -or ($_.Target -and [IO.Directory]::Exists(([IO.Path]::Combine([IO.Path]::GetDirectoryName($_.FullName), $_.Target[0])))))) } }) | ConvertTo-Json -Compress } '" + path.replace(/['‘’‚‛]/g, "$&$&") + "'"], { on });
    if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
    const result = JSON.parse(r.stdout || "[]");
    return Array.isArray(result) ? result : [result];
  };
  if (!on && window()?.platform === "windows") return windowsDirectory();
  const script = 'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"';
  let r;
  try { r = await exec("sh", ["-c", script, "files", path], { on }); }
  catch (e) {
    if (on && String(e).includes("cannot start sh: program not found")) return windowsDirectory();
    throw e;
  }
  if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
  const fields = r.stdout.split("\0"), out = [];
  for (let i = 0; i + 1 < fields.length; i += 2) out.push({ name: fields[i + 1], dir: fields[i] === "d" });
  return out;
}

export default class Files extends View {
  init(_props, cx) {
    // The same mod draws its right-click menu, opened as a popup with props { menu: absolute path }.
    if (props()?.menu) return;
    // Files open in editor-panel when that mod is installed, else in the read-only preview here.
    this.editor = false;
    cx.spawn(async cx => {
      this.editor = await readTextFile(`${appHome()}/mods/editor-panel/mod.json`).then(t => t !== null, () => false);
    });
    this.saved = new Map();
    this.entries = new Map(); this.folders = new Set(); this.pending = new Set(); this.marks = {};
    this.query = ""; this.lists = new Map(); // cwd -> { all, raw, at }: every file, kept per folder
    this.search = InputState.new({ placeholder: "Search files…" });
    // Typing more narrows the last matches at once; other edits (backspace) wait 120 ms of quiet.
    this.search.on("change", (_e, cx) => {
      const q = this.search.value().trim(), n = (this.typed = (this.typed ?? 0) + 1);
      if (!q) { this.query = ""; cx.notify(); return; }
      this.loadAll(cx);
      if (this.query && q.toLowerCase().startsWith(this.query.toLowerCase())) { this.query = q; cx.notify(); return; }
      cx.timer.after(120, cx => { if (this.typed === n) { this.query = q; cx.notify(); } });
    });
    this.refresh(cx);
    cx.timer.every(500, cx => this.refreshIfDue(cx));
  }

  refreshIfDue(cx) {
    const active = window()?.active !== false, context = this.context;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    if (!context || this.query) return;
    if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
    if (!active || this.loading) return;
    const now = Date.now();
    if (context.catchUp || (context.dirtyAt && now >= context.watchAt) || now >= context.pollAt) this.refresh(cx);
  }

  watch(root, context, cx) {
    if (context.on || context.watch?.root === root) return;
    context.watch?.pending?.cancel();
    const watch = { root };
    context.watch = watch;
    cx.spawn(async cx => {
      try {
        while (this.context === context && context.watch === watch) {
          watch.pending = watchFolder(root);
          const paths = await watch.pending;
          if (paths.length && context.watch === watch && this.current(context)) {
            context.dirtyAt = Date.now() + 1;
            this.refreshIfDue(cx);
          }
        }
      } catch {
        if (context.watch === watch) context.watch = null;
      }
    });
  }

  current(context) {
    return this.context === context && key() === context.key;
  }

  async loadFolder(path, context) {
    const { on, cwd: root } = context;
    const entries = await directory(path ? `${root}/${path}` : root, on);
    if (!this.current(context) || (path && !this.folders.has(path))) return;
    const used = [...this.entries.entries()].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
    this.entries.set(path, entries.slice(0, Math.max(0, Math.min(PER_FOLDER, TOTAL - used))).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)));
    if (entries.length > PER_FOLDER || used + entries.length > TOTAL) this.limited = true;
  }

  refresh(cx) {
    const { cwd, on } = location(), next = key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      if (this.context) {
        this.saved.set(this.context.key, { folders: this.folders, file: this.file });
        this.context.watch?.pending?.cancel();
      }
      const saved = this.saved.get(next);
      this.context = { key: next, cwd, on, dirtyAt: 0 }; this.root = cwd; this.on = on; this.entries = new Map(); this.folders = new Set(saved?.folders);
      this.pending = new Set(); this.marks = {}; this.show(null); this.error = null; this.limited = false;
      this.loading = false;
      if (saved?.file) this.show(saved.file, cx);
    }
    const context = this.context;
    const now = Date.now();
    if (!cwd) {
      context.catchUp = false;
      context.dirtyAt = 0;
      context.pollAt = now + 10000;
      return;
    }
    if (this.loading) return;
    if (context.catchUp && !context.dirtyAt) context.dirtyAt = now + 1;
    const request = {
      after: visiting ? now + 1 : context.dirtyAt || (context.lastStatus ?? -1) + 1,
      visiting,
      urgent: visiting || context.catchUp,
      allowInactive: visiting,
    };
    context.catchUp = false;
    context.pollAt = context.watchAt = now + 10000;
    this.loading = true;
    this.limited = false;
    cx.spawn(async cx => {
      try {
        this.watch(cwd, context, cx);
        const dirtyAtListing = context.dirtyAt;
        for (const path of ["", ...this.folders]) {
          if (!this.current(context)) return;
          await this.loadFolder(path, context);
        }
        const top = await git(["rev-parse", "--show-toplevel"], { cwd, on }).catch(() => null);
        if (!this.current(context)) return;
        const marks = {};
        let covered = dirtyAtListing;
        if (top?.code === 0) {
          const root = top.stdout.trim();
          const scan = await repoStatus(root, on, request, cx, () => this.context === context);
          if (!scan || !this.current(context)) return;
          const { status, started, pollAt, watchAt } = scan;
          context.lastStatus = started;
          context.pollAt = pollAt;
          context.watchAt = watchAt;
          covered = Math.min(dirtyAtListing, started);
          if (request.urgent && request.after > started) context.catchUp = true;
          if (status?.code === 0) for (const entry of status.stdout.split("\0").filter(Boolean).slice(0, TOTAL)) {
            const xy = entry.slice(0, 2);
            marks[`${root}/${entry.slice(3)}`] = xy === "??" || xy.includes("A") ? "A" : xy.includes("U") ? "U" : xy.includes("D") ? "D" : "M";
          }
        } else {
          context.watchAt = Date.now();
        }
        if (!this.current(context)) return;
        if (context.dirtyAt <= covered) context.dirtyAt = 0;
        this.marks = marks; this.error = null;
      } catch (e) { if (this.current(context)) this.error = String(e); }
      finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  toggle(path, cx) {
    if (this.folders.has(path)) {
      for (const folder of [...this.folders]) if (folder === path || folder.startsWith(path + "/")) {
        this.folders.delete(folder);
        this.entries.delete(folder);
      }
    } else {
      this.folders.add(path);
      if (!this.entries.has(path) && !this.pending.has(path)) {
        const context = this.context;
        this.pending.add(path);
        cx.spawn(async cx => {
          try { await this.loadFolder(path, context); }
          catch (e) { if (this.current(context)) this.error = String(e); }
          finally { if (this.context === context) this.pending.delete(path); cx.notify(); }
        });
      }
    }
    cx.notify();
  }

  // The folder's file list, loaded in the background (prefetched when the panel shows a folder).
  list() { return this.context?.cwd ? this.lists.get(this.context.cwd) : null; }

  loadAll(cx) {
    const cwd = this.context?.cwd, on = this.context?.on, have = cwd && this.lists.get(cwd);
    if (!cwd || this.loadingAll || (have && Date.now() - have.at < STALE)) return;
    this.loadingAll = true;
    cx.spawn(async cx => {
      try {
        const files = await allFiles(cwd, on), raw = files.join("\n");
        if (have?.raw === raw) { have.at = Date.now(); return; } // unchanged: keep it, and the memo
        // Shortest paths first, lowercased once: filtering keeps this order, so no sort per query.
        const all = files.map(f => { const low = f.toLowerCase(); return { f, low, name: low.slice(low.lastIndexOf("/") + 1) }; })
          .sort((a, b) => a.f.length - b.f.length);
        this.lists.set(cwd, { all, raw, at: Date.now() });
      } catch (e) {
        this.lists.set(cwd, { all: have?.all ?? [], raw: have?.raw, at: Date.now(), error: String(e?.message ?? e) });
        this.error = String(e);
      } finally { this.loadingAll = false; cx.notify(); }
    });
  }

  // Files matching every word of the query (in the path), best first: name hits, then shorter paths.
  // Memoized per query; a longer query only re-checks the previous query's matches.
  hits(all) {
    const q = this.query.toLowerCase();
    if (this.memo?.q === q && this.memo.all === all) return this.memo.hits;
    const words = q.split(/\s+/).filter(Boolean), n = words.length;
    const narrow = this.memo && this.memo.all === all && q.startsWith(this.memo.q) && !this.memo.q.includes(" ");
    const from = narrow ? this.memo.matched : all;
    const named = [], pathed = [];
    for (let i = 0; i < from.length; i++) {
      const it = from[i];
      let inPath = true, inName = true;
      for (let j = 0; j < n; j++) {
        if (!it.low.includes(words[j])) { inPath = false; break; }
        if (inName && !it.name.includes(words[j])) inName = false;
      }
      if (inPath) (inName ? named : pathed).push(it);
    }
    const matched = named.concat(pathed);
    this.memo = { q, all, matched, hits: matched.map(it => it.f) };
    return this.memo.hits;
  }

  // A click on a file: an editor pane in the shown tab shows it, beside the list.
  // Absolute local path of a listed path, with the platform's separators.
  abs(path) {
    return window()?.platform === "windows" ? `${this.root.replace(/[\\/]+$/, "")}\\${path.replace(/\//g, "\\")}` : `${this.root}/${path}`;
  }

  // Right-click on a row: a small menu for that file or folder (local folders only).
  menu(path) {
    if (this.on || !this.root) return;
    openOverlay({ mod: "files-searchable", kind: "popup", width: 200, height: 52, at: "pointer", props: { menu: this.abs(path) } });
  }

  open(path, cx) {
    if (this.on || !this.editor) return this.show(path, cx);
    const file = this.abs(path);
    this.picked = path;
    const tab = focused()?.tab, st = shared("editor.state") ?? {};
    const inTab = panes().filter(p => p.tab === tab);
    const ed = inTab.find(p => p.mod === "editor-panel" && st[p.pane] && !st[p.pane].dirty);
    if (ed) setShared("editor.open", { pane: ed.pane, file, line: null, at: Date.now() });
    else {
      const f = inTab.find(p => p.focused && !p.mod) ?? inTab.find(p => !p.mod) ?? inTab[0];
      run("pane.split", { direction: "right", ...(f ? { pane: f.pane } : {}), mod: "editor-panel", props: { file } });
    }
    cx.notify();
  }

  show(path, cx) {
    this.code?.release(); this.code = null; this.file = path; this.fileError = null;
    if (!path || !cx) return;
    const context = this.context, root = this.root, on = this.on;
    cx.spawn(async cx => {
      try {
        const text = await readTextFile(`${root}/${path}`, { on });
        if (this.file !== path || !this.current(context)) return;
        if (text === null) { this.fileError = "This file is no longer available"; return; }
        if (text.includes("\0")) { this.fileError = "Binary file · no text preview"; return; }
        const t = theme(), ext = path.includes(".") ? path.split(".").pop() : "txt";
        this.code = EditorState.new({ language: LANG[ext] ?? ext, readonly: true,
          value: text.length > 400000 ? text.slice(0, 400000) + "\n… (file truncated)" : text,
          syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 } });
      } catch { if (this.file === path && this.current(context)) this.fileError = "Cannot preview this file (binary, too large, or unreadable)"; }
      finally { cx.notify(); }
    });
  }

  rows(prefix, depth, out, t) {
    if (out.length >= TOTAL || depth > 40) return out;
    for (const entry of this.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) break;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name, open = this.folders.has(path), mark = this.marks[`${this.root}/${path}`];
      out.push(h_flex().id(`file-${path}`).h(28).flex_none().pl(8 + depth * 18).pr(8).gap(7).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t.hover))
        .when(!entry.dir && path === this.picked, el => el.bg(t.selected))
        .on_click((_e, cx) => entry.dir ? this.toggle(path, cx) : this.open(path, cx))
        .on_mouse_down("right", () => this.menu(path))
        .child(entry.dir ? svg(`mods/files-searchable/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim) : div().w(12).flex_none())
        .child(svg(`mods/files-searchable/${entry.dir ? "folder" : "file"}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().min_w(0).truncate().child(entry.name))
        .when(Boolean(mark), el => el.child(div().text_size(11).text_color(mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : t.blocked).child(mark))));
      if (entry.dir && open) this.rows(path, depth + 1, out, t);
    }
    return out;
  }

  // One result row; drawn inside the virtual list, so no handlers here (the list's on_item_click opens it).
  hitRow(f, t) {
    {
      const slash = f.lastIndexOf("/"), name = f.slice(slash + 1), dir = slash > 0 ? f.slice(0, slash) : "";
      const mark = this.marks[`${this.root}/${f}`];
      return h_flex().h(28).flex_none().px(8).gap(7).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t.hover))
        .when(f === this.picked, el => el.bg(t.selected))
        .child(svg("mods/files-searchable/file.svg").size(14).flex_none().text_color(t.muted))
        .child(div().flex_none().max_w(220).truncate().child(name))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(dir))
        .when(Boolean(mark), el => el.child(div().text_size(11).text_color(mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : t.blocked).child(mark)));
    }
  }

  // The right-click menu: Show in Explorer / Finder / file manager.
  reveal() {
    const { menu: path, overlay } = props();
    closeOverlay(overlay);
    const os = window()?.platform;
    // Explorer always exits 1, so there is nothing to check.
    if (os === "windows") exec("explorer.exe", ["/select,", path]).catch(() => {});
    else if (os === "macos") exec("open", ["-R", path]).catch(() => {});
    else exec("xdg-open", [path.replace(/\/[^/]*$/, "") || "/"]).catch(() => {});
  }

  renderMenu() {
    const t = theme(), os = window()?.platform;
    const label = os === "windows" ? "Show in Explorer" : os === "macos" ? "Show in Finder" : "Show in file manager";
    return v_flex().w_full().p(5).bg(t.popover).text_size(12.8).text_color(t.foreground)
      .child(h_flex().id("reveal").h(31).px(8).rounded(7).items_center().cursor_pointer().hover(s => s.bg(t.hover))
        .on_click(() => this.reveal())
        .child(div().child(label)));
  }

  render(cx) {
    if (props()?.menu) return this.renderMenu();
    if (key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
    if (!this.on && !this.file) this.loadAll(cx); // prefetch; cheap when loaded and fresh
    const t = theme();
    const font = this.code ? settings() : null;
    return v_flex().id("files").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .when(Boolean(this.file), el => el.child(div().id("files-back").w(20).cursor_pointer().text_color(t.muted).on_click((_e, cx) => { this.show(null); cx.notify(); }).child("←")))
        .child(div().font_semibold().child("Files"))
        .child(div().flex_1().min_w(0).truncate().text_right().text_size(12).text_color(t.dim).child(this.file ?? this.root?.split(/[\\/]/).pop() ?? "")))
      .when(!this.file && !this.on, el => el.child(h_flex().flex_none().px(8).pt(6).gap(4).items_center()
        .on_key_down((e, cx) => { if (e.key === "escape" && this.query) { this.search.set_value(""); this.query = ""; cx.notify(); } })
        .child(Input.new(this.search).flex_1().h(30).px(9).rounded(7).border_1().border_color(this.query ? t.accent : t.border).bg(t.surface).text_size(12.5).text_color(t.foreground))
        .when(Boolean(this.query), el => el.child(div().id("files-clear").px(6).h(30).flex().items_center().cursor_pointer().text_color(t.dim).hover(s => s.text_color(t.foreground))
          .on_click((_e, cx) => { this.search.set_value(""); this.query = ""; cx.notify(); }).child("×")))))
      .when(!this.file && Boolean(this.query), el => {
        const list = this.list(), hits = list ? this.hits(list.all) : [];
        if (!hits.length) return el.child(div().p(14).text_size(12).text_color(t.dim).child(!list ? "Loading file list…" : list.error ? `Can't list files: ${list.error}` : "No matching files"));
        // Only the rows on screen are built, however many files match.
        return el.child(div().flex_1().min_h(0).relative()
          .child(v_virtual_list("files-hits", hits.length, 28, i => hits[i], r => hits.slice(r.start, r.end).map(f => this.hitRow(f, t)))
            .on_item_click((f, cx) => this.open(f, cx)).on_item_secondary_click(f => this.menu(f)).absolute().inset_0().px(6).py(4))
          .child(Scrollbar.vertical("files-hits").absolute().inset_0()));
      })
      .when(!this.file && !this.query, el => el.child(v_flex().id("files-tree").flex_1().min_h(0).overflow_y_scrollbar().p(6).children(this.rows("", 0, [], t))
        .when(Boolean(this.error) || !this.entries.get("")?.length, el => el.child(div().p(8).text_size(12).text_color(t.dim).child(this.error || (this.loading ? "Loading files…" : this.root ? "No files" : "No folder"))))
        .when(this.limited, el => el.child(div().p(8).text_size(11).text_color(t.dim).child("File list limited to 500 entries per folder and 5,000 total")))))
      .when(Boolean(this.file), el => el.child(this.code
        ? Editor.new(this.code).font_family(font.font_family).text_size(font.font_size).flex_1().min_h(0)
        : div().p(12).text_color(t.dim).child(this.fileError || "Loading file…")));
  }
}
