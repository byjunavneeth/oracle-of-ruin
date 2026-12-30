// Walls, line of sight and exploration on the battle map: the DM's Walls section, its drawing tools,
// and the darkness players see. What can be seen is worked out by the server (server/sight.js);
// players are sent only the result, never the walls.
//
// wallTools is mixed into CombatBoard (combat.js), so `this` is the board throughout.
import { headFont } from './fonts.js';
import { icon, iconBody } from './icons.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const newId = (prefix) => `${prefix}${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
const DARK = '#000';
// The DM's shadows are a tint, so they also show on dark maps. How strong is remembered on this device.
const SHADE = '#241c52';
const SHADE_KEY = 'oracle.shade';
const SHADE_DEFAULT = 35;
const DOOR = '#ffd640';
// Steps per grid square that walls snap to (0: none), remembered on this device.
const SNAPS = [[1, '1', 'Grid lines only'], [2, '1/2', 'Half squares'], [4, '1/4', 'Quarter squares'], [8, '1/8', 'Eighths of a square'], [0, 'Off', 'Anywhere']];
const SNAP_KEY = 'oracle.wallSnap';
const SNAP_DEFAULT = 8;

const TOOLS = {
  wall: { label: 'Wall', icon: 'shLine', hint: 'Drag a wall, or tap corner after corner. Tap the last corner again to stop.' },
  room: { label: 'Room', icon: 'shRect', hint: 'Drag a box: four walls.' },
  door: { label: 'Door', icon: 'door', hint: 'Tap a wall, or drag along it. Drag the round ends of a door to resize it, its middle to move it.' },
  gap: { label: 'Gap', icon: 'wallGap', hint: 'Tap a wall, or drag along it. Drag the round ends of a gap to resize it, its button to move it.' },
  erase: { label: 'Erase', icon: 'eraser', hint: 'Tap or drag over walls, doors, gaps and shown areas. Erasing a door or gap closes the wall.' },
  show: { label: 'Show area', icon: 'eye', hint: 'Drag a box. Players see it through every wall.' },
  forget: { label: 'Darken area', icon: 'eyeOff', hint: 'Drag a box. Players forget they explored it.' }
};
const BOXES = ['room', 'show', 'forget'];

// Where a point falls on a wall: the nearest place on it, how far along (0..1) and how far away.
function onWall(p, { a, b }) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  const at = [a[0] + dx * t, a[1] + dy * t];
  return { at, t, d: dist(p, at) };
}

// Puts a gap or a door (hole: { id, door?, open? }) into every wall running along the stretch p-q,
// in place of any it overlaps. Returns the walls and how many were cut.
function carve(walls, p, q, near, hole) {
  const out = [];
  let cuts = 0;
  for (const w of walls) {
    const l = dist(w.a, w.b);
    const u = [(w.b[0] - w.a[0]) / l, (w.b[1] - w.a[1]) / l];
    const along = (x) => (x[0] - w.a[0]) * u[0] + (x[1] - w.a[1]) * u[1];
    const off = (x) => Math.abs((x[0] - w.a[0]) * u[1] - (x[1] - w.a[1]) * u[0]);
    const lo = Math.max(0, Math.min(along(p), along(q)));
    const hi = Math.min(l, Math.max(along(p), along(q)));
    // Walls that only cross the stretch, or run beside it, stay whole.
    if (hi - lo < Math.min(near, l * 0.5, dist(p, q) * 0.5) || off(p) > near || off(q) > near) { out.push(w); continue; }
    cuts += 1;
    if (w.solo) { if (hole.door) out.push({ ...w, a: p, b: q, holes: [{ ...hole, t: [0, 1] }] }); continue; }
    const t = [lo / l, hi / l];
    const rest = (w.holes || []).filter((h) => h.id !== hole.id && (h.t[1] <= t[0] + 1e-3 || h.t[0] >= t[1] - 1e-3));
    out.push({ ...w, holes: [...rest, { ...hole, t }] });
  }
  return { walls: out, cuts };
}

// Takes gaps and doors out again; the wall closes.
const without = (walls, gone) => walls.filter((w) => !(w.solo && gone(w.holes[0])))
  .map((w) => (w.holes?.some(gone) ? { ...w, holes: w.holes.filter((h) => !gone(h)) } : w));

// Every gap and door, with its two ends. One lying in several walls on top of each other is one.
function openings(walls) {
  const all = new Map();
  for (const w of walls) {
    for (const h of w.holes || []) {
      const at = (t) => [w.a[0] + (w.b[0] - w.a[0]) * t, w.a[1] + (w.b[1] - w.a[1]) * t];
      const a = at(h.t[0]);
      const b = at(h.t[1]);
      const o = all.get(h.id);
      if (!o) { all.set(h.id, { id: h.id, door: Boolean(h.door), open: Boolean(h.open), solo: Boolean(w.solo), a, b }); continue; }
      let best = [o.a, o.b];
      for (const p of [o.a, o.b, a, b]) for (const q of [o.a, o.b, a, b]) if (dist(p, q) > dist(...best) + 0.5) best = [p, q];
      [o.a, o.b] = best;
    }
  }
  return [...all.values()];
}

