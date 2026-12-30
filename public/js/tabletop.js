// Pictures lying on the tabletop (the table itself, outside battles). Everyone sees them; only the DM
// can touch them: move, resize by the handles, turn, flip, restack, copy and remove.
//
// A picture is { id, url, x, y, w, h, rot, fx, fy }. x and y are its middle as parts (0..1) of the
// table, so it is in view on every screen; w and h are parts of the table's size (see unit()).
import { icon } from './icons.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const newId = () => `p_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
const turned = ([x, y], deg) => { const r = (deg * Math.PI) / 180; return [x * Math.cos(r) - y * Math.sin(r), x * Math.sin(r) + y * Math.cos(r)]; };
const HANDLES = { nw: [-1, -1], n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 1], w: [-1, 0] };
const MIN = 22; // pixels
const SEND_MS = 60;
const HISTORY = 60;

const BAR = [['flipX', 'flipH', 'Flip left to right'], ['flipY', 'flipV', 'Flip upside down'], ['turn', 'rotate', 'Turn a quarter'],
  ['front', 'layerUp', 'Bring to front'], ['back', 'layerDown', 'Send to back'], ['copy', 'copy', 'Duplicate'], ['remove', 'trash', 'Remove']];

export class Tabletop {
  constructor(root, ctx) {
    this.root = root;
    this.ctx = ctx; // { send, toast, pick(file) -> { url, w, h } | null }
    this.list = [];
    this.history = [];
    new ResizeObserver(() => this.layout()).observe(root);
    window.addEventListener('keydown', (e) => this.onKey(e));
    document.addEventListener('pointerdown', (e) => {
      if (this.selected && !e.target.closest?.('.prop, .prop-frame, .prop-bar, .prop-tools')) this.select(null);
    }, true);
  }

