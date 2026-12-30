// Combat mode: shared board (map / grid / whiteboard), drawings, image elements, tokens and initiative.
//
// One combat state per campaign, persisted in the store. Everything a player must not see
// (hidden tokens, monster HP/AC, hidden initiative rolls) is filtered per recipient here.
//
// Undo is done by each client replaying the inverse of its own actions, so every action has a
// counterpart that can restore the previous state (e.g. tokenRestore, elementRestore, strokesAdd).
import { newId } from './store.js';
import { boxPoints, doorsIn, eye, fillRuns, firstHit, inside, mark, maskSize, pack, polygon, resample, unpack } from './sight.js';
import { canStep, settle, walk } from './walk.js';

const MAX_STROKES = 3000;
const MAX_POINTS = 2500;
const MAX_TOKENS = 200;
const MAX_ELEMENTS = 150;
const GRID = 100; // world units per grid cell by default

// Distinct colours handed out to monster types in order of first appearance.
const MONSTER_COLORS = [
  '#d6304f', '#2fae6b', '#3a7fe0', '#e0952a', '#9b4de0', '#23b5b5',
  '#e04fa0', '#8fc23a', '#e0612a', '#5a4fe0', '#c9a227', '#7c8aa0',
  '#b83a8a', '#4fb8e0', '#a8743a', '#5fcf9a'
];

const DEFAULT_STYLE = { color: '#808080', opacity: 0.5, bg: '#ffffff' }; // grey grid on white