export const wallTools = {
  get sight() { return this.state?.sight || { on: false, walls: [], reveals: [] }; },
  get wallBox() { return this.root.querySelector('.cb-walls'); },
  wallsOpen() { return this.isDM && Boolean(this.wallBox) && !this.wallBox.classList.contains('hidden'); },

  // =========================================================================
  // The Walls section
  // =========================================================================

  toggleWalls() {
    const box = this.wallBox;
    if (!box.classList.contains('hidden')) return this.closeWalls();
    this.fxBox.classList.add('hidden');
    this.root.querySelector('.cb-monsters')?.classList.add('hidden');
    this.closePop();
    box.classList.remove('hidden');
    this.paintWalls();
    this.dirty = true;
    return undefined;
  },

  // How the DM sees what players cannot: 'shade' (darker), 'players' (as they do) or 'clear'.
  wallView() { return this.viewAs || 'shade'; },

  // How strong those shadows are, in percent.
  get shadeLevel() {
    if (this.shadeNow == null) {
      let v = NaN;
      try { v = parseInt(localStorage.getItem(SHADE_KEY), 10); } catch { /* storage blocked */ }
      this.shadeNow = v >= 5 && v <= 100 ? v : SHADE_DEFAULT;
    }
    return this.shadeNow;
  },

  // In the DM's players' view: is this creature left out?
  unseen(t) {
    if (!this.isDM || this.wallView() !== 'players' || !this.sight.on || t.kind !== 'monster') return false;
    if (t.hidden) return true;
    const r = (t.size || 1) * this.grid.size * 0.36;
    const { polys = [], reveals } = this.sight;
    return ![[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]].some(([dx, dy]) => {
      const x = t.x + dx;
      const y = t.y + dy;
      return reveals.some((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) || polys.some((pts) => {
        let inIt = false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
          const [ax, ay] = pts[i];
          const [bx, by] = pts[j];
          if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inIt = !inIt;
        }
        return inIt;
      });
    });
  },

  closeWallsIfOpen() { if (this.wallTool || this.wallsOpen()) this.closeWalls(); },

  closeWalls() {
    this.wallBox?.classList.add('hidden');
    this.setWallTool(null);
  },

  paintWalls() {
    const box = this.wallBox;
    if (!box || box.classList.contains('hidden') || this.shadeDrag) return; // not under a slider being dragged
    const s = this.sight;
    const scroll = box.scrollTop;
    const tool = (k) => `<button type="button" data-wall-tool="${k}" aria-pressed="${this.wallTool === k}">${icon(TOOLS[k].icon)}<span>${TOOLS[k].label}</span></button>`;
    const holes = openings(s.walls);
    const doors = holes.filter((o) => o.door).length;
    const count = [[s.walls.filter((w) => !w.solo).length, 'wall'], [doors, 'door'], [holes.length - doors, 'gap'], [s.reveals.length, 'shown area']].filter(([n]) => n).map(([n, l]) => `${n} ${l}${n === 1 ? '' : 's'}`).join(', ');
    box.innerHTML = `
      <div class="cb-mon-head" title="Drag to move; double-click to put back"><h3>${icon('fxWall')} Walls</h3><button type="button" class="icon-btn sm ghost" data-wall="close" title="Close">${icon('close')}</button></div>
      <label class="check"><input type="checkbox" data-wall-on ${s.on ? 'checked' : ''} /> Players see only what their token can see</label>
      <h4>Draw</h4>
      <div class="cb-fx-shapes">${['wall', 'room', 'door', 'gap', 'erase'].map(tool).join('')}</div>
      ${this.grid.show ? `<div class="cb-row cb-snaprow"><span>Snap to the grid</span>
        <div class="cb-seg" role="group" aria-label="Snap walls to parts of a square">${SNAPS.map(([n, l, t]) => `<button type="button" data-wall-snap="${n}" class="${this.wallSnap === n ? 'on' : ''}" aria-pressed="${this.wallSnap === n}" title="${t}">${l}</button>`).join('')}</div></div>` : ''}
      <h4>What players see</h4>
      <div class="cb-fx-shapes two">${(s.memory ? ['show', 'forget'] : ['show']).map(tool).join('')}</div>
      <label class="check"><input type="checkbox" data-wall-memory ${s.memory ? 'checked' : ''} /> Explored places stay visible, dimmed</label>
      ${s.memory ? `<div class="cb-actions">
        <button type="button" class="btn sm" data-wall="undo" ${s.undo ? '' : 'disabled'}>${icon('undo')} Undo exploring</button>
        <button type="button" class="btn sm" data-wall="forgetAll">Darken all</button></div>` : ''}
      <label class="check"><input type="checkbox" data-wall-doors ${s.locked ? '' : 'checked'} /> Players can open the doors they see</label>
      <label class="check"><input type="checkbox" data-wall-shared ${s.shared ? 'checked' : ''} /> Players share what they see right now</label>
      <h4>On my map</h4>
      <div class="cb-seg cb-wall-view">${[['shade', 'Shadows'], ['players', 'As players'], ['clear', 'No shadows']].map(([k, l]) => `<button type="button" data-wall-view="${k}" class="${this.wallView() === k ? 'on' : ''}" aria-pressed="${this.wallView() === k}">${l}</button>`).join('')}</div>
      ${this.wallView() === 'shade' ? `<label class="cb-row cb-colorrow"><span>Shadow strength</span><input type="range" min="5" max="100" step="5" value="${this.shadeLevel}" data-wall-shade ${s.on ? '' : 'disabled'} /><b data-wall-shade-text>${this.shadeLevel}%</b></label>` : ''}
      <p class="cb-note">${this.wallTool ? TOOLS[this.wallTool].hint : !s.on && s.walls.length ? 'Walls hide nothing until the box at the top is ticked.'
        : s.on && s.walls.length && !this.state.tokens.some((t) => t.kind === 'player') ? 'No player token is on the map, so nobody sees anything yet.'
          : count ? `${count}.${doors ? ' Tap a door to open or close it.' : ''}${holes.length ? ' Drag the round ends of a door or gap to resize it, its middle to move it.' : ''}` : 'Nothing drawn yet. Players never see the walls themselves.'}</p>
      ${s.walls.length ? '<div class="cb-actions"><button type="button" class="btn sm danger" data-wall="clear">Remove all walls</button></div>' : ''}`;
    box.scrollTop = scroll;
  },

  wireWalls() {
    const box = this.wallBox;
    if (!box) return;
    box.addEventListener('input', (e) => {
      if (!e.target.matches('[data-wall-shade]')) return;
      this.shadeDrag = true;
      this.shadeNow = Number(e.target.value);
      box.querySelector('[data-wall-shade-text]').textContent = `${this.shadeNow}%`;
      this.dirty = true;
    });
    box.addEventListener('change', (e) => {
      const on = e.target.checked;
      if (e.target.matches('[data-wall-shade]')) {
        this.shadeDrag = false;
        try { localStorage.setItem(SHADE_KEY, String(this.shadeNow)); } catch { /* storage blocked */ }
        this.paintWalls();
        box.querySelector('[data-wall-shade]')?.focus({ preventScroll: true });
      }
      if (e.target.matches('[data-wall-on]')) { this.sightPicked = true; this.send('sight', { on }); }
      if (e.target.matches('[data-wall-memory]')) {
        if (!on && this.wallTool === 'forget') this.setWallTool(null);
        this.send('sight', { memory: on });
      }
      if (e.target.matches('[data-wall-doors]')) this.send('sight', { locked: !on });
      if (e.target.matches('[data-wall-shared]')) this.send('sight', { shared: on });
    });
    box.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return undefined;
      const { wallTool, wall, wallView, wallSnap } = b.dataset;
      if (wallSnap) {
        this.snapNow = Number(wallSnap);
        try { localStorage.setItem(SNAP_KEY, wallSnap); } catch { /* storage blocked */ }
        this.paintWalls();
        return box.querySelector(`[data-wall-snap="${wallSnap}"]`)?.focus({ preventScroll: true });
      }
      if (wallView) { this.viewAs = wallView; this.dirty = true; return this.paintWalls(); }
      if (wallTool) return this.setWallTool(this.wallTool === wallTool ? null : wallTool);
      if (wall === 'close') return this.closeWalls();
      if (wall === 'undo') return this.send('explore', { op: 'undo' });
      if (wall === 'forgetAll') {
        return this.ctx.confirm('Darken All', 'Make the whole map unexplored again, except what players see right now? (Undo exploring puts it back.)')
          .then((ok) => ok && this.send('explore', { op: 'all' }));
      }
      if (wall === 'clear') return this.commitWalls([], 'Remove all walls');
      return undefined;
    });
    this.root.querySelector('[data-wall-done]').addEventListener('click', () => {
      this.setWallTool(null);
      if (this.isPhone()) { box.classList.remove('hidden'); this.paintWalls(); }
    });
  },

  setWallTool(tool) {
    this.wallTool = tool;
    this.chain = null;
    const bar = this.root.querySelector('.cb-wallbar');
    if (!bar) return;
    if (tool) {
      if (this.aim) this.stopAim();
      this.closePop();
      this.canvas.dataset.tool = 'pen'; // crosshair
      this.root.querySelectorAll('.cb-tools [data-tool]').forEach((b) => b.classList.remove('on'));
      bar.querySelector('[data-wall-text]').textContent = TOOLS[tool].hint;
      if (this.isPhone()) this.wallBox.classList.add('hidden'); // the map is needed to draw on
    } else this.setTool(this.tool === 'select' ? 'select' : 'move');
    bar.classList.toggle('hidden', !tool || !this.isPhone());
    this.paintWalls();
    this.dirty = true;
  },

  // Every change is numbered, so an answer to an older one never undoes a newer one (see setSight).
  sendWalls(action, data) {
    this.wallRev = (this.wallRev || 0) + 1;
    this.send(action, { ...data, rev: this.wallRev });
  },

  // New walls: shown at once, sent, and remembered for undo.
  commitWalls(walls, label) {
    const before = this.sight.walls;
    const put = (list) => {
      this.state.sight = { ...this.sight, walls: list };
      this.sendWalls('walls', { walls: list });
      this.paintWalls();
      this.dirty = true;
    };
    put(walls);
    // Undo leaves doors as open or closed as they are by then.
    this.record(label, () => {
      const now = new Map(openings(this.sight.walls).map((o) => [o.id, o.open]));
      put(before.map((w) => (w.holes ? { ...w, holes: w.holes.map((h) => (h.door && now.has(h.id) ? { ...h, open: now.get(h.id) } : h)) } : w)));
    });
    // The first wall switches sight on, unless the DM has already chosen.
    if (!before.length && walls.length && !this.sight.on && !this.sightPicked) {
      this.sightPicked = true;
      this.send('sight', { on: true });
      this.ctx.toast('Players now see only what their token can see. The box in Walls turns it off.');
    }
  },

  commitReveals(reveals, label) {
    const before = this.sight.reveals;
    const put = (list) => {
      this.state.sight = { ...this.sight, reveals: list };
      this.sendWalls('reveals', { reveals: list });
      this.paintWalls();
      this.dirty = true;
    };
    put(reveals);
    this.record(label, () => put(before));
  },

  // =========================================================================
  // Drawing
  // =========================================================================

  get wallSnap() {
    if (this.snapNow == null) {
      let v = null;
      try { v = localStorage.getItem(SNAP_KEY); } catch { /* storage blocked */ }
      this.snapNow = SNAPS.some(([n]) => String(n) === v) ? Number(v) : SNAP_DEFAULT;
    }
    return this.snapNow;
  },

  // Pulls a point to the end of a wall nearby, then to the grid (see wallSnap), or without it to a wall.
  wallPoint(w) {
    const p = [clamp(w.x, 0, this.state.board.w), clamp(w.y, 0, this.state.board.h)];
    const near = 12 / this.view.scale;
    let best = null;
    for (const { a, b } of this.sight.walls) for (const end of [a, b]) if (dist(p, end) < (best ? dist(p, best) : near * 0.7)) best = end;
    if (best && !BOXES.includes(this.wallTool)) return [...best];
    if (this.snapping) {
      const at = this.gridPoint(p);
      return [clamp(at[0], 0, this.state.board.w), clamp(at[1], 0, this.state.board.h)];
    }
    const touching = this.nearestWall(p, near);
    return touching && !BOXES.includes(this.wallTool) ? touching.at : p;
  },

  nearestWall(p, near, only = () => true) {
    let best = null;
    for (const wall of this.sight.walls) {
      if (!only(wall)) continue;
      const hit = onWall(p, wall);
      if (hit.d < near && (!best || hit.d < best.d)) best = { ...hit, wall };
    }
    return best;
  },

  gridPoint([x, y]) {
    const { size, ox = 0, oy = 0 } = this.grid;
    const s = size / this.wallSnap;
    return [Math.round((x - ox) / s) * s + ox, Math.round((y - oy) / s) * s + oy];
  },
  get snapping() { return this.grid.show && this.wallSnap > 0; },

  wallDown(w, p) {
    const raw = [w.x, w.y];
    const at = this.wallPoint(w);
    this.gesture = { kind: 'wall', start: p, raw, rawTo: raw, a: at, b: at, moved: false, gone: new Set() };
    if (this.wallTool === 'erase') this.eraseWalls(raw);
    this.dirty = true;
  },

  wallMove(gs, w, p) {
    if (Math.hypot(p.x - gs.start.x, p.y - gs.start.y) > 6) gs.moved = true;
    gs.rawTo = [w.x, w.y];
    gs.b = this.wallPoint(w);
    if (this.wallTool === 'erase') this.eraseWalls(gs.rawTo);
    this.dirty = true;
  },

  eraseWalls(p) {
    const { gone } = this.gesture;
    const near = 10 / this.view.scale;
    for (const o of openings(this.sight.walls)) if (onWall(p, o).d < near) gone.add(o.id);
    for (const w of this.sight.walls) {
      const hit = onWall(p, w);
      if (hit.d < near && !w.holes?.some((h) => hit.t > h.t[0] - 0.001 && hit.t < h.t[1] + 0.001)) gone.add(w.id);
    }
    // A shown area is taken by its edge or its eye, so walls inside it can still be erased alone.
    for (const r of this.sight.reveals) {
      const edge = [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]];
      if (dist(p, [r.x + r.w / 2, r.y + r.h / 2]) < near * 1.6 || edge.some((a, i) => onWall(p, { a, b: edge[(i + 1) % 4] }).d < near)) gone.add(r.id);
    }
  },

  // The stretch a door or a gap is meant for: what was dragged along a wall, or one square around a tap.
  wallStretch(from, to) {
    const near = 22 / this.view.scale;
    const hit = this.nearestWall(from, near) || this.nearestWall(to, near);
    if (!hit) return null;
    const { a, b } = hit.wall;
    const l = dist(a, b);
    const u = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    const along = (p) => (p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1];
    const at = (d) => [a[0] + u[0] * d, a[1] + u[1] * d];
    const snap = (d) => (this.snapping ? along(this.gridPoint(at(d))) : d);
    const cell = this.grid.size;
    if (dist(from, to) > cell * 0.2) {
      const d = [snap(along(from)), snap(along(to))];
      return Math.abs(d[0] - d[1]) > cell * 0.1 ? d.map(at) : null;
    }
    const len = Math.min(cell, l);
    const start = clamp(snap(hit.t * l - len / 2), 0, l - len);
    return [at(start), at(start + len)];
  },

  wallUp(gs, cancelled) {
    this.dirty = true;
    if (cancelled || !this.wallTool) return;
    const { walls, reveals } = this.sight;
    const tool = this.wallTool;
    const wall = (a, b, more = {}) => ({ id: newId('w_'), a, b, ...more });
    const tiny = Math.min(4, this.grid.size / 16);
    if (tool === 'wall') {
      if (gs.moved) {
        this.chain = null;
        if (dist(gs.a, gs.b) > tiny) this.commitWalls([...walls, wall(gs.a, gs.b)], 'Wall');
      } else if (!this.chain) this.chain = gs.a;
      else if (dist(this.chain, gs.a) <= tiny) this.chain = null;
      else {
        const from = this.chain;
        this.chain = gs.a;
        this.commitWalls([...walls, wall(from, gs.a)], 'Wall');
      }
      return;
    }
    if (BOXES.includes(tool)) {
      const x = Math.min(gs.a[0], gs.b[0]);
      const y = Math.min(gs.a[1], gs.b[1]);
      const w = Math.abs(gs.a[0] - gs.b[0]);
      const h = Math.abs(gs.a[1] - gs.b[1]);
      if (!gs.moved || w < tiny || h < tiny) return;
      const c = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
      if (tool === 'room') {
        // Where a side lies on a wall with doors and gaps in it, they go through both.
        let sides = c.map((p, i) => wall(p, c[(i + 1) % 4]));
        for (const o of openings(walls)) sides = carve(sides, o.a, o.b, this.grid.size * 0.1, { id: o.id, ...(o.door ? { door: true, open: o.open } : {}) }).walls;
        this.commitWalls([...walls, ...sides], 'Room');
      }
      else if (tool === 'show') this.commitReveals([...reveals, { id: newId('v_'), x, y, w, h }], 'Show area');
      else this.send('explore', { op: 'area', x, y, w, h });
      return;
    }
    if (tool === 'erase') {
      if (!gs.gone.size) return;
      const keep = (list) => list.filter((x) => !gs.gone.has(x.id));
      const gone = (h) => gs.gone.has(h.id);
      if (walls.some((x) => gone(x) || x.holes?.some(gone))) this.commitWalls(without(keep(walls), gone), 'Erase');
      if (keep(reveals).length < reveals.length) this.commitReveals(keep(reveals), 'Remove shown area');
      return;
    }
    const stretch = this.wallStretch(gs.raw, gs.rawTo);
    const hole = { id: newId('w_'), ...(tool === 'door' ? { door: true, open: false } : {}) };
    if (stretch) {
      const cut = carve(walls, ...stretch, this.grid.size * 0.2, hole);
      if (cut.cuts) return this.commitWalls(cut.walls, TOOLS[tool].label);
    }
    // A door can also stand where no wall is.
    if (tool === 'door' && gs.moved && dist(gs.a, gs.b) > this.grid.size * 0.2) return this.commitWalls([...walls, wall(gs.a, gs.b, { solo: true, holes: [{ ...hole, t: [0, 1] }] })], 'Door');
    this.ctx.toast(`Tap a wall, or drag along it, to make a ${tool}.`);
  },

  // Doors and gaps can be changed while the section is open or their own tool is picked.
  editsOpenings() { return this.isDM && (this.wallTool ? ['door', 'gap'].includes(this.wallTool) : this.wallsOpen()); },

  // The doors and gaps to show and tap: for players the doors in sight that no hiding element covers.
  shownOpenings(asPlayers = !this.isDM) {
    if (!asPlayers) return openings(this.sight.walls);
    const fogs = this.state?.elements?.filter((f) => f.fog) || [];
    return (this.sight.doors || []).filter(({ a, b }) => !fogs.some((f) => {
      const [dx, dy] = [(a[0] + b[0]) / 2 - f.x, (a[1] + b[1]) / 2 - f.y];
      const r = (-(f.rot || 0) * Math.PI) / 180;
      return Math.abs(dx * Math.cos(r) - dy * Math.sin(r)) < f.w / 2 && Math.abs(dx * Math.sin(r) + dy * Math.cos(r)) < f.h / 2;
    })).map((d) => ({ ...d, door: true }));
  },

  // What part of a door or gap is under a screen point: its middle, or anywhere on a door ('mid'), or an end ('a', 'b').
  hitOpening(sx, sy, touch = false) {
    if (!this.sight.on && !this.isDM) return null;
    if (this.wallTool && !this.editsOpenings()) return null;
    const edit = this.editsOpenings();
    let best = null;
    const all = this.shownOpenings();
    for (const o of all) {
      if (!edit && !o.door) continue;
      const spots = { mid: [(o.a[0] + o.b[0]) / 2, (o.a[1] + o.b[1]) / 2], ...(edit ? { a: o.a, b: o.b } : {}) };
      for (const [part, at] of Object.entries(spots)) {
        const p = this.toScreen(...at);
        const d = Math.hypot(sx - p.x, sy - p.y);
        if (d <= (touch ? 20 : 14) && (!best || d < best.d)) best = { o, part, d };
      }
    }
    if (best || this.wallTool) return best;
    const w = this.toWorld(sx, sy);
    for (const o of all) {
      const d = onWall([w.x, w.y], o).d * this.view.scale;
      if (o.door && d <= (touch ? 14 : 9) && (!best || d < best.d)) best = { o, part: 'mid', d };
    }
    return best;
  },

  openingDown({ o, part }, w, p) {
    if (!this.isDM) { this.gesture = { kind: 'opening', o, part, start: p, moved: false, edit: false }; return; }
    const len = dist(o.a, o.b);
    const u = [(o.b[0] - o.a[0]) / len, (o.b[1] - o.a[1]) / len];
    const along = (q) => (q[0] - o.a[0]) * u[0] + (q[1] - o.a[1]) * u[1];
    // It stays inside its wall and clear of the other doors and gaps in it.
    let lo = -Infinity;
    let hi = Infinity;
    if (!o.solo) {
      const mine = this.sight.walls.filter((x) => x.holes?.some((h) => h.id === o.id));
      const ends = mine.flatMap((x) => [along(x.a), along(x.b)]);
      lo = Math.min(...ends);
      hi = Math.max(...ends);
      for (const x of openings(mine)) {
        if (x.id === o.id) continue;
        const [s, e] = [along(x.a), along(x.b)].sort((m, n) => m - n);
        if (e <= len / 2) lo = Math.max(lo, e);
        else hi = Math.min(hi, s);
      }
    }
    this.gesture = { kind: 'opening', o, part, u, along, len, lo, hi, grab: along([w.x, w.y]), start: p, moved: false, next: null, edit: this.editsOpenings() };
  },

  openingMove(gs, w, p) {
    if (Math.hypot(p.x - gs.start.x, p.y - gs.start.y) > 6) gs.moved = true;
    if (gs.moved && !gs.edit) this.gesture = { kind: 'pan', start: gs.start, view: { ...this.view }, moved: true }; // a drag that began on a door
    if (!gs.moved || !gs.edit) return;
    const { o, u, len, lo, hi, along } = gs;
    const at = (d) => [o.a[0] + u[0] * d, o.a[1] + u[1] * d];
    const snap = (d) => (this.snapping ? along(this.gridPoint(at(d))) : d);
    const shift = along([w.x, w.y]) - gs.grab;
    const least = this.grid.size * 0.125;
    let from = 0;
    let to = len;
    if (gs.part === 'a') from = clamp(snap(shift), lo, len - least);
    else if (gs.part === 'b') to = clamp(snap(len + shift), least, hi);
    else { from = clamp(snap(shift), lo, hi - len); to = from + len; }
    gs.span = [at(from), at(to)];
    const hole = { id: o.id, ...(o.door ? { door: true, open: o.open } : {}) };
    const { walls } = this.sight;
    gs.next = o.solo
      ? walls.map((x) => (x.solo && x.holes[0].id === o.id ? { ...x, a: gs.span[0], b: gs.span[1] } : x))
      : carve(without(walls, (h) => h.id === o.id), ...gs.span, this.grid.size * 0.2, hole).walls;
    this.dirty = true;
  },

  openingUp(gs, cancelled) {
    this.dirty = true;
    if (cancelled) return;
    const { o } = gs;
    if (gs.next) this.commitWalls(gs.next, `${gs.part === 'mid' ? 'Move' : 'Resize'} ${o.door ? 'door' : 'gap'}`);
    else if (!gs.moved && gs.part === 'mid' && o.door) this.flipDoor(o);
  },

  flipDoor({ id, open }) {
    const it = (h) => h.id === id;
    if (!this.isDM && this.sight.locked) return this.ctx.toast('Only the Dungeon Master opens doors here.');
    const doors = this.sight.doors?.map((d) => (it(d) ? { ...d, open: !open } : d));
    if (!this.isDM) {
      this.state.sight = { ...this.sight, doors };
      this.dirty = true;
      return this.send('door', { id, open: !open });
    }
    this.state.sight = { ...this.sight, doors, walls: this.sight.walls.map((w) => (w.holes?.some(it) ? { ...w, holes: w.holes.map((h) => (it(h) ? { ...h, open: !open } : h)) } : w)) };
    this.sendWalls('door', { id, open: !open });
    this.dirty = true;
  },

  // =========================================================================
  // On the canvas
  // =========================================================================

  // A door: yellow with a glow, solid while closed and dashed while open.
  drawDoor(g, o, alpha = 1) {
    const px = 1 / this.view.scale;
    const line = (color, width, dash = []) => {
      g.strokeStyle = color;
      g.lineWidth = width * px;
      g.setLineDash(dash.map((d) => d * px));
      g.beginPath();
      g.moveTo(...o.a);
      g.lineTo(...o.b);
      g.stroke();
    };
    g.save();
    g.globalAlpha = alpha;
    g.lineCap = 'round';
    line('rgba(255, 214, 64, .16)', 13);
    line('rgba(255, 214, 64, .26)', 8);
    g.lineCap = 'butt';
    line('rgba(10, 4, 16, .55)', 4.5);
    line(DOOR, 3, o.open ? [5, 6] : []);
    g.restore();
  },

  // Lines, doors and shown areas. Players get only the doors they see. Board units; bold while the section is open.
  drawWalls(g) {
    if (!this.isDM) { for (const o of this.shownOpenings()) this.drawDoor(g, o); return; }
    const held = this.gesture?.kind === 'opening' ? this.gesture : null;
    const { reveals } = this.sight;
    const walls = held?.next || this.sight.walls;
    const open = Boolean(this.wallTool) || this.wallsOpen();
    if (!open && this.wallView() === 'players') { for (const o of this.shownOpenings(true)) this.drawDoor(g, o); return; }
    const px = 1 / this.view.scale;
    const gs = this.gesture?.kind === 'wall' ? this.gesture : null;
    const line = (a, b, color, width, dash = []) => {
      g.strokeStyle = color;
      g.lineWidth = width * px;
      g.setLineDash(dash.map((d) => d * px));
      g.beginPath();
      g.moveTo(...a);
      g.lineTo(...b);
      g.stroke();
    };
    const box = (r, color, fill) => {
      g.setLineDash([8 * px, 5 * px]);
      g.strokeStyle = color;
      g.lineWidth = 2 * px;
      g.fillStyle = fill;
      g.fillRect(r.x, r.y, r.w, r.h);
      g.strokeRect(r.x, r.y, r.w, r.h);
    };
    g.save();
    g.lineCap = 'round';
    g.globalAlpha = open ? 1 : 0.55;
    if (open) {
      for (const r of reveals) {
        g.globalAlpha = gs?.gone.has(r.id) ? 0.25 : 1;
        box(r, '#7fe0ff', 'rgba(127, 224, 255, .12)');
        this.wallBadge(g, [r.x + r.w / 2, r.y + r.h / 2], '#7fe0ff', 'eye');
      }
    }
    const gone = (id) => Boolean(gs?.gone.has(id));
    for (const w of walls) {
      if (w.solo) continue;
      g.globalAlpha = gone(w.id) ? 0.2 : open ? 1 : 0.55;
      const at = (t) => [w.a[0] + (w.b[0] - w.a[0]) * t, w.a[1] + (w.b[1] - w.a[1]) * t];
      const part = (from, to) => {
        if (to - from < 1e-4) return;
        line(at(from), at(to), 'rgba(10, 4, 16, .85)', open ? 6.5 : 4);
        line(at(from), at(to), '#ff5ccf', open ? 3.5 : 2);
      };
      let from = 0;
      for (const h of [...(w.holes || [])].sort((p, q) => p.t[0] - q.t[0])) { part(from, h.t[0]); from = Math.max(from, h.t[1]); }
      part(from, 1);
      if (open) for (const p of [w.a, w.b]) { g.setLineDash([]); g.fillStyle = '#fff'; g.beginPath(); g.arc(...p, 3 * px, 0, 7); g.fill(); }
    }
    const edit = this.editsOpenings();
    for (const o of openings(walls)) {
      if (!o.door && !open) continue;
      const color = o.door ? DOOR : '#ffffff';
      g.globalAlpha = gone(o.id) ? 0.2 : 1;
      if (o.door) this.drawDoor(g, o, g.globalAlpha);
      else {
        g.lineCap = 'butt';
        line(o.a, o.b, color, 2, [5, 6]);
        g.lineCap = 'round';
        this.wallBadge(g, [(o.a[0] + o.b[0]) / 2, (o.a[1] + o.b[1]) / 2], color, 'wallGap');
      }
      if (edit) for (const p of [o.a, o.b]) { g.setLineDash([]); g.fillStyle = color; g.strokeStyle = '#0a0410'; g.lineWidth = 2 * px; g.beginPath(); g.arc(...p, 6 * px, 0, 7); g.fill(); g.stroke(); }
    }
    g.globalAlpha = 1;
    if (held?.span) this.wallLength(g, ...held.span);

    // What is being drawn
    const tool = this.wallTool;
    if (tool && BOXES.includes(tool) && gs?.moved) {
      const r = { x: Math.min(gs.a[0], gs.b[0]), y: Math.min(gs.a[1], gs.b[1]), w: Math.abs(gs.a[0] - gs.b[0]), h: Math.abs(gs.a[1] - gs.b[1]) };
      box(r, { room: '#ff5ccf', show: '#7fe0ff', forget: '#b9a7cc' }[tool], { room: 'rgba(255, 92, 207, .1)', show: 'rgba(127, 224, 255, .2)', forget: 'rgba(7, 4, 12, .5)' }[tool]);
    } else if ((tool === 'door' || tool === 'gap') && !held) {
      // Where it would go: along the drag, or under the mouse.
      const at = this.hover ? this.toWorld(this.hover.x, this.hover.y) : null;
      const span = gs ? this.wallStretch(gs.raw, gs.rawTo) : at && !this.hitOpening(this.hover.x, this.hover.y) ? this.wallStretch([at.x, at.y], [at.x, at.y]) : null;
      if (span) { line(...span, 'rgba(10, 4, 16, .9)', 9); line(...span, tool === 'door' ? DOOR : '#ffffff', 5, [8, 6]); this.wallLength(g, ...span); }
      else if (gs?.moved && tool === 'door') line(gs.a, gs.b, DOOR, 3.5, [8, 6]);
    } else if (tool === 'wall') {
      const over = this.hover ? this.wallPoint(this.toWorld(this.hover.x, this.hover.y)) : null;
      const a = gs?.moved ? gs.a : this.chain;
      const b = gs ? gs.b : over;
      const color = '#ff5ccf';
      if (a && b) line(a, b, color, 3.5, [8, 6]);
      for (const p of [a, b]) if (p) { g.setLineDash([]); g.fillStyle = color; g.strokeStyle = '#0a0410'; g.lineWidth = 1.5 * px; g.beginPath(); g.arc(...p, 5 * px, 0, 7); g.fill(); g.stroke(); }
    }
    g.restore();
  },

  // How long a door or gap is, beside it.
  wallLength(g, a, b) {
    const px = 1 / this.view.scale;
    const l = dist(a, b) || 1;
    const label = `${Math.round((l / this.grid.size) * (this.grid.feet || 5) * 10) / 10} ft`;
    g.save();
    g.setLineDash([]);
    g.font = `600 ${13 * px}px ${headFont()}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const side = Math.abs(b[0] - a[0]) < Math.abs(b[1] - a[1]) ? [34, 0] : [0, 28];
    const x = (a[0] + b[0]) / 2 + side[0] * px;
    const y = (a[1] + b[1]) / 2 + side[1] * px;
    const w = g.measureText(label).width + 12 * px;
    g.fillStyle = 'rgba(15, 6, 24, .92)';
    g.fillRect(x - w / 2, y - 10 * px, w, 20 * px);
    g.fillStyle = '#fff';
    g.fillText(label, x, y);
    g.restore();
  },

  // A small round button with an icon, the same size at any zoom.
  wallBadge(g, [x, y], color, name, filled = false) {
    this.wallIcons ||= {};
    const ink = filled ? '#1a1026' : color;
    const key = name + ink;
    if (!this.wallIcons[key]) {
      const img = new Image();
      img.onload = () => { this.dirty = true; };
      img.src = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="48" height="48" fill="none" color="${ink}" stroke="${ink}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${iconBody(name)}</svg>`)}`;
      this.wallIcons[key] = img;
    }
    const px = 1 / this.view.scale;
    g.setLineDash([]);
    g.fillStyle = filled ? color : 'rgba(15, 6, 24, .92)';
    g.strokeStyle = filled ? '#1a1026' : color;
    g.lineWidth = 1.5 * px;
    g.beginPath();
    g.arc(x, y, 11 * px, 0, 7);
    g.fill();
    g.stroke();
    const img = this.wallIcons[key];
    if (img.complete && img.naturalWidth) g.drawImage(img, x - 7.5 * px, y - 7.5 * px, 15 * px, 15 * px);
  },

  // Only the view of a token on the move: the rest stays.
  followSight({ polys, doors }) {
    this.state.sight = { ...this.sight, polys, doors };
    this.dirty = true;
  },

  // New sight from the server.
  setSight(sight) {
    const next = sight || { on: false, walls: [], reveals: [] };
    const behind = this.isDM && this.state.sight && this.wallRev && next.rev < this.wallRev;
    this.state.sight = behind ? { ...next, walls: this.state.sight.walls, reveals: this.state.sight.reveals } : next;
    this.darkFor = null;
    this.paintWalls();
    this.dirty = true;
  },

  // Darkness over everything players cannot see: solid where nobody has been, dim where they have.
  // Built once for each change of sight, then only drawn. The DM sees it as a tint (see shadeLevel).
  drawDark(g) {
    const s = this.sight;
    if (!s.on || !s.polys || (this.isDM && this.wallView() === 'clear')) return;
    const { w, h } = this.state.board;
    const tint = this.isDM && this.wallView() === 'shade';
    if (this.darkFor !== s || this.darkTint !== tint) {
      this.darkFor = s;
      this.darkTint = tint;
      const k = 900 / Math.max(w, h);
      const c = this.dark ||= document.createElement('canvas');
      c.width = Math.ceil(w * k);
      c.height = Math.ceil(h * k);
      const d = c.getContext('2d');
      d.fillStyle = tint ? SHADE : DARK;
      d.fillRect(0, 0, c.width, c.height);
      d.globalCompositeOperation = 'destination-out';
      d.globalAlpha = 0.3; // explored places, if they are remembered
      d.imageSmoothingQuality = 'high';
      if (s.explored) d.drawImage(this.exploredMask(s.explored), 0, 0, c.width, c.height);
      d.scale(k, k);
      d.lineJoin = 'round';
      d.beginPath();
      for (const points of s.polys) { points.forEach((p, i) => (i ? d.lineTo(...p) : d.moveTo(...p))); d.closePath(); }
      for (const r of s.reveals) d.rect(r.x, r.y, r.w, r.h);
      // Light fades out over a short way past its edge, so shadows are soft and the face of a wall shows.
      for (const [wide, alpha] of [[0.4, 0.2], [0.3, 0.3], [0.2, 0.45], [0.1, 0.7]]) {
        d.globalAlpha = alpha;
        d.lineWidth = this.grid.size * wide;
        d.stroke();
      }
      d.globalAlpha = 1;
      d.fill('nonzero');
    }
    g.save();
    if (tint) g.globalAlpha = this.shadeLevel / 100;
    g.drawImage(this.dark, 0, 0, w, h);
    g.restore();
  },

  exploredMask({ cols, rows, bits }) {
    if (this.maskOf === bits && this.mask?.width === cols) return this.mask;
    this.maskOf = bits;
    const c = this.mask = document.createElement('canvas');
    c.width = cols;
    c.height = rows;
    const d = c.getContext('2d');
    const image = d.createImageData(cols, rows);
    const bytes = atob(bits || '');
    for (let i = 0; i < cols * rows; i++) if (((bytes.charCodeAt(i >> 3) || 0) >> (i & 7)) & 1) image.data[i * 4 + 3] = 255;
    d.putImageData(image, 0, 0);
    return c;
  }
};