  // A seat was taken at the table, as the DM or as a player.
  start(dm) {
    this.dm = dm;
    this.list = [];
    this.history = [];
    this.selected = null;
    this.drag = null;
    this.root.classList.toggle('mine', dm);
    this.root.innerHTML = `<div class="prop-items"></div>${dm ? `
      <div class="prop-frame hidden">
        <i class="prop-stem"></i><button type="button" class="prop-h prop-turn" data-h="turn" tabindex="-1" aria-label="Drag to turn"></button>
        ${Object.keys(HANDLES).map((h) => `<button type="button" class="prop-h prop-${h}" data-h="${h}" tabindex="-1" aria-label="Drag to resize"></button>`).join('')}
      </div>
      <div class="prop-bar frame slim hidden" role="toolbar" aria-label="Picture">
        ${BAR.map(([act, ic, label]) => `<button type="button" class="cb-tool" data-prop="${act}" title="${label}" aria-label="${label}">${icon(ic)}</button>`).join('')}
      </div>
      <div class="prop-tools frame slim">
        <button type="button" class="cb-tool" data-prop="add" title="Add an image to the tabletop" aria-label="Add an image to the tabletop">${icon('imagePlus')}</button>
        <button type="button" class="cb-tool hidden" data-prop="undo" title="Undo (Ctrl+Z)" aria-label="Undo">${icon('undo')}</button>
      </div>
      <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" class="hidden" data-prop-file />` : ''}`;
    this.items = this.root.querySelector('.prop-items');
    this.frame = this.root.querySelector('.prop-frame');
    this.bar = this.root.querySelector('.prop-bar');
    if (!dm) return;
    this.root.onclick = (e) => { const b = e.target.closest('[data-prop]'); if (b) this.act(b.dataset.prop); };
    const file = this.root.querySelector('[data-prop-file]');
    file.onchange = () => { const f = file.files?.[0]; file.value = ''; if (f) this.add(f); };
    this.items.onpointerdown = (e) => this.down(e, e.target.closest('.prop')?.dataset.id);
    this.frame.onpointerdown = (e) => this.down(e, this.selected, e.target.closest('[data-h]')?.dataset.h);
    this.items.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { const id = e.target.closest('.prop')?.dataset.id; if (id) { e.preventDefault(); this.select(id); } } };
    for (const el of [this.items, this.frame]) {
      el.onpointermove = (e) => this.move(e);
      el.onpointerup = (e) => this.up(e);
      el.onpointercancel = (e) => this.up(e);
    }
  }

  find(id) { return this.list.find((p) => p.id === id); }

  // ---- from the server ----

  set(list) {
    const held = this.drag?.moved ? this.find(this.drag.id) : null; // the one in hand stays where the hand is
    this.list = (list || []).map((p) => (held?.id === p.id ? held : p));
    if (this.selected && !this.find(this.selected)) this.select(null);
    this.paint();
  }

  patch(prop) {
    if (this.drag?.moved && this.drag.id === prop.id) return;
    const i = this.list.findIndex((p) => p.id === prop.id);
    if (i < 0) this.list.push(prop);
    else this.list[i] = prop;
    this.paint();
  }

  // ---- on screen ----

  get size() { return { w: this.root.clientWidth || 1, h: this.root.clientHeight || 1 }; }
  unit() { const { w, h } = this.size; return Math.sqrt(w * h); }

  // Where a picture is in pixels. Never larger than the table.
  box(p) {
    const { w, h } = this.size;
    const u = this.unit();
    const k = Math.min(1, w / (p.w * u), h / (p.h * u));
    return { x: p.x * w, y: p.y * h, w: p.w * u * k, h: p.h * u * k, rot: p.rot || 0 };
  }

  paint() {
    if (!this.items) return;
    const have = new Map([...this.items.children].map((el) => [el.dataset.id, el]));
    this.list.forEach((p, i) => {
      let el = have.get(p.id);
      have.delete(p.id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'prop';
        el.dataset.id = p.id;
        if (this.dm) { el.tabIndex = 0; el.setAttribute('role', 'button'); el.setAttribute('aria-label', 'Tabletop picture'); }
        const img = document.createElement('img');
        img.alt = '';
        img.draggable = false;
        el.append(img);
        this.items.append(el);
      }
      const img = el.firstChild;
      if (img.getAttribute('src') !== p.url) img.src = p.url;
      img.style.transform = p.fx || p.fy ? `scale(${p.fx ? -1 : 1}, ${p.fy ? -1 : 1})` : '';
      el.style.zIndex = i;
    });
    for (const el of have.values()) el.remove();
    this.layout();
  }

  layout() {
    if (!this.items) return;
    for (const el of this.items.children) {
      const p = this.find(el.dataset.id);
      if (p) this.put(el, this.box(p));
    }
    this.layoutFrame();
  }

  put(el, { x, y, w, h, rot }) {
    Object.assign(el.style, { width: `${w}px`, height: `${h}px`, transform: `translate(${x - w / 2}px, ${y - h / 2}px) rotate(${rot}deg)` });
  }

  layoutFrame() {
    if (!this.frame) return;
    const p = this.selected && this.find(this.selected);
    this.frame.classList.toggle('hidden', !p);
    this.bar.classList.toggle('hidden', !p || Boolean(this.drag?.moved));
    if (!p) return;
    const b = this.box(p);
    this.put(this.frame, b);
    this.frame.classList.toggle('narrow', b.w < 64);
    this.frame.classList.toggle('low', b.h < 64);
    // The knob goes to the other side when there is no room for it above.
    const knob = turned([0, -b.h / 2 - 34], b.rot);
    const under = b.y + knob[1] < 12 || b.x + knob[0] < 12 || b.x + knob[0] > this.size.w - 12;
    this.frame.classList.toggle('under', under);
    if (this.bar.classList.contains('hidden')) return;
    // The buttons go under the picture, else over it, else on it.
    const ys = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => turned([(i * b.w) / 2, (j * b.h) / 2], b.rot)[1]);
    ys.push(under ? -knob[1] : knob[1]);
    const bw = this.bar.offsetWidth;
    const bh = this.bar.offsetHeight;
    const { w, h } = this.size;
    let y = b.y + Math.max(...ys) + 18;
    if (y + bh > h - 6) y = b.y + Math.min(...ys) - 18 - bh;
    if (y < 6) y = h - bh - 6;
    this.bar.style.left = `${clamp(b.x - bw / 2, 6, Math.max(6, w - bw - 6))}px`;
    this.bar.style.top = `${y}px`;
  }

  select(id) {
    this.selected = id;
    this.layoutFrame();
  }

  // ---- changes by the DM: shown at once, sent, and kept for undo ----

  save(prop, live = false) {
    const i = this.list.findIndex((p) => p.id === prop.id);
    if (i < 0) this.list.push(prop);
    else this.list[i] = prop;
    this.ctx.send({ type: 'prop', op: 'put', prop, ...(live ? { live: true } : {}) });
    this.paint();
  }

  drop(id) {
    this.list = this.list.filter((p) => p.id !== id);
    if (this.selected === id) this.selected = null;
    this.ctx.send({ type: 'prop', op: 'remove', id });
    this.paint();
  }

  order(ids) {
    const at = new Map(ids.map((id, i) => [id, i]));
    this.list = [...this.list].sort((a, b) => (at.get(a.id) ?? 1e6) - (at.get(b.id) ?? 1e6));
    this.ctx.send({ type: 'prop', op: 'order', ids: this.list.map((p) => p.id) });
    this.paint();
  }

  record(undo) {
    this.history.push(undo);
    if (this.history.length > HISTORY) this.history.shift();
    this.paintUndo();
  }

  undo() {
    this.history.pop()?.();
    this.paintUndo();
  }

  paintUndo() { this.root.querySelector('[data-prop="undo"]')?.classList.toggle('hidden', !this.history.length); }

  change(patch) {
    const p = this.find(this.selected);
    if (!p) return;
    const before = { ...p };
    this.save({ ...p, ...patch });
    this.record(() => { if (this.find(before.id)) this.save(before); });
  }

  act(what) {
    const p = this.find(this.selected);
    if (what === 'add') return this.root.querySelector('[data-prop-file]').click();
    if (what === 'undo') return this.undo();
    if (!p) return undefined;
    const ids = this.list.map((q) => q.id);
    const others = ids.filter((id) => id !== p.id);
    const restack = (next) => { if (next.join() === ids.join()) return; this.order(next); this.record(() => this.order(ids)); };
    // Flipping mirrors what is seen, also when the picture is turned.
    if (what === 'flipX') return this.change({ fx: !p.fx, rot: (360 - (p.rot || 0)) % 360 });
    if (what === 'flipY') return this.change({ fy: !p.fy, rot: (360 - (p.rot || 0)) % 360 });
    if (what === 'turn') return this.change({ rot: ((p.rot || 0) + 90) % 360 });
    if (what === 'front') return restack([...others, p.id]);
    if (what === 'back') return restack([p.id, ...others]);
    if (what === 'copy') return this.place({ ...p, x: clamp(p.x + 0.04, 0, 1), y: clamp(p.y + 0.04, 0, 1) });
    if (what === 'remove') {
      this.drop(p.id);
      return this.record(() => { this.save(p); this.order(ids); });
    }
    return undefined;
  }

  place(prop) {
    const next = { ...prop, id: newId() };
    this.save(next);
    this.record(() => this.drop(next.id));
    this.select(next.id);
  }

  async add(file) {
    const b = this.root.querySelector('[data-prop="add"]');
    b.disabled = true;
    try {
      const pic = await this.ctx.pick(file);
      if (!pic) return;
      const k = 0.42 / Math.max(pic.w, pic.h);
      const step = (this.list.length % 5) * 0.03; // several in a row do not hide each other
      this.place({ url: pic.url, x: 0.5 + step, y: 0.45 + step, w: pic.w * k, h: pic.h * k, rot: 0, fx: false, fy: false });
    } catch (err) {
      this.ctx.toast(err.message, 'error');
    } finally {
      b.disabled = false;
    }
  }

  // ---- by hand ----

  at(e) { const r = this.root.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }

  down(e, id, handle = null) {
    if (e.button || !id || this.drag) return;
    const p = this.find(id);
    if (!p) return;
    e.preventDefault();
    if (this.selected !== id) this.select(id);
    const at = this.at(e);
    const b = this.box(p);
    this.drag = { pointer: e.pointerId, id, handle, at, b, before: { ...p }, moved: false, sent: 0 };
    if (handle === 'turn') this.drag.off = this.angle(at, b) - b.rot;
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  angle([x, y], b) { return (Math.atan2(x - b.x, b.y - y) * 180) / Math.PI; }

  move(e) {
    const d = this.drag;
    if (!d || e.pointerId !== d.pointer) return;
    const at = this.at(e);
    if (!d.moved && Math.hypot(at[0] - d.at[0], at[1] - d.at[1]) < 4) return;
    d.moved = true;
    const { w: W, h: H } = this.size;
    const u = this.unit();
    const next = { ...d.before };
    if (d.handle === 'turn') {
      let rot = this.angle(at, d.b) - d.off;
      if (e.shiftKey) rot = Math.round(rot / 15) * 15;
      else if (Math.abs(rot - Math.round(rot / 45) * 45) < 4) rot = Math.round(rot / 45) * 45;
      next.rot = ((Math.round(rot) % 360) + 360) % 360;
    } else if (d.handle) {
      const b = this.resized(d, at, e.shiftKey);
      Object.assign(next, { x: clamp(b.x / W, 0, 1), y: clamp(b.y / H, 0, 1), w: b.w / u, h: b.h / u });
    } else {
      next.x = clamp((d.b.x + at[0] - d.at[0]) / W, 0, 1);
      next.y = clamp((d.b.y + at[1] - d.at[1]) / H, 0, 1);
    }
    const now = performance.now();
    if (now - d.sent > SEND_MS) { d.sent = now; this.save(next, true); } else {
      this.list[this.list.findIndex((p) => p.id === d.id)] = next;
      this.layout();
    }
  }

  // The opposite side or corner stays where it is. Corners keep the proportions (Shift: free), sides stretch.
  resized({ b, at: from, handle }, at, free) {
    const [sx, sy] = HANDLES[handle];
    const { w: W, h: H } = this.size;
    const [dx, dy] = turned([at[0] - from[0], at[1] - from[1]], -b.rot);
    let w = sx ? clamp(b.w + dx * sx, MIN, W) : b.w;
    let h = sy ? clamp(b.h + dy * sy, MIN, H) : b.h;
    if (sx && sy && !free) {
      const k = clamp(((b.w + dx * sx) * b.w + (b.h + dy * sy) * b.h) / (b.w * b.w + b.h * b.h), MIN / Math.min(b.w, b.h), Math.min(W / b.w, H / b.h));
      w = b.w * k;
      h = b.h * k;
    }
    const [mx, my] = turned([(sx * (w - b.w)) / 2, (sy * (h - b.h)) / 2], b.rot);
    return { x: b.x + mx, y: b.y + my, w, h };
  }

  up(e) {
    const d = this.drag;
    if (!d || e.pointerId !== d.pointer) return;
    this.drag = null;
    const p = this.find(d.id);
    if (d.moved && p) {
      this.save({ ...p });
      this.record(() => { if (this.find(d.id)) this.save(d.before); });
    }
    this.layoutFrame();
  }

  onKey(e) {
    if (!this.dm || this.root.offsetParent === null || document.querySelector('.modal-back') || document.querySelector('#table.in-combat')) return;
    if (e.target.closest?.('input, textarea, select, [contenteditable]')) return;
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && this.history.length) { e.preventDefault(); this.undo(); return; }
    const p = this.find(this.selected);
    if (!p || this.drag) return;
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (step) {
      e.preventDefault();
      const n = e.shiftKey ? 1 : 8;
      this.change({ x: clamp(p.x + (step[0] * n) / this.size.w, 0, 1), y: clamp(p.y + (step[1] * n) / this.size.h, 0, 1) });
    } else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); this.act('remove'); }
    else if (e.key === 'Escape') this.select(null);
  }
}