const num = (v, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const text = (v, max = 80) => String(v ?? '').slice(0, max).trim();
const COLOR_RE = /^#[0-9a-f]{6}$/i;
const STROKE_COLOR_RE = /^#[0-9a-f]{3,8}$/i;
const URL_RE = /^\/uploads\/[a-z0-9_.-]+$/i;
// A battle map may be a video (looped); mapUrl then holds a still picture from it.
const MAP_VIDEO_RE = /^\/uploads\/mapv_[a-f0-9]+\.(mp4|webm)$/;
const ID_RE = /^[a-z]_[a-z0-9]{6,32}$/i;
const SHAPES = new Set(['rect', 'ellipse', 'triangle', 'line']);
const MAX_SAVED = 60;
// Spell and attack effects: a shape plus a look (sorted in sheets/effects.py, drawn in public/js/effects.js).
const FX_SHAPES = new Set(['cone', 'line', 'burst', 'square', 'aura', 'wall', 'bolt', 'melee', 'target']);
const FX_LOOKS = new Set(['acid', 'bludgeoning', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'piercing', 'poison',
  'psychic', 'radiant', 'slashing', 'thunder', 'healing', 'magic']);
const FX_SCHOOLS = new Set(['Abjuration', 'Conjuration', 'Divination', 'Enchantment', 'Evocation', 'Illusion', 'Necromancy', 'Transmutation']);
const FX_COLOR_KEYS = new Set([...FX_LOOKS, ...FX_SCHOOLS]); // what the DM can give a colour
const MAX_EFFECTS = 30; // staying on the map at once
const FX_GAP_MS = 120; // shortest time between two effects from one person
const MAX_WALLS = 1200;
const MAX_NOTES = 200; // the DM's notes on the map
const MAX_REVEALS = 60;
const MAX_STEPS = 30; // how many times exploring can be undone
// Walls and what they hide. reveals: areas players see through any wall; explored: see server/sight.js.
// Battles saved by the first version had doors as walls of their own.
const doorWall = ({ id, a, b, open }) => ({ id, a, b, solo: true, holes: [{ id: `${id}d`.slice(-40), t: [0, 1], door: true, open: Boolean(open) }] });
const upgradeWalls = (walls) => (walls || []).map((w) => (w.door ? doorWall(w) : w));
// memory: explored places stay visible, dimmed; without it all that is out of sight is black.
const blankSight = () => ({ on: false, shared: false, memory: false, walls: [], reveals: [], explored: '', steps: [] });
const clone = (v) => JSON.parse(JSON.stringify(v));

// Status effects a token can show (the 2024 conditions, plus Concentrating). Exhaustion is a level (0-6).
const CONDITIONS = new Set([
  'blinded', 'charmed', 'deafened', 'frightened', 'grappled', 'incapacitated', 'invisible',
  'paralyzed', 'petrified', 'poisoned', 'prone', 'restrained', 'stunned', 'unconscious', 'concentrating'
]);
const cleanConditions = (list) => (Array.isArray(list) ? [...new Set(list.map(String).filter((k) => CONDITIONS.has(k)))] : []);
const cleanRot = (v) => ((Math.round(num(v, 0)) % 360) + 360) % 360;

// Look and status of a token that its controller may change (also carried through undo and duplicates).
function tokenLook(t, into = {}) {
  if (t.rot != null) into.rot = cleanRot(t.rot);
  if (t.border != null) into.border = Boolean(t.border);
  if (t.borderColor !== undefined) into.borderColor = COLOR_RE.test(t.borderColor || '') ? t.borderColor : null;
  if (t.conditions != null) into.conditions = cleanConditions(t.conditions);
  if (t.exhaustion != null) into.exhaustion = clamp(Math.round(num(t.exhaustion, 0)), 0, 6);
  return into;
}

// Is world point (px, py) inside an element's (rotated) shape?
function insideElement(el, px, py) {
  const a = -(el.rot || 0) * Math.PI / 180;
  const dx = px - el.x;
  const dy = py - el.y;
  const lx = dx * Math.cos(a) - dy * Math.sin(a);
  const ly = dx * Math.sin(a) + dy * Math.cos(a);
  const hw = el.w / 2;
  const hh = el.h / 2;
  if (Math.abs(lx) > hw || Math.abs(ly) > hh) return false;
  if (el.shape === 'ellipse') return (lx * lx) / (hw * hw) + (ly * ly) / (hh * hh) <= 1;
  if (el.shape === 'triangle') return Math.abs(lx) <= hw * ((ly + hh) / (2 * hh));
  return true;
}

const baseName = (name) => String(name || '').replace(/\s+\d+$/, '').trim().toLowerCase();

export function createCombat({ store, clientsIn, send, isDM }) {
  store.data.combat ||= {};
  store.data.tokenImages ||= {};
  store.data.tokenGallery ||= {}; // characterId -> [{ url, at }], saved token pictures
  store.data.savedBoards ||= [];

  const get = (campaignId) => {
    const c = store.data.combat[campaignId] || null;
    if (c) {
      // Older saved boards predate these fields.
      c.elements ||= [];
      c.effects ||= [];
      c.sight ||= blankSight();
      c.notes ||= [];
      if (c.sight.walls.some((w) => w.door)) c.sight.walls = upgradeWalls(c.sight.walls);
      c.grid = { ...DEFAULT_STYLE, ...c.grid };
    }
    return c;
  };

  function blank(mode, map) {
    let board = { w: 1000, h: 1000 };
    let grid = { show: true, size: GRID, ...DEFAULT_STYLE };
    if (mode === 'map' && map) {
      const scale = 2000 / Math.max(1, num(map.w, 2000), num(map.h, 2000));
      board = { w: Math.round(num(map.w, 2000) * scale), h: Math.round(num(map.h, 2000) * scale) };
      grid = { ...grid, show: false };
    } else if (mode === 'whiteboard') {
      board = { w: 1600, h: 1000 };
      grid = { ...grid, show: false };
    }
    return {
      active: true,
      mode,
      mapUrl: mode === 'map' && URL_RE.test(map?.url || '') ? map.url : null,
      mapVideo: mode === 'map' && URL_RE.test(map?.url || '') && MAP_VIDEO_RE.test(map?.video || '') ? map.video : null,
      board,
      grid,
      strokes: [],
      elements: [],
      effects: [], // effects that stay until removed
      sight: blankSight(),
      notes: [], // for the DM only
      tokens: [],
      initiative: { collecting: false, order: [], turn: null, round: 0 },
      admitted: false, // players see "waiting for battle" until the DM admits them
      startedAt: Date.now()
    };
  }

  const fogOf = (c) => (c?.elements || []).filter((e) => e.fog);
  // Monsters standing under a hiding element are not sent to players at all.
  const underFog = (c, token) => token.kind === 'monster' && fogOf(c).some((f) => insideElement(f, token.x, token.y));
  const waiting = (c, session) => c?.active && !c.admitted && !isDM(session);

  // ---- walls and sight ----

  // Worked out from the state and kept only in memory: what each player token sees from where it was
  // last put down, the explored cells, and how far effects reach before a wall.
  const sightCache = new WeakMap();
  const wallRevs = new Map(); // session token -> number of its last wall change, sent back with the answer
  function sightOf(c) {
    let v = sightCache.get(c);
    if (!v || v.walls !== c.sight.walls || v.w !== c.board.w || v.h !== c.board.h) {
      const size = maskSize(c.board);
      v = { walls: c.sight.walls, w: c.board.w, h: c.board.h, size, polys: new Map(), clips: new Map(), cells: unpack(c.sight.explored, size.cols * size.rows) };
      sightCache.set(c, v);
    }
    return v;
  }

  const playerTokens = (c) => c.tokens.filter((t) => t.kind === 'player');

  // Looks around from where a token stands now. While it is being dragged, its last view stays.
  // rest: where it last stood; trail: what it saw on the way since then, kept only when it stays there.
  function lookFrom(c, token, live = false) {
    const v = sightOf(c);
    const before = v.polys.get(token.id);
    const at = [token.x, token.y];
    const seen = { x: token.x, y: token.y, points: polygon(eye(at, c.sight.walls, before && [before.x, before.y]), c.sight.walls, c.board).points,
      rest: live && before ? before.rest : at, trail: live && before ? before.trail : [] };
    if (live && seen.trail.length < 60) seen.trail.push(seen.points);
    v.polys.set(token.id, seen);
    return seen;
  }

  // While a player's token is dragged, its view goes along as far as it could have walked: never
  // through a wall. Nothing counts as explored until it is put down.
  const lastLook = new Map(); // token id -> time
  // Remembers something only for as long as it has not been pushed out by a few hundred newer ones.
  const remember = (map, key, value) => { map.delete(key); map.set(key, value); if (map.size > 300) map.delete(map.keys().next().value); };
  function lookAlong(campaignId, token, walked = false) {
    const c = get(campaignId);
    const before = sightOf(c).polys.get(token.id) || null;
    const now = Date.now();
    if (!before || now - (lastLook.get(token.id) || 0) < 90) return;
    if (!walked && firstHit([before.x, before.y], [token.x, token.y], c.sight.walls) !== null) return;
    remember(lastLook, token.id, now);
    lookFrom(c, token, true);
    each(campaignId, (s) => {
      const own = isDM(s) || c.sight.shared || s.playerId === token.ownerPlayerId || !playerTokens(c).some((t) => t.ownerPlayerId === s.playerId);
      return own ? { type: 'sight', live: true, sight: { polys: viewsFor(c, s), doors: doorsSeen(c, viewsFor(c, s)) }, ...(isDM(s) ? {} : { tokens: viewTokens(c, s) }) } : null;
    });
  }
  const tokenView = (c, token) => sightOf(c).polys.get(token.id) || lookFrom(c, token);

  // A player sees from their own token; with shared sight, or without a token, from everyone's.
  function viewsFor(c, session) {
    const all = playerTokens(c);
    const own = session && !isDM(session) && !c.sight.shared ? all.filter((t) => t.ownerPlayerId === session.playerId) : [];
    return (own.length ? own : all).map((t) => tokenView(c, t).points);
  }

  const inReveal = (c, x, y) => c.sight.reveals.some((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
  const pointSeen = (c, views, x, y) => inReveal(c, x, y) || views.some((p) => inside(p, x, y));
  function explored(c, x, y) {
    const { size, cells } = sightOf(c);
    return Boolean(cells[Math.floor(clamp(y, 0, c.board.h - 1) / size.unit) * size.cols + Math.floor(clamp(x, 0, c.board.w - 1) / size.unit)]);
  }
  // The doors in sight, from either side: looked for just in front of and behind each one.
  function doorsSeen(c, views) {
    return doorsIn(c.sight.walls).filter(({ a, b }) => {
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const [nx, ny] = [(-(b[1] - a[1]) / l) * 3, ((b[0] - a[0]) / l) * 3];
      return [0.1, 0.3, 0.5, 0.7, 0.9].some((t) => {
        const [x, y] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        return pointSeen(c, views, x + nx, y + ny) || pointSeen(c, views, x - nx, y - ny);
      });
    });
  }
  // A creature is seen as soon as a good part of it is, not only its middle.
  function creatureSeen(c, views, t) {
    const r = (t.size || 1) * c.grid.size * 0.36;
    return [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]].some(([dx, dy]) => pointSeen(c, views, t.x + dx, t.y + dy));
  }

  // Notes newly explored cells as one step that can be undone. A step stays loose until a token moves
  // on: changing the walls before that takes it back and looks again (see 'walls').
  function explore(c, polys) {
    const v = sightOf(c);
    const runs = polys.flatMap((points) => mark(v.cells, v.size, points));
    if (!runs.length) return;
    c.sight.steps.push({ add: true, runs, loose: true });
    if (c.sight.steps.length > MAX_STEPS) c.sight.steps.shift();
    c.sight.explored = pack(v.cells);
  }

  // Looks around again for the tokens that moved (or for all), explores, and tells everyone.
  function refreshSight(campaignId, { moved = null, exploring = true } = {}) {
    const c = get(campaignId);
    if (c.sight.on) {
      const polys = [];
      for (const t of playerTokens(c)) {
        const before = sightOf(c).polys.get(t.id);
        const { rest, trail } = before || {};
        const now = !moved || moved === t || !before ? lookFrom(c, t) : before;
        polys.push(now.points);
        if (moved === t && trail?.length && Math.hypot(t.x - rest[0], t.y - rest[1]) > c.grid.size / 2) polys.push(...trail);
        // What it passed on the way counts too, when it walked in a straight line past no wall.
        const far = before ? Math.hypot(t.x - before.x, t.y - before.y) : 0;
        if (moved === t && far > c.grid.size && firstHit([before.x, before.y], [t.x, t.y], c.sight.walls) === null) {
          const n = Math.min(6, Math.floor(far / c.grid.size));
          for (let i = 1; i < n; i++) polys.push(polygon([before.x + ((t.x - before.x) * i) / n, before.y + ((t.y - before.y) * i) / n], c.sight.walls, c.board).points);
        }
      }
      if (moved) for (const s of c.sight.steps) delete s.loose;
      // Without walls everything is in sight, which says nothing about where they have been.
      if (exploring && c.sight.walls.length) explore(c, [...polys, ...c.sight.reveals.map(boxPoints)]);
      for (const t of c.tokens) if (t.kind === 'monster' && !t.met && !t.hidden && !underFog(c, t) && creatureSeen(c, viewsFor(c, null), t)) t.met = true;
    }
    store.save();
    each(campaignId, (s) => ({
      type: 'sight',
      sight: viewSight(c, s),
      ...(isDM(s) ? {} : { tokens: viewTokens(c, s), initiative: viewInitiative(c.initiative, s, c) })
    }));
    if (c.effects.length) sendEffects(campaignId);
  }

  // After a token was put down somewhere, came or went.
  function settled(campaignId, token) {
    const c = get(campaignId);
    if (token.kind === 'player') {
      if (c.sight.on) refreshSight(campaignId, { moved: token });
      else if (c.effects.some((e) => fxHolder(c, e) === token)) sendEffects(campaignId);
      return;
    }
    if (c.effects.some((e) => fxHolder(c, e) === token)) sendEffects(campaignId);
    if (c.sight.on && !token.met && !token.hidden && !underFog(c, token) && creatureSeen(c, viewsFor(c, null), token)) {
      token.met = true;
      sendInitiative(campaignId);
    }
  }

  // Players get what they may see and the doors in it, never the walls that make it so.
  function viewSight(c, session) {
    const { on, shared, memory, locked, walls, reveals, steps } = c.sight;
    const { size } = sightOf(c);
    const views = on ? viewsFor(c, session) : [];
    const seen = on ? { polys: views, doors: doorsSeen(c, views), locked: Boolean(locked), ...(memory ? { explored: { cols: size.cols, rows: size.rows, bits: c.sight.explored } } : {}) } : {};
    if (isDM(session)) return { on, shared, memory: Boolean(memory), locked: Boolean(locked), walls, reveals, undo: steps.length, rev: wallRevs.get(session.token) || 0, ...seen };
    return on ? { on, reveals: reveals.map(({ x, y, w, h }) => ({ x, y, w, h })), ...seen } : { on };
  }

  const cleanWalls = (c, list) => (Array.isArray(list) ? list : []).slice(0, MAX_WALLS).map((w) => {
    const at = (v) => [Math.round(clamp(num(v?.[0]), 0, c.board.w) * 10) / 10, Math.round(clamp(num(v?.[1]), 0, c.board.h) * 10) / 10];
    const out = { id: ID_RE.test(w?.id || '') ? w.id : newId('w_'), a: at(w?.a), b: at(w?.b) };
    const holes = (Array.isArray(w?.holes) ? w.holes : []).slice(0, 40).map((h) => {
      const t = [clamp(num(h?.t?.[0]), 0, 1), clamp(num(h?.t?.[1]), 0, 1)].sort((p, q) => p - q);
      return { id: ID_RE.test(h?.id || '') ? h.id : newId('w_'), t, ...(h?.door ? { door: true, open: Boolean(h.open) } : {}) };
    }).filter((h) => h.t[1] - h.t[0] > 0.0005);
    if (holes.length) out.holes = holes;
    if (w?.solo && holes.length) out.solo = true;
    return w?.door ? doorWall({ ...out, open: w.open }) : out;
  }).filter((w) => Math.hypot(w.a[0] - w.b[0], w.a[1] - w.b[1]) >= 2);

  function cleanBox(c, r) {
    const x = clamp(num(r?.x), 0, c.board.w);
    const y = clamp(num(r?.y), 0, c.board.h);
    return { x, y, w: clamp(num(r?.w), 0, c.board.w - x), h: clamp(num(r?.h), 0, c.board.h - y) };
  }

  // How far an effect reaches before walls stop it: a shape around where it starts, or null.
  function effectClip(c, e) {
    if (!c.sight.walls.length || e.shape === 'wall') return null;
    const spot = ['bolt', 'melee', 'target'].includes(e.shape); // only what flies off where it lands
    const holder = fxHolder(c, e);
    const ft = c.grid.size / (c.grid.feet || 5);
    const beam = e.shape === 'cone' || e.shape === 'line';
    const caster = c.tokens.find((t) => t.id === e.token);
    let o = holder ? [holder.x, holder.y] : beam ? e.from : e.to;
    if (!o) return null;
    if (!holder && !beam) {
      // Aimed at a corner of the grid, it often lies exactly on a wall: it belongs to the caster's side.
      const d = Math.hypot(e.from[0] - o[0], e.from[1] - o[1]);
      if (d > 4) o = [o[0] + ((e.from[0] - o[0]) / d) * 3, o[1] + ((e.from[1] - o[1]) / d) * 3];
    }
    const reach = spot ? c.grid.size * 2.5 : (e.size || 15) * ft * (e.shape === 'square' ? 0.75 : 1.1) + (holder || beam ? ((caster?.size || 1) * c.grid.size) / 2 : 0) + c.grid.size * 0.3;
    const { clips } = sightOf(c);
    const key = `${o}|${reach}`;
    if (!clips.has(key)) {
      if (clips.size > 100) clips.clear();
      const { points, hit } = polygon(o, c.sight.walls, c.board, reach);
      clips.set(key, hit ? { o, points } : null);
    }
    return clips.get(key);
  }

  // Does any part of an effect show to this player? One that stays also shows where they have been.
  function effectSeen(c, e, session) {
    if (!c.sight.on || e.by === session.playerId) return true;
    const views = viewsFor(c, session);
    const ft = c.grid.size / (c.grid.feet || 5);
    const r = (e.size || 0) * ft;
    const ang = Math.atan2(e.to[1] - e.from[1], e.to[0] - e.from[0]);
    const spots = [0.25, 0.5, 0.75, 1].map((k) => (e.shape === 'cone' || e.shape === 'line'
      ? [e.from[0] + Math.cos(ang) * r * k, e.from[1] + Math.sin(ang) * r * k]
      : [e.from[0] + (e.to[0] - e.from[0]) * k, e.from[1] + (e.to[1] - e.from[1]) * k]));
    if (['burst', 'square'].includes(e.shape)) for (const a of [0, 1, 2, 3, 4, 5, 6, 7]) spots.push([e.to[0] + Math.cos(a * 0.785) * r * 0.45, e.to[1] + Math.sin(a * 0.785) * r * 0.45]);
    const area = ['bolt', 'melee', 'target'].includes(e.shape) ? null : effectClip(c, e);
    return spots.some(([x, y]) => (!area || inside(area.points, x, y)) && (pointSeen(c, views, x, y) || (e.lasting && c.sight.memory && explored(c, x, y))));
  }

  // ---- visibility ----

  function viewToken(token, session, c) {
    if (isDM(session)) return token;
    if (token.hidden) return null;
    if (c && underFog(c, token)) return null;
    if (token.kind === 'monster') {
      if (c?.sight.on && !creatureSeen(c, viewsFor(c, session), token)) return null;
      const { hp, maxHp, tempHp, ac, dexMod, ref, met, ...rest } = token;
      return rest;
    }
    return token;
  }

  const viewTokens = (c, session) => c.tokens.map((t) => viewToken(t, session, c)).filter(Boolean);

  // The token an effect moves with: an aura's caster, or the creature it was put on.
  const fxHolder = (c, e) => c.tokens.find((t) => t.id === (e.shape === 'aura' ? e.token : e.shape === 'target' ? e.target : null));

  // Players never get effects the DM keeps secret, nor the name of a monster's attack, nor where a
  // creature they cannot see is standing.
  function viewEffect(e, session, c) {
    const clip = effectClip(c, e);
    const full = clip ? { ...e, clip } : e;
    if (isDM(session)) return full;
    if (e.secret) return null;
    const holder = fxHolder(c, e);
    if (!holder && !effectSeen(c, e, session)) return null;
    const out = e.dm ? { ...full, name: '' } : full;
    return holder && !viewToken(holder, session, c) ? { ...out, from: null, to: null, clip: null } : out;
  }
  const viewEffects = (c, session) => (c.effects || []).map((e) => viewEffect(e, session, c)).filter(Boolean);
  const sendEffects = (campaignId) => each(campaignId, (s) => ({ type: 'effects', effects: viewEffects(get(campaignId), s) }));
  const lastFx = new Map(); // session token -> time of its last effect

  // Entries follow their token by id, so renaming either one never separates them. An entry without
  // one yet (rolled before the token was placed, or from an older save) is matched by name once.
  function entryToken(c, e) {
    let token = e.tokenId ? c?.tokens.find((t) => t.id === e.tokenId) : null;
    if (!token && !e.tokenId) {
      token = c?.tokens.find((t) => t.name === e.name) || null;
      if (token) e.tokenId = token.id;
    }
    return token;
  }

  // An entry is hidden from players if its token is hidden. Once the token is gone it stays the way it
  // was, and with no token at all it is hidden if the roll was.
  // Players never see the number of a hidden roll.
  function entryHidden(c, e) {
    const token = entryToken(c, e);
    if (!token) return Boolean(e.tokenId ? e.goneHidden : e.secretRoll);
    // Behind walls: in the order once players have met it, so a monster does not vanish at every corner.
    if (token.kind === 'monster' && c.sight.on && !token.met) return true;
    return Boolean(token.hidden || underFog(c, token));
  }

  function viewInitiative(init, session, c) {
    const order = init.order.map((e) => ({ ...e, hidden: entryHidden(c, e) }));
    if (isDM(session)) return { ...init, order };
    const visible = order
      .filter((e) => !e.hidden)
      .map((e) => (e.secretRoll ? { ...e, total: null } : e));
    return { ...init, order: visible, turn: visible.some((e) => e.id === init.turn) ? init.turn : null };
  }

  function view(c, session) {
    if (!c) return { active: false };
    if (waiting(c, session)) return { active: true, waiting: true };
    return {
      admitted: Boolean(c.admitted),
      startedAt: c.startedAt || 0,
      active: c.active,
      mode: c.mode,
      mapUrl: c.mapUrl,
      mapVideo: c.mapVideo || null,
      board: c.board,
      grid: c.grid,
      strokes: c.strokes,
      elements: c.elements,
      effects: viewEffects(c, session),
      effectColors: store.getCampaign(session.campaignId)?.effectColors || {},
      sight: viewSight(c, session),
      tokens: viewTokens(c, session),
      ...(isDM(session) ? { notes: c.notes } : {}),
      initiative: viewInitiative(c.initiative, session, c)
    };
  }

  // ---- fan-out ----

  // exceptWs: the connection that already shows the change. The same person's other tabs still get it.
  function each(campaignId, build, exceptWs = null, always = false) {
    const c = get(campaignId);
    for (const { ws, session } of clientsIn(campaignId)) {
      if (exceptWs && ws === exceptWs) continue;
      if (!always && waiting(c, session)) continue; // players in the waiting room get nothing until admitted
      const message = build(session);
      if (message) send(ws, message);
    }
  }

  const sendState = (campaignId, onlyPlayers = false) => each(campaignId, (s) => (onlyPlayers && isDM(s) ? null : { type: 'combatState', combat: view(get(campaignId), s) }), null, true);

  function sendToken(campaignId, token, exceptToken) {
    each(campaignId, (s) => {
      const v = viewToken(token, s, get(campaignId));
      return v ? { type: 'tokenUpdate', token: v } : { type: 'tokenRemove', id: token.id };
    }, exceptToken);
  }

  const sendNotes = (campaignId) => each(campaignId, (s) => (isDM(s) ? { type: 'notes', notes: get(campaignId).notes } : null));

  const sendInitiative = (campaignId) =>
    each(campaignId, (s) => ({ type: 'initiative', initiative: viewInitiative(get(campaignId).initiative, s, get(campaignId)) }));

  // ---- helpers ----

  const canControl = (session, token) =>
    isDM(session) || (token.kind === 'player' && token.ownerPlayerId === session.playerId);

  const canEditElement = (session, el) => isDM(session) || el.by === session.playerId;

  function cleanPoints(points) {
    if (!Array.isArray(points)) return [];
    return points.slice(0, MAX_POINTS)
      .map((p) => [Math.round(num(p?.[0]) * 10) / 10, Math.round(num(p?.[1]) * 10) / 10]);
  }

  // Accept a client-chosen id (so the client can undo its own add) when it is well formed and unused.
  function pickId(c, wanted, prefix) {
    const id = String(wanted || '');
    if (ID_RE.test(id) && id.startsWith(prefix)
      && ![c.tokens, c.elements, c.effects].some((list) => list.some((x) => x.id === id))) return id;
    return newId(prefix);
  }

  function monsterColor(c, name, wanted) {
    if (COLOR_RE.test(wanted || '')) return wanted;
    const base = baseName(name);
    const same = c.tokens.find((t) => t.kind === 'monster' && baseName(t.name) === base && t.color);
    if (same) return same.color;
    const used = new Set(c.tokens.filter((t) => t.kind === 'monster').map((t) => t.color));
    const free = MONSTER_COLORS.find((col) => !used.has(col));
    if (free) return free;
    let h = 0;
    for (const ch of base) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return MONSTER_COLORS[h % MONSTER_COLORS.length];
  }

  function cleanMonster(c, t, x, y, id) {
    const maxHp = Math.max(0, Math.round(num(t.maxHp ?? t.hp, 0)));
    const name = text(t.name || 'Monster', 60) || 'Monster';
    return {
      id,
      kind: 'monster',
      name,
      x, y,
      size: clamp(num(t.size, 1), 0.5, 8),
      hidden: Boolean(t.hidden),
      hp: t.hp != null ? clamp(Math.round(num(t.hp, maxHp)), 0, Math.max(maxHp, 9999)) : maxHp,
      maxHp,
      tempHp: clamp(Math.round(num(t.tempHp, 0)), 0, 9999),
      ac: text(t.ac, 12),
      dexMod: Math.round(clamp(num(t.dexMod, 0), -10, 15)),
      ref: t.ref && typeof t.ref === 'object' ? { cat: text(t.ref.cat, 20), id: Math.round(num(t.ref.id)) } : null,
      image: URL_RE.test(t.image || '') ? t.image : null,
      color: monsterColor(c, name, t.color),
      ...tokenLook(t)
    };
  }

  function cleanElement(c, e, session, id) {
    const w = clamp(num(e.w, 200), 6, 6000);
    const h = clamp(num(e.h, 200), 6, 6000);
    const isShape = e.kind === 'shape' || (!e.url && SHAPES.has(e.shape));
    const el = {
      id,
      kind: isShape ? 'shape' : 'image',
      x: clamp(num(e.x, c.board.w / 2), -c.board.w, c.board.w * 2),
      y: clamp(num(e.y, c.board.h / 2), -c.board.h, c.board.h * 2),
      w,
      h,
      rot: cleanRot(e.rot),
      by: e.by && isDM(session) ? text(e.by, 40) : session.playerId,
      dm: e.by && isDM(session) ? Boolean(e.dm) : isDM(session)
    };
    if (isShape) {
      el.shape = SHAPES.has(e.shape) ? e.shape : 'rect';
      el.fill = COLOR_RE.test(e.fill || '') ? e.fill : '#7b3fc4';
      el.stroke = COLOR_RE.test(e.stroke || '') ? e.stroke : '#e3bd62';
      el.opacity = clamp(num(e.opacity, 0.6), 0.05, 1);
      // A hiding element covers part of the board for players; only the DM can make one.
      el.fog = isDM(session) && Boolean(e.fog) && el.shape !== 'line';
    } else {
      el.url = e.url;
    }
    return el;
  }

  // Players play effects only from a token of their own; the DM from any token, or from none.
  function cleanEffect(c, e, session) {
    const dm = isDM(session);
    const token = c.tokens.find((t) => t.id === e?.token);
    if (!e || !FX_SHAPES.has(e.shape) || !FX_LOOKS.has(e.look)) return null;
    if (dm ? (e.token && !token) : !(token && canControl(session, token))) return null;
    const point = (v) => (Array.isArray(v) && v.length === 2
      ? [clamp(num(v[0]), -c.board.w, c.board.w * 2), clamp(num(v[1]), -c.board.h, c.board.h * 2)] : null);
    const target = c.tokens.find((t) => t.id === e.target && viewToken(t, session, c));
    const at = token ? [token.x, token.y] : null;
    let to = target ? [target.x, target.y] : point(e.to) || at;
    if (!to) return null;
    const from = (e.shape === 'wall' ? point(e.from) : at || point(e.from)) || to;
    // A projectile ends at the first wall in its way.
    const wall = e.shape === 'bolt' ? firstHit(from, to, c.sight.walls) : null;
    if (wall !== null) to = [from[0] + (to[0] - from[0]) * wall * 0.98, from[1] + (to[1] - from[1]) * wall * 0.98];
    return {
      id: pickId(c, e.id, 'x_'),
      name: text(e.name, 80),
      shape: e.shape,
      look: e.look,
      school: FX_SCHOOLS.has(e.school) ? e.school : '',
      color: COLOR_RE.test(e.color || '') ? e.color : '',
      size: clamp(num(e.size), 0, 600),
      width: clamp(num(e.width), 0, 200),
      lasting: Boolean(e.lasting),
      token: token?.id || null,
      target: wall === null ? target?.id || null : null,
      from,
      to,
      by: session.playerId,
      dm,
      secret: dm && Boolean(e.secret)
    };
  }

  function cleanStroke(s, session) {
    const points = cleanPoints(s?.points);
    if (!points.length) return null;
    const dm = isDM(session);
    return {
      id: text(s.id, 40) || newId('s_'),
      points,
      color: STROKE_COLOR_RE.test(s.color || '') ? s.color : '#e3bd62',
      width: clamp(num(s.width, 4), 0.2, 600),
      soft: Math.round(clamp(num(s.soft, 0), 0, 100)),
      // The DM may restore anyone's stroke as it was; players only ever create their own.
      by: dm && s.by ? text(s.by, 40) : session.playerId,
      dm: dm && s.by ? Boolean(s.dm) : dm
    };
  }

  // Whose token is being placed: a player's own character, or the one the DM chose (looked up by
  // the server: see resolveCharacter in server.js).
  const placing = (session, player, msg) => (isDM(session) ? msg.character || null
    : session.characterId ? { id: session.characterId, name: session.characterName || player?.name, ownerPlayerId: session.playerId } : null);

  function playerToken(who, id) {
    return {
      id,
      kind: 'player',
      name: text(who.name || 'Adventurer', 60),
      ownerPlayerId: who.ownerPlayerId,
      characterId: who.id,
      image: store.data.tokenImages[who.id] || null,
      size: 1,
      hidden: false
    };
  }

  // ---- walking: players' tokens stop at walls and closed doors, the DM puts any token anywhere ----

  const walled = (c) => c.sight.walls.length > 0;
  const leftAt = (c, characterId) => (walled(c) && c.left?.[characterId]) || {};
  const trails = new WeakMap(); // token -> { legs, now }: the ways it was walked, so that undo can walk them back

  // Moves a player's token as far as walls allow. via: the points the hand passed since the last message.
  // Returns whether it was stopped.
  function walkToken(c, token, msg) {
    const start = [token.x, token.y];
    const trail = trails.get(token) || { legs: [], now: null };
    trails.set(token, trail);
    if (msg.back) {
      const k = trail.legs.findLastIndex((l) => Math.hypot(l[0][0] - num(msg.x), l[0][1] - num(msg.y)) < 0.5);
      const way = k >= 0 ? [start, ...[...trail.legs[k]].reverse()] : [];
      if (k >= 0) trail.legs.length = k;
      if (way.length && way.every((p, i) => !i || canStep(way[i - 1], p, c.sight.walls))) {
        [token.x, token.y] = way[way.length - 1];
        return false;
      }
    }
    const via = (Array.isArray(msg.via) ? msg.via.slice(-60) : []).filter((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite));
    const leg = trail.now || [start];
    let here = start;
    let blocked = false;
    for (const p of via.length ? via : [[num(msg.x, token.x), num(msg.y, token.y)]]) {
      const step = walk(here, p, c.sight.walls, c.board);
      here = step.at;
      blocked = step.blocked;
      leg.push(...step.path.slice(1));
    }
    if (!msg.live) {
      here = settle(here, token.size, c);
      leg.push(here);
      if (!msg.back) trail.legs.push(leg);
      if (trail.legs.length > 20) trail.legs.shift();
    }
    trail.now = msg.live ? leg.slice(-3000) : null;
    [token.x, token.y] = here;
    return blocked;
  }

  // ---- actions ----

  function handle(session, msg, player) {
    const campaignId = session.campaignId;
    const c = get(campaignId);
    const dm = isDM(session);
    const action = msg.action;

    if (action === 'start') {
      if (!dm) throw new Error('Only the Dungeon Master can start combat mode.');
      if (msg.resume) {
        if (!c) throw new Error('There is no earlier battle to resume.');
        c.active = true;
        store.save();
        return sendState(campaignId);
      }
      const saved = msg.savedId ? store.data.savedBoards.find((b) => b.id === msg.savedId) : null;
      const mode = ['grid', 'map', 'whiteboard'].includes(msg.mode) ? msg.mode : 'grid';
      const fresh = blank(saved ? saved.snapshot.mode : mode, msg.map);
      // The grid set up for the last map carries over to the next one.
      const kept = c && (c.grid.set || c.grid.size !== GRID || c.grid.ox || c.grid.oy) ? c.grid : c?.keptGrid;
      if (kept) fresh.keptGrid = { ...kept };
      if (kept && !saved && fresh.mode === 'map') fresh.grid = { ...kept, set: true };
      if (saved) applySaved(fresh, saved.snapshot);
      store.data.combat[campaignId] = fresh;
      store.save();
      return sendState(campaignId);
    }

    // The saved-battle list is needed before a battle starts (the Combat dialog).
    if (action === 'listBoards') return dm ? sendSaved(session) : undefined;
    if (action === 'deleteBoard') {
      if (!dm) return;
      store.data.savedBoards = store.data.savedBoards.filter((x) => x.id !== msg.id);
      store.save();
      return sendSaved(session);
    }

    if (!c || !c.active) return;
    if (waiting(c, session)) return; // nothing from players until they are let in

    switch (action) {
      case 'end': {
        if (!dm) throw new Error('Only the Dungeon Master can end combat mode.');
        c.active = false;
        c.admitted = false;
        c.initiative.collecting = false;
        store.save();
        return each(campaignId, () => ({ type: 'combatEnd' }));
      }

      // Put an image under the board (or take it away). The board takes the image's proportions and
      // everything on it keeps its relative place, so a blank board can become a map at any time.
      case 'setMap': {
        if (!dm) return;
        const map = msg.map;
        if (map && !URL_RE.test(map.url || '')) return;
        if (map) {
          const mw = Math.max(1, num(map.w, 1000));
          const mh = Math.max(1, num(map.h, 1000));
          const k = 2000 / Math.max(mw, mh);
          const nw = Math.round(mw * k);
          const nh = Math.round(mh * k);
          const sx = nw / c.board.w;
          const sy = nh / c.board.h;
          if (Math.abs(sx - 1) > 0.001 || Math.abs(sy - 1) > 0.001) {
            for (const t of c.tokens) { t.x = clamp(t.x * sx, 0, nw); t.y = clamp(t.y * sy, 0, nh); }
            for (const p of Object.values(c.left || {})) { p.x *= sx; p.y *= sy; }
            for (const t of c.tokens) trails.delete(t);
            for (const e of c.elements) { e.x *= sx; e.y *= sy; }
            const old = sightOf(c);
            const moved = (p) => [Math.round(p[0] * sx * 10) / 10, Math.round(p[1] * sy * 10) / 10];
            c.sight.walls = c.sight.walls.map((l) => ({ ...l, a: moved(l.a), b: moved(l.b) }));
            for (const n of c.notes) { n.x *= sx; n.y *= sy; }
            for (const r of c.sight.reveals) { r.x *= sx; r.w *= sx; r.y *= sy; r.h *= sy; }
            const size = maskSize({ w: nw, h: nh });
            c.sight.explored = pack(resample(old.cells, old.size, size));
            c.sight.steps = [];
            sightCache.delete(c);
            for (const f of c.effects) for (const k of ['from', 'to']) f[k] = [f[k][0] * sx, f[k][1] * sy];
            for (const st of c.strokes) st.points = st.points.map(([x, y]) => [Math.round(x * sx * 10) / 10, Math.round(y * sy * 10) / 10]);
            c.board = { w: nw, h: nh };
          }
          c.mapUrl = map.url;
          c.mapVideo = MAP_VIDEO_RE.test(map.video || '') ? map.video : null;
        } else {
          c.mapUrl = null;
          c.mapVideo = null;
        }
        store.save();
        return sendState(campaignId);
      }

      case 'grid': {
        if (!dm) return;
        c.grid.set = true; // from now on a new map keeps this grid
        if (msg.show != null) c.grid.show = Boolean(msg.show);
        if (msg.size != null) c.grid.size = Math.round(clamp(num(msg.size, GRID), 20, 400) * 1000) / 1000;
        // Shift of the grid lines, so they can be lined up with a map that has its own grid.
        const wrap = (v) => Math.round((((num(v, 0) % c.grid.size) + c.grid.size) % c.grid.size) * 1000) / 1000;
        if (msg.ox != null) c.grid.ox = wrap(msg.ox);
        if (msg.oy != null) c.grid.oy = wrap(msg.oy);
        if (msg.size != null) { c.grid.ox = wrap(c.grid.ox); c.grid.oy = wrap(c.grid.oy); }
        if (COLOR_RE.test(msg.color || '')) c.grid.color = msg.color;
        if (COLOR_RE.test(msg.bg || '')) c.grid.bg = msg.bg;
        if (msg.opacity != null) c.grid.opacity = clamp(num(msg.opacity, 0.28), 0, 1);
        // Where dropped tokens land: auto (by token size), square centres, line corners, or nowhere.
        if (['auto', 'center', 'corner', 'off'].includes(msg.snap)) c.grid.snap = msg.snap;
        store.save();
        return each(campaignId, () => ({ type: 'grid', grid: c.grid }));
      }

      // How many feet one grid square stands for (used by the measuring tool). Anyone may set it.
      case 'scale': {
        if (msg.feet != null) c.grid.feet = Math.round(clamp(num(msg.feet, 5), 1, 1000) * 10) / 10;
        // How the ruler counts: whole squares (every step one square, diagonals too) or the exact distance.
        if (['squares', 'exact'].includes(msg.measure)) c.grid.measure = msg.measure;
        store.save();
        return each(campaignId, () => ({ type: 'grid', grid: c.grid }));
      }

      // Measuring line: relayed live to everyone else, never stored.
      case 'measure': {
        const pt = (v) => (Array.isArray(v) && v.length === 2 ? [clamp(num(v[0]), -1e5, 1e5), clamp(num(v[1]), -1e5, 1e5)] : null);
        const a = pt(msg.a);
        const b = pt(msg.b);
        if (!a || !b) return;
        return each(campaignId, () => ({
          type: 'measure', sid: text(msg.sid, 40), a, b, done: Boolean(msg.done),
          color: STROKE_COLOR_RE.test(msg.color || '') ? msg.color : '#ff5ccf'
        }), session.ws);
      }

      // ---------------- tokens ----------------

      case 'tokenAdd': {
        const t = msg.token || {};
        const x = clamp(num(t.x, c.board.w / 2), 0, c.board.w);
        const y = clamp(num(t.y, c.board.h / 2), 0, c.board.h);
        if (!dm || t.kind === 'player') {
          // A player places their own character's token, the DM anyone's; one per character.
          const who = placing(session, player, msg);
          if (!who) return;
          const existing = c.tokens.find((k) => k.kind === 'player' && k.characterId === who.id);
          if (existing) {
            if (!dm && walled(c) && !canStep([existing.x, existing.y], [x, y], c.sight.walls)) {
              throw new Error('Your token is behind a wall from there. Drag it along the way, or ask the DM to place it.');
            }
            trails.delete(existing);
            Object.assign(existing, { x, y, ownerPlayerId: who.ownerPlayerId });
            store.save();
            sendToken(campaignId, existing);
            return settled(campaignId, existing);
          }
          if (c.tokens.length >= MAX_TOKENS) throw new Error('The board is full of tokens.');
          const token = { ...playerToken(who, pickId(c, t.id, 't_')), x, y, ...(dm ? {} : leftAt(c, who.id)) };
          c.tokens.push(token);
          store.save();
          sendToken(campaignId, token);
          return settled(campaignId, token);
        }
        if (c.tokens.length >= MAX_TOKENS) throw new Error('The board is full of tokens.');
        const token = cleanMonster(c, t, x, y, pickId(c, t.id, 't_'));
        c.tokens.push(token);
        store.save();
        sendToken(campaignId, token);
        return settled(campaignId, token);
      }

      // Put back a token exactly as it was (undo of a removal).
      case 'tokenRestore': {
        const t = msg.token || {};
        if (!ID_RE.test(t.id || '') || c.tokens.some((k) => k.id === t.id)) return;
        const x = clamp(num(t.x, c.board.w / 2), 0, c.board.w);
        const y = clamp(num(t.y, c.board.h / 2), 0, c.board.h);
        let token;
        if (t.kind === 'player') {
          const who = placing(session, player, msg);
          if (!who || who.id !== t.characterId) return;
          if (c.tokens.some((k) => k.kind === 'player' && k.characterId === who.id)) return;
          token = { ...playerToken(who, t.id), x, y, ...(dm ? { name: text(t.name, 60) || text(who.name, 60), hidden: Boolean(t.hidden) } : {}), size: clamp(num(t.size, 1), 0.5, 8),
            image: URL_RE.test(t.image || '') ? t.image : null, ...tokenLook(t), ...(dm ? {} : leftAt(c, who.id)) };
        } else {
          if (!dm) return;
          token = cleanMonster(c, t, x, y, t.id);
        }
        c.tokens.push(token);
        store.save();
        sendToken(campaignId, token);
        sendInitiative(campaignId);
        return settled(campaignId, token);
      }

      case 'tokenMove': {
        const token = c.tokens.find((k) => k.id === msg.id);
        if (!token || !canControl(session, token)) return;
        const walks = !dm && walled(c);
        let held = false;
        if (walks) held = walkToken(c, token, msg);
        else {
          trails.delete(token);
          token.x = clamp(num(msg.x, token.x), 0, c.board.w);
          token.y = clamp(num(msg.y, token.y), 0, c.board.h);
        }
        store.save();
        // A player learns how far the token got; the walls themselves are never sent.
        if (walks) send(session.ws, { type: 'tokenMove', id: token.id, x: token.x, y: token.y, held, live: Boolean(msg.live) });
        // The mover already shows the new position.
        each(campaignId, (s) => {
          if (isDM(s)) return { type: 'tokenMove', id: token.id, x: token.x, y: token.y };
          const v = viewToken(token, s, c);
          return v ? { type: 'tokenUpdate', token: v } : { type: 'tokenRemove', id: token.id };
        }, session.ws);
        if (!msg.live) return settled(campaignId, token);
        return c.sight.on && token.kind === 'player' ? lookAlong(campaignId, token, walks) : undefined;
      }

      case 'tokenUpdate': {
        const token = c.tokens.find((k) => k.id === msg.id);
        if (!token || !canControl(session, token)) return;
        const p = msg.patch || {};
        let visibilityChanged = false;
        if (p.size != null) token.size = clamp(num(p.size, token.size), 0.5, 8);
        if (p.image !== undefined && (p.image === null || URL_RE.test(p.image))) token.image = p.image;
        tokenLook(p, token);
        if (dm) {
          if (p.name != null) {
            const before = token.name;
            const mine = c.initiative.order.filter((e) => entryToken(c, e) === token);
            token.name = text(p.name, 60) || token.name;
            for (const e of mine) if (e.name === before) e.name = token.name;
          }
          if (p.hidden != null && Boolean(p.hidden) !== Boolean(token.hidden)) {
            token.hidden = Boolean(p.hidden);
            visibilityChanged = true;
          }
          if (token.kind === 'monster') {
            if (p.maxHp != null) token.maxHp = Math.max(0, Math.round(num(p.maxHp, token.maxHp)));
            if (p.hp != null) token.hp = clamp(Math.round(num(p.hp, token.hp)), 0, Math.max(token.maxHp, 9999));
            if (p.tempHp != null) token.tempHp = clamp(Math.round(num(p.tempHp, 0)), 0, 9999);
            if (p.ac != null) token.ac = text(p.ac, 12);
            if (COLOR_RE.test(p.color || '')) token.color = p.color;
          }
        }
        store.save();
        sendToken(campaignId, token);
        if (visibilityChanged || p.name != null) sendInitiative(campaignId);
        return visibilityChanged || p.size != null ? settled(campaignId, token) : undefined;
      }

      case 'tokenRemove': {
        const token = c.tokens.find((k) => k.id === msg.id);
        if (!token || !canControl(session, token)) return;
        const stay = c.effects.filter((f) => fxHolder(c, f) !== token); // what moved with it goes too
        const fewer = stay.length < c.effects.length;
        c.effects = stay;
        for (const e of c.initiative.order) if (entryToken(c, e) === token) e.goneHidden = entryHidden(c, e);
        c.tokens = c.tokens.filter((k) => k.id !== token.id);
        // A player who takes their token away and adds it again is back where it stood, not past a wall.
        if (token.kind === 'player') {
          c.left ||= {};
          if (dm) delete c.left[token.characterId];
          else c.left[token.characterId] = { x: token.x, y: token.y };
        }
        store.save();
        each(campaignId, () => ({ type: 'tokenRemove', id: token.id }));
        if (token.kind === 'player') {
          sightOf(c).polys.delete(token.id);
          if (c.sight.on) return refreshSight(campaignId);
        }
        return fewer ? sendEffects(campaignId) : undefined;
      }

      // ---------------- spell and attack effects ----------------

      case 'effect': {
        if (waiting(c, session) || Date.now() - (lastFx.get(session.token) || 0) < FX_GAP_MS) return;
        const e = cleanEffect(c, msg.effect, session);
        if (!e) return;
        remember(lastFx, session.token, Date.now());
        if (e.lasting) {
          if (c.effects.length >= MAX_EFFECTS) throw new Error('Too many effects are on the map. Remove some first.');
          c.effects.push(e);
          store.save();
        }
        return each(campaignId, (s) => {
          const v = viewEffect(e, s, c);
          return v ? { type: 'effect', effect: v } : null;
        });
      }

      // The campaign's own colours for the looks and schools; without a colour it goes back to the usual one.
      case 'effectColor': {
        if (!dm) return;
        const campaign = store.getCampaign(campaignId);
        if (!campaign || !(msg.all || FX_COLOR_KEYS.has(msg.key))) return;
        const colors = msg.all ? {} : { ...campaign.effectColors };
        if (!msg.all) {
          if (COLOR_RE.test(msg.color || '')) colors[msg.key] = msg.color;
          else delete colors[msg.key];
        }
        campaign.effectColors = colors;
        store.save();
        return each(campaignId, () => ({ type: 'effectColors', colors }));
      }

      case 'effectRemove': {
        const mine = (e) => dm || e.by === session.playerId;
        const left = c.effects.filter((e) => !(mine(e) && (msg.all || e.id === msg.id)));
        if (left.length === c.effects.length) return;
        c.effects = left;
        store.save();
        return sendEffects(campaignId);
      }

      // ---------------- image elements ----------------

      case 'elementAdd':
      case 'elementRestore': {
        const e = msg.element || {};
        const shape = e.kind === 'shape' || (!e.url && SHAPES.has(e.shape));
        if (!shape && !URL_RE.test(e.url || '')) return;
        if (c.elements.length >= MAX_ELEMENTS) throw new Error('The board has too many images.');
        if (action === 'elementRestore' && (!ID_RE.test(e.id || '') || c.elements.some((k) => k.id === e.id))) return;
        if (action === 'elementRestore' && e.by && e.by !== session.playerId && !dm) return;
        const id = action === 'elementRestore' ? e.id : pickId(c, e.id, 'e_');
        const el = cleanElement(c, e, session, id);
        const at = Number.isInteger(msg.index) ? clamp(msg.index, 0, c.elements.length) : c.elements.length;
        c.elements.splice(at, 0, el);
        store.save();
        each(campaignId, () => ({ type: 'elements', elements: c.elements }));
        if (el.fog) sendState(campaignId, true); // what players may see under it changed
        return undefined;
      }

      case 'elementUpdate': {
        const el = c.elements.find((k) => k.id === msg.id);
        if (!el || !canEditElement(session, el)) return;
        const p = msg.patch || {};
        const fogBefore = el.fog;
        if (p.x != null) el.x = clamp(num(p.x, el.x), -c.board.w, c.board.w * 2);
        if (p.y != null) el.y = clamp(num(p.y, el.y), -c.board.h, c.board.h * 2);
        if (p.w != null) el.w = clamp(num(p.w, el.w), 6, 6000);
        if (p.h != null) el.h = clamp(num(p.h, el.h), 6, 6000);
        if (p.rot != null) el.rot = cleanRot(p.rot);
        if (el.kind === 'shape') {
          if (COLOR_RE.test(p.fill || '')) el.fill = p.fill;
          if (COLOR_RE.test(p.stroke || '')) el.stroke = p.stroke;
          if (p.opacity != null) el.opacity = clamp(num(p.opacity, el.opacity), 0.05, 1);
          if (p.fog != null && dm && el.shape !== 'line') el.fog = Boolean(p.fog);
        }
        store.save();
        each(campaignId, () => ({ type: 'elementUpdate', element: el }), msg.live ? session.ws : null);
        if (!msg.live && (el.fog || fogBefore)) sendState(campaignId, true);
        return undefined;
      }

      case 'elementOrder': {
        const i = c.elements.findIndex((k) => k.id === msg.id);
        if (i < 0 || !canEditElement(session, c.elements[i])) return;
        const [el] = c.elements.splice(i, 1);
        const to = Number.isInteger(msg.index) ? clamp(msg.index, 0, c.elements.length) : (msg.to === 'back' ? 0 : c.elements.length);
        c.elements.splice(to, 0, el);
        store.save();
        return each(campaignId, () => ({ type: 'elements', elements: c.elements }));
      }

      case 'elementRemove': {
        const el = c.elements.find((k) => k.id === msg.id);
        if (!el || !canEditElement(session, el)) return;
        c.elements = c.elements.filter((k) => k.id !== el.id);
        store.save();
        each(campaignId, () => ({ type: 'elements', elements: c.elements }));
        if (el.fog) sendState(campaignId, true);
        return undefined;
      }

      // ---------------- walls, sight and exploration (DM) ----------------

      // The whole list at once, so drawing, cutting and undoing are all the same message.
      case 'walls': {
        if (!dm) return;
        remember(wallRevs, session.token, num(msg.rev));
        // What tokens saw from where they stand now is looked at again behind the new walls.
        const { cells } = sightOf(c);
        for (const s of c.sight.steps) if (s.loose) fillRuns(cells, s.runs, 0);
        c.sight.steps = c.sight.steps.filter((s) => !s.loose);
        c.sight.explored = pack(cells);
        c.sight.walls = cleanWalls(c, msg.walls);
        return refreshSight(campaignId);
      }

      // ---------------- the DM's notes on the map: never sent to players ----------------

      case 'note': {
        if (!dm || !ID_RE.test(msg.note?.id || '')) return;
        const note = { id: msg.note.id, x: clamp(num(msg.note.x), 0, c.board.w), y: clamp(num(msg.note.y), 0, c.board.h), text: text(msg.note.text, 4000) };
        if (!note.text) return;
        const at = c.notes.findIndex((n) => n.id === note.id);
        if (at >= 0) c.notes[at] = note;
        else if (c.notes.length >= MAX_NOTES) { sendNotes(campaignId); throw new Error(`A map holds up to ${MAX_NOTES} notes.`); }
        else c.notes.push(note);
        store.save();
        return sendNotes(campaignId);
      }
      case 'noteRemove': {
        if (!dm) return;
        c.notes = c.notes.filter((n) => n.id !== msg.id);
        store.save();
        return sendNotes(campaignId);
      }

      // Players open and close the doors they see, unless the DM keeps that to themself.
      case 'door': {
        if (dm) remember(wallRevs, session.token, num(msg.rev));
        else {
          if (!c.sight.on) return;
          if (c.sight.locked) throw new Error('Only the Dungeon Master opens doors here.');
          const door = doorsSeen(c, viewsFor(c, session)).find((d) => d.id === msg.id);
          if (!door || fogOf(c).some((f) => insideElement(f, (door.a[0] + door.b[0]) / 2, (door.a[1] + door.b[1]) / 2))) return;
        }
        const it = (h) => h.door && h.id === msg.id; // one door can lie in two walls on top of each other
        if (!c.sight.walls.some((w) => w.holes?.some(it))) return;
        c.sight.walls = c.sight.walls.map((w) => (w.holes?.some(it) ? { ...w, holes: w.holes.map((h) => (it(h) ? { ...h, open: Boolean(msg.open) } : h)) } : w));
        refreshSight(campaignId);
        for (const s of c.sight.steps) delete s.loose; // seen through a door is seen, whatever is drawn later
        return undefined;
      }

      // Areas players see through every wall.
      case 'reveals': {
        if (!dm) return;
        remember(wallRevs, session.token, num(msg.rev));
        c.sight.reveals = (Array.isArray(msg.reveals) ? msg.reveals : []).slice(0, MAX_REVEALS)
          .map((r) => ({ id: ID_RE.test(r?.id || '') ? r.id : newId('v_'), ...cleanBox(c, r) }))
          .filter((r) => r.w >= 2 && r.h >= 2);
        return refreshSight(campaignId);
      }

      case 'sight': {
        if (!dm) return;
        if (msg.on != null) c.sight.on = Boolean(msg.on);
        if (msg.shared != null) c.sight.shared = Boolean(msg.shared);
        if (msg.locked != null) c.sight.locked = Boolean(msg.locked);
        if (msg.memory != null) c.sight.memory = Boolean(msg.memory);
        return refreshSight(campaignId);
      }

      // Take back what was explored: the last step, an area, or everything.
      case 'explore': {
        if (!dm) return;
        const v = sightOf(c);
        if (msg.op === 'undo') {
          const step = c.sight.steps.pop();
          if (!step) return;
          fillRuns(v.cells, step.runs, step.add ? 0 : 1);
        } else {
          const area = msg.op === 'all' ? { x: 0, y: 0, ...c.board } : msg.op === 'area' ? cleanBox(c, msg) : null;
          if (!area) return;
          const runs = mark(v.cells, v.size, boxPoints(area), 0);
          if (!runs.length) return;
          c.sight.steps.push({ add: false, runs });
          if (c.sight.steps.length > MAX_STEPS) c.sight.steps.shift();
        }
        c.sight.explored = pack(v.cells);
        return refreshSight(campaignId, { exploring: false });
      }

      // ---------------- waiting room ----------------

      case 'admit': {
        if (!dm) return;
        c.admitted = Boolean(msg.on);
        store.save();
        each(campaignId, (s) => (isDM(s) ? { type: 'admitted', admitted: c.admitted } : null), null, true);
        return sendState(campaignId, true);
      }

      // ---------------- saved boards ----------------

      case 'saveBoard': {
        if (!dm) return;
        const name = text(msg.name, 60) || 'Untitled battle';
        const snapshot = {
          mode: c.mode, mapUrl: c.mapUrl, mapVideo: c.mapVideo || null, board: c.board, grid: c.grid,
          strokes: c.strokes, elements: c.elements, sight: { ...c.sight, steps: [] }, notes: c.notes,
          tokens: c.tokens.filter((t) => t.kind === 'monster')
        };
        const list = store.data.savedBoards;
        const existing = list.find((b) => b.campaignId === campaignId && b.name.toLowerCase() === name.toLowerCase());
        if (existing) Object.assign(existing, { snapshot: clone(snapshot), savedAt: Date.now() });
        else list.push({ id: newId('b_'), campaignId, name, savedAt: Date.now(), snapshot: clone(snapshot) });
        if (list.length > MAX_SAVED) list.splice(0, list.length - MAX_SAVED);
        store.save();
        return sendSaved(session);
      }

      case 'loadBoard': {
        if (!dm) return;
        const saved = store.data.savedBoards.find((b) => b.id === msg.id);
        if (!saved) throw new Error('That saved battle no longer exists.');
        applySaved(c, saved.snapshot);
        // Another battle: its own turn order, and nothing to undo from the one before.
        c.initiative = { ...c.initiative, order: [], turn: null, round: 0 };
        c.startedAt = Date.now();
        store.save();
        return sendState(campaignId);
      }

      // ---------------- drawings ----------------

      case 'stroke': {
        const stroke = cleanStroke({ ...msg.stroke, by: undefined }, session);
        if (!stroke || c.strokes.some((s) => s.id === stroke.id)) return;
        c.strokes.push(stroke);
        if (c.strokes.length > MAX_STROKES) c.strokes.splice(0, c.strokes.length - MAX_STROKES);
        store.save();
        return each(campaignId, () => ({ type: 'stroke', stroke }), session.ws);
      }

      // Put strokes back (undo of erase or clear).
      case 'strokesAdd': {
        const list = Array.isArray(msg.strokes) ? msg.strokes.slice(0, MAX_STROKES) : [];
        const have = new Set(c.strokes.map((s) => s.id));
        const added = [];
        for (const raw of list) {
          if (!dm && raw?.by && raw.by !== session.playerId) continue;
          const s = cleanStroke(raw, session);
          if (s && !have.has(s.id)) { c.strokes.push(s); have.add(s.id); added.push(s); }
        }
        if (!added.length) return;
        if (c.strokes.length > MAX_STROKES) c.strokes.splice(0, c.strokes.length - MAX_STROKES);
        store.save();
        return each(campaignId, () => ({ type: 'strokesAdd', strokes: added }));
      }

      case 'strokeRemove': {
        const ids = new Set(Array.isArray(msg.ids) ? msg.ids.slice(0, 500) : []);
        const removed = c.strokes.filter((s) => ids.has(s.id) && (dm || (s.by === session.playerId && !s.dm)));
        if (!removed.length) return;
        const gone = new Set(removed.map((s) => s.id));
        c.strokes = c.strokes.filter((s) => !gone.has(s.id));
        store.save();
        return each(campaignId, () => ({ type: 'strokeRemove', ids: [...gone] }));
      }

      case 'strokesClear': {
        if (!dm) return;
        c.strokes = [];
        store.save();
        return each(campaignId, () => ({ type: 'strokesClear' }));
      }

      case 'laser': {
        // Fading pointer: relayed live, never stored.
        const points = cleanPoints(msg.points).slice(0, 200);
        if (!points.length) return;
        return each(campaignId, () => ({
          type: 'laser',
          sid: text(msg.sid, 40),
          points,
          color: STROKE_COLOR_RE.test(msg.color || '') ? msg.color : '#ff5ccf',
          width: clamp(num(msg.width, 5), 1, 60),
          soft: Math.round(clamp(num(msg.soft, 45), 0, 100)),
          start: Boolean(msg.start)
        }), session.ws);
      }

      // ---------------- initiative ----------------

      case 'init': {
        if (!dm) return;
        const init = c.initiative;
        if (msg.op === 'collect') init.collecting = Boolean(msg.on);
        else if (msg.op === 'order' && Array.isArray(msg.ids)) {
          const byId = new Map(init.order.map((e) => [e.id, e]));
          const next = msg.ids.map((id) => byId.get(id)).filter(Boolean);
          for (const e of init.order) if (!next.includes(e)) next.push(e);
          init.order = next;
        } else if (msg.op === 'remove') {
          const i = init.order.findIndex((e) => e.id === msg.id);
          init.order = init.order.filter((e) => e.id !== msg.id);
          // Removing whoever's turn it is passes the turn on; past the end, a new round starts.
          if (i >= 0 && init.turn === msg.id) {
            if (i >= init.order.length && init.order.length) init.round = (init.round || 1) + 1;
            init.turn = (init.order[i] || init.order[0])?.id || null;
          }
          if (!init.order.length) init.round = 0;
        } else if (msg.op === 'next' || msg.op === 'prev') {
          if (init.order.length) {
            const i = init.order.findIndex((e) => e.id === init.turn);
            const step = msg.op === 'next' ? 1 : -1;
            const round = init.round || 1;
            if (i < 0) {
              init.turn = init.order[0].id;
              init.round = round;
            } else if (!(step < 0 && i === 0 && round <= 1)) { // nothing comes before the first turn of round 1
              const j = (i + step + init.order.length) % init.order.length;
              init.turn = init.order[j].id;
              init.round = round + (step > 0 && j === 0 ? 1 : step < 0 && i === 0 ? -1 : 0);
            }
          }
        } else if (msg.op === 'clear') {
          init.order = [];
          init.turn = null;
          init.round = 0;
        } else if (msg.op === 'edit') {
          const e = init.order.find((x) => x.id === msg.id);
          if (e) {
            if (msg.total != null) e.total = Math.round(num(msg.total, e.total));
            if (msg.name != null) entryToken(c, e); // keeps its token after the name changes
            if (msg.name != null) e.name = text(msg.name, 60) || e.name;
          }
        }
        store.save();
        return sendInitiative(campaignId);
      }

      default:
        return undefined;
    }
  }

  // Called for every recorded roll: while collecting, it joins the initiative order.
  function onRoll(campaignId, roll) {
    const c = get(campaignId);
    if (!c?.active || !c.initiative.collecting) return;
    const labelName = (roll.label || '').match(/^(.*?)\s*initiative$/i)?.[1]?.trim();
    const name = labelName || (roll.roller?.isDM ? (roll.label || 'Dungeon Master') : (roll.roller?.characterName || roll.roller?.playerName || '?'));
    const order = c.initiative.order.filter((e) => e.name !== name);
    const entry = { id: newId('i_'), name: text(name, 60), total: roll.total, secretRoll: Boolean(roll.hidden), kind: roll.roller?.isDM && !c.tokens.some((t) => t.kind === 'player' && t.name === name) ? 'monster' : 'player' };
    const at = order.findIndex((e) => e.total < entry.total);
    if (at < 0) order.push(entry);
    else order.splice(at, 0, entry);
    c.initiative.order = order;
    store.save();
    sendInitiative(campaignId);
  }

  // A player's token picture (or null for the plain crest) is applied to their tokens on the board.
  function onTokenImage(campaignId, characterId, url) {
    if (url) store.data.tokenImages[characterId] = url;
    else delete store.data.tokenImages[characterId];
    store.save();
    const c = get(campaignId);
    if (!c) return;
    for (const t of c.tokens) {
      if (t.kind === 'player' && t.characterId === characterId) {
        t.image = url;
        sendToken(campaignId, t);
      }
    }
  }

  function sendSaved(session) {
    const names = new Map(store.data.campaigns.map((x) => [x.id, x.name]));
    const boards = store.data.savedBoards
      .map((b) => ({ id: b.id, name: b.name, savedAt: b.savedAt, campaignId: b.campaignId,
        campaign: names.get(b.campaignId) || 'Another campaign', mode: b.snapshot.mode,
        monsters: b.snapshot.tokens.length, elements: b.snapshot.elements.length }))
      .sort((a, b) => (Number(b.campaignId === session.campaignId) - Number(a.campaignId === session.campaignId)) || b.savedAt - a.savedAt);
    each(session.campaignId, (s) => (s.token === session.token ? { type: 'savedBoards', boards } : null), null, true);
  }

  // Replace the board with a saved layout; players' own tokens stay where they can be.
  function applySaved(c, snap) {
    const players = c.tokens.filter((t) => t.kind === 'player');
    Object.assign(c, clone({
      mode: snap.mode, mapUrl: snap.mapUrl, mapVideo: MAP_VIDEO_RE.test(snap.mapVideo || '') ? snap.mapVideo : null,
      board: snap.board, grid: { ...DEFAULT_STYLE, ...snap.grid },
      strokes: snap.strokes || [], elements: snap.elements || [], effects: [], sight: { ...blankSight(), ...snap.sight }, notes: snap.notes || []
    }));
    c.left = {};
    sightCache.delete(c);
    const ids = new Set();
    const monsters = clone(snap.tokens || []).map((t) => {
      while (ids.has(t.id) || players.some((p) => p.id === t.id)) t.id = newId('t_');
      ids.add(t.id);
      return t;
    });
    c.tokens = [...monsters, ...players.map((t) => ({ ...t, x: clamp(t.x, 0, c.board.w), y: clamp(t.y, 0, c.board.h) }))];
  }

  return { handle, view: (campaignId, session) => view(get(campaignId), session), onRoll, onTokenImage };
}
