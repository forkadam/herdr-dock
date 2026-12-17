// Based on Herdr's shipped spaces mod (installed.json main.js hash 0709289abe6b2987).
// herdr-dock changes: icon mode (a 48 px rail), a collapsed header-only mode while another
// left feature is focused, both driven by dock.left.mode / dock.left.focus.
//
// Workspace spaces: stable colored avatars, worktrees under their checkout,
// grouped by machine when more than one is known. After a space's name, the repo
// its first terminal is in now, only where unusual: branch, ahead/behind. Agent state lives in the agents list, not here. Click to
// switch, right-click for its menu, drag to reorder.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { spaces, machines, panes, agents, run, openOverlay, exec, hc, theme, shared, setShared, watchFolder, window, layout, props, readTextFile, home, checking } from "herdr";
import { exitTitle, featureMode, focusedNow, iconRail, requestFocus } from "../_feature.js";
import { showTerminal } from "../_page.js";
import { agentIcon, agentStatus } from "../_agent.js";
import { readPeerNames, isLocalClaude, sigOf, claudeKey } from "../../shared/claude.js";
import { withAgents, rowLabel, sharedNames, foldRows, copyTarget } from "../../shared/agent-rows.js";
import { AGY_TERMINALS_REL, isLocalAgy, readAgyNames } from "../../shared/antigravity.js";
import { slashPath } from "../../shared/path.js";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// herdr-dock: the rail goes by the left panel's width (dock-left), not a flag: dragging its
// edge narrows it too.
const narrow = () => (find(layout(), "dock-left")?.size?.px ?? Infinity) < 160;

// Where a space is now: its first terminal's live folder, else where it was made.
// `ps`: panes(), read once by the caller (each read copies every pane).
function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}
const rowHeight = ({ tree }) => (tree ? 28 : 30);
const RAIL_CELL = 32;
// A space's name and its git tail never shrink below this, so a short one ("api")
// stays readable instead of turning into an ellipsis next to a long branch.
const SIDE_MIN = 48;
const railCell = (el) => h_flex().flex_none().justify_center().child(el);
const where = (s, ps) => JSON.stringify([s.machine ?? null, place(s, ps)]);
const base = (path) => path.replace(/\/+$/, "").split("/").pop();
// Changes made outside Herdr (an editor's save, a commit in another app): looked
// for this often, in repos the list shows, while the window is in front.
const FALLBACK = 60000;
// Places looked at together (two git runs each). All at once, a few hundred spaces
// run out of the app's open files (256 when started from the Dock on macOS) or
// past a machine core's 16 running execs, and those spaces wait for FALLBACK.
const AT_ONCE = 6;
// herdr-dock: agents' peer names (the name other sessions message one by) are looked up this
// often, and within NAMES_CHECK_MS when the local Claude agents change.
const NAMES_MS = 15000;
const NAMES_CHECK_MS = 1000;
// The agents a name pass looks at (local Claude and Antigravity) and what each one is now: a change means look again.
const namesKeyOf = (list) => `${claudeKey(list)};${list.filter(isLocalAgy).map((a) => `${a.address}=${sigOf(a)}`).join(",")}`;

// Both runs, finished: a place isn't done while one of its runs still holds a slot.
async function both(a, b) {
  const done = await Promise.allSettled([a, b]);
  const failed = done.find((d) => d.status === "rejected");
  if (failed) throw failed.reason;
  return done.map((d) => d.value);
}

// What a stored color name looks like on an avatar (the same in every mod
// that draws space avatars): one strong color per hue, light and dark alike.
const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };

// A space speaks up only when something in it needs you.
export function glyph(status) {
  return status === "blocked" || status === "done" ? "●" : "·";
}

export function tone(t, status) {
  return t[status] ?? t.unknown;
}

