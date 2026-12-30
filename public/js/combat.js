// Combat mode board: map / grid / whiteboard, image elements, drawings, fading pointer, tokens,
// zoom, undo and initiative.
//
// Everything is drawn on one canvas. The board, grid, images and drawings use world coordinates
// (the board is board.w × board.h units, a grid cell is grid.size units); tokens and labels are
// drawn in screen space so rings and text stay crisp at any zoom.
//
// Undo: every change this person makes is recorded with its inverse, and Undo sends the inverse.
import { headFont } from './fonts.js';
import { detectGrid } from './gridmatch.js';
import { icon, iconBody } from './icons.js';
import { prepareBackground, videoPoster } from './theme.js';
import { EffectLayer, LOOKS, SCHOOLS, SHAPES as FX, geometry, lookColor, setColors, tracePath } from './effects.js';
import { effectSounds } from './effect-sounds.js';
import { wallTools } from './walls.js';
import { mapNotes } from './notes.js';

const MAP_VIDEO_MAX_MB = 95; // the public link (Cloudflare) takes at most 100 MB per upload

// Upload with progress (big map videos); resolves { url }.
function uploadWithProgress(file, kind, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/upload?kind=${kind}`);
    xhr.setRequestHeader('Content-Type', file.type);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(Math.floor((e.loaded / e.total) * 100)); };
    xhr.onload = () => {
      let d = {};
      try { d = JSON.parse(xhr.responseText); } catch { /* ignore */ }
      if (xhr.status >= 200 && xhr.status < 300 && d.url) resolve(d);
      else reject(new Error(d.error || (xhr.status === 413 ? `That video is too large (limit ${MAP_VIDEO_MAX_MB} MB).` : 'Upload failed.')));
    };
    xhr.onerror = () => reject(new Error('The upload was interrupted. Try again.'));
    xhr.send(file);
  });
}

const COLORS = ['#e3bd62', '#ff5ccf', '#f4ecff', '#ff4d6d', '#5ce1ff', '#7fd6a6', '#b07cff', '#120a1a'];
const MONSTER_SWATCHES = ['#d6304f', '#2fae6b', '#3a7fe0', '#e0952a', '#9b4de0', '#23b5b5', '#e04fa0', '#8fc23a', '#e0612a', '#5a4fe0', '#c9a227', '#7c8aa0'];
const LASER_LIFE = 1400;
const MOVE_SEND_MS = 50;
const HISTORY_MAX = 100;
const HANDLE = window.matchMedia('(pointer: coarse)').matches ? 28 : 16; // px; bigger for fingers
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const newId = (prefix) => `${prefix}${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const baseName = (name) => String(name || '').replace(/\s+\d+$/, '').trim();
const SHAPE_FILLS = ['#7b3fc4', '#e04fb0', '#d6304f', '#e0952a', '#e3bd62', '#2fae6b', '#3a7fe0', '#23b5b5', '#f4ecff', '#808080', '#3a2a1a', '#120a1a'];
const FOG_FILL = '#8a8f9c';
const SIZE_SQUARES = { tiny: 0.5, small: 1, medium: 1, large: 2, huge: 3, gargantuan: 4 };
// A creature's own token settings on top of its monster's default look.
function mergeLook(def, own) {
  if (!def) return own || null;
  const out = { ...def };
  for (const [k, v] of Object.entries(own || {})) if (v != null) out[k] = v;
  return out;
}
const DEFAULT_GRID = { show: true, size: 100, color: '#808080', opacity: 0.5, bg: '#ffffff', feet: 5, ox: 0, oy: 0, snap: 'auto' };
const SNAP_MODES = [['auto', 'Auto'], ['center', 'Centres'], ['corner', 'Corners'], ['off', 'Off']];
const OWN_EFFECT = { name: '', shape: 'cone', look: 'fire', school: '', color: '', size: 30, width: 5, lasting: false }; // what "Make your own" starts with
const MEASURE_LIFE = 2600; // ms a finished measurement stays on the board
const MEASURE_FADE = 700; // ms of that spent fading out
// Brush sizes in screen pixels: [min, max, default]
const BRUSH = { pen: [1, 40, 4], laser: [2, 40, 5], eraser: [8, 120, 24] };
const BRUSH_LABEL = { pen: 'Pencil', laser: 'Magic pencil', eraser: 'Eraser', measure: 'Ruler' };
const BRUSH_TOOLS = [['pen', 'pencil', 'Pencil'], ['laser', 'wand', 'Magic'], ['eraser', 'eraser', 'Eraser'], ['measure', 'ruler', 'Ruler']];
// Softness 0 (hard edge) .. 100 (very soft); the eraser has none.
const BRUSH_SOFT = { pen: 0, laser: 45 };
const BRUSH_COLOR = { pen: '#e3bd62', laser: '#ff5ccf', measure: '#5ce1ff' };
const HEX6 = /^#[0-9a-f]{6}$/i;

// Status effects shown as small badges on tokens. Exhaustion is a level, shown with its number.
const CONDITION_LIST = [
  { key: 'blinded', label: 'Blinded', icon: 'cBlinded', color: '#b9c3d6' },
  { key: 'charmed', label: 'Charmed', icon: 'cCharmed', color: '#ff6fd2' },
  { key: 'deafened', label: 'Deafened', icon: 'cDeafened', color: '#8fb4e0' },
  { key: 'frightened', label: 'Frightened', icon: 'cFrightened', color: '#b98bff' },
  { key: 'grappled', label: 'Grappled', icon: 'cGrappled', color: '#f0a040' },
  { key: 'incapacitated', label: 'Incapacitated', icon: 'cIncapacitated', color: '#ff5a72' },
  { key: 'invisible', label: 'Invisible', icon: 'cInvisible', color: '#d8f1ff' },
  { key: 'paralyzed', label: 'Paralyzed', icon: 'cParalyzed', color: '#ffe34d' },
  { key: 'petrified', label: 'Petrified', icon: 'cPetrified', color: '#b5aea3' },
  { key: 'poisoned', label: 'Poisoned', icon: 'cPoisoned', color: '#86e04f' },
  { key: 'prone', label: 'Prone', icon: 'cProne', color: '#d9b24a' },
  { key: 'restrained', label: 'Restrained', icon: 'cRestrained', color: '#cf9a6a' },
  { key: 'stunned', label: 'Stunned', icon: 'cStunned', color: '#ffc85c' },
  { key: 'unconscious', label: 'Unconscious', icon: 'cUnconscious', color: '#7d9bff' },
  { key: 'concentrating', label: 'Concentrating', icon: 'cConcentrating', color: '#5ce1ff' }
];
const COND = Object.fromEntries([...CONDITION_LIST, { key: 'exhaustion', label: 'Exhaustion', icon: 'cExhaustion', color: '#ff8a3d' }].map((c) => [c.key, c]));
// Exhaustion is only recorded; what each level means comes from the rules data: the 2014 rule for
// characters that follow the 2014 rules, the 2024 rule for everyone else.
let exhaustionRules = null; // { '2014': {...}, '2024': {...} }
let exhaustionRulesLoading = null;
function exhaustionNote(level, rules = '2024') {
  if (!level) return 'No exhaustion.';
  const rows = exhaustionRules?.[rules === '2014' ? '2014' : '2024']?.levels || [];
  if (!rows.length) return `Level ${level}.`;
  const row = rows.find((r) => r.level === level);
  return `Level ${level}: ${row ? row.effect : 'see the Exhaustion rule'}. Apply the effects yourself.`;
}

// Panels that can be dragged out of the way by their title bar (double-click / double-tap it to put back).
const DRAGGABLE = [
  ['.cb-pop', '.cb-pop-head'],
  ['.cb-init', '.cb-init-head'],
  ['.cb-monsters', '.cb-mon-head'],
  ['.cb-fx', '.cb-mon-head'],
  ['.cb-walls', '.cb-mon-head'],
  ['.cb-gridpop', 'h4'],
  ['.cb-shapes', 'h4'],
  ['.cb-saved', 'h4'],
  ['.cb-players', 'h4'],
  ['.cb-brushpop', 'h4'],

];
const fmtNum = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

// Brush settings per tool (size, softness, colour), kept on this device.
function loadBrush() {
  const b = {
    size: Object.fromEntries(Object.entries(BRUSH).map(([k, [, , d]]) => [k, d])),
    soft: { ...BRUSH_SOFT },
    color: { ...BRUSH_COLOR }
  };
  try {
    const saved = JSON.parse(localStorage.getItem('oracle.brush') || '{}');
    for (const k of Object.keys(BRUSH)) if (Number.isFinite(saved[k])) b.size[k] = clamp(saved[k], BRUSH[k][0], BRUSH[k][1]);
    for (const k of Object.keys(BRUSH_SOFT)) if (Number.isFinite(saved.soft?.[k])) b.soft[k] = clamp(saved.soft[k], 0, 100);
    for (const k of Object.keys(BRUSH_COLOR)) if (HEX6.test(saved.color?.[k] || '')) b.color[k] = saved.color[k];
  } catch { /* storage blocked */ }
  return b;
}

function hexRgb(hex) {
  const h = String(hex || '#000000').replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6), 16) || 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
// amount > 0 lightens toward white, < 0 darkens toward black
function shade(hex, amount, alpha = 1) {
  const [r, g, b] = hexRgb(hex);
  const t = amount < 0 ? 0 : 255;
  const p = Math.abs(amount);
  const mix = (c) => Math.round((t - c) * p + c);
  return `rgba(${mix(r)},${mix(g)},${mix(b)},${alpha})`;
}

export class CombatBoard {
  constructor(root, ctx) {
    this.root = root;
    this.ctx = ctx; // { isDM, playerId, characterId, send, toast, sendRoll, api, upload, confirm }
    this.state = null;
    this.view = { scale: 1, ox: 0, oy: 0 };
    this.tool = 'move';
    this.brush = loadBrush();
    this.brushTab = 'pen';
    this.images = new Map();
    this.lasers = new Map();
    this.pointers = new Map();
    this.gesture = null;
    this.selected = null; // { kind: 'token' | 'element', id }
    this.multi = []; // several selected items: [{ kind, id }]
    this.savedBoards = null;
    this.history = [];
    this.dirty = true;
    this.visible = false;
    this.fitted = false;
    this.monsterCache = new Map();
    this.fx = new EffectLayer();
    this.sounds = effectSounds;
    this.sounds.allowed = ctx.soundOn;
    this.fx.onCue = (phase, e, how) => { if (this.visible) this.sounds.cue(phase, e, how); };
    this.aim = null; // the effect being aimed: { spec, token, a, p }
    this.measures = new Map(); // sid -> { a, b, color, doneAt, seen }
    this.badgeImgs = new Map();
    this.sizes = this.brush.size;
    this.hover = null;
    this.openSecs = {}; // which collapsible sections of the token menu are open
    this.popMore = false; // the token menu's extra settings (under the arrow) are shown
    this.build();
    const loop = () => {
      requestAnimationFrame(loop);
      const vid = this.mapVid?.ready && !this.mapVid.el.paused && !this.mapVid.frameCallback;
      if (this.visible && (this.dirty || vid || this.fx.active || this.lasers.size || this.measures.size)) this.render();
    };
    requestAnimationFrame(loop);
  }

  get isDM() { return this.ctx.isDM(); }
  get color() { return this.brush.color.pen; } // pencil colour; also used for new shapes and measuring
  send(action, data = {}) { return this.ctx.send({ type: 'combat', action, ...data }); }
  get grid() { return { ...DEFAULT_GRID, ...(this.state?.grid || {}) }; }

  // =========================================================================
  // Undo
  // =========================================================================

  record(label, undo) {
    this.history.push({ label, undo });
    if (this.history.length > HISTORY_MAX) this.history.shift();
    this.paintUndo();
  }

  undo() {
    const step = this.history.pop();
    this.paintUndo();
    if (!step) return this.ctx.toast('Nothing to undo.');
    step.undo();
    this.dirty = true;
    this.ctx.toast(`Undone: ${step.label}`);
    return undefined;
  }

  paintUndo() {
    const b = this.root.querySelector('[data-act="undo"]');
    if (b) b.disabled = !this.history.length;
  }

  // Send a token change and remember how to put it back.
  patchToken(t, patch, label) {
    const prev = {};
    for (const k of Object.keys(patch)) prev[k] = t[k];
    this.send('tokenUpdate', { id: t.id, patch });
    this.record(label, () => this.send('tokenUpdate', { id: t.id, patch: prev }));
  }

  patchElement(el, patch, label) {
    const prev = {};
    for (const k of Object.keys(patch)) prev[k] = el[k];
    Object.assign(el, patch);
    this.send('elementUpdate', { id: el.id, patch });
    this.record(label, () => {
      const cur = this.findElement(el.id);
      if (cur) Object.assign(cur, prev);
      this.send('elementUpdate', { id: el.id, patch: prev });
    });
  }

  // =========================================================================
  // DOM
  // =========================================================================

  build() {
    const dm = this.isDM;
    this.root.innerHTML = `
      <canvas class="cb-canvas"></canvas>
      <div class="cb-tools frame slim${dm ? ' dm' : ''}">
        <button class="cb-tool on" data-tool="move" title="Move and select (Shift-drag to select several)">${icon('hand')}</button>
        <button class="cb-tool" data-tool="select" title="Drag a box to select several">${icon('select')}</button>
        <button class="cb-tool" data-tool="pen" title="Draw">${icon('pencil')}</button>
        <button class="cb-tool" data-tool="laser" title="Fading pointer">${icon('wand')}</button>
        <button class="cb-tool" data-tool="eraser" title="Erase drawings">${icon('eraser')}</button>
        <button class="cb-tool" data-tool="measure" title="Measure distance">${icon('ruler')}</button>
        <button class="cb-tool cb-brushbtn" data-act="brush" title="Brush: size, softness and colour"><i></i></button>
        <button class="cb-tool" data-act="undo" title="Undo (Ctrl+Z)" disabled>${icon('undo')}</button>
        <span class="cb-sep"></span>
        <button class="cb-tool" data-act="effects" title="Spell and attack effects">${icon('flame')}</button>
        ${dm ? `
          <button class="cb-tool" data-act="monsters" title="Monsters and encounters">${icon('skull')}</button>
          <button class="cb-tool" data-act="players" title="Player tokens">${icon('token')}</button>
          <button class="cb-tool" data-act="grid" title="Board: grid and battle map image">${icon('grid')}</button>` : `
          <button class="cb-tool" data-act="token" title="Insert my token">${icon('token')}</button>
          <button class="cb-tool" data-act="tokenImage" title="Upload my token image">${icon('image')}</button>`}
        <button class="cb-tool" data-act="addImage" title="Insert an image onto the board">${icon('imagePlus')}</button>
        <button class="cb-tool" data-act="shapes" title="Insert a shape">${icon('shapes')}</button>
        ${dm ? `<button class="cb-tool" data-act="fog" title="Hide part of the board from players">${icon('cloud')}</button>
          <button class="cb-tool" data-act="walls" title="Walls, doors and what players can see">${icon('fxWall')}</button>
          <button class="cb-tool" data-act="note" title="Add a note only you see">${icon('note')}</button>` : ''}
        <span class="cb-sep"></span>
        ${dm ? `<button class="cb-tool" data-act="saved" title="Save or load a battle">${icon('save')}</button>
          <button class="cb-tool" data-act="clear" title="Clear all drawings">${icon('trash')}</button>` : ''}
        <button class="cb-tool cb-zoom" data-act="zoomIn" title="Zoom in">${icon('plus')}</button>
        <button class="cb-tool cb-zoom" data-act="zoomOut" title="Zoom out">${icon('minus')}</button>
        <button class="cb-tool" data-act="fit" title="Fit board">${icon('target')}</button>
      </div>
      <div class="cb-shapes frame slim hidden">
        <h4>${icon('shapes')} Shapes</h4>
        <div class="cb-shape-row">
          <button data-shape="rect" title="Rectangle">${icon('shRect')}</button>
          <button data-shape="ellipse" title="Circle / ellipse">${icon('shEllipse')}</button>
          <button data-shape="triangle" title="Triangle">${icon('shTriangle')}</button>
          <button data-shape="line" title="Line / wall">${icon('shLine')}</button>
        </div>
        ${dm ? '<label class="check"><input type="checkbox" data-shape-fog /> Hiding element?</label>' : ''}
      </div>
      <div class="cb-saved frame slim hidden"></div>
      ${dm ? '<div class="cb-cue hidden" role="dialog" aria-label="Note"></div>' : ''}
      <div class="cb-saved cb-players frame slim hidden"></div>
      <div class="cb-brushpop frame slim hidden">
        <h4>${icon('brush')} Brush</h4>
        <div class="cb-seg cb-brush-tabs" role="tablist" aria-label="Tool">
          ${BRUSH_TOOLS.map(([k, ic, label]) => `<button type="button" role="tab" data-btool="${k}" title="${BRUSH_LABEL[k]}">${icon(ic)}<span>${label}</span></button>`).join('')}
        </div>
        <div class="cb-brush-prev" aria-hidden="true"><i data-bprev></i></div>
        <label class="cb-row cb-colorrow"><span>Size</span><input type="range" step="1" data-bsize aria-label="Brush size" /><b data-bsize-text></b></label>
        <label class="cb-row cb-colorrow" data-bsoft-row><span>Softness</span><input type="range" min="0" max="100" step="5" data-bsoft aria-label="Softness" /><b data-bsoft-text></b></label>
        <div class="cb-brush-colors" data-bcolor-row>
          ${COLORS.map((c) => `<button type="button" class="cb-dot" data-bcolor="${c}" style="background:${c}" title="${c}"></button>`).join('')}
          <label class="cb-dot cb-dot-custom" title="Custom colour"><input type="color" data-bcolor-custom value="#e3bd62" /></label>
        </div>
        <div class="cb-row cb-feet" data-feet-row><span>One square</span>
          <button class="icon-btn sm" data-feet-step="-5" title="5 ft less">${icon('minus')}</button>
          <input class="input cb-amt" type="number" min="1" max="1000" step="any" inputmode="decimal" data-feet aria-label="Feet per square" />
          <b>ft</b>
          <button class="icon-btn sm" data-feet-step="5" title="5 ft more">${icon('plus')}</button></div>
        <div class="cb-row cb-snaprow" data-mmode-row><span>Count</span>
          <div class="cb-seg" role="radiogroup" aria-label="How the ruler counts distance">
            <button type="button" role="radio" data-mmode="squares" title="Every square is one step, diagonals too">Squares</button>
            <button type="button" role="radio" data-mmode="exact" title="The straight-line distance between the two points">Exact</button></div></div>
        <p class="cb-note" data-bnote></p>
      </div>
      <div class="cb-gridpop frame slim hidden">
        <h4>${icon('grid')} Board</h4>
        <label class="check"><input type="checkbox" data-grid-show /> Show grid</label>
        <div class="cb-row"><span>Cell size</span>
          <button class="icon-btn sm" data-grid-step="-1" title="Smaller (1)">${icon('minus')}</button>
          <input class="input cb-amt" type="number" min="20" max="400" step="0.5" inputmode="decimal" data-grid-size aria-label="Cell size" />
          <button class="icon-btn sm" data-grid-step="1" title="Bigger (1)">${icon('plus')}</button></div>
        <div class="cb-row cb-shiftrow"><span>Across</span>
          <button class="icon-btn sm" data-grid-nudge="ox" data-d="-1" title="Left">${icon('chevLeft')}</button>
          <input type="range" min="0" step="0.5" data-grid-shift="ox" aria-label="Shift the grid across" />
          <button class="icon-btn sm" data-grid-nudge="ox" data-d="1" title="Right">${icon('chevRight')}</button>
          <b data-grid-shift-text="ox"></b></div>
        <div class="cb-row cb-shiftrow"><span>Down</span>
          <button class="icon-btn sm" data-grid-nudge="oy" data-d="-1" title="Up">${icon('chevLeft', 'up')}</button>
          <input type="range" min="0" step="0.5" data-grid-shift="oy" aria-label="Shift the grid down" />
          <button class="icon-btn sm" data-grid-nudge="oy" data-d="1" title="Down">${icon('chevRight', 'down')}</button>
          <b data-grid-shift-text="oy"></b></div>
        <p class="cb-note">To match a map's own grid: set the cell size until the squares match, then shift the lines across and down onto the map's lines.</p>
        <div class="cb-row cb-snaprow"><span>Snap tokens</span>
          <div class="cb-seg" role="radiogroup" aria-label="Snap tokens to">${SNAP_MODES.map(([k, l]) => `<button type="button" role="radio" data-grid-snap="${k}">${l}</button>`).join('')}</div></div>
        <p class="cb-note" data-snap-note></p>
        <label class="cb-row cb-colorrow"><span>Grid colour</span><input type="color" data-grid-color /></label>
        <label class="cb-row cb-colorrow"><span>Grid opacity</span><input type="range" min="0" max="100" step="1" data-grid-opacity /><b data-grid-opacity-text></b></label>
        <label class="cb-row cb-colorrow" data-bg-row><span>Background</span><input type="color" data-grid-bg /></label>
        <p class="cb-note" data-bg-note>Background colour applies to grid and whiteboard boards; an imported map covers it.</p>
        <div class="cb-mapimg">
          <span class="cb-row"><span>Background image</span></span>
          <div class="cb-map-preview" data-map-preview></div>
          <div class="cb-actions">
            <button class="btn sm" data-map-pick>${icon('image')} <span data-map-pick-label>Add image</span></button>
            <button class="btn sm" data-map-match title="Find the grid printed on the map and line this grid up with it">${icon('grid')} Match grid</button>
            <button class="btn sm" data-map-clear>${icon('trash')} Remove</button>
          </div>
          <p class="cb-note">The board takes the image's shape; tokens, drawings and shapes keep their places relative to it. A map with its own grid gets this grid lined up with it (Match grid does it again).</p>
        </div>
      </div>
      <div class="cb-init frame slim hidden">
        <div class="cb-init-head">
          <span class="cb-init-title">${icon('hourglass')} Initiative</span>
          ${dm ? `<button class="icon-btn sm ghost" data-init="prev" title="Previous turn">${icon('chevLeft')}</button>
          <button class="icon-btn sm ghost" data-init="next" title="Next turn">${icon('chevRight')}</button>
          <button class="icon-btn sm ghost" data-init="clear" title="Clear order">${icon('trash')}</button>` : ''}
          <button class="icon-btn sm ghost" data-init="fold" title="Collapse">${icon('minus')}</button>
        </div>
        <div class="cb-round hidden" aria-live="polite"></div>
        <div class="cb-collecting hidden">${icon('d20')} Adding every roll</div>
        <ol class="cb-init-list"></ol>
      </div>
      <div class="cb-pop frame slim hidden"></div>
      ${dm ? '<div class="cb-monsters frame hidden"></div>' : ''}
      <div class="cb-fx frame hidden"></div>
      ${dm ? `<div class="cb-walls frame hidden"></div>
      <div class="cb-aim cb-wallbar frame slim hidden" role="status"><span data-wall-text></span><button type="button" class="btn sm" data-wall-done>Done</button></div>` : ''}
      <div class="cb-aim cb-aimbar frame slim hidden" role="status"><span data-aim-text></span><button type="button" class="btn sm" data-aim-cancel>Cancel</button></div>
      <input type="file" accept="image/*" class="hidden" data-file />`;

    this.canvas = this.root.querySelector('.cb-canvas');
    this.g = this.canvas.getContext('2d');
    this.pop = this.root.querySelector('.cb-pop');
    this.initBox = this.root.querySelector('.cb-init');
    this.fileInput = this.root.querySelector('[data-file]');

    new ResizeObserver(() => this.resize()).observe(this.root);

    this.root.querySelector('.cb-tools').addEventListener('click', (e) => this.onToolbar(e));
    const bp = this.root.querySelector('.cb-brushpop');
    bp.addEventListener('click', (e) => {
      const t = e.target.closest('[data-btool]');
      if (t) {
        this.brushTab = t.dataset.btool;
        this.setTool(this.brushTab);
        return this.syncBrushPop();
      }
      const c = e.target.closest('[data-bcolor]');
      if (c) this.setBrush('color', c.dataset.bcolor);
      return undefined;
    });
    bp.addEventListener('input', (e) => {
      if (e.target.matches('[data-bsize]')) this.setBrush('size', Number(e.target.value));
      else if (e.target.matches('[data-bsoft]')) this.setBrush('soft', Number(e.target.value));
      else if (e.target.matches('[data-bcolor-custom]')) this.setBrush('color', e.target.value);
    });
    const mp = bp; // the ruler's scale lives in the brush panel
    const setFeet = (v) => {
      const feet = Math.round(clamp(Number(v) || 5, 1, 1000) * 10) / 10;
      if (this.state) this.state.grid = { ...this.grid, feet };
      this.send('scale', { feet });
      this.syncMeasure();
    };
    mp.addEventListener('change', (e) => { if (e.target.matches('[data-feet]')) setFeet(e.target.value); });
    mp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('[data-feet]')) e.target.blur(); });
    mp.addEventListener('click', (e) => {
      const b = e.target.closest('[data-feet-step]');
      if (b) setFeet(Math.max(1, (this.grid.feet || 5) + Number(b.dataset.feetStep)));
      const mm = e.target.closest('[data-mmode]');
      if (mm) {
        if (this.state) this.state.grid = { ...this.grid, measure: mm.dataset.mmode };
        this.send('scale', { measure: mm.dataset.mmode });
        this.syncMeasure();
      }
    });
    // Collapsible parts of the token menu remember whether they were open.
    this.root.querySelector('.cb-pop').addEventListener('toggle', (e) => {
      if (e.target.dataset?.sec) this.openSecs[e.target.dataset.sec] = e.target.open;
      this.placePop();
    }, true);
    this.paintSizeBtn();
    this.wireGridPop();
    this.root.querySelector('.cb-shapes').addEventListener('click', (e) => {
      const b = e.target.closest('[data-shape]');
      if (!b) return;
      const fog = this.root.querySelector('[data-shape-fog]')?.checked || false;
      this.addShape(b.dataset.shape, fog);
      this.root.querySelector('.cb-shapes').classList.add('hidden');
    });
    this.root.querySelector('.cb-saved').addEventListener('click', (e) => this.onSaved(e));
    this.root.querySelector('.cb-players').addEventListener('click', (e) => this.onPlayers(e));
    this.initBox.addEventListener('click', (e) => {
      const b = e.target.closest('[data-init]');
      if (b) {
        if (b.dataset.init === 'fold') return this.initBox.classList.toggle('folded');
        if (b.dataset.init === 'clear') {
          this.ctx.confirm('Clear Initiative', 'Remove everyone from the initiative order?').then((ok) => ok && this.send('init', { op: 'clear' }));
          return;
        }
        return this.send('init', { op: b.dataset.init });
      }
      const rm = e.target.closest('[data-init-rm]');
      if (rm) return this.send('init', { op: 'remove', id: rm.dataset.initRm });
      const nm = e.target.closest('[data-edit-name]');
      if (nm && this.isDM && !nm.querySelector('input')) this.editInitName(nm);
      return undefined;
    });
    this.initBox.addEventListener('pointerdown', (e) => this.onInitDrag(e));
    for (const [sel, handle] of DRAGGABLE) this.makeDraggable(sel, handle);

    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => this.onDown(e));
    c.addEventListener('pointermove', (e) => this.onMove(e));
    c.addEventListener('pointerup', (e) => this.onUp(e));
    c.addEventListener('pointercancel', (e) => this.onUp(e, true));
    window.addEventListener('fontschanged', () => { this.dirty = true; });
    c.addEventListener('pointerleave', () => { if (this.hover) { this.hover = null; this.dirty = true; } });
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = c.getBoundingClientRect();
      const dy = clamp(e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY, -120, 120);
      this.zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-dy * 0.0012));
    }, { passive: false });
    c.addEventListener('contextmenu', (e) => e.preventDefault());

    this.fileInput.addEventListener('change', () => this.onFile());
    this.root.querySelector('[data-aim-cancel]').addEventListener('click', () => this.stopAim());
    this.wireFx();
    this.wireWalls();
    this.wireNotes();

    // Keyboard: Ctrl/Cmd+Z undo, Ctrl/Cmd+D duplicate, Delete removes the selection.
    window.addEventListener('keydown', (e) => {
      if (this.visible && e.key === 'Escape' && this.aim) { this.stopAim(); return; }
      if (this.visible && e.key === 'Escape' && this.noteOpen) { this.closeNote(); return; }
      if (this.visible && e.key === 'Escape' && this.notePlacing) { this.aimNote(false); return; }
      if (this.visible && e.key === 'Escape' && this.wallTool) {
        if (this.chain) { this.chain = null; this.dirty = true; } else this.setWallTool(null);
        return;
      }
      if (!this.visible || e.target.closest?.('input, textarea, select, [contenteditable]')) return;
      if (document.querySelector('.modal-back')) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); this.undo(); }
      else if (mod && e.key.toLowerCase() === 'd' && (this.selected || this.multi.length)) { e.preventDefault(); this.duplicateSelected(); }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && (this.selected || this.multi.length)) { e.preventDefault(); this.removeSelected(); }
      else if (mod && e.key.toLowerCase() === 'a' && this.isDM) { e.preventDefault(); this.selectAll(); }
      else if (e.key === 'Escape' && (this.selected || this.multi.length)) this.closePop();
    });
  }

  wireGridPop() {
    const gp = this.root.querySelector('.cb-gridpop');
    // Snapshot before a change so the committed change can be undone.
    let before = null;
    const snap = () => { if (!before) before = { ...this.grid }; };
    const commit = (label) => {
      const prev = before;
      before = null;
      if (!prev) return;
      const { show, size, color, opacity, bg, ox, oy, snap: snapTo = 'auto' } = prev;
      this.record(label, () => this.send('grid', { show, size, color, opacity, bg, ox, oy, snap: snapTo }));
    };
    gp.addEventListener('pointerdown', snap);
    gp.addEventListener('focusin', snap);
    gp.addEventListener('input', (e) => {
      snap();
      if (e.target.matches('[data-grid-opacity]')) {
        const opacity = Number(e.target.value) / 100;
        gp.querySelector('[data-grid-opacity-text]').textContent = `${e.target.value}%`;
        this.state.grid = { ...this.grid, opacity };
        this.dirty = true;
        clearTimeout(this.gridTimer);
        this.gridTimer = setTimeout(() => this.send('grid', { opacity }), 80);
      }
      if (e.target.matches('[data-grid-color]')) { this.state.grid = { ...this.grid, color: e.target.value }; this.dirty = true; }
      if (e.target.matches('[data-grid-bg]')) { this.state.grid = { ...this.grid, bg: e.target.value }; this.dirty = true; }
      if (e.target.matches('[data-grid-shift]')) {
        const k = e.target.dataset.gridShift;
        const v = Number(e.target.value) || 0;
        this.state.grid = { ...this.grid, [k]: v };
        gp.querySelector(`[data-grid-shift-text="${k}"]`).textContent = fmtNum(v);
        this.dirty = true;
        clearTimeout(this.gridTimer);
        this.gridTimer = setTimeout(() => this.send('grid', { [k]: v }), 60);
      }
    });
    gp.addEventListener('change', (e) => {
      snap();
      if (e.target.matches('[data-grid-show]')) { this.send('grid', { show: e.target.checked }); commit('Grid shown/hidden'); }
      if (e.target.matches('[data-grid-color]')) { this.send('grid', { color: e.target.value }); commit('Grid colour'); }
      if (e.target.matches('[data-grid-bg]')) { this.send('grid', { bg: e.target.value }); commit('Background colour'); }
      if (e.target.matches('[data-grid-opacity]')) { this.send('grid', { opacity: Number(e.target.value) / 100 }); commit('Grid opacity'); }
      if (e.target.matches('[data-grid-shift]')) { this.send('grid', { [e.target.dataset.gridShift]: Number(e.target.value) || 0 }); commit('Shift grid'); }
      if (e.target.matches('[data-grid-size]')) {
        const size = clamp(Number(e.target.value) || this.grid.size, 20, 400);
        this.send('grid', { size });
        commit('Grid size');
      }
    });
    gp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('[data-grid-size]')) e.target.blur(); });
    gp.addEventListener('click', (e) => {
      if (e.target.closest('[data-map-pick]')) {
        this.uploadFor = { kind: 'map' };
        this.fileInput.accept = 'image/*,video/mp4,video/webm';
        this.fileInput.click();
        this.fileInput.accept = 'image/*';
        return;
      }
      if (e.target.closest('[data-map-clear]')) return this.setBoardImage(null);
      if (e.target.closest('[data-map-match]') && this.state?.mapUrl) {
        const im = this.images.get(this.state.mapUrl);
        return this.matchGridToMap(this.state.mapUrl, im?.naturalWidth ? { w: im.naturalWidth, h: im.naturalHeight } : null).then(() => this.syncGridPop());
      }
      const sn = e.target.closest('[data-grid-snap]');
      if (sn && this.state) {
        if ((this.grid.snap || 'auto') === sn.dataset.gridSnap) return;
        snap();
        this.state.grid = { ...this.grid, snap: sn.dataset.gridSnap };
        this.syncGridPop();
        this.send('grid', { snap: sn.dataset.gridSnap });
        commit('Token snapping');
        return;
      }
      const n = e.target.closest('[data-grid-nudge]');
      if (n && this.state) {
        snap();
        const k = n.dataset.gridNudge;
        const s = this.grid.size;
        const v = ((((this.grid[k] || 0) + Number(n.dataset.d)) % s) + s) % s;
        this.state.grid = { ...this.grid, [k]: v };
        this.syncGridPop();
        this.dirty = true;
        this.send('grid', { [k]: v });
        commit('Shift grid');
        return;
      }
      const b = e.target.closest('[data-grid-step]');
      if (!b || !this.state) return;
      snap();
      this.send('grid', { size: this.grid.size + Number(b.dataset.gridStep) });
      commit('Grid size');
    });
  }

  // =========================================================================
  // State
  // =========================================================================

  setState(combat) {
    const boardChanged = !this.state || this.state.board?.w !== combat.board?.w || this.state.board?.h !== combat.board?.h || this.state.mapUrl !== combat.mapUrl;
    if (!this.state || this.state.startedAt !== combat.startedAt) { this.history = []; this.noteDraft = null; this.images.clear(); } // a new combat starts with a clean undo history
    const { sight } = this.state || {};
    this.state = { elements: [], effects: [], ...combat, sight, grid: { ...DEFAULT_GRID, ...combat.grid } };
    this.setSight(combat.sight);
    if (this.isDM) this.setNotes(combat.notes);
    if (boardChanged) this.fitted = false;
    if (combat.mapUrl) this.image(combat.mapUrl);
    if (this.selected && !this.selectedObject()) this.closePop();
    this.syncGridPop();
    this.syncMeasure();
    this.renderInit();
    this.renderPlayers();
    this.paintUndo();
    this.fx.setLasting(this.state.effects);
    this.setFxColors(this.state.effectColors);
    this.dirty = true;
    if (!this.fitted) this.fit();
    // Player tokens show the sheet's exhaustion level; whoever controls a token keeps it in step.
    for (const t of this.state.tokens || []) {
      if (t.kind === 'player' && t.characterId && this.canControl(t) && !this.vitalsCache?.[t.characterId]) this.loadVitals(t.characterId);
    }
  }

  handle(msg) {
    const st = this.state;
    if (!st) return;
    switch (msg.type) {
      case 'tokenUpdate': {
        const i = st.tokens.findIndex((t) => t.id === msg.token.id);
        if (i >= 0) {
          // Keep a token being dragged locally where the hand is.
          const dragging = this.gesture?.kind === 'drag' && this.gesture.token.id === msg.token.id;
          const turning = this.gesture?.kind === 'rotate' && this.gesture.id === msg.token.id;
          st.tokens[i] = dragging ? { ...msg.token, x: st.tokens[i].x, y: st.tokens[i].y } : msg.token;
          if (dragging) this.gesture.token = st.tokens[i];
          if (turning) st.tokens[i].rot = this.gesture.rot;
          if (turning) break;
        } else {
          st.tokens.push(msg.token);
          const t = msg.token;
          if (t.kind === 'player' && t.characterId && this.canControl(t) && !this.vitalsCache?.[t.characterId]) this.loadVitals(t.characterId);
        }
        if (this.isSelected('token', msg.token.id)) this.openPop(true);
        this.renderPlayers();
        break;
      }
      case 'tokenMove': {
        const t = st.tokens.find((k) => k.id === msg.id);
        if (!t) break;
        const g = this.gesture;
        const mine = g?.kind === 'drag' && g.token.id === t.id ? g : g?.kind === 'dragMulti' ? g.items.find((it) => it.kind === 'token' && it.obj.id === t.id) : null;
        // The server's answer to a player's own drag: held at a wall, the token waits there for the hand.
        if (mine && msg.held !== undefined) {
          mine.held = msg.held;
          if (msg.held) { t.x = msg.x; t.y = msg.y; }
        } else if (!mine && !msg.live) { t.x = msg.x; t.y = msg.y; }
        break;
      }
      case 'tokenRemove':
        st.tokens = st.tokens.filter((t) => t.id !== msg.id);
        this.pruneMulti();
        if (this.isSelected('token', msg.id)) this.closePop();
        this.renderPlayers();
        break;
      case 'elements':
        st.elements = msg.elements;
        this.pruneMulti();
        if (this.selected?.kind === 'element' && !this.selectedObject()) this.closePop();
        else if (this.selected?.kind === 'element') this.openPop(true);
        break;
      case 'elementUpdate': {
        const busy = this.gesture && this.gesture.el?.id === msg.element.id;
        if (busy) break;
        const i = st.elements.findIndex((e) => e.id === msg.element.id);
        if (i >= 0) st.elements[i] = msg.element;
        else st.elements.push(msg.element);
        if (this.isSelected('element', msg.element.id)) this.openPop(true);
        break;
      }
      case 'stroke': if (!st.strokes.some((s) => s.id === msg.stroke.id)) st.strokes.push(msg.stroke); break;
      case 'strokesAdd': {
        const have = new Set(st.strokes.map((s) => s.id));
        for (const s of msg.strokes) if (!have.has(s.id)) st.strokes.push(s);
        break;
      }
      case 'strokeRemove': {
        const ids = new Set(msg.ids);
        st.strokes = st.strokes.filter((s) => !ids.has(s.id));
        break;
      }
      case 'strokesClear': st.strokes = []; break;
      case 'grid': st.grid = { ...DEFAULT_GRID, ...msg.grid }; this.syncGridPop(); this.syncMeasure(); break;
      case 'measure': {
        const prev = this.measures.get(msg.sid);
        this.measures.set(msg.sid, { a: msg.a, b: msg.b, color: msg.color, doneAt: msg.done ? (prev?.doneAt || performance.now()) : 0, seen: performance.now() });
        break;
      }
      case 'laser': {
        let l = this.lasers.get(msg.sid);
        if (!l || msg.start) { l = { color: msg.color, width: msg.width || 5, soft: msg.soft ?? 45, pts: [] }; this.lasers.set(msg.sid, l); }
        const now = performance.now();
        for (const [x, y] of msg.points) l.pts.push({ x, y, t: now });
        break;
      }
      case 'sight': {
        // Tokens in hand stay the same objects, where the hand is.
        const held = new Map((this.gesture?.items?.filter((i) => i.kind === 'token').map((i) => i.obj) || [this.gesture?.token]).filter(Boolean).map((t) => [t.id, t]));
        if (msg.tokens) {
          st.tokens = msg.tokens.map((t) => held.get(t.id) || t);
          this.pruneMulti();
          if (this.selected?.kind === 'token' && !this.selectedObject()) this.closePop();
        }
        if (msg.live) { this.followSight(msg.sight); break; }
        this.setSight(msg.sight);
        if (msg.initiative) { st.initiative = msg.initiative; this.renderInit(); }
        break;
      }
      case 'effect':
        this.fx.play(msg.effect);
        if (msg.effect.lasting) { st.effects.push(msg.effect); this.paintFxPlaced(); }
        break;
      case 'notes': this.setNotes(msg.notes); break;
      case 'effectColors': this.setFxColors(msg.colors); break;
      case 'effects': st.effects = msg.effects; this.fx.setLasting(st.effects); this.paintFxPlaced(); break;
      case 'initiative': st.initiative = msg.initiative; this.renderInit(); break;
      case 'savedBoards': this.savedBoards = msg.boards; this.renderSaved(); return;
      default: return;
    }
    this.dirty = true;
  }

  image(url) {
    if (!url) return null;
    let img = this.images.get(url);
    if (!img) {
      img = new Image();
      img.onload = () => { this.dirty = true; };
      img.src = url;
      this.images.set(url, img);
    }
    return img.complete && img.naturalWidth ? img : null;
  }

  findToken(id) { return this.state?.tokens.find((t) => t.id === id) || null; }
  findElement(id) { return this.state?.elements.find((e) => e.id === id) || null; }
  isSelected(kind, id) { return this.selected?.kind === kind && this.selected.id === id; }
  selectedObject() {
    if (!this.selected) return null;
    return this.selected.kind === 'token' ? this.findToken(this.selected.id) : this.findElement(this.selected.id);
  }

  // ---- A looping video as the battle map ----
  // The still picture (mapUrl) is drawn until the video can play straight through; then the video
  // is drawn instead, frame by frame. Where it cannot play (unsupported file, a phone in low-power
  // or data-saver mode, reduced motion) the still picture stays.
  mapVideo(url) {
    if (this.mapVid?.url === url) return this.mapVid.ready ? this.mapVid.el : null;
    this.dropMapVideo();
    if (!url) return null;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || navigator.connection?.saveData) {
      this.mapVid = { url, el: null, ready: false };
      return null;
    }
    const el = document.createElement('video');
    el.className = 'cb-map-video';
    el.muted = true;
    el.defaultMuted = true;
    el.loop = true;
    el.playsInline = true;
    el.preload = 'auto';
    for (const a of ['muted', 'playsinline', 'loop']) el.setAttribute(a, '');
    el.setAttribute('aria-hidden', 'true');
    const v = { url, el, ready: false, canPlay: false, playing: false, frameCallback: false };
    this.mapVid = v;
    const check = () => {
      if (this.mapVid !== v || v.ready || !v.canPlay || !v.playing) return;
      v.ready = true;
      this.dirty = true;
      // Redraw on each new video frame where the browser can say when one is ready.
      if (typeof el.requestVideoFrameCallback === 'function') {
        v.frameCallback = true;
        const next = () => { if (this.mapVid !== v) return; this.dirty = true; el.requestVideoFrameCallback(next); };
        el.requestVideoFrameCallback(next);
      }
    };
    el.addEventListener('canplaythrough', () => { v.canPlay = true; check(); });
    el.addEventListener('playing', () => { v.playing = true; check(); });
    el.addEventListener('error', () => { if (this.mapVid === v) { v.failed = true; this.dirty = true; } });
    this.root.appendChild(el); // phones only keep a video's frames fresh while it is in the page
    el.src = url;
    if (this.visible) el.play().catch(() => { v.failed = true; });
    return null;
  }

  dropMapVideo() {
    const el = this.mapVid?.el;
    this.mapVid = null;
    if (!el) return;
    try { el.pause(); } catch { /* ignore */ }
    el.removeAttribute('src');
    try { el.load(); } catch { /* frees the download */ }
    el.remove();
  }

  show() {
    if (this.mapVid?.el && !this.mapVid.failed) this.mapVid.el.play().catch(() => {});
    this.visible = true;
    this.root.classList.remove('hidden', 'leaving');
    void this.root.offsetWidth;
    this.root.classList.add('on');
    this.resize();
  }

  hide(done) {
    this.closePop();
    this.closeNote();
    this.root.classList.remove('on');
    this.root.classList.add('leaving');
    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => {
      this.visible = false;
      try { this.mapVid?.el?.pause(); } catch { /* ignore */ }
      this.root.classList.add('hidden');
      this.root.classList.remove('leaving');
      done?.();
    }, 1100);
  }

  // =========================================================================
  // View
  // =========================================================================

  // ---- Movable panels ----

  // Any spot of the panel that does nothing else picks it up (its title bar, gaps, labels, notes).
  // On touch screens a panel that scrolls keeps vertical swipes in its body for scrolling.
  makeDraggable(sel, handleSel) {
    const el = this.root.querySelector(sel);
    if (!el) return;
    const ACTIVE = 'button, input, select, textarea, a, label, summary, [data-edit-name], [data-grip], [contenteditable], .cb-init-list li, .cb-map-preview';
    const isHandle = (t) => el.contains(t) && !t.closest(ACTIVE);
    const scrollBox = () => [el, ...el.querySelectorAll('.cb-init-list, .card-list')].find((x) => x.scrollHeight > x.clientHeight + 2);
    const syncScroll = () => el.classList.toggle('scrolls', Boolean(scrollBox()));
    new ResizeObserver(syncScroll).observe(el);
    new MutationObserver(syncScroll).observe(el, { childList: true, subtree: true });
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !isHandle(e.target)) return;
      // On a scrolling panel, a touch inside the body scrolls it; the title bar still drags.
      if (e.pointerType !== 'mouse' && el.classList.contains('scrolls') && !e.target.closest(handleSel)) return;
      e.preventDefault();
      const rr = this.root.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const off = { x: e.clientX - r.left, y: e.clientY - r.top };
      let moved = false;
      const move = (ev) => {
        if (ev.pointerId !== e.pointerId) return;
        if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return;
        if (!moved) {
          moved = true;
          el.style.width = `${r.width}px`;
          el.classList.add('dragged', 'dragging');
        }
        ev.preventDefault();
        this.setPanelPos(el, ev.clientX - rr.left - off.x, ev.clientY - rr.top - off.y);
      };
      const up = (ev) => {
        if (ev.pointerId !== e.pointerId) return;
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        el.classList.remove('dragging');
      };
      window.addEventListener('pointermove', move, { passive: false });
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    });
    // Double-click (or double-tap) the title bar to put the panel back where it normally opens.
    el.addEventListener('dblclick', (e) => {
      if (!isHandle(e.target) || !el.classList.contains('dragged')) return;
      el.classList.remove('dragged');
      el.style.width = '';
      el.style.removeProperty('--drag-x');
      el.style.removeProperty('--drag-y');
      if (el === this.pop) this.placePop();
    });
  }

  // Keep a moved panel's title bar on screen.
  setPanelPos(el, x, y) {
    const w = el.offsetWidth || 260;
    const nx = clamp(x, 0, Math.max(0, this.cw - w));
    const ny = clamp(y, 0, Math.max(0, this.ch - (this.isPhone() ? 176 : 136))); // title stays above the dice bar
    el.style.setProperty('--drag-x', `${Math.round(nx)}px`);
    el.style.setProperty('--drag-y', `${Math.round(ny)}px`);
  }

  clampPanels() {
    for (const [sel] of DRAGGABLE) {
      const el = this.root.querySelector(sel);
      if (el?.classList.contains('dragged')) {
        this.setPanelPos(el, parseFloat(el.style.getPropertyValue('--drag-x')) || 0, parseFloat(el.style.getPropertyValue('--drag-y')) || 0);
      }
    }
  }

  resize() {
    // Layout size, not getBoundingClientRect: the enter/exit animation scales the layer.
    const r = { width: this.root.clientWidth, height: this.root.clientHeight };
    if (!r.width || !r.height) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const prev = { w: this.cw, h: this.ch };
    this.cw = r.width;
    this.ch = r.height;
    const cw = Math.round(r.width * dpr);
    const ch = Math.round(r.height * dpr);
    if (this.canvas.width !== cw) this.canvas.width = cw;
    if (this.canvas.height !== ch) this.canvas.height = ch;
    this.canvas.style.width = `${r.width}px`;
    this.canvas.style.height = `${r.height}px`;
    this.dpr = dpr;
    if (this.isPhone()) this.underTools();
    this.clampPanels();
    if (!this.fitted || !this.userMoved) this.fit();
    else if (prev.w) {
      this.view.ox += (r.width - prev.w) / 2;
      this.view.oy += (r.height - prev.h) / 2;
    }
    this.dirty = true;
    // Resizing a canvas wipes it; paint now so the board never shows blank for a frame.
    if (this.visible) this.render();
  }

  fit() {
    if (!this.state?.board || !this.cw) return;
    const { w, h } = this.state.board;
    const narrow = this.isPhone();
    const padTop = narrow ? this.underTools() + 6 : 16;
    const padBottom = narrow ? 132 : 92;
    const padX = narrow ? 10 : 64;
    const availW = this.cw - padX * 2;
    const availH = this.ch - padTop - padBottom;
    const scale = Math.max(0.05, Math.min(availW / w, availH / h));
    this.view = { scale, ox: (this.cw - w * scale) / 2, oy: padTop + (availH - h * scale) / 2 };
    this.fitted = true;
    this.userMoved = false;
    this.dirty = true;
  }

  zoomAt(sx, sy, factor) {
    const v = this.view;
    const scale = clamp(v.scale * factor, 0.05, 8);
    const wx = (sx - v.ox) / v.scale;
    const wy = (sy - v.oy) / v.scale;
    this.view = { scale, ox: sx - wx * scale, oy: sy - wy * scale };
    this.userMoved = true;
    this.dirty = true;
    if (this.selected) this.placePop();
  }

  toWorld(sx, sy) { return { x: (sx - this.view.ox) / this.view.scale, y: (sy - this.view.oy) / this.view.scale }; }
  toScreen(x, y) { return { x: x * this.view.scale + this.view.ox, y: y * this.view.scale + this.view.oy }; }
  viewCenterWorld() { return this.toWorld(this.cw / 2, this.ch / 2 - (this.isPhone() ? 30 : 0)); }
  isPhone() { return window.matchMedia('(max-width: 900px)').matches; }

  // Height taken by the toolbar on phones (it wraps into rows); panels open just below it.
  underTools() {
    const bar = this.root.querySelector('.cb-tools');
    const h = bar ? bar.offsetTop + bar.offsetHeight + 8 : 62;
    this.root.style.setProperty('--cb-under-tools', `${h}px`);
    return h;
  }

  // =========================================================================
  // Rendering
  // =========================================================================

  // A heavy effect shoves the picture (not the view: clicks and tokens stay where they are).
  shake() {
    const k = this.fx.kick;
    if (!k && !this.shaken) return;
    const now = performance.now();
    this.shaken = k > 0;
    this.g.canvas.style.transform = k ? `translate(${(Math.sin(now / 17) * k * 8).toFixed(1)}px, ${(Math.cos(now / 13) * k * 8).toFixed(1)}px)` : '';
  }

  render() {
    this.dirty = false;
    const g = this.g;
    const st = this.state;
    const { scale, ox, oy } = this.view;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, this.cw, this.ch);
    this.shake();
    if (!st?.board) return;
    const { w, h } = st.board;
    const grid = this.grid;

    // Board
    g.save();
    g.translate(ox, oy);
    g.scale(scale, scale);
    g.shadowColor = 'rgba(0,0,0,.7)';
    g.shadowBlur = 40;
    const map = (st.mapVideo ? this.mapVideo(st.mapVideo) : (this.mapVid && this.dropMapVideo(), null))
      || (st.mapUrl ? this.image(st.mapUrl) : null);
    if (map) {
      g.fillStyle = '#000';
      g.fillRect(0, 0, w, h);
      g.shadowBlur = 0;
      g.drawImage(map, 0, 0, w, h);
    } else {
      g.fillStyle = grid.bg; // flat colour, no vignette
      g.fillRect(0, 0, w, h);
      g.shadowBlur = 0;
    }

    // Images sit under the grid (board furniture, handouts)
    const els = st.elements || [];
    g.save();
    g.beginPath();
    g.rect(0, 0, w, h);
    g.clip();
    for (const el of els) if (el.kind !== 'shape') this.drawElement(el);
    g.restore();

    if (grid.show && grid.opacity > 0) {
      const s = grid.size;
      g.beginPath();
      for (let x = grid.ox % s; x <= w + 0.1; x += s) { g.moveTo(x, 0); g.lineTo(x, h); }
      for (let y = grid.oy % s; y <= h + 0.1; y += s) { g.moveTo(0, y); g.lineTo(w, y); }
      g.strokeStyle = shade(grid.color, 0, grid.opacity);
      g.lineWidth = 1.2 / scale;
      g.stroke();
    }
    g.strokeStyle = 'rgba(227,189,98,.75)';
    g.lineWidth = 2 / scale;
    g.strokeRect(0, 0, w, h);

    // Shapes sit above the grid
    for (const el of els) if (el.kind === 'shape' && !el.fog) this.drawShape(el);

    // Drawings
    g.lineCap = 'round';
    g.lineJoin = 'round';
    const strokes = this.gesture?.kind === 'stroke' ? [...st.strokes, this.gesture.stroke] : st.strokes;
    for (const s of strokes) {
      // Softness: a thinner core with a blurred halo of the same colour, about as wide as the brush.
      const soft = clamp(Number(s.soft) || 0, 0, 100) / 100;
      const core = soft ? s.width * (1 - soft * 0.55) : s.width;
      g.shadowColor = soft ? s.color : 'transparent';
      g.shadowBlur = soft ? s.width * soft * scale * 0.9 : 0;
      g.strokeStyle = s.color;
      g.lineWidth = core;
      g.beginPath();
      const p = s.points;
      if (p.length === 1) { g.arc(p[0][0], p[0][1], core / 2, 0, Math.PI * 2); g.fillStyle = s.color; g.fill(); continue; }
      g.moveTo(p[0][0], p[0][1]);
      for (let i = 1; i < p.length; i++) g.lineTo(p[i][0], p[i][1]);
      g.stroke();
    }
    g.restore();

    // Effects, under the tokens: tinted areas and rune circles
    const now = performance.now();
    const fxEnv = this.fxEnv(now);
    const onBoard = (draw) => {
      g.save();
      g.translate(ox, oy);
      g.scale(scale, scale);
      g.beginPath();
      g.rect(0, 0, w, h);
      g.clip();
      draw();
      g.restore();
    };
    if (this.fx.active) onBoard(() => this.fx.drawGround(g, fxEnv));

    // Fading pointer trails
    g.save();
    g.lineCap = 'round';
    g.lineJoin = 'round';
    for (const [sid, l] of this.lasers) {
      l.pts = l.pts.filter((p) => now - p.t < LASER_LIFE);
      if (!l.pts.length) { if (!(this.gesture?.kind === 'laser' && this.gesture.sid === sid)) this.lasers.delete(sid); continue; }
      g.shadowColor = l.color;
      g.shadowBlur = 2 + (l.soft ?? 45) * 0.3;
      for (let i = 1; i < l.pts.length; i++) {
        const a = l.pts[i - 1];
        const b = l.pts[i];
        const alpha = 1 - (now - b.t) / LASER_LIFE;
        const sa = this.toScreen(a.x, a.y);
        const sb = this.toScreen(b.x, b.y);
        g.globalAlpha = clamp(alpha, 0, 1) * 0.9;
        g.strokeStyle = l.color;
        g.lineWidth = l.width || 5;
        g.beginPath();
        g.moveTo(sa.x, sa.y);
        g.lineTo(sb.x, sb.y);
        g.stroke();
      }
    }
    g.restore();

    // Tokens
    const turn = this.currentTurnToken();
    const tokens = [...st.tokens].sort((a, b) => b.size - a.size);
    for (const t of tokens) if (!this.unseen(t)) this.drawToken(t, t === turn, this.isSelected('token', t.id) || this.inMulti('token', t.id));

    // Effects, over the tokens
    if (this.fx.active) {
      onBoard(() => {
        g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        this.fx.drawAbove(g, fxEnv);
      });
    }

    // Hiding elements cover everything: a cloud for players, a see-through veil for the DM.
    const fogs = els.filter((el) => el.fog);
    if (fogs.length) {
      g.save();
      g.translate(ox, oy);
      g.scale(scale, scale);
      for (const el of fogs) this.drawFog(el);
      g.restore();
    }

    // What players cannot see; their own tokens stay visible in it. Then the DM's walls.
    if (this.sight.on) {
      onBoard(() => this.drawDark(g));
      if (!this.isDM) for (const t of tokens) if (this.canControl(t)) this.drawToken(t, t === turn, this.isSelected('token', t.id) || this.inMulti('token', t.id));
    }
    if (this.isDM ? this.sight.walls?.length || this.sight.reveals?.length || this.wallTool : this.sight.on && this.sight.doors?.length) {
      g.save();
      g.translate(ox, oy);
      g.scale(scale, scale);
      this.drawWalls(g);
      g.restore();
    }

    if (this.isDM && (st.notes?.length || this.noteDraft)) {
      g.save();
      g.translate(ox, oy);
      g.scale(scale, scale);
      this.drawNotes(g);
      g.restore();
      this.placeNote();
    }

    this.drawMeasures(now);
    if (this.aim) this.drawAim(g, fxEnv);

    // Brush outline under the mouse (and under the finger while erasing)
    const at = this.gesture?.kind === 'erase' ? this.gesture.p : this.hover;
    if (at && (this.tool === 'eraser' || this.tool === 'pen')) {
      g.save();
      g.beginPath();
      g.arc(at.x, at.y, Math.max(1.5, this.sizes[this.tool] / 2), 0, Math.PI * 2);
      g.strokeStyle = this.tool === 'pen' ? this.color : 'rgba(255,255,255,.9)';
      g.lineWidth = 1.5;
      g.shadowColor = 'rgba(0,0,0,.8)';
      g.shadowBlur = 3;
      g.setLineDash(this.tool === 'eraser' ? [4, 3] : []);
      g.stroke();
      g.restore();
    }

    // Selection frames and the resize handle
    const selEl = this.selected?.kind === 'element' ? this.findElement(this.selected.id) : null;
    if (selEl) this.drawElementFrame(selEl, true);
    const selTok = this.selected?.kind === 'token' && !this.multi.length ? this.findToken(this.selected.id) : null;
    if (selTok && this.canControl(selTok)) this.drawRotKnob(this.rotKnob('token', selTok));
    for (const m of this.multi) {
      if (m.kind === 'element') { const el = this.findElement(m.id); if (el) this.drawElementFrame(el, false); }
    }
    if (this.gesture?.kind === 'marquee') {
      const { a, b } = this.gesture;
      g.save();
      g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      g.fillStyle = 'rgba(227,189,98,.12)';
      g.strokeStyle = 'rgba(248,220,149,.95)';
      g.setLineDash([6, 4]);
      g.lineWidth = 1.5;
      g.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      g.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      g.restore();
    }

    if (this.selected || this.multi.length) this.placePop();
  }

  // Measuring lines, in screen space. Distance counts squares; a diagonal step is one square.
  drawMeasures(now) {
    if (!this.measures.size) return;
    const g = this.g;
    const grid = this.grid;
    const cell = grid.size;
    const cs = cell * this.view.scale;
    for (const [sid, m] of this.measures) {
      let alpha = 1;
      if (m.doneAt) {
        const age = now - m.doneAt;
        if (age > MEASURE_LIFE) { this.measures.delete(sid); continue; }
        alpha = clamp((MEASURE_LIFE - age) / MEASURE_FADE, 0, 1);
      } else if (!m.mine && now - m.seen > 10000) { this.measures.delete(sid); continue; }
      if (!grid.show) continue;
      const gx = grid.ox || 0;
      const gy = grid.oy || 0;
      const ca = [Math.floor((m.a[0] - gx) / cell), Math.floor((m.a[1] - gy) / cell)];
      const cb = [Math.floor((m.b[0] - gx) / cell), Math.floor((m.b[1] - gy) / cell)];
      // Squares: every step one square, diagonals too. Exact: the straight-line distance between
      // the two points, in feet (to a tenth of a foot), with the squares underneath.
      const squares = Math.max(Math.abs(cb[0] - ca[0]), Math.abs(cb[1] - ca[1]));
      const exact = grid.measure !== 'squares';
      const feet = exact ? Math.round((Math.hypot(m.b[0] - m.a[0], m.b[1] - m.a[1]) / cell) * (grid.feet || 5) * 10) / 10
        : squares * (grid.feet || 5);
      const A = this.toScreen(m.a[0], m.a[1]);
      const B = this.toScreen(m.b[0], m.b[1]);
      g.save();
      g.globalAlpha = alpha;
      for (const c of [ca, cb]) {
        const o = this.toScreen(c[0] * cell + gx, c[1] * cell + gy);
        g.fillStyle = shade(m.color, 0, 0.2);
        g.fillRect(o.x, o.y, cs, cs);
        g.strokeStyle = shade(m.color, 0, 0.85);
        g.lineWidth = 2;
        g.strokeRect(o.x + 1, o.y + 1, cs - 2, cs - 2);
      }
      g.shadowColor = 'rgba(0,0,0,.75)';
      g.shadowBlur = 6;
      g.strokeStyle = m.color;
      g.lineWidth = 3;
      g.setLineDash([10, 6]);
      g.beginPath();
      g.moveTo(A.x, A.y);
      g.lineTo(B.x, B.y);
      g.stroke();
      g.setLineDash([]);
      for (const P of [A, B]) {
        g.beginPath();
        g.arc(P.x, P.y, 5, 0, Math.PI * 2);
        g.fillStyle = m.color;
        g.fill();
      }
      const label = `${fmtNum(feet)} ft`;
      const sub = exact ? `${squares} ${squares === 1 ? 'square' : 'squares'} on the grid` : `${squares} ${squares === 1 ? 'square' : 'squares'}, counted square by square`;
      g.font = `700 16px ${headFont()}`;
      const w1 = g.measureText(label).width;
      g.font = `600 11px ${headFont()}`;
      const w2 = g.measureText(sub).width;
      const bw = Math.max(w1, w2) + 22;
      const bh = 40;
      const bx = clamp(B.x + 16, 6, this.cw - bw - 6);
      const by = clamp(B.y - bh - 14, 6, this.ch - bh - 6);
      g.shadowBlur = 10;
      g.fillStyle = 'rgba(15,6,24,.92)';
      g.strokeStyle = m.color;
      g.lineWidth = 1.5;
      g.beginPath();
      g.roundRect(bx, by, bw, bh, 9);
      g.fill();
      g.stroke();
      g.shadowBlur = 0;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = '#fff4d6';
      g.font = `700 16px ${headFont()}`;
      g.fillText(label, bx + bw / 2, by + 15);
      g.fillStyle = 'rgba(244,233,251,.75)';
      g.font = `600 11px ${headFont()}`;
      g.fillText(sub, bx + bw / 2, by + 30);
      g.restore();
    }
  }

  // Rotation knob: a gold handle on a short stalk, on the side the object faces.
  rotKnob(kind, obj) {
    const c = this.toScreen(obj.x, obj.y);
    const a = (obj.rot || 0) * Math.PI / 180;
    const dx = Math.sin(a);
    const dy = -Math.cos(a);
    const reach = kind === 'token' ? Math.max(6, this.tokenRadius(obj)) + 8 : (obj.h / 2) * this.view.scale;
    const stalk = HANDLE + 10;
    return {
      kind, obj, c,
      base: { x: c.x + dx * reach, y: c.y + dy * reach },
      knob: { x: c.x + dx * (reach + stalk), y: c.y + dy * (reach + stalk) }
    };
  }

  drawRotKnob(k) {
    const g = this.g;
    const r = HANDLE / 2;
    g.save();
    g.strokeStyle = 'rgba(248,220,149,.9)';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(k.base.x, k.base.y);
    g.lineTo(k.knob.x, k.knob.y);
    g.stroke();
    g.shadowColor = 'rgba(0,0,0,.6)';
    g.shadowBlur = 6;
    g.beginPath();
    g.arc(k.knob.x, k.knob.y, r, 0, Math.PI * 2);
    g.fillStyle = '#e3bd62';
    g.fill();
    g.shadowBlur = 0;
    g.strokeStyle = '#2a1238';
    g.lineWidth = 1.6;
    g.beginPath();
    g.arc(k.knob.x, k.knob.y, r * 0.52, -Math.PI * 0.85, Math.PI * 0.45);
    g.stroke();
    g.restore();
  }

  hitRot(sx, sy) {
    if (this.multi.length || !this.selected) return null;
    const obj = this.selectedObject();
    if (!obj) return null;
    if (this.selected.kind === 'token' ? !this.canControl(obj) : !this.canEditElement(obj)) return null;
    const k = this.rotKnob(this.selected.kind, obj);
    return Math.hypot(sx - k.knob.x, sy - k.knob.y) <= HANDLE / 2 + 7 ? k : null;
  }

  // Small icon badges for a token's conditions, around its top-right edge.
  badgeImage(key) {
    let img = this.badgeImgs.get(key);
    if (!img) {
      const c = COND[key];
      img = new Image();
      img.onload = () => { this.dirty = true; };
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="64" height="64" fill="none" stroke="${c.color}" color="${c.color}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">${iconBody(c.icon)}</svg>`)}`;
      this.badgeImgs.set(key, img);
    }
    return img.complete && img.naturalWidth ? img : null;
  }

  drawBadges(t, x, y, r) {
    const list = (t.conditions || []).filter((k) => COND[k]);
    const ex = clamp(Math.round(t.exhaustion || 0), 0, 6);
    if (ex) list.push('exhaustion');
    if (!list.length) return;
    const g = this.g;
    const d = clamp(r * 0.52, 15, 24);
    const max = r < 16 ? 2 : r < 26 ? 4 : 6;
    const shown = list.length > max ? list.slice(0, max - 1) : list;
    const extra = list.length - shown.length;
    const ring = r + d * 0.12;
    const step = Math.min(1.2, (d + 2) / ring);
    const items = extra ? [...shown, null] : shown;
    items.forEach((key, i) => {
      const a = -Math.PI * 0.39 + i * step;
      const bx = x + Math.cos(a) * ring;
      const by = y + Math.sin(a) * ring;
      g.save();
      g.globalAlpha = 1;
      g.shadowColor = 'rgba(0,0,0,.7)';
      g.shadowBlur = 5;
      g.beginPath();
      g.arc(bx, by, d / 2, 0, Math.PI * 2);
      g.fillStyle = 'rgba(15,6,24,.94)';
      g.fill();
      g.shadowBlur = 0;
      g.lineWidth = 1.6;
      g.strokeStyle = key ? COND[key].color : 'rgba(248,220,149,.9)';
      g.stroke();
      if (key) {
        const img = this.badgeImage(key);
        const s = d * 0.68;
        if (img) g.drawImage(img, bx - s / 2, by - s / 2, s, s);
        if (key === 'exhaustion') {
          const nr = Math.max(6, d * 0.3);
          const nx = bx + d * 0.36;
          const ny = by + d * 0.36;
          g.beginPath();
          g.arc(nx, ny, nr, 0, Math.PI * 2);
          g.fillStyle = COND.exhaustion.color;
          g.fill();
          g.fillStyle = '#1a0a12';
          g.font = `800 ${Math.round(nr * 1.45)}px ${headFont()}`;
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.fillText(String(ex), nx, ny + 0.5);
        }
      } else {
        g.fillStyle = '#f8dc95';
        g.font = `700 ${Math.round(d * 0.42)}px ${headFont()}`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(`+${extra}`, bx, by + 0.5);
      }
      g.restore();
    });
  }

  shapePath(g, el) {
    const hw = el.w / 2;
    const hh = el.h / 2;
    g.beginPath();
    if (el.shape === 'ellipse') g.ellipse(0, 0, hw, hh, 0, 0, Math.PI * 2);
    else if (el.shape === 'triangle') { g.moveTo(0, -hh); g.lineTo(hw, hh); g.lineTo(-hw, hh); g.closePath(); }
    else if (el.shape === 'line') { g.moveTo(-hw, -hh); g.lineTo(hw, hh); }
    else g.rect(-hw, -hh, el.w, el.h);
  }

  drawShape(el) {
    const g = this.g;
    g.save();
    g.translate(el.x, el.y);
    g.rotate((el.rot || 0) * Math.PI / 180);
    this.shapePath(g, el);
    if (el.shape === 'line') {
      g.strokeStyle = el.fill;
      g.globalAlpha = el.opacity ?? 1;
      g.lineCap = 'round';
      g.lineWidth = Math.max(4, Math.min(el.w, el.h, 40) * 0.15 + 6);
      g.stroke();
    } else {
      g.globalAlpha = el.opacity ?? 0.6;
      g.fillStyle = el.fill;
      g.fill();
      g.globalAlpha = Math.min(1, (el.opacity ?? 0.6) + 0.3);
      g.strokeStyle = el.stroke || '#e3bd62';
      g.lineWidth = 3 / this.view.scale;
      g.stroke();
    }
    g.restore();
  }

  // A soft cloud texture, generated once.
  cloudPattern() {
    if (this.cloud) return this.cloud;
    const c = document.createElement('canvas');
    c.width = 320;
    c.height = 320;
    const g = c.getContext('2d');
    g.fillStyle = '#5d6170';
    g.fillRect(0, 0, 320, 320);
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < 140; i++) {
      const x = rnd() * 320;
      const y = rnd() * 320;
      const r = 18 + rnd() * 60;
      const light = 62 + rnd() * 30;
      // draw each puff 9 times so the texture tiles seamlessly
      for (const ox of [-320, 0, 320]) for (const oy of [-320, 0, 320]) {
        const grad = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
        grad.addColorStop(0, `hsla(235, 10%, ${light}%, .55)`);
        grad.addColorStop(1, 'hsla(235, 10%, 50%, 0)');
        g.fillStyle = grad;
        g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
      }
    }
    this.cloud = c;
    return c;
  }

  drawFog(el) {
    const g = this.g;
    const dm = this.isDM;
    g.save();
    g.translate(el.x, el.y);
    g.rotate((el.rot || 0) * Math.PI / 180);
    this.shapePath(g, el);
    if (dm) {
      g.fillStyle = 'rgba(140,146,160,.38)';
      g.fill();
      g.setLineDash([10 / this.view.scale, 7 / this.view.scale]);
      g.strokeStyle = 'rgba(235,240,255,.85)';
      g.lineWidth = 2 / this.view.scale;
      g.stroke();
      g.setLineDash([]);
    } else {
      const pattern = g.createPattern(this.cloudPattern(), 'repeat');
      pattern.setTransform(new DOMMatrix().translate(-el.x, -el.y));
      g.shadowColor = 'rgba(0,0,0,.55)';
      g.shadowBlur = 24;
      g.fillStyle = '#5d6170';
      g.fill();
      g.shadowBlur = 0;
      g.fillStyle = pattern;
      g.fill();
    }
    // Label, kept upright and readable at any zoom
    g.rotate(-(el.rot || 0) * Math.PI / 180);
    const size = Math.max(10, Math.min(28, Math.min(el.w, el.h) * this.view.scale * 0.2)) / this.view.scale;
    g.font = `700 ${size}px ${headFont()}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = dm ? 'rgba(255,255,255,.9)' : 'rgba(240,242,250,.92)';
    g.shadowColor = 'rgba(0,0,0,.7)';
    g.shadowBlur = 6;
    g.fillText('Hidden', 0, 0);
    g.restore();
  }

  drawElement(el) {
    const img = this.image(el.url);
    const g = this.g;
    g.save();
    g.translate(el.x, el.y);
    g.rotate((el.rot || 0) * Math.PI / 180);
    if (img) g.drawImage(img, -el.w / 2, -el.h / 2, el.w, el.h);
    else {
      g.fillStyle = 'rgba(123,63,196,.25)';
      g.fillRect(-el.w / 2, -el.h / 2, el.w, el.h);
    }
    g.restore();
  }

  elementCorners(el) {
    const a = (el.rot || 0) * Math.PI / 180;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
      const lx = (sx * el.w) / 2;
      const ly = (sy * el.h) / 2;
      return this.toScreen(el.x + lx * cos - ly * sin, el.y + lx * sin + ly * cos);
    });
  }

  drawElementFrame(el, withHandle = true) {
    const g = this.g;
    const pts = this.elementCorners(el);
    g.save();
    g.strokeStyle = 'rgba(248,220,149,.95)';
    g.setLineDash([7, 5]);
    g.lineWidth = 1.5;
    g.beginPath();
    pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
    g.closePath();
    g.stroke();
    g.setLineDash([]);
    if (withHandle && this.canEditElement(el)) {
      this.drawRotKnob(this.rotKnob('element', el));
      const hp = pts[2];
      g.fillStyle = '#e04fb0';
      g.strokeStyle = '#fff0c4';
      g.lineWidth = 2;
      g.beginPath();
      g.rect(hp.x - HANDLE / 2, hp.y - HANDLE / 2, HANDLE, HANDLE);
      g.fill();
      g.stroke();
    }
    g.restore();
  }

  tokenRadius(t) {
    return (t.size * this.grid.size) / 2 * 0.9 * this.view.scale;
  }

  drawToken(t, isTurn, isSelected) {
    const g = this.g;
    const { x, y } = this.toScreen(t.x, t.y);
    const r = Math.max(6, this.tokenRadius(t));
    const monster = t.kind === 'monster';
    const tone = monster ? (t.color || '#d6304f') : '#e3bd62';
    g.save();
    if (t.hidden) g.globalAlpha = 0.45;

    if (isTurn) {
      g.shadowColor = '#ff5ccf';
      g.shadowBlur = 26;
      g.beginPath();
      g.arc(x, y, r + 4, 0, Math.PI * 2);
      g.strokeStyle = '#ff5ccf';
      g.lineWidth = 4;
      g.stroke();
      g.shadowBlur = 0;
    }

    g.shadowColor = 'rgba(0,0,0,.65)';
    g.shadowBlur = 10;
    g.shadowOffsetY = 3;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    const img = t.image ? this.image(t.image) : null;
    const rot = (t.rot || 0) * Math.PI / 180;
    if (img) {
      g.shadowColor = 'transparent';
      g.save();
      g.clip();
      const s = Math.max((r * 2) / img.naturalWidth, (r * 2) / img.naturalHeight);
      g.translate(x, y);
      g.rotate(rot);
      g.drawImage(img, -(img.naturalWidth * s) / 2, -(img.naturalHeight * s) / 2, img.naturalWidth * s, img.naturalHeight * s);
      g.restore();
    } else {
      const grad = g.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
      if (monster) { grad.addColorStop(0, shade(tone, -0.1)); grad.addColorStop(1, shade(tone, -0.72)); }
      else { grad.addColorStop(0, '#5a2d86'); grad.addColorStop(1, '#1b0b2b'); }
      g.fillStyle = grad;
      g.fill();
      g.shadowColor = 'transparent';
      g.fillStyle = monster ? shade(tone, 0.75) : '#f8dc95';
      g.font = `700 ${Math.max(9, r * 0.75)}px ${headFont()}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.save();
      g.translate(x, y);
      g.rotate(rot);
      g.fillText(initials(t.name), 0, r * 0.04);
      g.restore();
    }
    g.shadowColor = 'transparent';
    const ringColor = t.borderColor || (monster ? shade(tone, 0.2) : tone);
    if (t.border !== false || t.hidden) {
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.strokeStyle = t.border === false ? 'rgba(255,255,255,.55)' : ringColor;
      g.lineWidth = t.border === false ? 1.5 : Math.max(2, r * 0.1);
      if (t.hidden) g.setLineDash([5, 4]);
      g.stroke();
      g.setLineDash([]);
    }
    // Facing mark once a token has been turned
    if (rot && r > 9) {
      const fx = x + Math.sin(rot) * r;
      const fy = y - Math.cos(rot) * r;
      const k = Math.max(4, r * 0.16);
      g.beginPath();
      g.moveTo(fx + Math.sin(rot) * k * 1.3, fy - Math.cos(rot) * k * 1.3);
      g.lineTo(fx + Math.cos(rot) * k, fy + Math.sin(rot) * k);
      g.lineTo(fx - Math.cos(rot) * k, fy - Math.sin(rot) * k);
      g.closePath();
      g.fillStyle = t.border === false ? '#f8dc95' : ringColor;
      g.fill();
    }

    if (isSelected) {
      g.beginPath();
      g.arc(x, y, r + 7, 0, Math.PI * 2);
      g.strokeStyle = 'rgba(248,220,149,.9)';
      g.setLineDash([6, 5]);
      g.lineWidth = 2;
      g.stroke();
      g.setLineDash([]);
    }

    // HP bar (only the DM receives monster HP)
    if (monster && t.maxHp) {
      const bw = Math.max(34, r * 1.6);
      const pct = clamp(t.hp / t.maxHp, 0, 1);
      const by = y - r - 10;
      g.fillStyle = 'rgba(0,0,0,.7)';
      g.fillRect(x - bw / 2 - 1, by - 1, bw + 2, 7);
      g.fillStyle = pct > 0.5 ? '#7fd6a6' : pct > 0.25 ? '#e3bd62' : '#ff4d6d';
      g.fillRect(x - bw / 2, by, bw * pct, 5);
    }

    // Name label: always for player characters; for monsters only while selected (clicked).
    if (r > 9 && (!monster || isSelected)) {
      g.font = `600 12px ${headFont()}`;
      const label = t.name; // always the whole name
      const tw = g.measureText(label).width + 12;
      const ly = y + r + 6;
      g.fillStyle = 'rgba(15,6,24,.85)';
      g.strokeStyle = monster ? shade(tone, 0.1, 0.8) : 'rgba(227,189,98,.6)';
      g.lineWidth = 1;
      g.beginPath();
      g.roundRect(x - tw / 2, ly, tw, 18, 9);
      g.fill();
      g.stroke();
      g.fillStyle = '#f4e9fb';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(label, x, ly + 9.5);
    }
    this.drawBadges(t, x, y, r);
    if (t.hidden && r > 9) {
      g.fillStyle = '#e3bd62';
      g.font = `700 10px ${headFont()}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('HIDDEN', x, y - r - (monster && t.maxHp ? 20 : 8));
    }
    g.restore();
  }

  // The token whose turn it is: linked by the server, or by name for an entry without a token.
  currentTurnToken() {
    const init = this.state?.initiative;
    const e = init?.order?.find((x) => x.id === init.turn);
    if (!e) return null;
    return this.state.tokens.find((t) => (e.tokenId ? t.id === e.tokenId : t.name === e.name)) || null;
  }

  // =========================================================================
  // Input
  // =========================================================================

  pos(e) {
    const r = this.canvas.getBoundingClientRect();
    // Correct for any transform still running on the layer.
    const sx = r.width ? this.cw / r.width : 1;
    const sy = r.height ? this.ch / r.height : 1;
    return { x: (e.clientX - r.left) * sx, y: (e.clientY - r.top) * sy };
  }

  hitToken(sx, sy) {
    const tokens = [...(this.state?.tokens || [])].sort((a, b) => b.size - a.size);
    for (let i = tokens.length - 1; i >= 0; i--) {
      const t = tokens[i];
      const s = this.toScreen(t.x, t.y);
      const r = Math.max(14, this.tokenRadius(t));
      if (Math.hypot(sx - s.x, sy - s.y) <= r) return t;
    }
    return null;
  }

  // A door or gap to press. A token over it goes first, except beside a closed door: whoever walked up
  // to it must still be able to open it, also zoomed out.
  openingUnder(sx, sy, touch = false) {
    const t = this.hitToken(sx, sy);
    const hit = this.hitOpening(sx, sy, touch);
    if (!t || !hit) return hit;
    if (!hit.o.door || hit.o.open) return null;
    const [a, b, c] = [this.toScreen(...hit.o.a), this.toScreen(...hit.o.b), this.toScreen(t.x, t.y)];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const off = (x, y) => {
      const k = clamp(((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
      return Math.hypot(x - a.x - dx * k, y - a.y - dy * k);
    };
    return off(c.x, c.y) > 3 && off(sx, sy) < Math.hypot(sx - c.x, sy - c.y) ? hit : null;
  }

  hitElement(sx, sy) {
    const w = this.toWorld(sx, sy);
    // Hiding elements are drawn on top, so they are hit first (DM only; players can't pick them).
    const all = this.state?.elements || [];
    const els = [...all.filter((e) => !e.fog), ...(this.isDM ? all.filter((e) => e.fog) : [])];
    for (let i = els.length - 1; i >= 0; i--) {
      const el = els[i];
      const a = -(el.rot || 0) * Math.PI / 180;
      const dx = w.x - el.x;
      const dy = w.y - el.y;
      const lx = dx * Math.cos(a) - dy * Math.sin(a);
      const ly = dx * Math.sin(a) + dy * Math.cos(a);
      if (Math.abs(lx) <= el.w / 2 && Math.abs(ly) <= el.h / 2) return el;
    }
    return null;
  }

  hitHandle(sx, sy) {
    const el = this.selected?.kind === 'element' ? this.findElement(this.selected.id) : null;
    if (!el || !this.canEditElement(el)) return null;
    const hp = this.elementCorners(el)[2];
    return Math.abs(sx - hp.x) <= HANDLE && Math.abs(sy - hp.y) <= HANDLE ? el : null;
  }

  // On phones the token menu is a bottom sheet that can cover the token, so a tap on a monster
  // waits a moment before opening it; a second tap in that time is a double-tap instead.
  tapSelect(kind, id) {
    clearTimeout(this.tapTimer);
    const t = kind === 'token' ? this.findToken(id) : null;
    if (t?.kind === 'monster' && this.isPhone()) {
      this.tapTimer = setTimeout(() => this.select(kind, id), 330);
      return undefined;
    }
    return this.select(kind, id);
  }

  // When a finger lifts, a phone sends the tap as a click to whatever is under it by then. After a
  // double-tap that is the side drawer's backdrop (the stat block just opened over the board), and
  // tapping the backdrop closes the drawer again. Swallow that one click. A held second tap sends
  // none, so the guard gives up after a moment.
  swallowNextClick() {
    const stop = (e) => { e.stopPropagation(); e.preventDefault(); done(); };
    const done = () => { window.removeEventListener('click', stop, true); clearTimeout(timer); };
    window.addEventListener('click', stop, true);
    const timer = setTimeout(done, 800);
  }

  // Second press on the same token, close in time and place, counts as a double-click.
  isDoubleTap(t, p) {
    const now = performance.now();
    const last = this.lastTap;
    this.lastTap = { id: t.id, x: p.x, y: p.y, at: now };
    if (last && last.id === t.id && now - last.at < 380 && Math.hypot(p.x - last.x, p.y - last.y) < 24) {
      this.lastTap = null;
      return true;
    }
    return false;
  }

  // The compendium entry for a monster token: its stored link, else the name without a trailing
  // number ("Peryton 2", "Peryton3" -> "Peryton"). Nothing happens if the compendium has no such monster.
  async openMonsterEntry(t) {
    if (!this.ctx.openCompendium || !this.isDM) return;
    let id = t.ref?.cat === 'monsters' || (t.ref && !t.ref.cat) ? Number(t.ref.id) || null : null;
    if (!id) {
      const base = String(t.name || '').replace(/[\s#_.-]*\(?\d+\)?$/, '').trim();
      if (!base) return;
      const key = base.toLowerCase();
      this.entryCache ||= new Map();
      if (!this.entryCache.has(key)) {
        this.entryCache.set(key, this.ctx.api(`/cs/api/compendium/search?cat=monsters&limit=20&q=${encodeURIComponent(base)}`)
          .then(({ results }) => results.find((r) => r.name.toLowerCase() === key)?.id || null)
          .catch(() => { this.entryCache.delete(key); return null; }));
      }
      id = await this.entryCache.get(key);
    }
    if (!id) return;
    this.closePop();
    this.ctx.openCompendium('monsters', id);
  }

  canControl(t) {
    return this.isDM || (t.kind === 'player' && t.ownerPlayerId === this.ctx.playerId());
  }

  canEditElement(el) {
    return this.isDM || el.by === this.ctx.playerId();
  }

  onDown(e) {
    if (!this.state) return;
    if (e.pointerType !== 'mouse') this.hover = null;
    try { this.canvas.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    const p = this.pos(e);
    this.pointers.set(e.pointerId, p);
    this.hideFloaters();

    if (this.pointers.size === 2) {
      this.finishGesture(true);
      const [a, b] = [...this.pointers.values()];
      this.gesture = {
        kind: 'pinch',
        dist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        view: { ...this.view }
      };
      return;
    }
    if (this.pointers.size > 2) return;

    const pan = e.button === 1 || e.button === 2;
    const w = this.toWorld(p.x, p.y);
    if (pan) { this.gesture = { kind: 'pan', start: p, view: { ...this.view }, moved: false }; return; }
    if (this.aim) {
      Object.assign(this.aim, { a: w, p: w });
      this.gesture = { kind: 'aim' };
      this.dirty = true;
      return;
    }

    if (this.notePlacing) { this.gesture = { kind: 'note', place: true, start: p }; return; }

    if (this.wallTool) {
      const hit = this.hitOpening(p.x, p.y, e.pointerType === 'touch');
      return hit ? this.openingDown(hit, w, p) : this.wallDown(w, p);
    }

    if (this.tool === 'move' || this.tool === 'select') {
      const note = this.hitNote(p.x, p.y, e.pointerType === 'touch' && !this.hitToken(p.x, p.y));
      if (note) {
        this.gesture = { kind: 'note', id: note.id, start: p, moved: false, wasOpen: this.noteShut?.id === note.id && this.noteShut.at === e.timeStamp };
        return;
      }
      const opening = this.openingUnder(p.x, p.y, e.pointerType === 'touch');
      if (opening) return this.openingDown(opening, w, p);
      // Turn the selected token, shape or image by its knob.
      const knob = this.hitRot(p.x, p.y);
      if (knob) {
        this.gesture = { kind: 'rotate', target: knob.kind, id: knob.obj.id, el: knob.kind === 'element' ? knob.obj : null,
          from: knob.obj.rot || 0, rot: knob.obj.rot || 0, lastSend: 0 };
        return;
      }
      // Grab a multi-selection by any of its members.
      if (this.multi.length) {
        const t0 = this.hitToken(p.x, p.y);
        const e0 = t0 ? null : this.hitElement(p.x, p.y);
        const hit = t0 ? { kind: 'token', id: t0.id } : e0 ? { kind: 'element', id: e0.id } : null;
        if (hit && this.inMulti(hit.kind, hit.id)) {
          const items = this.multiObjects().filter(({ kind, obj }) => (kind === 'token' ? this.canControl(obj) : this.canEditElement(obj)));
          this.gesture = { kind: 'dragMulti', start: p, w0: w, moved: false, lastSend: 0,
            items: items.map(({ kind, obj }) => ({ kind, obj, from: { x: obj.x, y: obj.y } })) };
          return;
        }
      }
      // Box selection: the select tool, or Shift with the move tool, dragging from empty space.
      const onSomething = this.hitToken(p.x, p.y) || this.hitElement(p.x, p.y);
      if ((this.tool === 'select' || e.shiftKey) && !onSomething) {
        this.gesture = { kind: 'marquee', a: p, b: p };
        return;
      }
      const handleEl = this.hitHandle(p.x, p.y);
      if (handleEl) {
        const c = this.toScreen(handleEl.x, handleEl.y);
        this.gesture = { kind: 'resize', el: handleEl, center: c, startDist: Math.hypot(p.x - c.x, p.y - c.y) || 1,
          from: { w: handleEl.w, h: handleEl.h }, lastSend: 0 };
        return;
      }
      const t = this.hitToken(p.x, p.y);
      // Double-click / double-tap a monster (DM only): its compendium entry opens in the side panel.
      if (t && this.isDM && t.kind === 'monster' && this.isDoubleTap(t, p)) {
        clearTimeout(this.tapTimer);
        this.swallowNextClick();
        this.openMonsterEntry(t);
        return;
      }
      if (t && this.canControl(t)) {
        this.gesture = { kind: 'drag', token: t, dx: t.x - w.x, dy: t.y - w.y, start: p, moved: false, lastSend: 0, from: { x: t.x, y: t.y } };
        return;
      }
      if (t) { this.gesture = { kind: 'pan', start: p, view: { ...this.view }, moved: false, tap: { kind: 'token', id: t.id } }; return; }
      const el = this.hitElement(p.x, p.y);
      if (el && this.canEditElement(el)) {
        this.gesture = { kind: 'moveEl', el, dx: el.x - w.x, dy: el.y - w.y, start: p, moved: false, lastSend: 0, from: { x: el.x, y: el.y } };
        return;
      }
      this.gesture = { kind: 'pan', start: p, view: { ...this.view }, moved: false, tap: el ? { kind: 'element', id: el.id } : null };
    } else if (this.tool === 'pen') {
      this.gesture = { kind: 'stroke', stroke: { id: rid(), points: [[w.x, w.y]], color: this.brush.color.pen, width: this.sizes.pen / this.view.scale, soft: this.brush.soft.pen } };
      this.dirty = true;
    } else if (this.tool === 'laser') {
      const sid = rid();
      const l = { color: this.brush.color.laser, width: this.sizes.laser, soft: this.brush.soft.laser, pts: [{ x: w.x, y: w.y, t: performance.now() }] };
      this.lasers.set(sid, l);
      this.gesture = { kind: 'laser', sid, pending: [[w.x, w.y]], lastSend: 0, started: false };
    } else if (this.tool === 'eraser') {
      this.gesture = { kind: 'erase', removed: [], p };
      this.eraseAt(p);
      this.dirty = true;
    } else if (this.tool === 'measure') {
      if (!this.grid.show) return;
      const sid = rid();
      const color = this.brush.color.measure;
      this.measures.set(sid, { a: [w.x, w.y], b: [w.x, w.y], color, doneAt: 0, seen: performance.now(), mine: true });
      this.gesture = { kind: 'measure', sid, lastSend: 0 };
      this.dirty = true;
    }
  }

  onMove(e) {
    if (e.pointerType === 'mouse') {
      this.hover = this.pos(e);
      if (this.tool === 'eraser' || this.tool === 'pen') this.dirty = true;
      if (this.wallTool) this.dirty = true;
      const overButton = !this.gesture && !this.wallTool && !this.aim && (this.tool === 'move' || this.tool === 'select')
        && !this.notePlacing && (this.hitNote(this.hover.x, this.hover.y) || this.openingUnder(this.hover.x, this.hover.y));
      this.canvas.style.cursor = overButton ? 'pointer' : '';
      if (this.aim && !this.gesture) { this.aim.p = this.toWorld(this.hover.x, this.hover.y); this.dirty = true; }
    }
    if (!this.pointers.has(e.pointerId)) return;
    const p = this.pos(e);
    this.pointers.set(e.pointerId, p);
    const gs = this.gesture;
    if (!gs) return;

    if (gs.kind === 'pinch' && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const scale = clamp(gs.view.scale * (dist / gs.dist), 0.05, 8);
      const wx = (gs.mid.x - gs.view.ox) / gs.view.scale;
      const wy = (gs.mid.y - gs.view.oy) / gs.view.scale;
      this.view = { scale, ox: mid.x - wx * scale, oy: mid.y - wy * scale };
      this.userMoved = true;
      this.dirty = true;
      return;
    }
    if (gs.kind === 'pan') {
      if (Math.hypot(p.x - gs.start.x, p.y - gs.start.y) > 4) { gs.moved = true; this.userMoved = true; }
      this.view = { ...gs.view, ox: gs.view.ox + (p.x - gs.start.x), oy: gs.view.oy + (p.y - gs.start.y) };
      this.dirty = true;
      if (this.selected) this.placePop();
      return;
    }
    const w = this.toWorld(p.x, p.y);
    const now = performance.now();
    if (gs.kind === 'wall') return this.wallMove(gs, w, p);
    if (gs.kind === 'note') return this.noteMove(gs, w, p);
    if (gs.kind === 'opening') return this.openingMove(gs, w, p);
    if (gs.kind === 'aim') {
      if (this.aim) this.aim.p = w;
      this.dirty = true;
      return;
    }
    if (gs.kind === 'marquee') {
      gs.b = p;
      this.dirty = true;
      return;
    }
    if (gs.kind === 'rotate') {
      const obj = gs.target === 'token' ? this.findToken(gs.id) : this.findElement(gs.id);
      if (!obj) return;
      const c = this.toScreen(obj.x, obj.y);
      let deg = Math.atan2(p.x - c.x, -(p.y - c.y)) * 180 / Math.PI;
      if (e.shiftKey) deg = Math.round(deg / 15) * 15;
      else {
        const near = Math.round(deg / 45) * 45; // gentle pull to the eight compass directions
        if (Math.abs(deg - near) < 4) deg = near;
      }
      deg = ((Math.round(deg) % 360) + 360) % 360;
      obj.rot = deg;
      gs.rot = deg;
      if (now - gs.lastSend > MOVE_SEND_MS) {
        gs.lastSend = now;
        if (gs.target === 'token') this.send('tokenUpdate', { id: gs.id, patch: { rot: deg } });
        else this.send('elementUpdate', { id: gs.id, patch: { rot: deg }, live: true });
      }
      this.dirty = true;
      return;
    }
    if (gs.kind === 'measure') {
      const m = this.measures.get(gs.sid);
      if (!m) return;
      m.b = [w.x, w.y];
      m.seen = now;
      if (now - gs.lastSend > MOVE_SEND_MS) {
        gs.lastSend = now;
        this.send('measure', { sid: gs.sid, a: m.a, b: m.b, color: m.color });
      }
      this.dirty = true;
      return;
    }
    if (gs.kind === 'dragMulti') {
      if (Math.hypot(p.x - gs.start.x, p.y - gs.start.y) > 4) gs.moved = true;
      if (!gs.moved) return;
      const dx = w.x - gs.w0.x;
      const dy = w.y - gs.w0.y;
      const send = now - gs.lastSend > MOVE_SEND_MS;
      if (send) gs.lastSend = now;
      for (const it of gs.items) {
        if (it.kind !== 'token') { it.obj.x = it.from.x + dx; it.obj.y = it.from.y + dy; }
        if (it.kind === 'token') {
          this.carryToken(it, it.obj, it.from.x + dx, it.from.y + dy, send);
        } else if (send) this.send('elementUpdate', { id: it.obj.id, patch: { x: it.obj.x, y: it.obj.y }, live: true });
      }
      this.dirty = true;
      return;
    }
    if (gs.kind === 'drag') {
      if (Math.hypot(p.x - gs.start.x, p.y - gs.start.y) > 4) gs.moved = true;
      if (!gs.moved) return;
      const send = now - gs.lastSend > MOVE_SEND_MS;
      if (send) gs.lastSend = now;
      this.carryToken(gs, gs.token, w.x + gs.dx, w.y + gs.dy, send);
      this.dirty = true;
      if (this.isSelected('token', gs.token.id)) this.placePop();
    } else if (gs.kind === 'moveEl') {
      if (Math.hypot(p.x - gs.start.x, p.y - gs.start.y) > 4) gs.moved = true;
      if (!gs.moved) return;
      gs.el.x = w.x + gs.dx;
      gs.el.y = w.y + gs.dy;
      if (now - gs.lastSend > MOVE_SEND_MS) {
        gs.lastSend = now;
        this.send('elementUpdate', { id: gs.el.id, patch: { x: gs.el.x, y: gs.el.y }, live: true });
      }
      this.dirty = true;
      if (this.isSelected('element', gs.el.id)) this.placePop();
    } else if (gs.kind === 'resize') {
      if (gs.el.kind === 'shape') {
        const a = -(gs.el.rot || 0) * Math.PI / 180;
        const dx = (p.x - gs.center.x) / this.view.scale;
        const dy = (p.y - gs.center.y) / this.view.scale;
        gs.el.w = Math.max(10, Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) * 2);
        gs.el.h = Math.max(10, Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) * 2);
      } else {
        const k = clamp(Math.hypot(p.x - gs.center.x, p.y - gs.center.y) / gs.startDist, 0.05, 20);
        gs.el.w = Math.max(10, gs.from.w * k);
        gs.el.h = Math.max(10, gs.from.h * k);
      }
      if (now - gs.lastSend > MOVE_SEND_MS) {
        gs.lastSend = now;
        this.send('elementUpdate', { id: gs.el.id, patch: { w: gs.el.w, h: gs.el.h }, live: true });
      }
      this.dirty = true;
    } else if (gs.kind === 'stroke') {
      const pts = gs.stroke.points;
      const last = pts[pts.length - 1];
      if (Math.hypot(w.x - last[0], w.y - last[1]) * this.view.scale >= 2) pts.push([w.x, w.y]);
      this.dirty = true;
    } else if (gs.kind === 'laser') {
      const l = this.lasers.get(gs.sid);
      if (l) l.pts.push({ x: w.x, y: w.y, t: now });
      gs.pending.push([w.x, w.y]);
      this.flushLaser(false);
    } else if (gs.kind === 'erase') {
      gs.p = p;
      this.eraseAt(p);
      this.dirty = true;
    }
  }

  onUp(e, cancelled = false) {
    this.pointers.delete(e.pointerId);
    if (this.gesture?.kind === 'pinch') {
      if (this.pointers.size === 0) this.gesture = null;
      return;
    }
    if (this.pointers.size === 0) this.finishGesture(cancelled);
  }

  finishGesture(cancelled) {
    const gs = this.gesture;
    this.gesture = null;
    if (!gs) return;
    if (gs.kind === 'aim') return this.finishAim(cancelled);
    if (gs.kind === 'wall') return this.wallUp(gs, cancelled);
    if (gs.kind === 'note') return this.noteUp(gs, cancelled);
    if (gs.kind === 'opening') return this.openingUp(gs, cancelled);
    if (gs.kind === 'marquee') return this.finishMarquee(gs);
    if (gs.kind === 'measure') {
      const m = this.measures.get(gs.sid);
      if (m) {
        m.doneAt = performance.now();
        this.send('measure', { sid: gs.sid, a: m.a, b: m.b, color: m.color, done: true });
      }
      this.dirty = true;
      return undefined;
    }
    if (gs.kind === 'rotate') {
      const obj = gs.target === 'token' ? this.findToken(gs.id) : this.findElement(gs.id);
      if (!obj || gs.rot === gs.from) return undefined;
      const { id, from, rot } = gs;
      if (gs.target === 'token') {
        this.send('tokenUpdate', { id, patch: { rot } });
        this.record(`Turn ${obj.name}`, () => this.send('tokenUpdate', { id, patch: { rot: from } }));
      } else {
        this.send('elementUpdate', { id, patch: { rot } });
        this.record('Rotate', () => {
          const cur = this.findElement(id);
          if (cur) cur.rot = from;
          this.send('elementUpdate', { id, patch: { rot: from } });
        });
      }
      this.dirty = true;
      return undefined;
    }
    if (gs.kind === 'dragMulti') {
      if (!gs.moved) return undefined;
      const moves = gs.items.map((it) => {
        if (it.kind === 'token') this.dropToken(it, it.obj);
        else this.send('elementUpdate', { id: it.obj.id, patch: { x: it.obj.x, y: it.obj.y } });
        return { kind: it.kind, id: it.obj.id, from: it.from };
      });
      this.record(`Move ${moves.length} items`, () => {
        for (const m of moves) {
          const cur = m.kind === 'token' ? this.findToken(m.id) : this.findElement(m.id);
          if (cur) Object.assign(cur, m.from);
          if (m.kind === 'token') this.send('tokenMove', { id: m.id, ...m.from, back: true });
          else this.send('elementUpdate', { id: m.id, patch: m.from });
        }
      });
      this.dirty = true;
      return undefined;
    }
    if (gs.kind === 'drag') {
      if (!gs.moved) return this.tapSelect('token', gs.token.id);
      const t = gs.token;
      this.dropToken(gs, t);
      const from = gs.from;
      this.record(`Move ${t.name}`, () => {
        const cur = this.findToken(t.id);
        if (cur) Object.assign(cur, from);
        this.send('tokenMove', { id: t.id, ...from, back: true });
      });
      this.dirty = true;
    } else if (gs.kind === 'moveEl') {
      if (!gs.moved) return this.select('element', gs.el.id);
      const el = gs.el;
      this.send('elementUpdate', { id: el.id, patch: { x: el.x, y: el.y } });
      const from = gs.from;
      this.record('Move image', () => {
        const cur = this.findElement(el.id);
        if (cur) Object.assign(cur, from);
        this.send('elementUpdate', { id: el.id, patch: from });
      });
    } else if (gs.kind === 'resize') {
      const el = gs.el;
      this.send('elementUpdate', { id: el.id, patch: { w: el.w, h: el.h } });
      const from = gs.from;
      this.record('Resize image', () => {
        const cur = this.findElement(el.id);
        if (cur) Object.assign(cur, from);
        this.send('elementUpdate', { id: el.id, patch: from });
      });
    } else if (gs.kind === 'pan') {
      if (!gs.moved && !cancelled) {
        if (gs.tap) this.tapSelect(gs.tap.kind, gs.tap.id);
        else this.closePop();
      }
    } else if (gs.kind === 'stroke') {
      if (!cancelled || gs.stroke.points.length > 3) {
        const stroke = { ...gs.stroke, by: this.ctx.playerId(), dm: this.isDM };
        this.state.strokes.push(stroke);
        this.send('stroke', { stroke: gs.stroke });
        this.record('Drawing', () => {
          this.state.strokes = this.state.strokes.filter((s) => s.id !== stroke.id);
          this.send('strokeRemove', { ids: [stroke.id] });
        });
      }
      this.dirty = true;
    } else if (gs.kind === 'laser') {
      this.gesture = gs;
      this.flushLaser(true);
      this.gesture = null;
    } else if (gs.kind === 'erase' && gs.removed.length) {
      const removed = gs.removed;
      this.record('Erase', () => {
        const have = new Set(this.state.strokes.map((s) => s.id));
        for (const s of removed) if (!have.has(s.id)) this.state.strokes.push(s);
        this.send('strokesAdd', { strokes: removed });
      });
    }
  }

  flushLaser(force) {
    const gs = this.gesture;
    if (!gs || gs.kind !== 'laser' || !gs.pending.length) return;
    const now = performance.now();
    if (!force && now - gs.lastSend < 40) return;
    gs.lastSend = now;
    const l = this.lasers.get(gs.sid);
    this.send('laser', { sid: gs.sid, points: gs.pending, color: l?.color || this.brush.color.laser, width: l?.width || this.sizes.laser, soft: l?.soft ?? this.brush.soft.laser, start: !gs.started });
    gs.started = true;
    gs.pending = [];
  }

  eraseAt(p) {
    const st = this.state;
    const w = this.toWorld(p.x, p.y);
    const reach = this.sizes.eraser / 2 / this.view.scale;
    const me = this.ctx.playerId();
    const hit = st.strokes.filter((s) => (this.isDM || (s.by === me && !s.dm)) && s.points.some(([x, y], i) => {
      if (Math.hypot(x - w.x, y - w.y) <= reach + s.width / 2) return true;
      const q = s.points[i + 1];
      if (!q) return false;
      const dx = q[0] - x; const dy = q[1] - y;
      const len2 = dx * dx + dy * dy || 1;
      const tt = clamp(((w.x - x) * dx + (w.y - y) * dy) / len2, 0, 1);
      return Math.hypot(x + tt * dx - w.x, y + tt * dy - w.y) <= reach + s.width / 2;
    }));
    if (!hit.length) return;
    const ids = new Set(hit.map((s) => s.id));
    st.strokes = st.strokes.filter((s) => !ids.has(s.id));
    if (this.gesture?.kind === 'erase') this.gesture.removed.push(...hit);
    this.send('strokeRemove', { ids: [...ids] });
    this.dirty = true;
  }

  // Drop a token onto the grid. Auto: odd-sized tokens (and smaller than one square) sit in a
  // square's centre, even-sized ones on a corner, so they cover whole squares.
  // A token in the hand. Players also send the points they passed: the server stops them at walls (which
  // it never tells them about) and answers how far the token got; `hold.held` is set while it is stopped.
  carryToken(hold, t, x, y, send) {
    x = clamp(x, 0, this.state.board.w);
    y = clamp(y, 0, this.state.board.h);
    if (!hold.held) { t.x = x; t.y = y; }
    hold.aim = [x, y];
    if (!this.isDM) (hold.via ||= []).push(hold.aim);
    if (!send) return;
    this.send('tokenMove', { id: t.id, x, y, live: true, ...(hold.via ? { via: hold.via } : {}) });
    if (hold.via) hold.via = [];
  }

  dropToken(hold, t) {
    if (this.grid.show) this.snap(t);
    this.send('tokenMove', { id: t.id, x: t.x, y: t.y, ...(hold.via ? { via: [...hold.via, hold.aim] } : {}) });
  }

  snap(t) {
    const { size: cell, ox = 0, oy = 0, snap: mode = 'auto' } = this.grid;
    if (mode === 'off') return;
    const odd = t.size < 1 || Math.round(t.size) % 2 === 1;
    const centre = mode === 'center' || (mode === 'auto' && odd);
    const off = centre ? cell / 2 : 0;
    t.x = clamp(Math.round((t.x - off - ox) / cell) * cell + off + ox, 0, this.state.board.w);
    t.y = clamp(Math.round((t.y - off - oy) / cell) * cell + off + oy, 0, this.state.board.h);
  }

  // =========================================================================
  // Toolbar
  // =========================================================================

  setTool(tool) {
    if (tool === 'measure' && !this.grid.show) {
      this.ctx.toast(this.isDM ? 'Turn on the grid (Board) to measure.' : 'Measuring needs the grid; the DM can turn it on.', 'error');
      return;
    }
    if (this.notePlacing) this.aimNote(false);
    if (this.wallTool) {
      this.wallTool = null;
      this.chain = null;
      this.root.querySelector('.cb-wallbar').classList.add('hidden');
      this.paintWalls();
    }
    this.tool = tool;
    this.root.querySelectorAll('.cb-tools [data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === tool));
    this.canvas.dataset.tool = tool;
    this.paintSizeBtn();
    this.dirty = true;
  }

  // The brush button shows the current tool's brush: its colour, size and softness.
  paintSizeBtn() {
    const i = this.root.querySelector('.cb-brushbtn i');
    if (!i) return;
    const k = BRUSH[this.tool] || this.tool === 'measure' ? this.tool : this.brushTab;
    if (k === 'measure') {
      Object.assign(i.style, { width: '14px', height: '14px', background: this.brush.color.measure, borderStyle: 'solid', boxShadow: '' });
      i.parentElement.title = `Brush: Ruler, one square = ${fmtNum(this.grid.feet || 5)} ft`;
      return;
    }
    const d = clamp(Math.round(4 + (this.sizes[k] - BRUSH[k][0]) / (BRUSH[k][1] - BRUSH[k][0]) * 16), 4, 20);
    i.style.width = `${d}px`;
    i.style.height = `${d}px`;
    i.style.background = k === 'eraser' ? 'transparent' : this.brush.color[k];
    i.style.borderStyle = k === 'eraser' ? 'dashed' : 'solid';
    i.style.boxShadow = k !== 'eraser' && this.brush.soft[k] ? `0 0 ${Math.round(this.brush.soft[k] / 12)}px ${this.brush.color[k]}` : '';
    i.parentElement.title = `Brush: ${BRUSH_LABEL[k]}, ${this.sizes[k]} px${k === 'eraser' ? '' : `, softness ${this.brush.soft[k]}%`}`;
  }

  setBrush(kind, v) {
    const k = this.brushTab;
    if (kind === 'size' && BRUSH[k]) this.brush.size[k] = clamp(Math.round(v) || BRUSH[k][2], BRUSH[k][0], BRUSH[k][1]);
    if (kind === 'soft' && k in BRUSH_SOFT) this.brush.soft[k] = clamp(Math.round(v) || 0, 0, 100);
    if (kind === 'color' && k in BRUSH_COLOR && HEX6.test(v)) this.brush.color[k] = v;
    try { localStorage.setItem('oracle.brush', JSON.stringify({ ...this.brush.size, soft: this.brush.soft, color: this.brush.color })); } catch { /* storage blocked */ }
    if (this.tool !== k) this.setTool(k);
    this.syncBrushPop();
    if (k === 'measure') { for (const m of this.measures.values()) if (m.mine) m.color = this.brush.color.measure; }
    this.paintSizeBtn();
    this.dirty = true;
  }

  // One panel for every drawing tool: pick the tool on top, then its size, softness and colour.
  syncBrushPop() {
    const bp = this.root.querySelector('.cb-brushpop');
    const k = this.brushTab;
    bp.querySelectorAll('[data-btool]').forEach((b) => {
      b.classList.toggle('on', b.dataset.btool === k);
      b.setAttribute('aria-selected', String(b.dataset.btool === k));
    });
    const ruler = k === 'measure';
    const size = bp.querySelector('[data-bsize]');
    size.closest('label').classList.toggle('hidden', ruler);
    bp.querySelector('[data-feet-row]').classList.toggle('hidden', !ruler);
    bp.querySelector('[data-mmode-row]').classList.toggle('hidden', !ruler);
    if (!ruler) {
      size.min = BRUSH[k][0];
      size.max = BRUSH[k][1];
      if (document.activeElement !== size) size.value = this.sizes[k];
      bp.querySelector('[data-bsize-text]').textContent = `${this.sizes[k]}`;
    }
    const hasLook = k !== 'eraser';
    bp.querySelector('[data-bsoft-row]').classList.toggle('hidden', !hasLook || ruler);
    bp.querySelector('[data-bcolor-row]').classList.toggle('hidden', !hasLook);
    if (hasLook && !ruler) {
      const soft = bp.querySelector('[data-bsoft]');
      if (document.activeElement !== soft) soft.value = this.brush.soft[k];
      bp.querySelector('[data-bsoft-text]').textContent = `${this.brush.soft[k]}%`;
    }
    if (hasLook) {
      const col = this.brush.color[k];
      let known = false;
      bp.querySelectorAll('[data-bcolor]').forEach((b) => { const on = b.dataset.bcolor.toLowerCase() === col.toLowerCase(); known ||= on; b.classList.toggle('on', on); });
      bp.querySelector('.cb-dot-custom').classList.toggle('on', !known);
      const custom = bp.querySelector('[data-bcolor-custom]');
      if (document.activeElement !== custom) custom.value = col;
    }
    const pv = bp.querySelector('[data-bprev]');
    const d = ruler ? 0 : Math.min(46, this.sizes[k]);
    pv.parentElement.classList.toggle('ruler', ruler);
    pv.parentElement.style.setProperty('--rc', this.brush.color.measure);
    pv.style.width = `${d}px`;
    pv.style.height = `${d}px`;
    pv.style.background = hasLook ? this.brush.color[k] : 'transparent';
    pv.style.border = hasLook ? '0' : '2px dashed rgba(255,255,255,.8)';
    pv.style.filter = hasLook && this.brush.soft[k] ? `blur(${(this.brush.soft[k] / 100) * Math.max(2, d * 0.35)}px)` : '';
    bp.querySelector('[data-bnote]').textContent = ruler
      ? (this.grid.show ? (this.grid.measure === 'squares'
        ? 'Drag on the board to count squares: every step is one square, diagonals too. Shared by everyone at the table.'
        : 'Drag on the board to measure the exact straight-line distance. Shared by everyone at the table.') : 'The ruler needs the grid; turn it on in Board.')
      : k === 'eraser'
      ? 'The eraser removes whole drawings it touches.'
      : k === 'laser' ? 'Magic pencil lines fade away after a moment. Sizes are on-screen pixels, kept on this device.'
        : 'Sizes are on-screen pixels; settings are kept on this device.';
  }

  // Measuring works on a grid only; without one the tool fades out.
  syncMeasure() {
    const b = this.root.querySelector('.cb-tools [data-tool="measure"]');
    if (!b) return;
    const on = !!this.grid.show;
    const bp = this.root.querySelector('.cb-brushpop');
    if (bp && !bp.classList.contains('hidden')) this.syncBrushPop();
    b.disabled = !on;
    b.classList.toggle('faded', !on);
    b.title = on ? `Measure distance (one square = ${fmtNum(this.grid.feet || 5)} ft)` : 'Measuring needs the grid';
    if (!on && this.tool === 'measure') {
      this.setTool('move');

    }
    const input = this.root.querySelector('[data-feet]');
    if (input && document.activeElement !== input) input.value = fmtNum(this.grid.feet || 5);
    const mode = this.grid.measure === 'squares' ? 'squares' : 'exact';
    this.root.querySelectorAll('[data-mmode]').forEach((b) => {
      b.classList.toggle('on', b.dataset.mmode === mode);
      b.setAttribute('aria-checked', String(b.dataset.mmode === mode));
    });
    this.dirty = true;
  }

  hideFloaters(except) {
    for (const sel of ['.cb-brushpop', '.cb-gridpop', '.cb-shapes', '.cb-saved', '.cb-players']) {
      if (sel !== except) this.root.querySelector(sel)?.classList.add('hidden');
    }
  }

  toggleFloater(sel, anchor) {
    const el = this.root.querySelector(sel);
    this.hideFloaters(sel);
    const open = el.classList.toggle('hidden') === false;
    if (open) this.placeFloater(el, anchor);
  }

  placeFloater(el, anchor) {
    if (!el.classList.contains('dragged')) {
      const a = anchor.getBoundingClientRect();
      const r = this.root.getBoundingClientRect();
      const narrow = this.isPhone();
      el.style.left = narrow ? `${clamp(a.left - r.left - 10, 8, r.width - 280)}px` : `${a.right - r.left + 10}px`;
      el.style.top = narrow ? `${a.bottom - r.top + 8}px` : `${clamp(a.top - r.top, 8, r.height - el.offsetHeight - 100)}px`;
    }
  }

  onToolbar(e) {
    const b = e.target.closest('button');
    if (!b) return;

    if (b.dataset.tool) { this.hideFloaters(); return this.setTool(b.dataset.tool); }
    const act = b.dataset.act;
    if (this.notePlacing && act !== 'note') this.aimNote(false);
    const c = this.viewCenterWorld();
    switch (act) {
      case 'brush':
        if (BRUSH[this.tool] || this.tool === 'measure') this.brushTab = this.tool;
        this.syncBrushPop();
        this.syncMeasure();
        return this.toggleFloater('.cb-brushpop', b);
      case 'grid': this.syncGridPop(); return this.toggleFloater('.cb-gridpop', b);
      case 'undo': return this.undo();
      case 'zoomIn': return this.zoomAt(this.cw / 2, this.ch / 2, 1.25);
      case 'zoomOut': return this.zoomAt(this.cw / 2, this.ch / 2, 0.8);
      case 'fit': return this.fit();
      case 'clear':
        return this.ctx.confirm('Clear Drawings', 'Erase every drawing on the board for everyone? (You can undo this.)').then((ok) => {
          if (!ok) return;
          const before = [...this.state.strokes];
          this.state.strokes = [];
          this.dirty = true;
          this.send('strokesClear');
          this.record('Clear drawings', () => {
            this.state.strokes = [...before];
            this.send('strokesAdd', { strokes: before });
          });
        });
      case 'token': {
        const t = this.freeSpot(clamp(c.x, 0, this.state.board.w), clamp(c.y, 0, this.state.board.h), 1);
        const mine = this.state.tokens.find((k) => k.kind === 'player' && k.characterId === this.ctx.characterId());
        if (mine) {
          const from = { x: mine.x, y: mine.y };
          this.send('tokenAdd', { token: { kind: 'player', x: t.x, y: t.y } });
          this.record('Move my token', () => this.send('tokenMove', { id: mine.id, ...from, back: true }));
        } else {
          const id = newId('t_');
          this.send('tokenAdd', { token: { id, kind: 'player', x: t.x, y: t.y } });
          this.record('Insert token', () => this.send('tokenRemove', { id }));
        }
        return this.setTool('move');
      }
      case 'tokenImage':
        return this.ctx.openTokenImages();
      case 'addImage':
        this.uploadFor = { kind: 'element' };
        return this.fileInput.click();
      case 'shapes': return this.toggleFloater('.cb-shapes', b);
      case 'fog': return this.addShape('rect', true);
      case 'saved':
        this.renderSaved();
        this.send('listBoards');
        return this.toggleFloater('.cb-saved', b);
      case 'monsters': return this.toggleMonsters();
      case 'players':
        this.toggleFloater('.cb-players', b);
        return this.loadPlayers();
      case 'effects': return this.toggleFx();
      case 'walls': return this.toggleWalls();
      case 'note': this.hideFloaters(); return this.aimNote();
      default: return undefined;
    }
  }

  syncGridPop() {
    const gp = this.root.querySelector('.cb-gridpop');
    if (!gp || !this.state) return;
    const grid = this.grid;
    const focused = gp.contains(document.activeElement);
    gp.querySelector('[data-grid-show]').checked = !!grid.show;
    const sizeIn = gp.querySelector('[data-grid-size]');
    if (document.activeElement !== sizeIn) sizeIn.value = fmtNum(grid.size);
    for (const k of ['ox', 'oy']) {
      const r = gp.querySelector(`[data-grid-shift="${k}"]`);
      r.max = grid.size;
      if (document.activeElement !== r) r.value = grid[k] || 0;
      gp.querySelector(`[data-grid-shift-text="${k}"]`).textContent = fmtNum(grid[k] || 0);
    }
    if (!focused) {
      gp.querySelector('[data-grid-color]').value = grid.color;
      gp.querySelector('[data-grid-bg]').value = grid.bg;
      gp.querySelector('[data-grid-opacity]').value = Math.round(grid.opacity * 100);
    }
    gp.querySelector('[data-grid-opacity-text]').textContent = `${Math.round(grid.opacity * 100)}%`;
    const mode = grid.snap || 'auto';
    gp.querySelectorAll('[data-grid-snap]').forEach((b) => {
      const on = b.dataset.gridSnap === mode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    });
    gp.querySelector('[data-snap-note]').textContent = {
      auto: 'Tokens 1, 3 or 5 squares wide land in a square\'s centre; 2 or 4 wide land on a corner.',
      center: 'Tokens land with their middle in the centre of a square.',
      corner: 'Tokens land with their middle on a corner where grid lines cross.',
      off: 'Tokens stay exactly where you drop them.'
    }[mode];
    const isMap = !!this.state.mapUrl;
    gp.querySelector('[data-bg-row]').classList.toggle('dim', isMap);
    gp.querySelector('[data-bg-note]').classList.toggle('hidden', !isMap);
    const pv = gp.querySelector('[data-map-preview]');
    pv.style.backgroundImage = isMap ? `url("${this.state.mapUrl}")` : '';
    pv.classList.toggle('empty', !isMap);
    pv.innerHTML = !isMap ? 'No image, plain background' : this.state.mapVideo ? `<span class="cb-map-vid">${icon('play')} Video, looping</span>` : '';
    gp.querySelector('[data-map-pick-label]').textContent = isMap ? 'Replace image or video' : 'Add image or video';
    gp.querySelector('[data-map-clear]').disabled = !isMap;
    gp.querySelector('[data-map-match]').disabled = !isMap;
  }

  async onFile() {
    let file = this.fileInput.files?.[0];
    this.fileInput.value = '';
    const target = this.uploadFor;
    this.uploadFor = null;
    if (!file || !target) return;
    try {
      if (target.kind === 'map' && file.type.startsWith('video/')) return await this.uploadMapVideo(file);
      if (target.kind !== 'token') file = await this.ctx.crop(file, target.kind === 'map' ? 'Use map' : 'Insert');
      if (!file) return undefined; // cancelled
      if (target.kind === 'map') {
        const prepared = await prepareBackground(file, 4096);
        const size = await new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => { resolve({ w: img.naturalWidth, h: img.naturalHeight }); URL.revokeObjectURL(img.src); };
          img.onerror = () => reject(new Error('That file could not be read as an image.'));
          img.src = URL.createObjectURL(prepared);
        });
        this.ctx.toast('Uploading the background image…');
        const { url } = await this.ctx.upload(prepared, 'map');
        this.setBoardImage({ url, ...size });
        return this.gridForNewMap(url, size);
      }
      if (target.kind === 'element') {
        const size = await new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => { resolve({ w: img.naturalWidth, h: img.naturalHeight }); URL.revokeObjectURL(img.src); };
          img.onerror = () => reject(new Error('That file could not be read as an image.'));
          img.src = URL.createObjectURL(file);
        });
        const { url } = await this.ctx.upload(file, 'element');
        return this.addElement(url, size);
      }
      const { url } = await this.ctx.upload(file, 'token');
      if (target.tokenId) {
        const t = this.findToken(target.tokenId);
        if (t) this.patchToken(t, { image: url }, 'Token image');
      }
      this.ctx.toast('Token image updated.');
    } catch (err) {
      this.ctx.toast(err.message, 'error');
    }
    return undefined;
  }

  // A video map: a still picture from it first (for the board's shape, the grid matching, and
  // whoever cannot play the video), then the video itself, with the upload's progress on the button.
  async uploadMapVideo(file) {
    if (!/^video\/(mp4|webm)$/.test(file.type)) throw new Error('Please choose an MP4 or WebM video.');
    if (file.size > MAP_VIDEO_MAX_MB * 1024 * 1024) throw new Error(`That video is too large (limit ${MAP_VIDEO_MAX_MB} MB). A shorter or smaller copy works.`);
    const label = this.root.querySelector('[data-map-pick-label]');
    const say = (t) => { if (label) label.textContent = t; };
    try {
      say('Reading the video…');
      const poster = await videoPoster(file, 4096);
      const size = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => { resolve({ w: img.naturalWidth, h: img.naturalHeight }); URL.revokeObjectURL(img.src); };
        img.onerror = () => reject(new Error('Could not take a picture from the video.'));
        img.src = URL.createObjectURL(poster);
      });
      say('Uploading…');
      const { url } = await this.ctx.upload(poster, 'map');
      const { url: video } = await uploadWithProgress(file, 'map', (pct) => say(`Uploading ${pct}%`));
      this.setBoardImage({ url, video, ...size });
      this.ctx.toast('Video map added. It loops; everyone sees its first frame until the video has loaded.');
      await this.gridForNewMap(url, size);
    } finally {
      this.syncGridPop();
    }
  }

  // Set (or with null, remove) the board's background image; undo puts the previous one back.
  setBoardImage(map) {
    const prevUrl = this.state.mapUrl;
    const prevImg = prevUrl ? this.images.get(prevUrl) : null;
    const prev = prevUrl ? { url: prevUrl, ...(this.state.mapVideo ? { video: this.state.mapVideo } : {}),
      w: prevImg?.naturalWidth || this.state.board.w, h: prevImg?.naturalHeight || this.state.board.h } : null;
    if (map) this.image(map.url);
    this.send('setMap', { map });
    this.fitted = false; // re-frame the view once the new board arrives
    this.record(map ? 'Board background image' : 'Remove board background', () => { this.fitted = false; this.send('setMap', { map: prev }); });
  }

  // A grid that has been set up or matched stays as it is under a new map; only the first map is matched by itself.
  gridForNewMap(url, size) {
    const { set, size: cell, ox, oy } = this.grid;
    if (!set && cell === DEFAULT_GRID.size && !ox && !oy) return this.matchGridToMap(url, size, true);
    return this.ctx.toast('Map added with your grid kept as it was. Match grid, in Board, lines it up with this map.');
  }

  // Line the grid up with the grid printed on the board picture (picture pixels -> board units).
  async matchGridToMap(url, natural, auto = false) {
    let img;
    try {
      img = await new Promise((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = reject;
        im.src = url;
      });
    } catch { return this.ctx.toast('Could not read the map picture.', 'error'); }
    const found = detectGrid(img, !auto);
    if (!found) {
      return this.ctx.toast(auto ? 'No grid found in this map. Set one up in Board if you need it.'
        : 'No clear grid found in this map. Set the cell size and shift in Board by hand.', auto ? '' : 'error');
    }
    // The server scales a new board picture to 2000 units on its longer side.
    const w = natural?.w || img.naturalWidth;
    const h = natural?.h || img.naturalHeight;
    const unit = 2000 / Math.max(w, h);
    // Kept exact: a tenth of a unit too much would be half a square by the far side of a large map.
    const exact = (v) => Math.round(v * unit * 1000) / 1000;
    const size = exact(found.size);
    if (size < 20 || size > 400) return this.ctx.toast('The map\'s grid is too fine or too coarse to match; set it in Board.', 'error');
    const prev = this.grid;
    const next = { show: true, size, ox: exact(found.ox), oy: exact(found.oy) };
    this.send('grid', next);
    this.record('Match grid to map', () => this.send('grid', { show: prev.show, size: prev.size, ox: prev.ox, oy: prev.oy }));
    const across = Math.round(Math.max(w, h) / found.size);
    if (found.guess) return this.ctx.toast(`No grid lines are printed on this map. Its size suggests about ${across} squares across, so the grid was set to that. Check it in Board.`);
    return this.ctx.toast(`Grid matched to the map (about ${across} squares across). Fine-tune it in Board if needed.`);
  }

  addElement(url, natural) {
    const c = this.viewCenterWorld();
    const { w: bw, h: bh } = this.state.board;
    const max = Math.min(bw, bh) * 0.35;
    const k = Math.min(1, max / Math.max(natural.w, natural.h));
    const id = newId('e_');
    const element = { id, url, x: clamp(c.x, 0, bw), y: clamp(c.y, 0, bh), w: natural.w * k, h: natural.h * k, rot: 0 };
    this.send('elementAdd', { element });
    this.record('Insert image', () => this.send('elementRemove', { id }));
    this.setTool('move');
    this.pendingSelect = id;
    setTimeout(() => { if (this.findElement(id)) this.select('element', id); }, 400);
  }

  // =========================================================================
  // Selection menu (tokens and images)
  // =========================================================================

  select(kind, id) {
    this.multi = [];
    this.selected = { kind, id };
    this.openPop();
  }

  inMulti(kind, id) { return this.multi.some((m) => m.kind === kind && m.id === id); }

  multiObjects() {
    return this.multi
      .map((m) => ({ kind: m.kind, obj: m.kind === 'token' ? this.findToken(m.id) : this.findElement(m.id) }))
      .filter((x) => x.obj);
  }

  pruneMulti() {
    if (!this.multi.length) return;
    this.multi = this.multiObjects().map(({ kind, obj }) => ({ kind, id: obj.id }));
    if (!this.multi.length) this.closePop();
    else this.openMultiPop();
  }

  selectable() {
    const out = [];
    for (const t of this.state.tokens) if (this.canControl(t)) out.push({ kind: 'token', obj: t });
    for (const el of this.state.elements || []) {
      if (el.fog && !this.isDM) continue;
      if (this.canEditElement(el)) out.push({ kind: 'element', obj: el });
    }
    return out;
  }

  finishMarquee(gs) {
    const x1 = Math.min(gs.a.x, gs.b.x);
    const x2 = Math.max(gs.a.x, gs.b.x);
    const y1 = Math.min(gs.a.y, gs.b.y);
    const y2 = Math.max(gs.a.y, gs.b.y);
    this.dirty = true;
    if (x2 - x1 < 4 && y2 - y1 < 4) return this.closePop();
    const hits = this.selectable().filter(({ obj }) => {
      const s = this.toScreen(obj.x, obj.y);
      return s.x >= x1 && s.x <= x2 && s.y >= y1 && s.y <= y2;
    });
    if (!hits.length) return this.closePop();
    if (hits.length === 1) return this.select(hits[0].kind, hits[0].obj.id);
    this.selected = null;
    this.multi = hits.map(({ kind, obj }) => ({ kind, id: obj.id }));
    return this.openMultiPop();
  }

  selectAll() {
    const all = this.selectable();
    if (!all.length) return;
    this.selected = null;
    this.multi = all.map(({ kind, obj }) => ({ kind, id: obj.id }));
    this.openMultiPop();
  }

  openMultiPop() {
    const items = this.multiObjects();
    const tokens = items.filter((x) => x.kind === 'token').map((x) => x.obj);
    const anyHidden = tokens.some((t) => t.hidden);
    this.pop.innerHTML = `
      <div class="cb-pop-head">
        <span class="cb-pop-kind">${icon('select')}</span><b>${items.length} selected</b>
        <button class="icon-btn sm ghost" data-pop="close" title="Clear selection">${icon('close')}</button>
      </div>
      <p class="cb-note">Drag any of them to move them together.</p>
      <div class="cb-actions">
        <button class="btn sm" data-pop="dup">${icon('copy')} Duplicate</button>
        ${this.isDM && tokens.length ? `<button class="btn sm ${anyHidden ? 'gold' : ''}" data-pop="hide">${icon(anyHidden ? 'eye' : 'eyeOff')} ${anyHidden ? 'Reveal' : 'Hide'}</button>` : ''}
        <button class="btn sm danger" data-pop="remove">${icon('trash')} Remove</button>
      </div>`;
    this.pop.onchange = null;
    this.pop.onkeydown = null;
    this.pop.onclick = (e) => {
      const b = e.target.closest('[data-pop]');
      if (!b) return undefined;
      if (b.dataset.pop === 'close') return this.closePop();
      if (b.dataset.pop === 'dup') return this.duplicateSelected();
      if (b.dataset.pop === 'remove') return this.removeSelected();
      if (b.dataset.pop === 'hide') {
        const hidden = !anyHidden;
        const prev = tokens.map((t) => [t.id, t.hidden]);
        for (const t of tokens) this.send('tokenUpdate', { id: t.id, patch: { hidden } });
        this.record(hidden ? 'Hide tokens' : 'Reveal tokens', () => prev.forEach(([id, h]) => this.send('tokenUpdate', { id, patch: { hidden: h } })));
      }
      return undefined;
    };
    this.pop.classList.remove('hidden');
    this.placePop();
    this.dirty = true;
  }

  addShape(shape, fog) {
    const c = this.viewCenterWorld();
    const cell = this.grid.size;
    const id = newId('e_');
    const size = fog ? cell * 3 : cell * 2;
    const element = {
      id, kind: 'shape', shape: fog && shape === 'line' ? 'rect' : shape,
      x: clamp(c.x, 0, this.state.board.w), y: clamp(c.y, 0, this.state.board.h),
      w: shape === 'line' ? cell * 3 : size, h: shape === 'line' ? cell * 0.01 + 6 : size, rot: 0,
      fill: fog ? FOG_FILL : (this.color === '#120a1a' ? '#3a2a1a' : this.color),
      stroke: '#e3bd62', opacity: fog ? 1 : shape === 'line' ? 1 : 0.55, fog
    };
    this.send('elementAdd', { element });
    this.record(fog ? 'Add hiding element' : 'Add shape', () => this.send('elementRemove', { id }));
    this.setTool('move');
    setTimeout(() => { if (this.findElement(id)) this.select('element', id); }, 400);
  }

  // ---- Player tokens (DM): put any character of the campaign on the board, or find it there ----

  async loadPlayers() {
    const box = this.root.querySelector('.cb-players');
    if (!box || box.classList.contains('hidden')) return;
    this.renderPlayers();
    try { this.characters = await this.ctx.characters(); } catch (err) { this.characters ||= []; this.ctx.toast(err.message, 'error'); }
    this.renderPlayers();
    this.placeFloater(box, this.root.querySelector('[data-act="players"]')); // the list made it taller
  }

  characterToken(id) { return this.state?.tokens.find((t) => t.kind === 'player' && t.characterId === id) || null; }

  renderPlayers() {
    const box = this.root.querySelector('.cb-players');
    if (!box || box.classList.contains('hidden')) return;
    const list = this.characters;
    const off = (list || []).filter((c) => !this.characterToken(c.id));
    const focus = box.contains(document.activeElement) ? document.activeElement.dataset.id : null;
    box.innerHTML = `
      <h4>${icon('token')} Player tokens</h4>
      <p class="cb-note">The player keeps control of a token you add, and you can use it as they would.</p>
      <ul class="cb-saved-list">${list == null ? '<li class="cb-note">Loading…</li>' : list.length ? list.map((c) => {
    const on = this.characterToken(c.id);
    return `<li>
          <div><b>${esc(c.name)}</b><small>${[c.owner, `Level ${c.level} ${c.class_label || c.class_name || ''}`].filter(Boolean).map(esc).join(', ')}</small></div>
          <button type="button" class="btn sm ${on ? 'ghost' : ''}" data-player="${on ? 'find' : 'add'}" data-id="${c.id}" aria-label="${on ? 'Show' : 'Add'} ${esc(c.name)}">${icon(on ? 'target' : 'plus')} ${on ? 'Show' : 'Add'}</button>
        </li>`;
  }).join('') : '<li class="cb-note">No characters in this campaign yet.</li>'}</ul>
      ${off.length > 1 ? `<button type="button" class="btn sm primary" data-player="all">${icon('plus')} Add all ${off.length}</button>` : ''}`;
    if (focus) box.querySelector(`[data-id="${focus}"]`)?.focus({ preventScroll: true });
  }

  onPlayers(e) {
    const b = e.target.closest('[data-player]');
    if (!b) return undefined;
    const c = this.characters?.find((x) => x.id === Number(b.dataset.id));
    if (b.dataset.player === 'find') {
      const t = c && this.characterToken(c.id);
      if (!t) return this.renderPlayers();
      const s = this.toScreen(t.x, t.y);
      this.view.ox += this.cw / 2 - s.x;
      this.view.oy += this.ch / 2 - s.y;
      this.setTool('move');
      this.hideFloaters(); // the token's menu opens over the same place
      return this.select('token', t.id);
    }
    return this.addPlayers(b.dataset.player === 'all' ? this.characters.filter((x) => !this.characterToken(x.id)) : [c].filter(Boolean));
  }

  addPlayers(list) {
    const at = this.viewCenterWorld();
    const { w, h } = this.state.board;
    const ids = [];
    const placed = [];
    for (const c of list) {
      const t = this.freeSpot(clamp(at.x, 0, w), clamp(at.y, 0, h), 1);
      const id = newId('t_');
      ids.push(id);
      placed.push({ id, size: 1, x: t.x, y: t.y });
      this.state.tokens.push(placed[placed.length - 1]); // so the next one lands beside it
      this.send('tokenAdd', { token: { id, kind: 'player', characterId: c.id, x: t.x, y: t.y } });
    }
    this.state.tokens = this.state.tokens.filter((t) => !placed.includes(t)); // the server answers with the real ones
    if (ids.length) this.record(ids.length === 1 ? `Add ${list[0].name}` : `Add ${ids.length} player tokens`, () => ids.forEach((id) => this.send('tokenRemove', { id })));
    this.setTool('move');
  }

  // A player's initiative, with the bonus from their sheet, rolled by the DM.
  async rollPlayerInitiative(t) {
    let bonus;
    try { bonus = parseInt(String((await this.ctx.api(`/cs/api/characters/${t.characterId}`)).initiative).replace('−', '-'), 10) || 0; } catch {
      return this.ctx.toast('Could not read the initiative bonus from the sheet.', 'error');
    }
    return this.ctx.sendRoll(`1d20${bonus > 0 ? `+${bonus}` : bonus || ''}`, `${t.name} initiative`);
  }

  renderSaved() {
    const box = this.root.querySelector('.cb-saved');
    if (!box) return;
    const list = this.savedBoards;
    const typed = box.querySelector('[data-save-name]')?.value || '';
    box.innerHTML = `
      <h4>${icon('save')} Saved battles</h4>
      <div class="cb-row cb-save-row">
        <input class="input" data-save-name maxlength="60" placeholder="Name this battle" value="${esc(typed)}" />
        <button class="btn sm primary" data-saved="save">${icon('save')} Save</button>
      </div>
      <p class="cb-note">Saves the map, grid, drawings, images, shapes and monsters. Players' own tokens are not saved.</p>
      <ul class="cb-saved-list">${list == null ? '<li class="cb-note">Loading…</li>' : list.length ? list.map((b) => `
        <li>
          <div><b>${esc(b.name)}</b><small>${esc(b.campaign)}, ${b.monsters} monsters, ${new Date(b.savedAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}</small></div>
          <button class="btn sm" data-saved="load" data-id="${b.id}" data-name="${esc(b.name)}">Load</button>
          <button class="icon-btn sm ghost" data-saved="delete" data-id="${b.id}" data-name="${esc(b.name)}" title="Delete">${icon('trash')}</button>
        </li>`).join('') : '<li class="cb-note">Nothing saved yet.</li>'}</ul>`;
  }

  onSaved(e) {
    const b = e.target.closest('[data-saved]');
    if (!b) return;
    const box = this.root.querySelector('.cb-saved');
    if (b.dataset.saved === 'save') {
      const name = box.querySelector('[data-save-name]').value.trim();
      if (!name) return this.ctx.toast('Give the battle a name first.', 'error');
      const exists = (this.savedBoards || []).some((x) => x.name.toLowerCase() === name.toLowerCase());
      const go = () => { this.send('saveBoard', { name }); this.ctx.toast(`Saved "${name}".`); box.querySelector('[data-save-name]').value = ''; };
      if (exists) this.ctx.confirm('Replace Saved Battle', `Overwrite the saved battle "${name}"?`).then((ok) => ok && go());
      else go();
    } else if (b.dataset.saved === 'load') {
      this.ctx.confirm('Load Battle', `Replace the current board with "${b.dataset.name}"? Players' tokens stay. (This can't be undone.)`).then((ok) => {
        if (!ok) return;
        this.send('loadBoard', { id: b.dataset.id });
        this.history = [];
        this.paintUndo();
        box.classList.add('hidden');
      });
    } else if (b.dataset.saved === 'delete') {
      this.ctx.confirm('Delete Saved Battle', `Delete "${b.dataset.name}"? This cannot be undone.`).then((ok) => ok && this.send('deleteBoard', { id: b.dataset.id }));
    }
    return undefined;
  }

  openPop(refresh = false) {
    const obj = this.selectedObject();
    if (!obj) return this.closePop();
    if (refresh && this.pop.contains(document.activeElement) && document.activeElement.matches('input')) {
      // Do not rebuild under the user's typing; just refresh numbers.
      const hp = this.pop.querySelector('[data-hp-text]');
      if (hp && obj.maxHp != null) hp.textContent = `${obj.hp} / ${obj.maxHp}`;
      const temp = this.pop.querySelector('[data-temp]');
      if (temp && document.activeElement !== temp) temp.value = obj.tempHp || 0;
      return undefined;
    }
    if (this.selected.kind === 'element') this.buildElementPop(obj);
    else this.buildTokenPop(obj);
    this.pop.classList.remove('hidden');
    this.placePop();
    this.dirty = true;
    return undefined;
  }

  // The token menu: what is needed during a fight (name, HP, temp HP, damage / heal) on top;
  // everything else (size, colour, conditions, facing, border, picture, ...) under the arrow.
  buildTokenPop(t) {
    const dm = this.isDM;
    const control = this.canControl(t);
    const monster = t.kind === 'monster';
    const own = t.kind === 'player' && t.ownerPlayerId === this.ctx.playerId();
    const vitals = t.kind === 'player' && t.characterId && (own || dm);
    const pct = monster && t.maxHp ? clamp(t.hp / t.maxHp, 0, 1) * 100 : 0;
    let more = [
      control ? `<div class="cb-row"><span>Size</span>
        <button class="icon-btn sm" data-pop="smaller" title="Smaller">${icon('minus')}</button><b>${t.size}</b>
        <button class="icon-btn sm" data-pop="bigger" title="Bigger">${icon('plus')}</button></div>` : '',
      dm && monster ? `<div class="cb-row"><span>Max HP</span><input class="input cb-amt" type="number" min="0" inputmode="numeric" value="${t.maxHp}" data-max />
          <span>AC</span><input class="input cb-amt" value="${esc(t.ac || '')}" data-ac /></div>
        <div class="cb-row cb-tone"><span>${icon('palette')} Colour</span>
          ${MONSTER_SWATCHES.map((c) => `<button class="cb-dot ${c === t.color ? 'on' : ''}" data-tone="${c}" style="background:${c}" title="Colour every ${esc(baseName(t.name))}"></button>`).join('')}
          <label class="cb-dot cb-dot-custom ${MONSTER_SWATCHES.includes(t.color) ? '' : 'on'}" title="Custom colour for every ${esc(baseName(t.name))}"><input type="color" data-tone-custom value="${esc(t.color || '#d6304f')}" /></label>
        </div>` : '',
      control ? this.condHtml(t, true) : '',
      control ? this.lookHtml(t) : ''
    ].filter(Boolean).join('');
    // Quick actions: small icon buttons, first thing under the arrow so they are never out of sight.
    const act = (key, ic, label, cls = '') => `<button type="button" class="cb-iact ${cls}" data-pop="${key}" title="${label}" aria-label="${label}">${icon(ic)}</button>`;
    const acts = [
      control ? act('fx', 'flame', 'Spell and attack effects') : '',
      dm ? act('hide', t.hidden ? 'eye' : 'eyeOff', t.hidden ? 'Reveal to players' : 'Hide from players', t.hidden ? 'on' : '') : '',
      dm && (monster || vitals) ? act('init', 'd20', 'Roll initiative') : '',
      vitals ? act('sheet', 'shield', 'Character sheet') : '',
      dm && monster ? act('dup', 'copy', 'Duplicate') : '',
      own || dm ? act('image', 'image', 'Token picture') : '',
      control ? act('remove', 'trash', 'Remove from the board', 'danger') : ''
    ].filter(Boolean).join('');
    this.pop.innerHTML = `
      <div class="cb-pop-head">
        <span class="cb-pop-kind" style="${monster ? `color:${t.color || '#ff4d6d'}` : ''}">${icon(monster ? 'skull' : 'token')}</span>
        ${dm ? `<input class="input cb-name" value="${esc(t.name)}" data-name aria-label="Name" />` : `<b>${esc(t.name)}</b>`}
        <button class="icon-btn sm ghost" data-pop="close" title="Close">${icon('close')}</button>
      </div>
      ${vitals ? this.vitalsHtml(t) : ''}
      ${dm && monster ? `
        <div class="cb-hp">
          <div class="cb-row cb-hp-line" title="HP, temporary HP and AC are only visible to you">
            <span class="cb-hp-ic" aria-label="Hit points">${icon('heart')}</span><b data-hp-text>${t.hp} / ${t.maxHp}</b>
            ${t.ac ? `<span class="pill">AC ${esc(t.ac)}</span>` : ''}
            <label class="cb-temp"><span>Temp</span><input class="input cb-amt" type="number" min="0" inputmode="numeric" value="${t.tempHp || 0}" data-temp aria-label="Temporary HP" /></label>
          </div>
          <div class="hpbar"><i style="width:${pct}%"></i></div>
          <div class="cb-row cb-dmgrow">
            <button class="btn sm danger" data-pop="dmg" title="Takes temporary HP first">Damage</button>
            <input class="input cb-amt" type="number" min="0" inputmode="numeric" placeholder="0" data-amt aria-label="Amount" />
            <button class="btn sm" data-pop="heal">Heal</button>
          </div>
        </div>` : ''}
      ${control ? this.condMini(t) : this.condHtml(t, false)}
      ${more || acts ? `<button type="button" class="cb-more-btn" data-pop="more" aria-expanded="${this.popMore}" title="${this.popMore ? 'Fewer settings' : 'More settings'}">${icon('chevRight', 'cb-chev')}<span>${this.popMore ? 'Less' : 'More'}</span></button>
        <div class="cb-more" ${this.popMore ? '' : 'hidden'}>${acts ? `<div class="cb-iacts">${acts}</div>` : ''}${more}</div>` : ''}`;
    this.pop.onclick = (e) => this.onTokenPop(e, t.id);
    if (vitals) {
      const cached = this.vitalsCache?.[t.characterId];
      if (!cached || Date.now() - (cached.at || 0) > 4000) this.loadVitals(t.characterId);
    }
    this.pop.onchange = (e) => {
      const cur = this.findToken(t.id);
      if (!cur) return;
      if (e.target.matches('[data-vit]')) {
        this.saveVitals(cur.characterId, { [e.target.dataset.vit]: Math.max(0, parseInt(e.target.value, 10) || 0) });
        return;
      }
      if (e.target.matches('[data-name]')) this.patchToken(cur, { name: e.target.value }, 'Rename');
      if (e.target.matches('[data-temp]')) this.patchToken(cur, { tempHp: Math.max(0, parseInt(e.target.value, 10) || 0) }, 'Temporary HP');
      if (e.target.matches('[data-border]')) this.patchToken(cur, { border: e.target.checked }, e.target.checked ? 'Show border' : 'Hide border');
      if (e.target.matches('[data-border-color]')) this.patchToken(cur, { borderColor: e.target.value, border: true }, 'Border colour');
      if (e.target.matches('[data-tone-custom]')) this.recolorType(cur, e.target.value);
      if (e.target.matches('[data-max]')) this.patchToken(cur, { maxHp: Number(e.target.value) || 0 }, 'Max HP');
      if (e.target.matches('[data-ac]')) this.patchToken(cur, { ac: e.target.value }, 'AC');
    };
    this.pop.onkeydown = (e) => {
      if (e.key === 'Enter' && e.target.matches('[data-vamt]')) {
        e.preventDefault();
        return this.onTokenPop({ target: this.pop.querySelector('[data-vitpop="dmg"]') }, t.id);
      }
      if (e.key === 'Enter' && e.target.matches('[data-vit], [data-temp]')) { e.target.blur(); return undefined; }
      if (e.key === 'Enter' && e.target.matches('[data-amt]')) this.onTokenPop({ target: this.pop.querySelector('[data-pop="dmg"]') }, t.id);
      return undefined;
    };
  }

  // Active conditions as small icons on the compact menu (tap one to open the settings).
  condMini(t) {
    const keys = (t.conditions || []).filter((k) => COND[k]);
    const ex = this.exhaustionOf(t);
    if (!keys.length && !ex) return '';
    return `<button type="button" class="cb-cond-mini" data-pop="moreConds" title="Conditions">${this.condSummary(t)}</button>`;
  }

  onTokenPop(e, id) {
    const cur = this.findToken(id);
    if (!cur) return this.closePop();
    const tone = e.target.closest?.('[data-tone]');
    if (tone) return this.recolorType(cur, tone.dataset.tone);
    const vit = e.target.closest?.('[data-vitpop]');
    if (vit) return this.vitalsAction(cur, vit.dataset.vitpop);
    const cond = e.target.closest?.('[data-cond]');
    if (cond && this.canControl(cur)) {
      const before = [...(cur.conditions || [])];
      const set = new Set(before);
      const key = cond.dataset.cond;
      const on = !set.has(key);
      if (on) set.add(key); else set.delete(key);
      cur.conditions = [...set];
      cond.classList.toggle('on', on);
      this.paintCondSummary(cur);
      this.dirty = true;
      return this.patchToken({ ...cur, conditions: before }, { conditions: [...set] }, `${COND[key].label} ${on ? 'on' : 'off'}`);
    }
    const exh = e.target.closest?.('[data-exh]');
    if (exh && this.canControl(cur)) return this.setExhaustion(cur, this.exhaustionOf(cur) + Number(exh.dataset.exh));
    const b = e.target.closest?.('[data-pop]');
    if (!b) return undefined;
    const amount = () => Math.abs(Number(this.pop.querySelector('[data-amt]')?.value) || 0);
    switch (b.dataset.pop) {
      case 'close': return this.closePop();
      case 'more':
      case 'moreConds': {
        this.popMore = b.dataset.pop === 'moreConds' ? true : !this.popMore;
        if (b.dataset.pop === 'moreConds') this.openSecs.conds = true;
        this.buildTokenPop(cur);
        this.placePop();
        const sec = b.dataset.pop === 'moreConds' ? this.pop.querySelector('[data-sec="conds"]') : null;
        if (sec) this.pop.scrollTop = Math.max(0, sec.offsetTop - 50);
        return undefined;
      }
      case 'rotL': return this.patchToken(cur, { rot: ((cur.rot || 0) + 315) % 360 }, `Turn ${cur.name}`);
      case 'rotR': return this.patchToken(cur, { rot: ((cur.rot || 0) + 45) % 360 }, `Turn ${cur.name}`);
      case 'rot0': return this.patchToken(cur, { rot: 0 }, `Turn ${cur.name}`);
      case 'borderReset': return this.patchToken(cur, { borderColor: null }, 'Border colour');
      case 'smaller': return this.patchToken(cur, { size: Math.max(0.5, cur.size - 0.5) }, 'Resize');
      case 'bigger': return this.patchToken(cur, { size: Math.min(8, cur.size + 0.5) }, 'Resize');
      case 'dmg': {
        const amt = amount();
        if (amt) {
          const fromTemp = Math.min(cur.tempHp || 0, amt);
          this.patchToken(cur, { tempHp: (cur.tempHp || 0) - fromTemp, hp: Math.max(0, cur.hp - (amt - fromTemp)) }, `Damage ${cur.name}`);
        }
        return this.clearAmt();
      }
      case 'heal': if (amount()) this.patchToken(cur, { hp: Math.min(cur.maxHp || 9999, cur.hp + amount()) }, `Heal ${cur.name}`); return this.clearAmt();
      case 'fx': this.closePop(); return this.toggleFx(cur.id);
      case 'hide': return this.patchToken(cur, { hidden: !cur.hidden }, cur.hidden ? 'Reveal' : 'Hide');
      case 'init': {
        if (cur.kind === 'player') return this.rollPlayerInitiative(cur);
        const m = cur.dexMod || 0;
        return this.ctx.sendRoll(`h(1d20${m > 0 ? `+${m}` : m < 0 ? m : ''})`, `${cur.name} initiative`);
      }
      case 'dup': return this.duplicateSelected();
      case 'sheet': this.closePop(); return this.ctx.openSheet(cur.characterId);
      case 'image':
        if (cur.kind === 'player' && cur.characterId) return this.ctx.openTokenImages(this.isDM ? { id: cur.characterId, name: cur.name } : null);
        this.uploadFor = { kind: 'token', tokenId: cur.id };
        return this.fileInput.click();
      case 'remove': return this.removeSelected();
      default: return undefined;
    }
  }

  // ---- Conditions, exhaustion and look ----

  exhaustionOf(t) {
    const v = t.kind === 'player' && t.characterId ? this.vitalsCache?.[t.characterId] : null;
    return clamp(Math.round((v && !v.error && v.exhaustion != null ? v.exhaustion : t.exhaustion) || 0), 0, 6);
  }

  rulesOf(t) {
    const v = t.kind === 'player' && t.characterId ? this.vitalsCache?.[t.characterId] : null;
    return v && !v.error && v.ruleset === '2014' ? '2014' : '2024';
  }

  loadExhaustionRules() {
    if (exhaustionRules || exhaustionRulesLoading) return;
    exhaustionRulesLoading = Promise.all(['2014', '2024'].map((r) => this.ctx.api(`/cs/api/rules/exhaustion?rules=${r}`))).then(([a, b]) => {
      exhaustionRules = { '2014': a, '2024': b };
      const sel = this.selected?.kind === 'token' ? this.selectedObject() : null;
      if (sel) this.paintCondSummary(sel);
    }).catch(() => { exhaustionRulesLoading = null; });
  }

  condHtml(t, control) {
    this.loadExhaustionRules();
    const active = new Set((t.conditions || []).filter((k) => COND[k]));
    const ex = this.exhaustionOf(t);
    const sheet = t.kind === 'player' && t.characterId;
    if (!control) {
      if (!active.size && !ex) return '';
      return `<div class="cb-cond-read">${CONDITION_LIST.filter((c) => active.has(c.key)).map((c) => `<span class="cb-cond on" style="--cc:${c.color}">${icon(c.icon)}<span>${c.label}</span></span>`).join('')}
        ${ex ? `<span class="cb-cond on" style="--cc:${COND.exhaustion.color}">${icon('cExhaustion')}<span>Exhaustion ${ex}</span></span>` : ''}</div>`;
    }
    const open = this.openSecs.conds ? 'open' : '';
    return `<details class="cb-sec" data-sec="conds" ${open}>
      <summary><span class="cb-sec-title">${icon('sparkle')} Conditions</span><span class="cb-sum" data-cond-sum>${this.condSummary(t)}</span>${icon('chevRight', 'cb-chev')}</summary>
      <div class="cb-cond-grid">${CONDITION_LIST.map((c) => `<button type="button" class="cb-cond ${active.has(c.key) ? 'on' : ''}" data-cond="${c.key}" style="--cc:${c.color}" title="${c.label}">${icon(c.icon)}<span>${c.label}</span></button>`).join('')}</div>
      <div class="cb-row cb-exh"><span style="--cc:${COND.exhaustion.color}">${icon('cExhaustion')} Exhaustion</span>
        <button type="button" class="icon-btn sm" data-exh="-1" title="One level less">${icon('minus')}</button><b data-exh-val>${ex}</b>
        <button type="button" class="icon-btn sm" data-exh="1" title="One level more">${icon('plus')}</button></div>
      <p class="cb-note" data-exh-note>${exhaustionNote(ex, this.rulesOf(t))}${sheet ? ' Saved to the character sheet.' : ''}</p>
    </details>`;
  }

  condSummary(t) {
    const keys = (t.conditions || []).filter((k) => COND[k]);
    const ex = this.exhaustionOf(t);
    if (!keys.length && !ex) return '<em>None</em>';
    return keys.map((k) => `<i style="--cc:${COND[k].color}" title="${COND[k].label}">${icon(COND[k].icon)}</i>`).join('')
      + (ex ? `<i style="--cc:${COND.exhaustion.color}" title="Exhaustion ${ex}">${icon('cExhaustion')}<sub>${ex}</sub></i>` : '');
  }

  paintCondSummary(t) {
    const sum = this.pop.querySelector('[data-cond-sum]');
    if (sum) sum.innerHTML = this.condSummary(t);
    const ex = this.exhaustionOf(t);
    const val = this.pop.querySelector('[data-exh-val]');
    if (val) val.textContent = ex;
    const note = this.pop.querySelector('[data-exh-note]');
    if (note) note.textContent = exhaustionNote(ex, this.rulesOf(t)) + (t.kind === 'player' && t.characterId ? ' Saved to the character sheet.' : '');
  }

  // A player's exhaustion lives on their character sheet; a monster's on its token.
  setExhaustion(t, level) {
    const lv = clamp(level, 0, 6);
    if (lv === this.exhaustionOf(t)) return undefined;
    const was = t.exhaustion || 0;
    t.exhaustion = lv;
    this.dirty = true;
    if (t.kind === 'player' && t.characterId) {
      this.send('tokenUpdate', { id: t.id, patch: { exhaustion: lv } });
      this.saveVitals(t.characterId, { exhaustion: lv });
      this.paintCondSummary(t);
      return undefined;
    }
    this.paintCondSummary(t);
    return this.patchToken({ ...t, exhaustion: was }, { exhaustion: lv }, `Exhaustion ${lv}`);
  }

  syncTokenExhaustion(characterId) {
    const v = this.vitalsCache?.[characterId];
    if (!v || v.error || v.exhaustion == null) return;
    for (const t of this.state?.tokens || []) {
      if (t.kind === 'player' && t.characterId === characterId && this.canControl(t) && (t.exhaustion || 0) !== v.exhaustion) {
        t.exhaustion = v.exhaustion;
        this.send('tokenUpdate', { id: t.id, patch: { exhaustion: v.exhaustion } });
        this.dirty = true;
      }
    }
    const sel = this.selected?.kind === 'token' ? this.selectedObject() : null;
    if (sel?.characterId === characterId) this.paintCondSummary(sel);
  }

  lookHtml(t) {
    const monster = t.kind === 'monster';
    const def = monster ? (t.color || '#d6304f') : '#e3bd62';
    const open = this.openSecs.look ? 'open' : '';
    return `<details class="cb-sec" data-sec="look" ${open}>
      <summary><span class="cb-sec-title">${icon('rotate')} Facing and border</span><span class="cb-sum">${Math.round(t.rot || 0)}°${t.border === false ? ', no border' : ''}</span>${icon('chevRight', 'cb-chev')}</summary>
      <div class="cb-row"><span>Facing</span><b>${Math.round(t.rot || 0)}°</b>
        <button type="button" class="btn sm" data-pop="rotL" title="Turn 45° left">${icon('rotate', 'flip')} 45°</button>
        <button type="button" class="btn sm" data-pop="rotR" title="Turn 45° right">${icon('rotate')} 45°</button>
        ${t.rot ? '<button type="button" class="btn sm ghost" data-pop="rot0">Reset</button>' : ''}</div>
      <p class="cb-note">Or drag the gold knob on the token.</p>
      <div class="cb-row cb-colorrow cb-border-row">
        <label class="check"><input type="checkbox" data-border ${t.border !== false ? 'checked' : ''} /> Border</label>
        <input type="color" data-border-color value="${esc(t.borderColor || def)}" title="Border colour" />
        ${t.borderColor ? '<button type="button" class="btn sm ghost" data-pop="borderReset">Default colour</button>' : ''}
      </div>
    </details>`;
  }

  // Every monster of the same kind shares a colour.
  recolorType(t, color) {
    const base = baseName(t.name).toLowerCase();
    const same = this.state.tokens.filter((k) => k.kind === 'monster' && baseName(k.name).toLowerCase() === base);
    const prev = same.map((k) => [k.id, k.color]);
    for (const k of same) this.send('tokenUpdate', { id: k.id, patch: { color } });
    this.record(`Colour ${baseName(t.name)}`, () => {
      for (const [id, c] of prev) if (c) this.send('tokenUpdate', { id, patch: { color: c } });
    });
  }

  buildShapePop(el) {
    const edit = this.canEditElement(el);
    const isLine = el.shape === 'line';
    const label = el.fog ? 'Hiding element' : { rect: 'Rectangle', ellipse: 'Ellipse', triangle: 'Triangle', line: 'Line' }[el.shape] || 'Shape';
    this.pop.innerHTML = `
      <div class="cb-pop-head">
        <span class="cb-pop-kind">${icon(el.fog ? 'cloud' : 'shapes')}</span><b>${label}</b>
        <button class="icon-btn sm ghost" data-pop="close" title="Close">${icon('close')}</button>
      </div>
      ${edit ? `
      ${this.isDM && !isLine ? `<label class="check cb-fogcheck"><input type="checkbox" data-fog ${el.fog ? 'checked' : ''} /> Hiding element? <small>players see a cloud labelled "Hidden"</small></label>` : ''}
      ${el.fog ? '' : `
      <div class="cb-row cb-tone"><span>${isLine ? 'Colour' : 'Fill'}</span>
        ${SHAPE_FILLS.map((c) => `<button class="cb-dot ${c === el.fill ? 'on' : ''}" data-fill="${c}" style="background:${c}"></button>`).join('')}
        <label class="cb-dot cb-dot-custom ${SHAPE_FILLS.includes(el.fill) ? '' : 'on'}" title="Custom colour"><input type="color" data-fill-custom value="${esc(el.fill || '#7b3fc4')}" /></label></div>
      ${isLine ? '' : `<label class="cb-row cb-colorrow"><span>Border</span><input type="color" data-stroke value="${el.stroke || '#e3bd62'}" /></label>`}
      <label class="cb-row cb-colorrow"><span>Opacity</span><input type="range" min="5" max="100" data-opacity value="${Math.round((el.opacity ?? 0.6) * 100)}" /><b data-opacity-text>${Math.round((el.opacity ?? 0.6) * 100)}%</b></label>`}
      <div class="cb-row"><span>Size</span>
        <button class="icon-btn sm" data-pop="smaller" title="Smaller">${icon('minus')}</button>
        <button class="icon-btn sm" data-pop="bigger" title="Bigger">${icon('plus')}</button>
        <span class="cb-note" style="margin-left:.3rem">or drag the pink corner</span></div>
      <p class="cb-note">Turn it with the gold knob (hold Shift for 15° steps), or Rotate for 45°. Now ${Math.round(el.rot || 0)}°.</p>
      <div class="cb-actions">
        <button class="btn sm" data-pop="rotate">${icon('rotate')} Rotate</button>
        <button class="btn sm" data-pop="dup">${icon('copy')} Duplicate</button>
        <button class="btn sm" data-pop="front">${icon('front')} Front</button>
        <button class="btn sm" data-pop="back" title="Send behind other images">${icon('toBack')} Back</button>
        <button class="btn sm danger" data-pop="remove">${icon('trash')} Remove</button>
      </div>` : '<p class="cb-note">Added by another player.</p>'}`;
    const cur = () => this.findElement(el.id);
    let opacityFrom = null;
    this.pop.onkeydown = null;
    this.pop.oninput = (e) => {
      if (!e.target.matches('[data-opacity]') || !cur()) return;
      if (opacityFrom == null) opacityFrom = cur().opacity;
      const v = Number(e.target.value) / 100;
      cur().opacity = v;
      this.pop.querySelector('[data-opacity-text]').textContent = `${e.target.value}%`;
      this.dirty = true;
      this.send('elementUpdate', { id: el.id, patch: { opacity: v }, live: true });
    };
    this.pop.onchange = (e) => {
      const c = cur();
      if (!c) return;
      if (e.target.matches('[data-fog]')) this.patchElement(c, { fog: e.target.checked, ...(e.target.checked ? { fill: FOG_FILL, opacity: 1 } : { fill: '#7b3fc4', opacity: 0.55 }) }, e.target.checked ? 'Make hiding element' : 'Stop hiding');
      if (e.target.matches('[data-stroke]')) this.patchElement(c, { stroke: e.target.value }, 'Border colour');
      if (e.target.matches('[data-fill-custom]')) this.patchElement(c, { fill: e.target.value }, 'Fill colour');
      if (e.target.matches('[data-opacity]')) {
        const v = Number(e.target.value) / 100;
        c.opacity = opacityFrom ?? c.opacity;
        opacityFrom = null;
        this.patchElement(c, { opacity: v }, 'Opacity');
      }
    };
    this.pop.onclick = (e) => {
      const c = cur();
      const fill = e.target.closest('[data-fill]');
      if (fill && c) return this.patchElement(c, { fill: fill.dataset.fill }, 'Fill colour');
      const b = e.target.closest('[data-pop]');
      if (!b || !c) return undefined;
      switch (b.dataset.pop) {
        case 'close': return this.closePop();
        case 'smaller': return this.patchElement(c, { w: c.w * 0.8, h: isLine ? c.h : c.h * 0.8 }, 'Resize');
        case 'bigger': return this.patchElement(c, { w: c.w * 1.25, h: isLine ? c.h : c.h * 1.25 }, 'Resize');
        case 'rotate': return this.patchElement(c, { rot: (Math.floor((c.rot || 0) / 45) * 45 + 45) % 360 }, 'Rotate');
        case 'dup': return this.duplicateSelected();
        case 'front':
        case 'back': {
          const from = this.state.elements.findIndex((x) => x.id === c.id);
          this.send('elementOrder', { id: c.id, to: b.dataset.pop });
          return this.record(b.dataset.pop === 'front' ? 'Bring to front' : 'Send to back', () => this.send('elementOrder', { id: c.id, index: from }));
        }
        case 'remove': return this.removeSelected();
        default: return undefined;
      }
    };
  }

  buildElementPop(el) {
    if (el.kind === 'shape') return this.buildShapePop(el);
    this.pop.oninput = null;
    const edit = this.canEditElement(el);
    this.pop.innerHTML = `
      <div class="cb-pop-head">
        <span class="cb-pop-kind">${icon('image')}</span><b>Image</b>
        <button class="icon-btn sm ghost" data-pop="close" title="Close">${icon('close')}</button>
      </div>
      ${edit ? `
      <div class="cb-row"><span>Size</span>
        <button class="icon-btn sm" data-pop="smaller" title="Smaller">${icon('minus')}</button>
        <button class="icon-btn sm" data-pop="bigger" title="Bigger">${icon('plus')}</button>
        <span class="cb-note" style="margin-left:.3rem">or drag the pink corner</span></div>
      <p class="cb-note">Turn it with the gold knob (hold Shift for 15° steps), or Rotate for 45°. Now ${Math.round(el.rot || 0)}°.</p>
      <div class="cb-actions">
        <button class="btn sm" data-pop="rotate">${icon('rotate')} Rotate</button>
        <button class="btn sm" data-pop="dup">${icon('copy')} Duplicate</button>
        <button class="btn sm" data-pop="front">${icon('front')} Front</button>
        <button class="btn sm" data-pop="back" title="Send behind other images">${icon('toBack')} Back</button>
        <button class="btn sm danger" data-pop="remove">${icon('trash')} Remove</button>
      </div>` : '<p class="cb-note">Added by another player.</p>'}`;
    this.pop.onchange = null;
    this.pop.onkeydown = null;
    this.pop.onclick = (e) => {
      const b = e.target.closest('[data-pop]');
      const cur = this.findElement(el.id);
      if (!b || !cur) return undefined;
      switch (b.dataset.pop) {
        case 'close': return this.closePop();
        case 'smaller': return this.patchElement(cur, { w: cur.w * 0.8, h: cur.h * 0.8 }, 'Resize image');
        case 'bigger': return this.patchElement(cur, { w: cur.w * 1.25, h: cur.h * 1.25 }, 'Resize image');
        case 'rotate': return this.patchElement(cur, { rot: ((cur.rot || 0) + 90) % 360 }, 'Rotate image');
        case 'dup': return this.duplicateSelected();
        case 'front':
        case 'back': {
          const from = this.state.elements.findIndex((x) => x.id === cur.id);
          this.send('elementOrder', { id: cur.id, to: b.dataset.pop });
          return this.record(b.dataset.pop === 'front' ? 'Bring to front' : 'Send to back', () => this.send('elementOrder', { id: cur.id, index: from }));
        }
        case 'remove': return this.removeSelected();
        default: return undefined;
      }
    };
  }

  duplicateSelected() {
    if (this.multi.length) {
      const items = this.multiObjects();
      const before = this.history.length;
      for (const { kind, obj } of items) {
        this.selected = { kind, id: obj.id };
        this.duplicateOne(obj, true);
      }
      this.selected = null;
      // Fold the individual undo steps into one.
      const steps = this.history.splice(before);
      if (steps.length) this.record(`Duplicate ${steps.length} items`, () => [...steps].reverse().forEach((st) => st.undo()));
      this.closePop();
      return;
    }
    const obj = this.selectedObject();
    if (obj) this.duplicateOne(obj, false);
  }

  duplicateOne(obj, quiet) {
    const cell = this.grid.size;
    if (this.selected.kind === 'element') {
      if (!this.canEditElement(obj)) return;
      const id = newId('e_');
      const element = { ...obj, id, x: obj.x + cell * 0.5, y: obj.y + cell * 0.5, by: undefined, dm: undefined };
      const index = this.state.elements.findIndex((x) => x.id === obj.id) + 1;
      this.send('elementAdd', { element, index });
      this.record(obj.kind === 'shape' ? (obj.fog ? 'Duplicate hiding element' : 'Duplicate shape') : 'Duplicate image', () => this.send('elementRemove', { id }));
      if (!quiet) setTimeout(() => { if (this.findElement(id)) this.select('element', id); }, 300);
      return;
    }
    if (!this.isDM || obj.kind !== 'monster') return;
    const id = newId('t_');
    const t = this.freeSpot(obj.x, obj.y, obj.size);
    const name = this.nextName(baseName(obj.name), 1)[0];
    // Number the original too if it had no number yet.
    const renamed = obj.name === baseName(obj.name) ? obj.name : null;
    if (renamed) this.send('tokenUpdate', { id: obj.id, patch: { name: `${obj.name} 1` } });
    const copy = { id, kind: 'monster', name, x: t.x, y: t.y, size: obj.size, hp: obj.maxHp, maxHp: obj.maxHp, ac: obj.ac,
      dexMod: obj.dexMod, ref: obj.ref, hidden: obj.hidden, color: obj.color, image: obj.image,
      rot: obj.rot || 0, border: obj.border !== false, borderColor: obj.borderColor || null };
    this.send('tokenAdd', { token: copy });
    // Show it straight away (the server's copy replaces it): keeps numbering right when copying several.
    this.state.tokens.push({ ...copy });
    if (renamed) obj.name = `${obj.name} 1`;
    this.dirty = true;
    this.record(`Duplicate ${baseName(obj.name)}`, () => {
      this.send('tokenRemove', { id });
      if (renamed) this.send('tokenUpdate', { id: obj.id, patch: { name: renamed } });
    });
  }

  // Nearest empty spot to (cx, cy), searching outward ring by ring, for a token of this size.
  freeSpot(cx, cy, size) {
    const cell = this.grid.size;
    const { w, h } = this.state.board;
    const step = cell * Math.max(1, size);
    const fits = (x, y) => {
      const r = (size * cell) / 2;
      if (x - r < -1 || y - r < -1 || x + r > w + 1 || y + r > h + 1) return false;
      return !this.state.tokens.some((t) => Math.hypot(t.x - x, t.y - y) < ((t.size + size) * cell) / 2 * 0.98);
    };
    for (let ring = 0; ring < 40; ring++) {
      for (let dx = -ring; dx <= ring; dx++) {
        for (let dy = -ring; dy <= ring; dy++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
          const t = { x: cx + dx * step, y: cy + dy * step, size };
          if (this.grid.show) this.snap(t);
          if (fits(t.x, t.y)) return t;
        }
      }
    }
    return { x: clamp(cx, 0, w), y: clamp(cy, 0, h), size };
  }

  // Names like "Goblin 4", continuing after the highest number already on the board.
  nextName(base, count) {
    let max = 0;
    let plain = false;
    for (const t of this.state.tokens) {
      if (t.name === base) { plain = true; continue; }
      if (t.name.startsWith(`${base} `)) {
        const n = Number(t.name.slice(base.length + 1));
        if (Number.isInteger(n)) max = Math.max(max, n);
      }
    }
    if (plain) max = Math.max(max, 1);
    if (!max && count === 1) return [base];
    return Array.from({ length: count }, (_, i) => `${base} ${max + i + 1}`);
  }

  removeSelected() {
    if (this.multi.length) {
      const items = this.multiObjects();
      const undo = [];
      for (const { kind, obj } of items) {
        if (kind === 'element') {
          if (!this.canEditElement(obj)) continue;
          const index = this.state.elements.findIndex((x) => x.id === obj.id);
          undo.push(() => this.send('elementRestore', { element: { ...obj }, index }));
          this.send('elementRemove', { id: obj.id });
        } else {
          if (!this.canControl(obj)) continue;
          const copy = { ...obj };
          undo.push(() => this.send('tokenRestore', { token: copy }));
          this.send('tokenRemove', { id: obj.id });
        }
      }
      if (undo.length) this.record(`Remove ${undo.length} items`, () => undo.reverse().forEach((f) => f()));
      this.closePop();
      return;
    }
    const obj = this.selectedObject();
    if (!obj) return;
    if (this.selected.kind === 'element') {
      if (!this.canEditElement(obj)) return;
      const index = this.state.elements.findIndex((x) => x.id === obj.id);
      const copy = { ...obj };
      this.send('elementRemove', { id: obj.id });
      this.record('Remove image', () => this.send('elementRestore', { element: copy, index }));
    } else {
      if (!this.canControl(obj)) return;
      const copy = { ...obj };
      this.send('tokenRemove', { id: obj.id });
      this.record(`Remove ${obj.name}`, () => this.send('tokenRestore', { token: copy }));
    }
    this.closePop();
  }

  // ---- Player HP (stored on the character sheet, not on the token) ----

  vitalsHtml(t) {
    const v = this.vitalsCache?.[t.characterId];
    if (!v || v.error) {
      return `<div class="cb-hp cb-vitals" data-vitals><div class="cb-note">${v?.error ? esc(v.error) : 'Loading HP…'}</div></div>`;
    }
    const max = Number(v.hp_max) || 0;
    const cur = v.hp_current ?? max;
    const pct = max ? clamp(cur / max, 0, 1) * 100 : 0;
    return `<div class="cb-hp cb-vitals" data-vitals>
      <div class="cb-row cb-vit-row">
        <label><span>${icon('heart')} HP</span>
          <input class="input cb-amt" type="number" min="0" max="9999" inputmode="numeric" value="${cur}" data-vit="hp_current" aria-label="Current HP" /></label>
        <b class="cb-vit-max">/ ${max || '?'}</b>
        <label><span>Temp</span>
          <input class="input cb-amt" type="number" min="0" max="9999" inputmode="numeric" value="${Number(v.hp_temp) || 0}" data-vit="hp_temp" aria-label="Temporary HP" /></label>
      </div>
      <div class="hpbar"><i style="width:${pct}%"></i></div>
      <div class="cb-row cb-dmgrow" title="Saved to the character sheet">
        <button class="btn sm danger" data-vitpop="dmg" title="Takes temporary HP first">Damage</button>
        <input class="input cb-amt" type="number" min="0" inputmode="numeric" placeholder="0" data-vamt aria-label="Amount" />
        <button class="btn sm" data-vitpop="heal">Heal</button>
      </div>
    </div>`;
  }

  // Re-draw the HP block if it is showing this character and nobody is typing in it.
  paintVitals(characterId) {
    const t = this.selected?.kind === 'token' ? this.selectedObject() : null;
    if (!t || t.characterId !== characterId || this.pop.classList.contains('hidden')) return;
    const box = this.pop.querySelector('[data-vitals]');
    const typing = document.activeElement;
    if (!box || (box.contains(typing) && typing.matches('input'))) return;
    const refocus = typing?.dataset?.vitpop;
    box.outerHTML = this.vitalsHtml(t);
    if (refocus) this.pop.querySelector(`[data-vitpop="${refocus}"]`)?.focus();
    this.placePop();
  }

  async loadVitals(characterId) {
    this.vitalsCache ||= {};
    try {
      this.vitalsCache[characterId] = { ...(await this.ctx.api(`/cs/character/${characterId}/vitals`)), at: Date.now() };
    } catch (err) {
      this.vitalsCache[characterId] = { error: err.status === 403 ? 'Only the owner and the DM can see this HP.' : 'Could not load HP from the sheet.', at: Date.now() };
    }
    this.paintVitals(characterId);
    this.syncTokenExhaustion(characterId);
  }

  async saveVitals(characterId, patch) {
    this.vitalsCache ||= {};
    const before = this.vitalsCache[characterId];
    this.vitalsCache[characterId] = { ...before, ...patch, at: Date.now() };
    this.paintVitals(characterId);
    try {
      const v = await this.ctx.api(`/cs/character/${characterId}/vitals`, { method: 'POST', body: patch });
      this.vitalsCache[characterId] = { ...v, at: Date.now() };
    } catch (err) {
      this.vitalsCache[characterId] = before;
      this.ctx.toast(err.message || 'Could not save to the sheet.', 'error');
    }
    this.paintVitals(characterId);
    this.syncTokenExhaustion(characterId);
  }

  vitalsAction(t, action) {
    const v = this.vitalsCache?.[t.characterId];
    if (!v || v.error) return undefined;
    const input = this.pop.querySelector('[data-vamt]');
    const amt = Math.abs(parseInt(input?.value, 10) || 0);
    if (!amt) return input?.focus();
    const max = Number(v.hp_max) || 0;
    const cur = v.hp_current ?? max;
    const temp = Number(v.hp_temp) || 0;
    if (input) input.value = '';
    if (action === 'dmg') {
      const fromTemp = Math.min(temp, amt);
      return this.saveVitals(t.characterId, { hp_temp: temp - fromTemp, hp_current: Math.max(0, cur - (amt - fromTemp)) });
    }
    return this.saveVitals(t.characterId, { hp_current: max ? Math.min(max, cur + amt) : cur + amt });
  }

  onVitals(characterId) {
    const mine = this.state?.tokens?.some((t) => t.kind === 'player' && t.characterId === characterId && this.canControl(t));
    if (mine || this.vitalsCache?.[characterId]) this.loadVitals(characterId);
  }

  clearAmt() {
    const a = this.pop.querySelector('[data-amt]');
    if (a) a.value = '';
  }

  placePop() {
    if (this.pop.classList.contains('hidden') || this.pop.classList.contains('dragged')) return; // moved by hand: stays put
    if (this.isPhone()) { this.pop.style.left = ''; this.pop.style.top = ''; return; } // bottom sheet on phones
    if (this.multi.length) {
      const pts = this.multiObjects().map(({ obj }) => this.toScreen(obj.x, obj.y));
      if (!pts.length) return;
      const maxX = Math.max(...pts.map((q) => q.x));
      const midY = pts.reduce((a, q) => a + q.y, 0) / pts.length;
      const pw = this.pop.offsetWidth || 260;
      const ph = this.pop.offsetHeight || 150;
      this.pop.style.left = `${clamp(maxX + 40, 8, this.cw - pw - 8)}px`;
      this.pop.style.top = `${clamp(midY - ph / 2, 8, this.ch - ph - 100)}px`;
      return;
    }
    const obj = this.selectedObject();
    if (!obj) return;
    let s;
    let r;
    if (this.selected.kind === 'token') {
      s = this.toScreen(obj.x, obj.y);
      r = this.tokenRadius(obj);
    } else {
      const pts = this.elementCorners(obj);
      const xs = pts.map((p) => p.x);
      s = this.toScreen(obj.x, obj.y);
      r = (Math.max(...xs) - Math.min(...xs)) / 2;
    }
    const pw = this.pop.offsetWidth || 280;
    const ph = this.pop.offsetHeight || 200;
    let left = s.x + r + 16;
    if (left + pw > this.cw - 8) left = s.x - r - 16 - pw;
    const top = clamp(s.y - ph / 2, 8, this.ch - ph - 100);
    this.pop.style.left = `${clamp(left, 8, this.cw - pw - 8)}px`;
    this.pop.style.top = `${top}px`;
  }

  closePop() {
    this.selected = null;
    this.multi = [];
    this.pop.classList.add('hidden');
    this.dirty = true;
  }

  // =========================================================================
  // Spell and attack effects (what they look like is in effects.js)
  // =========================================================================

  fxEnv(now = performance.now()) {
    const bg = this.grid.bg || '#ffffff';
    const light = !this.state?.mapUrl && [1, 3, 5].reduce((sum, i) => sum + parseInt(bg.slice(i, i + 2), 16), 0) > 420;
    return { now, light, cell: this.grid.size, feet: this.grid.feet || 5, scale: this.view.scale, ox: this.view.ox, oy: this.view.oy,
      cw: this.cw, ch: this.ch, dpr: this.dpr, token: (id) => this.findToken(id),
      tokens: () => (this.state?.tokens || []).filter((t) => !this.unseen(t)) }; // only those shown here: lightning must not give a hidden one away
  }

  fxCasters() { return (this.state?.tokens || []).filter((t) => this.canControl(t)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })); }

  get fxBox() { return this.root.querySelector('.cb-fx'); }

  // Open the panel (for a given token), or close it.
  toggleFx(tokenId = null) {
    const box = this.fxBox;
    const casters = this.fxCasters();
    if (!tokenId && !box.classList.contains('hidden')) return box.classList.add('hidden');
    if (!casters.length && !this.isDM) return this.ctx.toast('Put your token on the map first.', 'error');
    this.root.querySelector('.cb-monsters')?.classList.add('hidden');
    this.closeWallsIfOpen();
    const turn = casters.find((t) => t === this.currentTurnToken());
    const pick = [tokenId, this.selected?.kind === 'token' ? this.selected.id : null, this.fxToken, turn?.id].find((id) => casters.some((t) => t.id === id));
    this.fxToken = pick || (this.isDM ? '' : casters[0].id);
    this.fxOwn ||= { ...OWN_EFFECT };
    box.classList.remove('hidden');
    box.innerHTML = `
      <div class="cb-mon-head" title="Drag to move; double-click to put back"><h3>${icon('flame')} Effects</h3><button class="icon-btn sm ghost" data-fx="close" title="Close">${icon('close')}</button></div>
      <label class="field${!this.isDM && casters.length < 2 ? ' hidden' : ''}"><span>From</span><select class="input" data-fx-token>
        ${this.isDM ? '<option value="">No token</option>' : ''}
        ${casters.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></label>
      ${this.isDM ? '<label class="check"><input type="checkbox" data-fx-see checked /> Players see it</label>' : ''}
      <div data-fx-placed></div>
      <div class="search-wrap hidden" data-fx-search>${icon('search')}<input class="input" data-fx-q placeholder="Filter spells and attacks…" /></div>
      <div class="cb-fx-list" data-fx-list></div>
      <details class="cb-custom" data-fx-own><summary>${icon('plus')} <span data-fx-own-title></span></summary><div data-fx-form></div></details>
      <details class="cb-custom"><summary>${icon('palette')} Colours and sound</summary><div data-fx-style></div></details>`;
    box.querySelector('[data-fx-token]').value = this.fxToken;
    this.paintFxPlaced();
    this.paintFxForm();
    this.paintFxStyle();
    return this.loadFx();
  }

  // The spells and attacks of the chosen token.
  async loadFx() {
    const box = this.fxBox;
    const t = this.findToken(this.fxToken);
    const see = box.querySelector('[data-fx-see]');
    // A creature players cannot see would be given away by its effects.
    if (see) see.checked = !(t && (t.hidden || (this.state.elements || []).some((f) => f.fog && Math.abs(t.x - f.x) < f.w / 2 && Math.abs(t.y - f.y) < f.h / 2)));
    const out = box.querySelector('[data-fx-list]');
    const url = t?.kind === 'player' && t.characterId ? `/cs/character/${t.characterId}/effects`
      : t?.kind === 'monster' && t.ref?.cat === 'monsters' ? `/cs/api/effects/monster/${t.ref.id}` : null;
    let list = [];
    if (url) {
      out.innerHTML = '<div class="spinner"></div>';
      try { list = (await this.ctx.api(url)).effects; } catch (err) { this.ctx.toast(err.message, 'error'); }
      if (this.fxToken !== t.id) return; // another token was chosen meanwhile
    }
    this.fxList = list;
    box.querySelector('[data-fx-own]').open = !list.length;
    box.querySelector('[data-fx-search]').classList.toggle('hidden', list.length < 9);
    this.paintFxList();
  }

  // An effect from the list, with this device's own settings for it when it was adjusted.
  fxSpec(i) {
    const e = this.fxList[i];
    return { ...e, ...(this.fxSaved()[e.name.toLowerCase()] || {}) };
  }

  fxSaved() {
    try { return JSON.parse(localStorage.getItem('oracle.effects') || '{}') || {}; } catch { return {}; }
  }

  saveFx(name, spec) {
    const all = this.fxSaved();
    if (spec) all[name.toLowerCase()] = { shape: spec.shape, look: spec.look, school: spec.school, color: spec.color || '', size: spec.size, width: spec.width, lasting: spec.lasting, self: spec.self, looks: [] };
    else delete all[name.toLowerCase()];
    try { localStorage.setItem('oracle.effects', JSON.stringify(all)); } catch { /* storage blocked */ }
  }

  fxText(e) {
    return [FX[e.shape].label, LOOKS[e.look].label, e.size ? `${e.size} ft` : '', e.lasting ? 'stays' : ''].filter(Boolean).join(', ');
  }

  paintFxList() {
    const box = this.fxBox;
    const q = box.querySelector('[data-fx-q]').value.trim().toLowerCase();
    let group = '';
    const rows = (this.fxList || []).map((raw, i) => {
      const e = this.fxSpec(i);
      if (q && !`${e.name} ${this.fxText(e)}`.toLowerCase().includes(q)) return '';
      const head = raw.group !== group ? `<h4>${esc(raw.group)}</h4>` : '';
      group = raw.group;
      const dots = e.looks?.length > 1 ? `<div class="cb-fx-dots">${e.looks.map((l) => `<button type="button" data-fx-go="${i}" data-look="${l}" style="--fc:${lookColor(l)}">${LOOKS[l].label}</button>`).join('')}</div>` : '';
      return `${head}<div class="cb-fx-row" style="--fc:${lookColor(e.look, e.school, e.color)}">
        <button type="button" class="cb-fx-go" data-fx-go="${i}"><i>${icon(FX[e.shape].icon)}</i><span><b>${esc(e.name)}</b><small>${this.fxText(e)}</small></span></button>
        <button type="button" class="icon-btn sm ghost" data-fx-edit="${i}" title="Adjust ${esc(e.name)}" aria-label="Adjust ${esc(e.name)}">${icon('pen')}</button>${dots}</div>`;
    }).join('');
    box.querySelector('[data-fx-list]').innerHTML = rows || (q ? '<p class="cb-note">Nothing matches.</p>' : '');
  }

  // Effects that stay on the map, with a way to take them off.
  paintFxPlaced() {
    const out = this.fxBox?.querySelector('[data-fx-placed]');
    if (!out) return;
    const mine = (this.state?.effects || []).filter((e) => this.isDM || e.by === this.ctx.playerId());
    out.innerHTML = mine.length ? `<div class="cb-fx-placed"><h4>On the map${mine.length > 1 ? '<button type="button" class="btn sm" data-fx="clear">Remove all</button>' : ''}</h4>
      ${mine.map((e) => {
        const name = esc(e.name || FX[e.shape].label);
        return `<div class="cb-fx-row" style="--fc:${lookColor(e.look, e.school, e.color)}"><span class="cb-fx-go"><i>${icon(FX[e.shape].icon)}</i><span><b>${name}</b></span></span>
        <button type="button" class="icon-btn sm ghost" data-fx-rm="${e.id}" title="Remove" aria-label="Remove ${name}">${icon('close')}</button></div>`;
      }).join('')}</div>` : '';
  }

  // Any shape with any look; also used to adjust one from the list.
  paintFxForm() {
    const f = this.fxOwn;
    const box = this.fxBox;
    const kind = FX[f.shape];
    const num = (key, label, min, max) => `<label class="cb-fx-num"><span>${label}</span><input class="input cb-amt" type="number" min="${min}" max="${max}" inputmode="numeric" value="${f[key] || kind[key]}" data-fx-num="${key}" /> ft</label>`;
    box.querySelector('[data-fx-own-title]').textContent = f.name ? `Adjust ${f.name}` : 'Make your own';
    box.querySelector('[data-fx-form]').innerHTML = `
      <div class="cb-fx-shapes" role="radiogroup" aria-label="Shape">${Object.entries(FX).map(([k, s]) => `<button type="button" role="radio" aria-checked="${k === f.shape}" data-fx-shape="${k}">${icon(s.icon)}<span>${s.label}</span></button>`).join('')}</div>
      <div class="cb-fx-dots" role="radiogroup" aria-label="Look">${Object.entries(LOOKS).map(([k, l]) => `<button type="button" role="radio" aria-checked="${k === f.look}" data-fx-look="${k}" style="--fc:${lookColor(k, f.school)}">${l.label}</button>`).join('')}</div>
      ${kind.size ? `<div class="cb-row">${num('size', 'Size', 5, 600)}${kind.width ? num('width', 'Width', 1, 200) : ''}</div>` : ''}
      <div class="cb-fx-style"><input type="color" value="${lookColor(f.look, f.school, f.color)}" data-fx-own-color aria-label="Colour of this effect" /><span>${f.color ? 'Its own colour' : 'Colour'}</span>
        ${f.color ? `<button type="button" class="icon-btn sm ghost" data-fx="usual" title="Back to the usual colour" aria-label="Back to the usual colour">${icon('undo')}</button>` : ''}</div>
      <label class="check"><input type="checkbox" data-fx-lasting ${f.lasting ? 'checked' : ''} /> Stays until removed</label>
      <div class="cb-actions"><button type="button" class="btn sm primary" data-fx="own">${icon('target')} Aim</button>
        ${f.name ? '<button type="button" class="btn sm" data-fx="keep">Save changes</button><button type="button" class="btn sm" data-fx="reset">Reset</button>' : ''}</div>`;
  }

  wireFx() {
    const box = this.fxBox;
    box.addEventListener('input', (e) => {
      if (e.target.matches('[data-fx-q]')) this.paintFxList();
      if (e.target.matches('[data-fx-volume]')) {
        this.sounds.setVolume(Number(e.target.value) / 100);
        box.querySelector('[data-fx-volume-text]').textContent = `${e.target.value}%`;
      }
      if (e.target.matches('[data-fx-num]')) this.fxOwn[e.target.dataset.fxNum] = clamp(Number(e.target.value) || 0, 0, 600);
    });
    box.addEventListener('change', (e) => {
      if (e.target.matches('[data-fx-token]')) {
        this.fxToken = e.target.value;
        box.querySelector('[data-fx-q]').value = '';
        this.loadFx();
      }
      if (e.target.matches('[data-fx-lasting]')) this.fxOwn.lasting = e.target.checked;
      if (e.target.matches('[data-fx-own-color]')) { this.fxOwn.color = e.target.value; this.paintFxForm(); }
      if (e.target.matches('[data-fx-color]')) this.send('effectColor', { key: e.target.dataset.fxColor, color: e.target.value });
      if (e.target.matches('[data-fx-volume]')) this.sounds.play('magic');
    });
    box.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return undefined;
      const d = b.dataset;
      const f = this.fxOwn;
      if (d.fxGo) return this.startAim({ ...this.fxSpec(Number(d.fxGo)), ...(d.look ? { look: d.look } : {}) });
      if (d.fxEdit) {
        this.fxOwn = this.fxSpec(Number(d.fxEdit));
        this.paintFxForm();
        const own = box.querySelector('[data-fx-own]');
        own.open = true;
        own.scrollIntoView({ block: 'nearest' });
        return undefined;
      }
      if (d.fxRm) return this.send('effectRemove', { id: d.fxRm });
      if (d.fxShape) {
        Object.assign(f, { shape: d.fxShape, self: false, size: FX[d.fxShape].size, width: FX[d.fxShape].width || 0 });
        return this.paintFxForm();
      }
      if (d.fxLook) { Object.assign(f, { look: d.fxLook, color: '' }); return this.paintFxForm(); }
      if (d.fxHear) {
        if (!this.ctx.soundOn() || !this.sounds.volume) return this.ctx.toast('Sound is off. Turn it on with the speaker button at the top, or raise the volume.');
        return this.sounds.play(d.fxHear, { big: 0.4 });
      }
      if (d.fxUncolor) return this.send('effectColor', { key: d.fxUncolor });
      if (d.fx === 'uncolor') return this.send('effectColor', { all: true });
      if (d.fx === 'usual') { f.color = ''; return this.paintFxForm(); }
      if (d.fx === 'close') return box.classList.add('hidden');
      if (d.fx === 'clear') return this.send('effectRemove', { all: true });
      if (d.fx === 'own') return this.startAim({ ...f });
      if (d.fx === 'keep' || d.fx === 'reset') {
        this.saveFx(f.name, d.fx === 'keep' ? f : null);
        this.fxOwn = { ...OWN_EFFECT };
        this.paintFxForm();
        box.querySelector('[data-fx-own]').open = false;
        return this.paintFxList();
      }
      return undefined;
    });
  }

  // ---- colours and sound ----

  // Every look and school, with its colour and a button to hear it. The DM changes the colours, for everyone.
  paintFxStyle() {
    const box = this.fxBox?.querySelector('[data-fx-style]');
    if (!box) return;
    const chosen = this.state?.effectColors || {};
    const row = (key, label, look, school) => {
      const color = lookColor(look, school);
      const dot = this.isDM ? `<input type="color" value="${color}" data-fx-color="${key}" aria-label="Colour of ${label}" />` : `<i class="cb-fx-dot" style="--fc:${color}"></i>`;
      return `<div class="cb-fx-style">${dot}<span>${label}</span>
        ${this.isDM && chosen[key] ? `<button type="button" class="icon-btn sm ghost" data-fx-uncolor="${key}" title="Back to the usual colour" aria-label="${label}: back to the usual colour">${icon('undo')}</button>` : ''}
        <button type="button" class="icon-btn sm ghost" data-fx-hear="${key}" title="Hear it" aria-label="Hear ${label}">${icon('speaker')}</button></div>`;
    };
    box.innerHTML = `
      <label class="cb-row cb-colorrow"><span>Volume</span><input type="range" min="0" max="100" step="5" value="${Math.round(this.sounds.volume * 100)}" data-fx-volume aria-label="Effect volume" /><b data-fx-volume-text>${Math.round(this.sounds.volume * 100)}%</b></label>
      ${this.ctx.soundOn() ? '' : '<p class="cb-note">Sound is off. The speaker button at the top turns it on.</p>'}
      <h4>Damage and healing</h4>${Object.entries(LOOKS).filter(([k]) => k !== 'magic').map(([k, l]) => row(k, l.label, k, '')).join('')}
      <h4>Schools of magic</h4>${Object.keys(SCHOOLS).map((s) => row(s, s, 'magic', s)).join('')}${row('magic', 'No school', 'magic', '')}
      ${this.isDM && Object.keys(chosen).length ? '<div class="cb-actions"><button type="button" class="btn sm" data-fx="uncolor">Reset all colours</button></div>' : ''}`;
  }

  // New colours from the DM: everything that shows one follows.
  setFxColors(colors) {
    this.state.effectColors = colors || {};
    setColors(this.state.effectColors);
    this.dirty = true;
    this.paintFxPlaced();
    this.paintFxStyle();
    if (!this.fxBox.querySelector('[data-fx-list]')) return;
    this.paintFxList();
    this.paintFxForm();
  }

  // ---- aiming ----

  startAim(spec) {
    const token = this.findToken(this.fxToken);
    if (!token && !this.isDM) return this.ctx.toast('Put your token on the map first.', 'error');
    this.closePop();
    this.hideFloaters();
    this.aim = { spec, token: token || null, a: null, p: null };
    // Around or on the caster: nothing to aim.
    if (token && (spec.shape === 'aura' || spec.self)) {
      this.aim.p = { x: token.x, y: token.y };
      return this.finishAim(false);
    }
    // Out of the way while aiming; on a phone it stays closed so the effect can be seen.
    this.fxBox.classList.add(this.isPhone() ? 'hidden' : 'aiming');
    const drag = spec.shape === 'wall' || (!token && ['cone', 'line', 'bolt', 'melee'].includes(spec.shape));
    const bar = this.root.querySelector('.cb-aimbar');
    bar.querySelector('[data-aim-text]').textContent = `${spec.name || FX[spec.shape].label}: ${drag ? 'drag on the map' : ['bolt', 'melee', 'target'].includes(spec.shape) ? 'choose a target' : 'choose where'}`;
    bar.classList.remove('hidden');
    this.canvas.dataset.tool = 'pen'; // crosshair
    this.dirty = true;
    return undefined;
  }

  stopAim() {
    this.aim = null;
    this.root.querySelector('.cb-aimbar').classList.add('hidden');
    this.fxBox.classList.remove('aiming');
    this.canvas.dataset.tool = this.tool;
    this.dirty = true;
  }

  // The effect as it would be played right now.
  aimed() {
    const { spec, token: start0, a, p } = this.aim;
    const token = start0 && this.findToken(start0.id); // it may have moved, or left the map
    if (!p) return null;
    const { cell, feet } = this.fxEnv();
    const point = this.toScreen(p.x, p.y);
    const hit = ['bolt', 'melee', 'target'].includes(spec.shape) ? this.hitToken(point.x, point.y) : null;
    const target = hit && (hit !== token || spec.shape === 'target') ? hit : null;
    const to = target || p;
    let from = token || a || p;
    let end = [to.x, to.y];
    if (spec.shape === 'wall') {
      const len = ((spec.size || 60) / feet) * cell;
      const start = a || p;
      const d = Math.hypot(p.x - start.x, p.y - start.y);
      if (d < cell * 0.4) {
        // Not dragged yet: its full length, across the line from the caster.
        const ang = token ? Math.atan2(p.y - token.y, p.x - token.x) + Math.PI / 2 : 0;
        from = { x: p.x - (Math.cos(ang) * len) / 2, y: p.y - (Math.sin(ang) * len) / 2 };
        end = [p.x + (Math.cos(ang) * len) / 2, p.y + (Math.sin(ang) * len) / 2];
      } else {
        const k = Math.min(1, len / d);
        from = start;
        end = [start.x + (p.x - start.x) * k, start.y + (p.y - start.y) * k];
      }
    } else if (Math.hypot(to.x - from.x, to.y - from.y) < cell * 0.2 && ['cone', 'line', 'bolt', 'melee'].includes(spec.shape)) {
      if (token) end = [to.x + cell, to.y]; // straight on the caster: point to the right
      else if (spec.shape === 'cone' || spec.shape === 'line') end = [to.x, to.y - cell];
      else from = { x: to.x - cell * 4, y: to.y };
    }
    return { name: spec.name, shape: spec.shape, look: spec.look, school: spec.school, color: spec.color || '', size: spec.size, width: spec.width, lasting: spec.lasting,
      token: token?.id || null, target: target?.id || null, from: [from.x, from.y], to: end };
  }

  finishAim(cancelled) {
    if (cancelled || !this.aim) return; // a second finger zooms; aiming goes on
    const e = this.aimed();
    this.stopAim();
    if (!e) return;
    const id = newId('x_');
    this.send('effect', { effect: { ...e, id, secret: this.isDM && !this.fxBox.querySelector('[data-fx-see]')?.checked } });
    if (e.lasting) this.record(e.name || 'Effect', () => this.send('effectRemove', { id }));
  }

  // The outline of the area while aiming, with the distance from the caster.
  drawAim(g, env) {
    const { spec, token, p } = this.aim;
    const e = this.aimed();
    const geo = e && geometry(e, env);
    if (!geo) return;
    const color = lookColor(spec.look, spec.school, spec.color);
    const path = token && !['cone', 'line'].includes(spec.shape); // a line from the caster to the place
    g.save();
    g.translate(env.ox, env.oy);
    g.scale(env.scale, env.scale);
    tracePath(g, geo);
    g.fillStyle = shade(color, 0, 0.25);
    g.fill();
    for (const [style, width] of [['rgba(10,4,16,.8)', 4.5], [color, 2.2]]) {
      g.strokeStyle = style;
      g.lineWidth = width / env.scale;
      g.setLineDash([10 / env.scale, 6 / env.scale]);
      tracePath(g, geo);
      g.stroke();
      if (path) { g.beginPath(); g.moveTo(token.x, token.y); g.lineTo(p.x, p.y); g.stroke(); }
    }
    g.restore();
    if (!path) return;
    const feet = Math.round((Math.hypot(p.x - token.x, p.y - token.y) / env.cell) * env.feet);
    const far = spec.range && feet > spec.range + env.feet;
    const label = far ? `${feet} ft, range is ${spec.range} ft` : `${feet} ft`;
    const s = this.toScreen(p.x, p.y);
    g.save();
    g.font = `700 14px ${headFont()}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const bw = g.measureText(label).width + 18;
    const x = clamp(s.x, bw / 2 + 6, this.cw - bw / 2 - 6);
    const y = clamp(s.y - 46, 18, this.ch - 18);
    g.fillStyle = 'rgba(15,6,24,.92)';
    g.strokeStyle = far ? '#ff6f8a' : color;
    g.lineWidth = 1.5;
    g.beginPath();
    g.roundRect(x - bw / 2, y - 13, bw, 26, 8);
    g.fill();
    g.stroke();
    g.fillStyle = far ? '#ffb3c1' : '#fff4d6';
    g.fillText(label, x, y);
    g.restore();
  }

  // =========================================================================
  // Monsters (DM)
  // =========================================================================

  async toggleMonsters() {
    const box = this.root.querySelector('.cb-monsters');
    if (!box) return;
    if (!box.classList.contains('hidden')) return box.classList.add('hidden');
    this.fxBox.classList.add('hidden');
    this.closeWallsIfOpen();
    box.classList.remove('hidden');
    box.innerHTML = `
      <div class="cb-mon-head" title="Drag to move; double-click to put back"><h3>${icon('skull')} Monsters</h3><button class="icon-btn sm ghost" data-m="close">${icon('close')}</button></div>
      <label class="field"><span>Encounter</span><select class="input" data-enc><option value="">Loading…</option></select></label>
      <div data-creatures></div>
      <label class="check" style="margin:.4rem 0 .8rem"><input type="checkbox" data-hidden /> Add hidden from players</label>
      <label class="field"><span>Add from bestiary</span>
        <div class="search-wrap">${icon('search')}<input class="input" data-q placeholder="Search monsters…" /></div></label>
      <div class="card-list" data-results></div>
      <details class="cb-custom">
        <summary>${icon('plus')} Custom monster</summary>
        <label class="field"><span>Name</span><input class="input" data-c-name maxlength="60" placeholder="Shadow Wraith" /></label>
        <div class="cb-grid3">
          <label class="field"><span>HP</span><input class="input" data-c-hp type="number" min="0" inputmode="numeric" placeholder="22" /></label>
          <label class="field"><span>AC</span><input class="input" data-c-ac maxlength="12" placeholder="13" /></label>
          <label class="field"><span>Count</span><input class="input" data-c-count type="number" min="1" max="30" value="1" inputmode="numeric" /></label>
        </div>
        <div class="cb-grid3">
          <label class="field"><span>Size</span><select class="input" data-c-size>
            <option value="0.5">Tiny</option><option value="1" selected>Small / Medium</option><option value="2">Large</option><option value="3">Huge</option><option value="4">Gargantuan</option>
          </select></label>
          <label class="field"><span>Dex mod</span><input class="input" data-c-dex type="number" min="-5" max="15" value="0" inputmode="numeric" /></label>
        </div>
        <button class="btn sm primary" data-m="custom" style="width:100%">${icon('plus')} Add to map</button>
      </details>
      <div class="cb-actions" style="margin-top:1rem">
        <button class="btn sm" data-m="rollAll">${icon('d20')} Roll initiative for monsters</button>
      </div>`;
    box.onclick = (e) => this.onMonsters(e);
    let encounters = [];
    try { encounters = (await this.ctx.api('/api/entries?kind=encounter')).entries; } catch { /* ignore */ }
    this.encounters = encounters;
    const sel = box.querySelector('[data-enc]');
    sel.innerHTML = encounters.length
      ? `<option value="">Choose an encounter…</option>${encounters.map((en) => `<option value="${en.id}">${esc(en.title)}</option>`).join('')}`
      : '<option value="">No encounters in Prep yet</option>';
    sel.onchange = () => this.drawCreatures();
    let timer;
    box.querySelector('[data-q]').addEventListener('input', (e) => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const q = e.target.value.trim();
        const out = box.querySelector('[data-results]');
        if (!q) { out.innerHTML = ''; return; }
        try {
          const { results } = await this.ctx.api(`/cs/api/compendium/search?cat=monsters&limit=8&q=${encodeURIComponent(q)}`);
          out.innerHTML = results.map((r) => `<button class="card" data-mid="${r.id}" data-mname="${esc(r.name)}" style="padding:.4rem .7rem">
            <div class="card-top"><h3>${esc(r.name)}</h3><span class="pill dim">${esc(r.subtitle)}</span></div></button>`).join('');
        } catch { out.innerHTML = ''; }
      }, 220);
    });
  }

  drawCreatures(again = false) {
    const box = this.root.querySelector('.cb-monsters');
    const en = this.encounters?.find((x) => x.id === box.querySelector('[data-enc]').value);
    if (!again && en) this.defaultLooks(en.fields?.creatures || []).then((d) => { this.creatureLooks = d; this.drawCreatures(true); });
    const list = box.querySelector('[data-creatures]');
    const creatures = en?.fields?.creatures || [];
    list.innerHTML = en ? (creatures.length ? `
      <ul class="cb-creatures">${creatures.map((c, i) => `
        <li><span class="cb-cre-name">${this.creaturePreview(c, this.creatureLooks || {})}${esc(c.name)} <small>×${c.count}</small></span>
          <button class="btn sm" data-add="${i}">${icon('plus')} Add</button></li>`).join('')}</ul>
      <button class="btn sm primary" data-m="addAll" style="width:100%">${icon('swords')} Add all to map</button>`
      : '<p class="cb-note">This encounter has no creatures.</p>') : '';
  }

  // Default token looks of the compendium monsters among these creatures.
  async defaultLooks(specs) {
    const ids = specs.filter((s) => s.ref?.cat === 'monsters' || (s.ref && !s.ref.cat)).map((s) => s.ref.id);
    return ids.length && this.ctx.monsterLooks ? this.ctx.monsterLooks(ids).catch(() => ({})) : {};
  }

  // The token look designed for this creature (its encounter settings over the monster's default).
  creaturePreview(c, defaults = {}) {
    const t = mergeLook(defaults[c.ref?.id], c.token) || {};
    const color = t.color || '#7c8aa0';
    const ring = t.border === false ? 'transparent' : (t.borderColor || color);
    return `<span class="tok-pv sm ${t.image ? 'img' : ''}" style="--tc:${color};--tb:${ring}">${t.image ? `<img src="${esc(t.image)}" alt="" loading="lazy" />` : `<b>${esc(initials(baseName(c.name)))}</b>`}</span>`;
  }

  async monsterInfo(ref) {
    if (!ref?.id) return null;
    if (!this.monsterCache.has(ref.id)) {
      this.monsterCache.set(ref.id, this.ctx.api(`/cs/api/compendium/monsters/${ref.id}`).catch(() => { this.monsterCache.delete(ref.id); return null; }));
    }
    return this.monsterCache.get(ref.id);
  }

  async addMonsters(specs) {
    const hidden = this.root.querySelector('.cb-monsters [data-hidden]')?.checked || false;
    const center = this.viewCenterWorld();
    const ids = [];
    const defaults = await this.defaultLooks(specs);
    for (const spec of specs) {
      const info = await this.monsterInfo(spec.ref);
      const dex = spec.dexMod != null ? spec.dexMod
        : info?.stats?.DEX != null ? Math.floor((Number(info.stats.DEX) - 10) / 2) : 0;
      const hp = parseInt(spec.hp || info?.hp, 10) || 0;
      const look = mergeLook(defaults[spec.ref?.id], spec.token) || {};
      const size = Number(look.size || spec.size) || SIZE_SQUARES[String(info?.size || '').trim().split(/[\s,]+/)[0].toLowerCase()] || 1;
      const names = this.nextName(spec.name, spec.count);
      for (const name of names) {
        const t = this.freeSpot(center.x, center.y, size);
        const id = newId('t_');
        ids.push(id);
        this.send('tokenAdd', {
          token: { id, kind: 'monster', name, x: t.x, y: t.y, size, hp, maxHp: hp, ac: spec.ac || info?.ac || '', dexMod: dex, ref: spec.ref || null, hidden,
            image: look.image || null, color: look.color || undefined, border: look.border !== false, borderColor: look.borderColor || null }
        });
        // Keep numbering right for the next spec before the server echoes back.
        this.state.tokens.push({ id, name, kind: 'monster', x: t.x, y: t.y, size, pending: true });
      }
    }
    this.state.tokens = this.state.tokens.filter((t) => !t.pending || !ids.includes(t.id) || false);
    if (ids.length) this.record(ids.length === 1 ? 'Add monster' : `Add ${ids.length} monsters`, () => ids.forEach((id) => this.send('tokenRemove', { id })));
  }

  async onMonsters(e) {
    const box = this.root.querySelector('.cb-monsters');
    const b = e.target.closest('button');
    if (!b) return;
    const en = this.encounters?.find((x) => x.id === box.querySelector('[data-enc]')?.value);
    if (b.dataset.m === 'close') return box.classList.add('hidden');
    if (b.dataset.add != null && en) {
      const c = en.fields.creatures[Number(b.dataset.add)];
      return this.addMonsters([{ ...c }]);
    }
    if (b.dataset.m === 'addAll' && en) return this.addMonsters(en.fields.creatures.map((c) => ({ ...c })));
    if (b.dataset.mid) {
      const ref = { cat: 'monsters', id: Number(b.dataset.mid) };
      const info = await this.monsterInfo(ref);
      return this.addMonsters([{ name: b.dataset.mname, count: 1, ref, hp: info?.hp, ac: info?.ac }]);
    }
    if (b.dataset.m === 'custom') {
      const v = (sel) => box.querySelector(sel).value.trim();
      const name = v('[data-c-name]');
      if (!name) return this.ctx.toast('Give the monster a name.', 'error');
      const count = clamp(parseInt(v('[data-c-count]'), 10) || 1, 1, 30);
      await this.addMonsters([{ name, count, hp: v('[data-c-hp]'), ac: v('[data-c-ac]'), size: v('[data-c-size]'),
        dexMod: parseInt(v('[data-c-dex]'), 10) || 0, ref: null }]);
      box.querySelector('[data-c-name]').value = '';
      return undefined;
    }
    if (b.dataset.m === 'rollAll') {
      const monsters = this.state.tokens.filter((t) => t.kind === 'monster');
      if (!monsters.length) return this.ctx.toast('No monsters on the board.', 'error');
      for (const t of monsters.slice(0, 40)) {
        const m = t.dexMod || 0;
        this.ctx.sendRoll(`h(1d20${m > 0 ? `+${m}` : m < 0 ? m : ''})`, `${t.name} initiative`);
      }
    }
    return undefined;
  }

  // =========================================================================
  // Initiative tracker
  // =========================================================================

  renderInit() {
    const init = this.state?.initiative;
    if (!init) return;
    // Don't redraw under the DM while they are renaming an entry; finishing the edit redraws.
    if (document.activeElement?.classList.contains('cb-init-name') && this.initBox.contains(document.activeElement)) return;
    const dm = this.isDM;
    const show = this.state.active && (init.order.length || init.collecting || dm);
    this.initBox.classList.toggle('hidden', !show);
    this.initBox.querySelector('.cb-collecting').classList.toggle('hidden', !init.collecting);
    const round = this.initBox.querySelector('.cb-round');
    round.classList.toggle('hidden', !init.round);
    round.textContent = `Round ${init.round || 1}`;
    const list = this.initBox.querySelector('.cb-init-list');
    list.innerHTML = init.order.length ? init.order.map((e) => `
      <li data-id="${e.id}" class="${e.id === init.turn ? 'turn' : ''} ${e.hidden ? 'hid' : ''} ${e.kind || ''}">
        ${dm ? `<span class="grip" data-grip>${icon('grip')}</span>` : ''}
        <b class="tot">${e.total ?? '–'}</b>
        <span class="nm" ${dm ? `data-edit-name="${e.id}" title="Click to rename"` : ''}>${esc(e.name)}</span>
        ${e.hidden ? `<span class="hid-ic" title="Hidden from players">${icon('eyeOff')}</span>` : ''}
        ${dm ? `<button class="icon-btn sm ghost" data-init-rm="${e.id}" title="Remove">${icon('close')}</button>` : ''}
      </li>`).join('') : `<li class="empty-row">${init.collecting ? 'Waiting for rolls…' : dm ? 'Turn on Roll Initiative, then roll.' : 'No initiative yet.'}</li>`;
    this.dirty = true;
  }

  // Inline rename of an initiative entry (DM).
  editInitName(span) {
    const id = span.dataset.editName;
    const entry = this.state.initiative.order.find((x) => x.id === id);
    if (!entry) return;
    const input = document.createElement('input');
    input.className = 'input cb-init-name';
    input.value = entry.name;
    input.maxLength = 60;
    span.replaceChildren(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      const name = input.value.trim();
      if (save && name && name !== entry.name) {
        const before = entry.name;
        entry.name = name;
        this.send('init', { op: 'edit', id, name });
        this.record('Rename in initiative', () => this.send('init', { op: 'edit', id, name: before }));
      }
      // Remove the edit box first so the redraw below is not held back by it.
      span.textContent = entry.name;
      this.renderInit();
    };
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); finish(true); }
      if (ev.key === 'Escape') { ev.preventDefault(); finish(false); }
    });
    input.addEventListener('blur', () => finish(true));
  }

  // Pointer-based drag and drop (works with touch as well as mouse).
  onInitDrag(e) {
    const grip = e.target.closest('[data-grip]');
    if (!grip || !this.isDM) return;
    e.preventDefault();
    const li = grip.closest('li');
    const list = li.parentElement;
    li.classList.add('dragging');
    // Listen on window: re-inserting the row in the list would drop pointer capture.
    const move = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      ev.preventDefault();
      const items = [...list.children].filter((x) => x !== li);
      const after = items.find((x) => {
        const r = x.getBoundingClientRect();
        return ev.clientY < r.top + r.height / 2;
      });
      if (after) { if (li.nextSibling !== after) list.insertBefore(li, after); }
      else if (list.lastElementChild !== li) list.appendChild(li);
    };
    const up = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      li.classList.remove('dragging');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      const ids = [...list.children].map((x) => x.dataset.id).filter(Boolean);
      this.send('init', { op: 'order', ids });
    };
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }
}

// The Walls section, its drawing tools and the darkness live in walls.js.
Object.defineProperties(CombatBoard.prototype, Object.getOwnPropertyDescriptors(wallTools));
Object.defineProperties(CombatBoard.prototype, Object.getOwnPropertyDescriptors(mapNotes));