export default class Spaces extends View {
  init(_props, cx) {
    this.git = {}; // where() -> { name, branch, ahead, behind, repo, linked }, null: not a repo
    this.checked = {}; // where() -> when it was last looked at
    this.unsure = new Set(); // where()s git couldn't answer for (a machine away)
    this.lastGit = {}; // space -> its last real git answer: stands in while its place (after a cd) has none yet
    this.pending = new Set(); // where()s to look at next
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // space -> its where() at the last look
    this.watching = new Map(); // local repos' pending folder watches
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    this.pressed = null;
    this.over = null;
    this.scroll = ScrollHandle.new(); // the list's position: the active space is brought into view through it
    this.activeAt = -1; // the active space's place among the list's children (headers and rows), -1 when not drawn
    this.agentsAbove = 0; // agent rows drawn above the active space: its place among spaces is activeAt minus these
    this.machines = [];
    try {
      this.reconnecting = JSON.parse(localStorage.getItem("machines.reconnecting") ?? "{}");
      if (!this.reconnecting || typeof this.reconnecting !== "object" || Array.isArray(this.reconnecting)) this.reconnecting = {};
      for (const state of Object.values(this.reconnecting)) state.busy = false;
    } catch { this.reconnecting = {}; }
    try { this.folded = new Set(JSON.parse(localStorage.getItem("machines.folded") ?? "[]")); } catch { this.folded = new Set(); }
    // herdr-dock: spaces whose children (agents, worktrees) are folded away; this.folded is machines'.
    try { this.foldedSpaces = new Set(JSON.parse(localStorage.getItem("spaces.folded") ?? "[]")); } catch { this.foldedSpaces = new Set(); }
    this.refreshMachines(cx);
    cx.timer.every(15000, cx => this.refreshMachines(cx));
    // Refresh only when the refs could have changed (see `due`).
    cx.timer.every(250, (cx) => this.checkNew(cx));
    // herdr-dock: each agent's peer name, only while agent rows are drawn (render sets drawsAgents).
    this.names = new Map(); // address -> { sig, pid, createdMs, name }
    this.namesKey = null; // namesKeyOf() at the last pass; null while agent rows aren't drawn
    this.notesWatch = null; // the watch on agy's notes folder (a title changed: look again at once), while agent rows are drawn
    this.notesRetryMs = 0;
    this.drawsAgents = false;
    this.hoveredAgent = null;
    this.copiedAgent = null;
    if (checking()) return;
    cx.timer.every(NAMES_MS, (cx) => this.refreshNames(cx));
    cx.timer.every(NAMES_CHECK_MS, (cx) => { if (this.drawsAgents && namesKeyOf(agents()) !== this.namesKey) this.refreshNames(cx); });
  }

  // One pass at a time; a request meanwhile runs once more after it. A pass replaces the names, so
  // a session that ended or was restarted in its terminal never keeps its old name.
  refreshNames(cx) {
    if (!this.drawsAgents || checking()) return;
    this.watchNotes(cx);
    this.namesKey = namesKeyOf(agents());
    if (this.fetchingNames) { this.namesAgain = true; return; }
    this.fetchingNames = true;
    cx.spawn(async (cx) => {
      const root = slashPath(home());
      const io = {
        get: async (address) => {
          const r = await hc(["get", address, "--json"]);
          return r.code === 0 ? JSON.parse(r.stdout) : null;
        },
        readRecord: (pid) => readTextFile(`${root}/.claude/sessions/${pid}.json`),
        // Each agy process's note (its conversation title, start time), from herdr-agy-statusline.mjs.
        readTerminal: (pid) => readTextFile(`${root}/${AGY_TERMINALS_REL}/${pid}.json`),
        // That pid's start time as the writer noted it (`ps -o lstart=`, C locale); null with no ps (Windows).
        started: async (pid) => {
          try {
            const r = await exec("env", ["LC_ALL=C", "ps", "-o", "lstart=", "-p", String(pid)], { timeout: 2000 });
            return r.code === 0 ? r.stdout.trim() || null : null;
          } catch { return null; }
        },
      };
      try {
        do {
          this.namesAgain = false;
          const list = agents();
          const next = new Map([...(await readPeerNames(list, io, Date.now())), ...(await readAgyNames(list, io, Date.now()))]);
          const same = next.size === this.names.size && [...next].every(([k, v]) => this.names.get(k)?.name === v.name && this.names.get(k)?.sig === v.sig);
          this.names = next;
          if (!same) cx.notify();
        } while (this.namesAgain);
      } finally {
        this.fetchingNames = false;
      }
    });
  }

  // Watches agy's notes folder while agent rows are drawn, so a new or changed title shows at once, not on the next
  // 15-second pass. A folder that isn't there yet (agy hasn't run) is tried again after NAMES_MS; render stops it.
  watchNotes(cx) {
    if (this.notesWatch || Date.now() < this.notesRetryMs) return;
    const w = watchFolder(`${slashPath(home())}/${AGY_TERMINALS_REL}`);
    this.notesWatch = w;
    cx.spawn(async (cx) => {
      let changed = [];
      try { changed = await w; } catch { this.notesRetryMs = Date.now() + NAMES_MS; }
      if (this.notesWatch !== w) return; // stopped meanwhile
      this.notesWatch = null;
      if (changed?.length) this.refreshNames(cx); // starts the next watch too
    });
  }

  stopNotes() {
    const w = this.notesWatch;
    this.notesWatch = null;
    try { w?.cancel?.(); } catch {}
  }

  // The agent's name (a Claude peer name, an agy conversation title), only while the entry is still the same local agent
  // it was read for.
  nameFor(a) {
    const e = this.names.get(a.address);
    return e && (isLocalClaude(a) || isLocalAgy(a)) && e.sig === sigOf(a) ? e.name : null;
  }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const due = this.due(now, sp, panes());
    if (due.size) this.refreshGit(due, cx);
    if (sp.some((s) => !this.shown.has(s.id)) || this.orderingDue(now)) cx.notify();
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps) {
    // Moved there: what it knew of that place may be old.
    const at = {};
    for (const s of sp) at[s.id] = where(s, ps);
    const keys = new Set(Object.values(at).filter((k) => JSON.parse(k)[1]));
    for (const k of Object.keys(this.git)) if (!keys.has(k)) {
      delete this.git[k];
      delete this.checked[k];
      this.unsure.delete(k);
    }
    const repos = new Set(Object.values(this.git).filter(Boolean).map((g) => g.repo));
    for (const [repo, pending] of this.watching) if (!repos.has(JSON.stringify([null, repo]))) {
      this.watching.delete(repo);
      pending.cancel();
    }
    const due = new Set([...keys].filter((k) => !(k in this.git)));
    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    this.at = at;
    const spaceOf = {};
    for (const s of sp) for (const t of s.tabs ?? []) spaceOf[t.id] = s;
    const busy = {};
    for (const p of ps) {
      if (!p.terminal || !spaceOf[p.tab]) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[spaceOf[p.tab].id], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    for (const m of machines()) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) for (const k of keys) if (JSON.parse(k)[0] === m.name) due.add(k);
      this.ready[m.name] = ready;
    }
    if (window().active) {
      for (const k of keys) {
        const asks = this.git[k] || this.unsure.has(k);
        if (asks && !this.folded.has(JSON.parse(k)[0]) && now - (this.checked[k] ?? 0) > FALLBACK) due.add(k);
      }
    }
    return due;
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    cx.spawn(async cx => {
      try { const r = await hc(["machine", "ls", "--json"]); if (r.code === 0) this.machines = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary); } catch {}
      cx.notify();
    });
  }

  rebuilt(machine) {
    return machine?.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? "");
  }

  reconnect(machine, cx) {
    const name = machine.name;
    if (this.reconnecting[name]?.busy) return;
    const state = this.reconnecting[name] ??= { machine, removed: false };
    state.busy = true;
    state.error = null;
    localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
    cx.notify();
    cx.spawn(async cx => {
      try {
        const ask = async args => {
          const r = await hc([...args, "--json"]);
          if (r.code !== 0) {
            let error;
            try { error = JSON.parse(r.stdout || r.stderr).error?.message; } catch {}
            throw new Error(error || r.stderr || r.stdout || "Couldn't connect.");
          }
        };
        if (!state.removed) {
          await ask(["machine", "rm", name]);
          state.removed = true;
          localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
        }
        const args = ["machine", "add"];
        if (machine.via) args.push("--via", machine.target);
        else args.push(machine.target);
        args.push("--name", name);
        if (machine.session) args.push("--session", machine.session);
        if (machine.temporary) args.push("--temp");
        await ask(args);
        this.folded.delete(name);
        localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
        delete this.reconnecting[name];
      } catch (e) {
        state.error = String(e.message ?? e);
        state.busy = false;
      }
      localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
      this.refreshMachines(cx);
      cx.notify();
    });
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(AT_ONCE, keys.length) }, async () => {
          while (next < keys.length) await this.check(keys[next++], cx);
        }));
      }
      this.refreshing = false;
      cx.notify();
    });
  }

  // One place's git: branch, ahead/behind, its repo.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      // Ref-only reads avoid scanning the worktree or waking its index watch.
      // Two reads: a folder name may itself contain a newline.
      const [r, common] = await both(
        exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], { cwd, on }),
        exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on }),
      );
      if (r.code !== 0 || common.code !== 0) {
        // Only git's own "no" is remembered as no repo; anything else is asked again.
        if (!/not a git repository/i.test(r.code !== 0 ? r.stderr : common.stderr)) {
          this.unsure.add(key);
          this.git[key] ??= null;
        } else this.git[key] = null;
        return;
      }
      // The repo's own .git folder names it; a worktree's top differs from it.
      const top = r.stdout.replace(/\n$/, ""), repo = common.stdout.replace(/\n$/, "");
      const [branch, counts] = await both(
        exec("git", ["symbolic-ref", "-q", "HEAD"], { cwd, on }),
        exec("git", ["rev-list", "--left-right", "--count", "HEAD...@{upstream}"], { cwd, on }),
      );
      const name = repo.endsWith("/.git") ? base(repo.slice(0, -5)) : base(repo).replace(/\.git$/, "");
      const [ahead, behind] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [0, 0];
      const info = { name, branch: branch.code === 0 ? branch.stdout.trim().replace(/^refs\/heads\//, "") : "(detached)", ahead, behind, repo: JSON.stringify([on, repo]), linked: repo !== `${top}/.git` };
      this.git[key] = info;
      if (!on) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    const pending = watchFolder(repo);
    this.watching.set(repo, pending);
    cx.spawn(async (cx) => {
      let current = pending;
      try {
        for (;;) {
          await current;
          if (this.watching.get(repo) !== current) return;
          const mine = JSON.stringify([null, repo]);
          const keys = Object.keys(this.git).filter((k) => this.git[k]?.repo === mine);
          if (!keys.length) break;
          this.refreshGit(keys, cx);
          current = watchFolder(repo);
          this.watching.set(repo, current);
        }
      } catch {}
      if (this.watching.get(repo) === current) this.watching.delete(repo);
    });
  }

  // A space being dragged is over `w` (its row, or one of its agent rows: they belong to its block).
  dragOver(w, cx) {
    const source = spaces().find(s => s.id === this.pressed);
    const over = source && (source.machine ?? null) === (w.machine ?? null) ? w.id : null;
    if (this.pressed !== null && this.over !== over) {
      this.over = over;
      cx.notify();
    }
  }

  // Let go over `w`'s block: a drag lands there; a press on `w` itself selects it, unless its row is
  // a folded parent standing for the active worktree inside it: then you stay where you are.
  dragEnd(w, cx, holdsActive = false) {
    const from = this.pressed;
    const over = this.over;
    this.pressed = null;
    this.over = null;
    if (from !== null && over === w.id && from !== w.id) {
      const index = spaces().findIndex(s => s.id === w.id);
      if (index !== -1) run("space.move", { id: from, index: index + 1 });
    } else if (from === w.id) {
      showTerminal();
      if (!holdsActive) run("space.select", { id: w.id });
    }
    cx.notify();
  }

  // Fold or unfold a space's children; ids of spaces that are gone are dropped as folds change. A
  // remote space ("<machine>/<id>") counts as gone only while its machine is ready: an offline or
  // connecting machine lists none of its spaces, and its folds wait for it.
  toggleFold(id, cx) {
    this.foldedSpaces.has(id) ? this.foldedSpaces.delete(id) : this.foldedSpaces.add(id);
    const ids = new Set(spaces().map((s) => s.id));
    const ready = new Set(machines().filter((m) => m.name && m.layout === "ready").map((m) => m.name));
    const judged = (k) => !k.includes("/") || ready.has(k.slice(0, k.indexOf("/")));
    for (const k of this.foldedSpaces) if (!ids.has(k) && judged(k)) this.foldedSpaces.delete(k);
    localStorage.setItem("spaces.folded", JSON.stringify([...this.foldedSpaces]));
    this.foldMoved = true; // the next render keeps the list where it is (see render)
    cx.notify();
  }

  menu(w) {
    // A popup is as tall as its items; height is only the most.
    openOverlay({ mod: "menu", kind: "popup", width: 200, height: 260, props: { tab: "space", target: { id: w.id } } });
  }

  orderingDue(now) {
    return this.ordering && now - this.ordering.at >= 1000
      && this.ordering.machines.every(name => machines().some(m => m.name === name && m.layout === "ready"));
  }

  // Spaces in order, each worktree space moved under its main checkout's.
  ordered() {
    const sp = spaces(), ps = panes();
    const ready = (w) => this.shown.has(w.id) || where(w, ps) in this.git || Date.now() - (this.born[w.id] ??= Date.now()) > 1500;
    for (const w of sp) if (!this.shown.has(w.id) && ready(w)) this.shown.add(w.id);
    // herdr-dock: a space whose place has no real answer yet (a cd, a lookup git couldn't make) keeps its last
    // one, so a worktree doesn't un-nest from under its checkout (and a folded parent) for a moment.
    const gitOf = (w) => {
      const k = where(w, ps);
      // No folder: nothing is ever looked up there, so no git rather than an old answer.
      if (!JSON.parse(k)[1]) { delete this.lastGit[w.id]; return this.git[k] ?? null; }
      if (k in this.git && !this.unsure.has(k)) return (this.lastGit[w.id] = this.git[k]);
      // Unsure (git couldn't be asked): this place's own old answer first, else the space's last one.
      return this.git[k] ?? this.lastGit[w.id] ?? null;
    };
    const live = new Set(sp.map((w) => w.id));
    for (const id of Object.keys(this.lastGit)) if (!live.has(id)) delete this.lastGit[id];
    const list = sp.map((w, i) => ({ w, i, g: gitOf(w) }));
    const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
    const nested = (r) => r.g?.linked && mains.has(r.g.repo);
    const out = [];
    const placed = new Set(); // repos whose worktrees are listed (under the first of its spaces)
    for (const r of list) {
      if (nested(r)) continue;
      out.push({ ...r, tree: null });
      if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
      placed.add(r.g.repo);
      const kids = list.filter((k) => nested(k) && k.g.repo === r.g.repo);
      kids.forEach((k, n) => out.push({ ...k, tree: n === kids.length - 1 ? "└─" : "├─" }));
    }
    // Simulate the batch so later indexes include earlier moves. An attempted
    // write can lose a sync conflict: allow the echo to settle before retrying.
    const order = sp.map(w => w.id);
    const target = out.map(r => r.w.id);
    const key = JSON.stringify([order, target, machines()]);
    if (order.every((id, i) => id === target[i])) {
      this.ordering = null;
    } else if (this.ordering?.key !== key || this.orderingDue(Date.now())) {
      const moved = new Set();
      this.ordering = { key, at: Date.now(), machines: [] };
      for (let i = 0; i < out.length; i++) {
        const from = order.indexOf(out[i].w.id);
        if (from === i) continue;
        run("space.move", { id: out[i].w.id, index: i + 1 });
        moved.add(out[i].w.machine ?? null);
        order.splice(i, 0, order.splice(from, 1)[0]);
      }
      this.ordering.machines = [...moved];
    }
    return out.filter(r => this.shown.has(r.w.id));
  }

  // The rows, under a header per machine once one isn't this computer.
  grouped(t, collapsed) {
    // herdr-dock: each space's agents under it (not in the narrow rail).
    const rows = collapsed ? this.ordered() : foldRows(withAgents(this.ordered(), agents()), this.foldedSpaces);
    // Names other sessions message by: Claude peer names only (an agy title is just a label).
    const dupes = sharedNames(rows.filter((r) => r.agent && isLocalClaude(r.agent)).map((r) => this.nameFor(r.agent)));
    const draw = (r) => (r.agent ? this.agentRow(r, t, dupes) : collapsed ? this.compact(r, t) : this.row(r, t));
    // Where the active space's row lands among the children this returns: the list scrolls by its direct
    // children, and machine headers, login notes and loading rows count too.
    this.activeAt = -1;
    this.agentsAbove = 0;
    let before = 0;
    let agentsBefore = 0; // agent rows in the groups drawn so far
    const agentRows = (list) => list.filter((r) => r.agent).length;
    const remote = [...new Set([...rows.map(r => r.w.machine).filter(Boolean), ...this.machines.map(m => m.name), ...Object.keys(this.reconnecting)])].sort();
    const loading = m => {
      const layout = machines().find(k => k.name === m)?.layout;
      return layout === "loading" || (!layout && this.machines.some(k => k.name === m && k.state === "connected"))
        || spaces().some(s => (s.machine ?? null) === m && !this.shown.has(s.id));
    };
    const loadingRow = m => h_flex().id(`machine-loading-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).items_center().when(collapsed, el => el.justify_center()).text_size(12).text_color(t.dim).child(collapsed ? "…" : "Loading…");
    if (!remote.length) {
      if (loading(null) && !rows.length) return [loadingRow(null)];
      this.activeAt = rows.findIndex(r => r.w.active || r.holdsActive);
      this.agentsAbove = agentRows(rows.slice(0, Math.max(this.activeAt, 0)));
      return rows.map(draw);
    }
    const machineNames = [null, ...remote];
    return machineNames.flatMap((m) => {
      const mine = rows.filter((r) => (r.w.machine ?? null) === m);
      const repair = this.reconnecting[m];
      const machine = this.machines.find(k => k.name === m) ?? repair?.machine;
      const connected = !m || machine?.state === "connected";
      const rebuilt = this.rebuilt(machine) || !!repair;
      const login = machine?.state === "needs_login" ? `hc machine login ${m}` : null;
      const folded = this.folded.has(m);
      const icon = svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(13).flex_none();
      const badge = div().absolute().right(-3).bottom(-2).size(6).rounded(3).border_1().border_color(t.chrome).bg(connected ? t.ansi2 : t.dim);
      const head = h_flex().id(`machine-${m ?? "local"}`).h(26).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().text_size(11).text_color(t.dim)
        .when(collapsed, el => el.mt(4).w(RAIL_CELL).justify_center().rounded(6).tooltip(login ? `${m} needs a login: run ${login}. Click for Copy.` : m ? `${m} · ${connected ? "connected" : (machine?.state ?? "asleep").replace(/_/g, " ")}` : "This computer"))
        .cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => {
          if (collapsed && login) { run("app.settings", { section: "machines" }); return; }
          folded ? this.folded.delete(m) : this.folded.add(m);
          localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
          cx.notify();
        })
        .when(machine?.keeps_running_after_logout === false, el => el.child(div().id(`machine-logout-${m}`)
          .flex_none().text_color(t.blocked).tooltip("Agents stop when you disconnect. Click for the fix.")
          .on_click((_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "machine-add", kind: "dialog", width: 560 }); }).child("⚠")))
        .when(!collapsed, el => el.child(icon))
        .when(collapsed, el => el.child(div().relative().flex_none().child(icon).when(Boolean(m), el => el.child(badge))))
        .when(!collapsed, el => el.child(div().flex_1().truncate().child(m ?? "This computer"))
          .when(!connected && !rebuilt && !login, el => el.child(div().flex_none().child((machine?.state ?? "asleep").replace(/_/g, " "))))
          .when(rebuilt, el => el.child(h_flex().flex_none().gap(3).items_center()
            .child(div().max_w(140).truncate().child(repair?.error || "rebuilt ·"))
            .child(div().id(`machine-connect-${m}`).text_color(repair?.error ? t.blocked : t.muted)
              .hover(s => s.text_color(t.foreground))
              .tooltip(repair?.error || "This machine was rebuilt or replaced. Click to connect to the new one.")
              .on_click((_e, cx) => { cx.stop_propagation(); this.reconnect(machine, cx); })
              .child(repair?.busy ? "Connecting…" : "Connect"))))
          .when(connected, el => el.child(div().id(`machine-add-${m ?? "local"}`).flex_none().px(4).rounded(4).hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); run("space.new", { machine: m ?? "" }); }).child("+")))
          .child(div().size(6).rounded(3).flex_none().bg(connected ? t.ansi2 : t.dim))
          .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none()));
      const empty = h_flex().id(`machine-new-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().rounded(7)
        .text_size(12).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => run("space.new", { machine: m ?? "" }))
        .when(collapsed, el => el.w(RAIL_CELL).rounded(6).justify_center().tooltip(`New space on ${m ?? "this computer"}`)
          .child(h_flex().size(18).rounded(5).border_1().border_color(t.dim).items_center().justify_center()
            .child(svg("mods/workspace-chrome/plus.svg").size(10))))
        .when(!collapsed, el => el.child(svg("mods/workspace-chrome/plus.svg").size(12)).child("New space there"));
      if (!collapsed && rebuilt) { before += 1; return [head]; }
      const cell = collapsed ? railCell : (el) => el;
      const guidance = !collapsed && login ? [v_flex().px(8).pb(6).gap(3).flex_none()
        .child(div().text_size(11).text_color(t.blocked).child("needs a login: run"))
        .child(h_flex().gap(5).items_center()
          .child(div().flex_1().min_w(0).truncate().tooltip(login).text_size(11).text_color(t.muted).child(login))
          .child(div().id(`machine-login-copy-${m}`).flex_none().px(5).py(2).rounded(4)
            .text_size(11).text_color(t.foreground).bg(t.raised).cursor_pointer().hover(s => s.bg(t.hover))
            .on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(login); this.copiedLogin = login; cx.notify(); })
            .child(this.copiedLogin === login ? "Copied" : "Copy")))] : [];
      const items = [cell(head), ...guidance, ...(folded ? [] : mine.length ? mine.map(draw) : [loading(m) ? loadingRow(m) : cell(empty)])];
      const first = folded ? -1 : mine.findIndex(r => r.w.active || r.holdsActive);
      if (first >= 0) {
        this.activeAt = before + 1 + guidance.length + first;
        this.agentsAbove = agentsBefore + agentRows(mine.slice(0, first));
      }
      before += items.length;
      if (!folded) agentsBefore += agentRows(mine);
      return items;
    });
  }

  // Only what's unusual, after the name: "herdr \u00b7 spike \u21912 \u21931". The repo or
  // branch goes when the name already says it (a worktree is named after its branch),
  // and master/main go: nearly every space is on one. When the row is full, it
  // and the name both start from their text's width and give way in proportion.
  gitTail(g, tree, name, t) {
    const raw = g.branch ?? "detached";
    const same = (a) => a.toLowerCase() === name.toLowerCase();
    const branch = same(raw) || raw === "master" || raw === "main" ? "" : raw;
    const repo = tree || same(g.name) ? "" : g.name;
    const where = [repo, branch].filter(Boolean).join(" \u00b7 ");
    return h_flex()
      .flex_auto()
      .min_w(where ? SIDE_MIN : 0)
      .gap(5)
      .justify_end()
      .items_center()
      .text_size(11.5)
      .text_color(t.dim)
      .when(Boolean(where), (el) => el.child(div().min_w(0).truncate().child(where)))
      .when(g.ahead > 0, (el) => el.child(div().flex_none().text_color(t.ansi2).child(`\u2191${g.ahead}`)))
      .when(g.behind > 0, (el) => el.child(div().flex_none().text_color(t.ansi1).child(`\u2193${g.behind}`)));
  }

  row({ w, i, g, tree, children = 0, folded = false, hidden = 0, top = null, holdsActive = false }, t) {
    // A folded parent stands for the active worktree hidden inside it.
    const on = w.active || holdsActive;
    const fromIndex = this.pressed === null ? -1 : spaces().findIndex(s => s.id === this.pressed);
    const colors = shared("space.colors") ?? {};
    const color = colors[w.id] ?? "ansi6";
    const fill = color.startsWith("#") ? color : (MARK[color] ?? t[color]);
    return v_flex()
      .relative()
      .id(`space-${w.id}`)
      .px(8)
      .h(rowHeight({ tree }))
      .flex_none()
      .justify_center()
      .rounded(8)
      .when(on, (el) => el.bg(t.selected))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .when(this.pressed === w.id && this.over !== w.id, (el) => el.opacity(0.5))
      .when(this.pressed !== null && this.over === w.id && this.pressed !== w.id, (el) => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(fromIndex < i, line => line.bottom(0))
          .when(fromIndex > i, line => line.top(0)),
      ))
      .on_mouse_down("left", () => {
        this.pressed = w.id;
        this.over = w.id;
      })
      .on_mouse_move((_e, cx) => this.dragOver(w, cx))
      .on_mouse_up("left", (_e, cx) => this.dragEnd(w, cx, holdsActive))
      .on_mouse_down("right", () => this.menu(w))
      .child(
        h_flex()
          .gap(9)
          .items_center()
          .when(Boolean(tree), el => el.pl(22).child(svg("mods/workspace-chrome/branch.svg").size(13).flex_none().text_color(t.dim)))
          .when(!tree, el => el.child(h_flex().size(18).flex_none().rounded(5).bg(fill).items_center().justify_center().text_size(10.5).font_bold().text_color("#ffffff").child([...w.name][0]?.toUpperCase() ?? "?")))
          .child(div().flex_initial().min_w(SIDE_MIN).truncate().text_color(t.foreground).child(w.name))
          .child(g ? this.gitTail(g, tree, w.name, t) : div().flex_1())
          // herdr-dock: folded, how many rows it hides and the most urgent hidden state; the chevron folds.
          .when(folded && hidden > 0, el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(String(hidden))))
          .when(folded && Boolean(top) && top !== "idle", el => el.child(agentStatus(t, { status: top }, true)))
          .when(children > 0, el => el.child(div().id(`space-fold-${w.id}`).flex_none().p(2).rounded(4).text_color(t.dim)
            .cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
            .tooltip(folded ? "Show this space's agents and worktrees" : "Fold this space's agents and worktrees")
            // Its own press: never the row's select or drag (and a leftover drag press is dropped).
            .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); this.pressed = null; this.over = null; this.toggleFold(w.id, cx); })
            .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11)))),
      );
  }

  // herdr-dock: an agent under its space: its icon, its name (a proven Claude peer name or agy title), a Copy pill on
  // hover (copyTarget: the peer name, else the address), and its state. A click goes to the agent.
  agentRow({ w, agent: a, depth }, t, dupes) {
    const name = this.nameFor(a);
    const peerName = isLocalClaude(a) ? name : null;
    const target = copyTarget(a, peerName);
    const hovered = this.hoveredAgent === a.address;
    const copied = this.copiedAgent === a.address;
    const idle = a.status === "idle" && !a.focused;
    return h_flex()
      .id(`space-agent-${a.address}`)
      .h(26)
      .px(8)
      .flex_none()
      .rounded(8)
      .items_center()
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_hover((on, cx) => {
        if (on) this.hoveredAgent = a.address;
        else if (this.hoveredAgent === a.address) {
          this.hoveredAgent = null;
          if (this.copiedAgent === a.address) this.copiedAgent = null;
        }
        cx.notify();
      })
      // A press here is never a space drag: drop a press left over from one let go outside the list.
      .on_mouse_down("left", () => { this.pressed = null; this.over = null; })
      // Dragging a space over its agents is dragging over the space.
      .on_mouse_move((_e, cx) => this.dragOver(w, cx))
      .on_mouse_up("left", (_e, cx) => this.dragEnd(w, cx))
      .on_click(() => { showTerminal(); run("pane.focus", { pane: a.pane }); })
      .child(h_flex().flex_1().min_w(0).gap(9).items_center().pl(depth === 1 ? 22 : 44)
        .child(agentIcon(a.program, 13, t.muted) ?? div().size(13).flex_none())
        .child(div().min_w(0).truncate().text_color(idle ? t.muted : t.foreground).child(rowLabel(a, name)))
        .when(Boolean(peerName) && dupes.has(peerName), (el) => el.child(div().id(`space-agent-same-${a.address}`).flex_none().text_size(11).text_color(t.dim)
          .tooltip("Another session has this name too: a message by name may reach either").child("same name"))))
      .when(Boolean(target) && hovered, (el) => el.child(div().id(`space-agent-copy-${a.address}`).flex_none().ml(5).px(5).py(2).rounded(4)
        .text_size(11).text_color(t.foreground).bg(t.raised).cursor_pointer().hover((s) => s.bg(t.hover))
        .tooltip(target?.tip ?? "")
        .on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(target.text); this.copiedAgent = a.address; cx.notify(); })
        .child(copied ? "Copied" : "Copy")))
      .child(h_flex().w(16).ml(5).flex_none().items_center().justify_center().child(agentStatus(t, a, true)));
  }

  compact({ w, i }, t) {
    return railCell(h_flex()
      .id(`space-${w.id}`)
      .relative()
      .w(RAIL_CELL)
      .h(26)
      .rounded(6)
      .justify_center()
      .items_center()
      .when(w.active, (el) => el.bg(t.selected))
      .when(!w.active, (el) => el.hover((s) => s.bg(t.hover)))
      .on_click(() => { showTerminal(); run("space.select", { id: w.id }); })
      .child(div().text_color(w.active ? t.foreground : t.muted).child(String(i + 1)))
      .child(div().absolute().right(5).text_color(tone(t, w.status)).child(glyph(w.status))));
  }

  // The header row (title and +). `onTitle`: what clicking the title does (collapsed: take focus). `exit`: this is the
  // focused feature, so the title brings the other sections back.
  header(t, collapsed, onTitle, exit = false) {
    return h_flex().h(31).pl(16).pr(10).items_center().justify_between().text_size(11.5).text_color(t.dim)
      .when(collapsed, el => el.pl(0).pr(0).justify_center())
      .when(!collapsed && !onTitle, el => el.child(exit ? exitTitle(div().flex_1(), t, "dock-spaces-title").child("Spaces") : "Spaces"))
      .when(!collapsed && Boolean(onTitle), el => el.child(div().id("dock-spaces-title").flex_1().cursor_pointer()
        .hover(s => s.text_color(t.foreground)).tooltip("Show Spaces").on_click(() => onTitle()).child("Spaces")))
      .child(div().id("space-new").size(26).flex_none().flex().items_center().justify_center().rounded(6).hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => run("space.new")).child(svg("mods/workspace-chrome/plus.svg").size(14)));
  }

  render() {
    const t = theme();
    const collapsed = narrow();
    const palette = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
    const sp = spaces();
    const ids = new Set(sp.map(p => p.id));
    const kept = Object.fromEntries(Object.entries(shared("space.colors") ?? {}).filter(([id]) => ids.has(id)));
    let changed = Object.keys(kept).length !== Object.keys(shared("space.colors") ?? {}).length;
    for (const p of sp) {
      if (kept[p.id] || p.name === "~") continue;
      const uses = c => Object.values(kept).filter(v => v === c).length;
      kept[p.id] = palette.reduce((best, c) => uses(c) < uses(best) ? c : best);
      changed = true;
    }
    if (changed) setShared("space.colors", kept);
    // herdr-dock: icon rail or header only. The colors above and the space order (ordered())
    // are still kept up to date, as the shipped mod does on every render.
    const myId = props()?.dockFeature ?? "dock-spaces";
    const face = featureMode(shared("dock.left.mode"), shared("dock.left.focus"), myId, props()?.dockRegion);
    if (face !== "full") {
      this.drawsAgents = false;
      this.namesKey = null;
      this.stopNotes();
      if (this.names.size) this.names = new Map();
      this.ordered();
      if (face === "icon") return iconRail(t, "mods/dock-spaces/icon.svg", "Spaces", () => requestFocus(myId));
      return v_flex().size_full().min_h(0).bg(t.chrome).text_size(13).child(this.header(t, false, () => requestFocus(myId)));
    }
    // herdr-dock: names are looked up only while agent rows are drawn; coming back looks again within a second.
    this.drawsAgents = !collapsed;
    if (!this.drawsAgents) {
      this.namesKey = null;
      this.stopNotes();
      if (this.names.size) this.names = new Map();
    }
    const list = this.grouped(t, collapsed);
    // Bring the active space into view when it, or its place in the list, changes; a row already in view stays put.
    const active = sp.find(p => p.active)?.id;
    // herdr-dock: its place counted without agent rows, so an agent starting or exiting above it doesn't scroll the list.
    const place = this.activeAt < 0 ? -1 : this.activeAt - this.agentsAbove;
    // A fold just clicked moves rows under the pointer: take the new place as seen, without scrolling
    // (a change of active space still scrolls).
    if (this.foldMoved && active === this.revealed) {
      this.revealedAt = place;
      this.revealedNarrow = collapsed;
    }
    this.foldMoved = false;
    // Coming back from the narrow rail (or going to it) is a new list too: a width-only change no size check sees.
    if (active !== this.revealed || place !== this.revealedAt || collapsed !== this.revealedNarrow) {
      this.revealed = active;
      this.revealedAt = place;
      this.revealedNarrow = collapsed;
      if (this.activeAt >= 0) this.scroll.scroll_to_item(this.activeAt);
    }
    return v_flex().size_full().min_h(0).bg(t.chrome).text_size(13)
      .child(this.header(t, collapsed, null, focusedNow(myId, props()?.dockRegion)))
      .child(v_flex().id("spaces-list").flex_1().min_h(0).px(collapsed ? 0 : 8).pb(14).overflow_y_scrollbar().mode("always").track_scroll(this.scroll)
        // A block above (another mod's) growing, or the window resizing, shrinks this list and can push the active space out.
        // herdr-dock: only a real resize: this also runs after redraws at the same size (hovering an agent row
        // redraws), and scrolling then would pull the list back to the active space under the pointer.
        .on_size_change((size, cx) => {
          const height = size?.height ?? 0;
          if (Math.abs(height - (this.listHeight ?? -Infinity)) <= 2) return;
          this.listHeight = height;
          if (this.activeAt >= 0) { this.scroll.scroll_to_item(this.activeAt); cx.notify(); }
        })
        .on_mouse_up("left", (_e, cx) => { this.pressed = null; cx.notify(); })
        .children(list));
  }
}
