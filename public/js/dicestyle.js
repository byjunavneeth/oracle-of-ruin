// Dice drawn in the browser: the ready-made dice, a player's own design (finish, pattern, colours,
// number font), and the two dice of a d100 (tens 00-90, ones 0-9).
//
// The shapes come from dicemodels.js, the same for every design, so the look never changes a result.
// Each face gets its own square in a picture drawn here, with the face's number upright in it, and the
// rest of the die (the bevelled edges) gets plain body colour or pattern.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { dieModel, faceMaps } from './dicemodels.js';

export const FINISHES = [
  ['plastic', 'Plastic'], ['matte', 'Matte'], ['satin', 'Satin'], ['metal', 'Metallic'], ['chrome', 'Chrome'],
  ['pearl', 'Pearl'], ['glass', 'Glass'], ['frosted', 'Frosted'], ['gem', 'Gem'], ['glow', 'Glowing numbers'],
];
export const PATTERNS = [
  ['solid', 'Plain'], ['marble', 'Marble'], ['speckle', 'Speckled'], ['swirl', 'Swirl'], ['galaxy', 'Galaxy'],
  ['bands', 'Agate bands'], ['wood', 'Wood'], ['scales', 'Dragon scales'], ['smoke', 'Smoke'], ['lava', 'Lava'],
  ['crackle', 'Crackle stone'], ['image', 'My picture'],
];
// How dice go away after a roll.
export const FADE_STYLES = [
  ['dust', 'Turn to dust'], ['burn', 'Burn away'], ['shatter', 'Shatter'], ['sparkle', 'Sparkle out'],
  ['melt', 'Melt'], ['ascend', 'Rise up'], ['fade', 'Simple fade'],
];
export const DICE_FONTS = [
  ['cinzel', 'Cinzel', "700 {px}px Cinzel, Georgia, serif"],
  ['decorative', 'Cinzel Decorative', "900 {px}px 'Cinzel Decorative', Cinzel, Georgia, serif"],
  ['garamond', 'Garamond', "600 {px}px 'EB Garamond', Georgia, serif"],
  ['sans', 'Plain', "800 {px}px system-ui, 'Segoe UI', Arial, sans-serif"],
  ['mono', 'Typewriter', "700 {px}px 'Courier New', monospace"],
];
const HEX = /^#[0-9a-f]{6}$/i;

export const DEFAULT_DESIGN = {
  finish: 'plastic', pattern: 'marble', body: '#2b1a4a', accent: '#e3bd62',
  numbers: '#f6e7b0', font: 'decorative', outline: true, outlineColor: '#120a1a', engraved: true, image: null,
  numberSize: 1, patternScale: 1, seed: 0, fadeStyle: 'dust', fadeColor: '',
};

// The ready-made dice, drawn the same way.
export const SKIN_LOOKS = {
  red: { finish: 'plastic', pattern: 'solid', body: '#b3122a', accent: '#5c0614', numbers: '#ffffff', font: 'sans', outline: false, outlineColor: '#000000', engraved: true },
  white: { finish: 'plastic', pattern: 'solid', body: '#efeae2', accent: '#c8c2d4', numbers: '#2a1d3a', font: 'sans', outline: false, outlineColor: '#000000', engraved: true },
  yellow: { finish: 'plastic', pattern: 'solid', body: '#e6b412', accent: '#8a5e00', numbers: '#2b1a00', font: 'sans', outline: false, outlineColor: '#000000', engraved: true },
  silver: { finish: 'metal', pattern: 'solid', body: '#c9ced6', accent: '#7d8596', numbers: '#1c2230', font: 'sans', outline: false, outlineColor: '#000000', engraved: true },
  tiedye: { finish: 'plastic', pattern: 'swirl', body: '#ff4fb6', accent: '#4fb6ff', numbers: '#ffffff', font: 'sans', outline: true, outlineColor: '#2a0a3a', engraved: false },
};

export function cleanDesign(d = {}) {
  const pick = (v, list, fallback) => (list.some(([k]) => k === v) ? v : fallback);
  const hex = (v, fallback) => (HEX.test(v || '') ? v.toLowerCase() : fallback);
  return {
    finish: pick(d.finish, FINISHES, DEFAULT_DESIGN.finish),
    pattern: pick(d.pattern, PATTERNS, DEFAULT_DESIGN.pattern),
    body: hex(d.body, DEFAULT_DESIGN.body),
    accent: hex(d.accent, DEFAULT_DESIGN.accent),
    numbers: hex(d.numbers, DEFAULT_DESIGN.numbers),
    font: pick(d.font, DICE_FONTS, DEFAULT_DESIGN.font),
    outline: d.outline !== false && d.outline !== 'false' && d.outline != null ? Boolean(d.outline) : false,
    outlineColor: hex(d.outlineColor, DEFAULT_DESIGN.outlineColor),
    engraved: Boolean(d.engraved),
    image: typeof d.image === 'string' && /^\/uploads\/dice_[a-f0-9]{16}\.(png|jpg|webp|gif)$/.test(d.image) ? d.image : null,
    numberSize: num(d.numberSize, 0.6, 1.5, 1),
    patternScale: num(d.patternScale, 0.4, 2.5, 1),
    seed: Math.round(num(d.seed, 0, 999999, 0)),
    fadeStyle: pick(d.fadeStyle, FADE_STYLES, DEFAULT_DESIGN.fadeStyle),
    fadeColor: HEX.test(d.fadeColor || '') ? d.fadeColor.toLowerCase() : '',
  };
}
function num(v, lo, hi, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n * 100) / 100)) : fallback;
}

// What each face says. role: 'tens' / 'ones' for the two dice of a d100.
function faceLabel(dieType, value, role) {
  if (role === 'tens') return String((value % 10) * 10).padStart(2, '0');
  if (role === 'ones') return String(value % 10);
  return String(value);
}

// ---------------------------------------------------------------------------
// Models and the layout of each die's faces
// ---------------------------------------------------------------------------
const LABEL_SIZE = { d4: 0.36, d6: 0.95, d8: 0.62, d10: 0.62, d12: 0.78, d20: 0.6 };
const layoutCache = new Map();

// Which triangles make up each numbered face, and new texture coordinates that give every face
// a square of its own (number upright) and the bevels a square of plain body.
function faceLayout(model, dieType, faceMap) {
  if (layoutCache.has(dieType)) return layoutCache.get(dieType);
  model.updateMatrixWorld(true);
  const meshes = [];
  model.traverse((n) => { if (n.isMesh && n.geometry?.attributes?.position) meshes.push(n); });

  const faces = Object.entries(faceMap).map(([value, f]) => ({
    value: Number(value),
    normal: new THREE.Vector3(...f.normal).normalize(),
    points: [],
  }));
  const all = [];
  const work = meshes.map((mesh) => {
    const geo = (mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone());
    const pos = geo.attributes.position;
    const world = [];
    for (let i = 0; i < pos.count; i++) world.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld));
    all.push(...world);
    const triFace = [];
    const a = new THREE.Vector3(); const b = new THREE.Vector3(); const n = new THREE.Vector3();
    for (let t = 0; t < pos.count; t += 3) {
      a.subVectors(world[t + 1], world[t]);
      b.subVectors(world[t + 2], world[t]);
      n.crossVectors(a, b);
      if (n.lengthSq() < 1e-14) { triFace.push(-1); continue; }
      n.normalize();
      let best = -1; let bestDot = 0.985;
      faces.forEach((f, i) => { const d = n.dot(f.normal); if (d > bestDot) { bestDot = d; best = i; } });
      triFace.push(best);
      if (best >= 0) faces[best].points.push(world[t], world[t + 1], world[t + 2]);
    }
    return { mesh, geo, world, triFace };
  });
  const dieCenter = all.reduce((s, p) => s.add(p), new THREE.Vector3()).multiplyScalar(1 / Math.max(1, all.length));
  let dieRadius = 0;
  for (const p of all) dieRadius = Math.max(dieRadius, p.distanceTo(dieCenter));

  // Each face: its centre, size, and which way is "up" for its number.
  for (const f of faces) {
    const c = f.points.reduce((s, p) => s.add(p), new THREE.Vector3()).multiplyScalar(1 / Math.max(1, f.points.length));
    f.center = c;
    let R = 0;
    let far = null; let farD = -1;
    for (const p of f.points) {
      const d = p.distanceTo(c);
      R = Math.max(R, d);
      // the face's corner farthest from the die's middle (a d10's point); else farthest from the face's middle
      const score = dieType === 'd10' ? p.distanceTo(dieCenter) : d + p.x * 1e-6 + p.y * 1e-7;
      if (score > farD) { farD = score; far = p; }
    }
    f.R = R || 1;
    let up;
    if (dieType === 'd6') {
      up = Math.abs(f.normal.y) > 0.7 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0);
    } else {
      up = far ? far.clone().sub(c) : new THREE.Vector3(0, 1, 0);
    }
    up.addScaledVector(f.normal, -up.dot(f.normal));
    if (up.lengthSq() < 1e-10) up = new THREE.Vector3(1, 0, 0).addScaledVector(f.normal, -f.normal.x);
    f.up = up.normalize();
    f.right = new THREE.Vector3().crossVectors(f.up, f.normal).normalize();
  }
  // d4: each corner carries a number (the value of the face opposite it), printed near that corner
  // on the three faces that meet there, pointing at it.
  if (dieType === 'd4') {
    for (const f of faces) {
      let apex = null; let low = Infinity;
      for (const p of all) { const d = p.clone().sub(dieCenter).dot(f.normal); if (d < low) { low = d; apex = p; } }
      f.apex = apex;
    }
  }

  const cols = Math.ceil(Math.sqrt(faces.length + 1));
  const S = 0.94; // how much of its square a face fills
  for (const w of work) {
    const uv = new Float32Array(w.world.length * 2);
    for (let t = 0; t < w.world.length; t += 3) {
      const fi = w.triFace[t / 3];
      let cell; let c; let right; let up; let R;
      if (fi >= 0) {
        const f = faces[fi];
        cell = fi; c = f.center; right = f.right; up = f.up; R = f.R;
      } else {
        // bevel: a plain square, mapped flat along its own triangle
        cell = faces.length;
        const n = new THREE.Vector3().crossVectors(new THREE.Vector3().subVectors(w.world[t + 1], w.world[t]), new THREE.Vector3().subVectors(w.world[t + 2], w.world[t])).normalize();
        up = Math.abs(n.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
        up.addScaledVector(n, -up.dot(n)).normalize();
        right = new THREE.Vector3().crossVectors(up, n).normalize();
        c = dieCenter; R = dieRadius;
      }
      const col = cell % cols; const row = Math.floor(cell / cols);
      for (let k = 0; k < 3; k++) {
        const d = w.world[t + k].clone().sub(c);
        const x = d.dot(right) / (2 * R) * S;
        const y = d.dot(up) / (2 * R) * S;
        uv[(t + k) * 2] = (col + 0.5 + x) / cols;
        uv[(t + k) * 2 + 1] = 1 - (row + 0.5 - y) / cols;
      }
    }
    w.geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    w.geo.computeVertexNormals();
  }

  const layout = {
    dieType, cols, faces,
    geometries: work.map((w) => w.geo),
    // Where each face's numbers go, in the face's own units (R = 1), for a set of labels.
    ops(labelOf) {
      const size = LABEL_SIZE[dieType] || 0.6;
      return faces.map((f, i) => {
        if (dieType === 'd4') {
          return {
            cell: i,
            items: faces.filter((g) => g !== f).map((g) => {
              const a = g.apex.clone().sub(f.center);
              const ax = a.dot(f.right) / f.R; const ay = a.dot(f.up) / f.R;
              return { text: labelOf(g.value), x: ax * 0.56, y: ay * 0.56, angle: Math.atan2(ax, ay), size };
            }),
          };
        }
        return { cell: i, items: [{ text: labelOf(f.value), x: 0, y: dieType === 'd10' ? -0.12 : 0, angle: 0, size }] };
      });
    },
  };
  layoutCache.set(dieType, layout);
  return layout;
}

// ---------------------------------------------------------------------------
// Patterns (drawn once per design into a tile)
// ---------------------------------------------------------------------------
function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function noise2(seed) {
  const r = rng(seed);
  const P = new Uint8Array(512);
  const base = [...Array(256).keys()].sort(() => r() - 0.5);
  for (let i = 0; i < 512; i++) P[i] = base[i & 255];
  const G = new Float32Array(256).map(() => r());
  const fade = (t) => t * t * (3 - 2 * t);
  const v = (x, y) => {
    const xi = Math.floor(x); const yi = Math.floor(y);
    const xf = x - xi; const yf = y - yi;
    const h = (a, b) => G[P[(P[a & 255] + b) & 511] & 255];
    const u = fade(xf); const w = fade(yf);
    const a = h(xi, yi) + (h(xi + 1, yi) - h(xi, yi)) * u;
    const b = h(xi, yi + 1) + (h(xi + 1, yi + 1) - h(xi, yi + 1)) * u;
    return a + (b - a) * w;
  };
  return (x, y, oct = 5) => {
    let s = 0; let amp = 0.5; let f = 1; let norm = 0;
    for (let o = 0; o < oct; o++) { s += amp * v(x * f, y * f); norm += amp; amp *= 0.5; f *= 2.03; }
    return s / norm;
  };
}
const rgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

function patternTile(design, size = 384) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const body = rgb(design.body); const accent = rgb(design.accent);
  // the pattern changes with its own settings only (and the Randomise button's seed)
  const seed = hashString([design.pattern, design.body, design.accent, design.seed || 0].join('|'));
  const r = rng(seed);
  if (design.pattern === 'solid' || design.pattern === 'image' || design.pattern === 'scales') {
    if (design.pattern === 'scales') return scalesTile(c, g, design, size);
    g.fillStyle = design.body;
    g.fillRect(0, 0, size, size);
    return c;
  }
  const n = noise2(seed);
  // cell (Voronoi) helper for lava and crackle: distance to the nearest cell border, and the cell's own random value
  const CELL = 46;
  const pts = new Map();
  const pt = (cx, cy) => {
    const k = `${cx},${cy}`;
    if (!pts.has(k)) { const rr = rng(hashString(`${seed}:${k}`)); pts.set(k, [(cx + rr()) * CELL, (cy + rr()) * CELL, rr()]); }
    return pts.get(k);
  };
  const cells = (x, y) => {
    const cx = Math.floor(x / CELL); const cy = Math.floor(y / CELL);
    let d1 = Infinity; let d2 = Infinity; let best = null;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const q = pt(cx + i, cy + j);
      const d = Math.hypot(q[0] - x, q[1] - y);
      if (d < d1) { d2 = d1; d1 = d; best = q; } else if (d < d2) d2 = d;
    }
    return { edge: d2 - d1, cellRand: best[2] };
  };
  const img = g.createImageData(size, size);
  const light = mix(body, [255, 255, 255], 0.25);
  const dark = mix(body, [0, 0, 0], 0.55);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let col;
      if (design.pattern === 'marble') {
        const cloud = n(x / 90, y / 90, 4);
        const t = Math.abs(Math.sin((x / 70 + y / 160 + n(x / 60, y / 60, 5) * 6.5) * Math.PI));
        const vein = 1 - smooth(0.0, 0.16, t);
        const fine = 1 - smooth(0.0, 0.05, Math.abs(Math.sin((x / 45 - y / 120 + n(x / 40 + 7, y / 40, 4) * 5) * Math.PI)));
        col = mix(mix(body, light, cloud * 0.45), accent, Math.min(1, vein * 0.9 + fine * 0.35));
      } else if (design.pattern === 'speckle') {
        const grain = n(x / 14, y / 14, 3);
        col = mix(mix(body, dark, 0.25), light, grain * 0.4);
      } else if (design.pattern === 'swirl') {
        const cx = x - size / 2; const cy = y - size / 2;
        const a = Math.atan2(cy, cx); const d = Math.hypot(cx, cy);
        const t = (Math.sin(a * 3 + d / 26 + n(x / 50, y / 50, 4) * 7) + 1) / 2;
        const third = mix(body, accent, 0.5).map((v, i) => [255, 220, 120][i] * 0.5 + v * 0.5);
        col = t < 0.5 ? mix(body, third, t * 2) : mix(third, accent, (t - 0.5) * 2);
      } else if (design.pattern === 'bands') {
        // agate: wavy rings around a point off the tile
        const d = Math.hypot(x - size * 0.2, y - size * 0.85) + n(x / 55, y / 55, 4) * 60;
        const t = (Math.sin(d / 9) + 1) / 2;
        const t2 = (Math.sin(d / 3.2) + 1) / 2;
        col = mix(mix(body, accent, smooth(0.25, 0.75, t)), light, t2 * 0.18);
      } else if (design.pattern === 'wood') {
        const d = Math.hypot((x - size * 0.5) * 0.18, y - size * 1.4) + n(x / 30, y / 120, 4) * 18;
        const ring = (Math.sin(d / 3.4) + 1) / 2;
        const grain = n(x / 3, y / 60, 3);
        col = mix(mix(body, accent, smooth(0.3, 0.9, ring) * 0.85), dark, grain * 0.25);
      } else if (design.pattern === 'smoke') {
        const wx = n(x / 80, y / 80, 4) * 4; const wy = n(x / 80 + 5, y / 80 + 9, 4) * 4;
        const f = n(x / 70 + wx, y / 70 + wy, 6);
        col = mix(mix(body, dark, 0.25), accent, smooth(0.42, 0.8, f) * 0.9);
      } else if (design.pattern === 'lava' || design.pattern === 'crackle') {
        const { edge, cellRand } = cells(x, y);
        const glowT = 1 - smooth(0, design.pattern === 'lava' ? 9 : 3.5, edge);
        if (design.pattern === 'lava') {
          const plate = mix(mix(body, [8, 4, 6], 0.55), dark, cellRand * 0.4);
          col = mix(plate, mix(accent, [255, 240, 200], glowT * glowT * 0.6), glowT);
        } else {
          const plate = mix(body, light, (cellRand - 0.5) * 0.5 + n(x / 25, y / 25, 3) * 0.2);
          col = mix(plate, accent, glowT * 0.9);
        }
      } else { // galaxy
        const base = mix(body, [6, 4, 14], 0.6);
        const neb = Math.pow(n(x / 70, y / 70, 6), 2.2) * 2.2;
        const neb2 = Math.pow(n(x / 40 + 11, y / 40 + 3, 5), 3) * 1.6;
        col = mix(mix(base, accent, clamp01(neb)), mix(body, [255, 255, 255], 0.2), clamp01(neb2 * 0.5));
      }
      const i = (y * size + x) * 4;
      img.data[i] = col[0]; img.data[i + 1] = col[1]; img.data[i + 2] = col[2]; img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  if (design.pattern === 'speckle') {
    for (let k = 0; k < size * 9; k++) {
      const pick = r();
      g.fillStyle = pick < 0.55 ? design.accent : pick < 0.8 ? 'rgba(255,255,255,0.85)' : 'rgba(0,0,0,0.6)';
      g.beginPath();
      g.arc(r() * size, r() * size, 0.4 + r() * r() * 2.4, 0, Math.PI * 2);
      g.fill();
    }
  }
  if (design.pattern === 'galaxy') {
    for (let k = 0; k < size * 1.6; k++) {
      const big = r() < 0.06;
      g.fillStyle = `rgba(255,255,255,${0.35 + r() * 0.65})`;
      g.beginPath();
      g.arc(r() * size, r() * size, big ? 1 + r() * 1.3 : 0.3 + r() * 0.6, 0, Math.PI * 2);
      g.fill();
    }
  }
  return c;
}

function scalesTile(c, g, design, size) {
  const accent = rgb(design.accent);
  const dark = mix(rgb(design.body), [0, 0, 0], 0.55);
  g.fillStyle = design.body;
  g.fillRect(0, 0, size, size);
  const R = 26;
  for (let row = -1; row * R * 0.62 < size + R; row++) {
    for (let col = -1; col * R * 1.6 < size + R; col++) {
      const cx = col * R * 1.6 + (row % 2 ? R * 0.8 : 0); const cy = row * R * 0.62;
      const grd = g.createRadialGradient(cx, cy + R * 0.55, R * 0.05, cx, cy + R * 0.2, R);
      grd.addColorStop(0, `rgb(${mix(accent, [255, 255, 255], 0.3).map(Math.round)})`);
      grd.addColorStop(0.65, design.body);
      grd.addColorStop(1, `rgb(${dark.map(Math.round)})`);
      g.fillStyle = grd;
      g.beginPath();
      g.arc(cx, cy, R, 0, Math.PI);
      g.closePath();
      g.fill();
      g.strokeStyle = `rgba(${dark.map(Math.round)},0.8)`;
      g.lineWidth = 1.5;
      g.stroke();
    }
  }
  return c;
}

const imageCache = new Map();
function loadImage(url) {
  if (!imageCache.has(url)) {
    imageCache.set(url, new Promise((resolve) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => resolve(null);
      im.src = url;
    }));
  }
  return imageCache.get(url);
}

// ---------------------------------------------------------------------------
// The picture on a die, and its material
// ---------------------------------------------------------------------------
function fontFor(design, px) {
  const f = DICE_FONTS.find(([k]) => k === design.font) || DICE_FONTS[0];
  return f[2].replace('{px}', Math.round(px));
}

async function paint(layout, design, labelOf) {
  const SIZE = 1024;
  const cols = layout.cols;
  const cell = SIZE / cols;
  const map = document.createElement('canvas');
  map.width = map.height = SIZE;
  const g = map.getContext('2d');
  const bump = document.createElement('canvas');
  bump.width = bump.height = SIZE;
  const b = bump.getContext('2d');
  b.fillStyle = '#ffffff';
  b.fillRect(0, 0, SIZE, SIZE);
  // glowing numbers: the numbers alone on black, used as the light they give off
  const glow = design.finish === 'glow' ? document.createElement('canvas') : null;
  if (glow) {
    glow.width = glow.height = SIZE;
    const gg = glow.getContext('2d');
    gg.fillStyle = '#000000';
    gg.fillRect(0, 0, SIZE, SIZE);
  }

  try { await document.fonts.load(fontFor(design, 64), '0123456789'); } catch { /* use a fallback */ }
  const tile = patternTile(design);
  const picture = design.pattern === 'image' && design.image ? await loadImage(design.image) : null;
  const r = rng(hashString(design.body + design.accent + layout.dieType + (design.seed || 0)));
  const cells = layout.faces.length + 1;
  for (let i = 0; i < cells; i++) {
    const x0 = (i % cols) * cell; const y0 = Math.floor(i / cols) * cell;
    g.save();
    g.beginPath();
    g.rect(x0, y0, cell, cell);
    g.clip();
    const scale = design.patternScale || 1;
    if (picture) {
      const s = Math.max(cell / picture.width, cell / picture.height) * 1.15 * scale;
      g.drawImage(picture, x0 + (cell - picture.width * s) / 2, y0 + (cell - picture.height * s) / 2, picture.width * s, picture.height * s);
    } else {
      // a different part of the pattern on each face
      const s = Math.max((cell * 1.05) / tile.width, (cell * 1.6 * scale) / tile.width);
      g.drawImage(tile, x0 - r() * (tile.width * s - cell), y0 - r() * (tile.height * s - cell), tile.width * s, tile.height * s);
    }
    g.restore();
  }
  // the numbers
  const Rpx = cell * 0.94 / 2;
  for (const op of layout.ops(labelOf)) {
    const cx = (op.cell % cols + 0.5) * cell; const cy = (Math.floor(op.cell / cols) + 0.5) * cell;
    for (const it of op.items) {
      const px = it.size * Rpx * (it.text.length > 1 ? 0.78 : 1) * (design.numberSize || 1);
      const targets = [[g, false], [b, true]];
      if (glow) targets.push([glow.getContext('2d'), false]);
      for (const [ctx, isBump] of targets) {
        ctx.save();
        ctx.translate(cx + it.x * Rpx, cy - it.y * Rpx);
        ctx.rotate(it.angle);
        ctx.font = fontFor(design, px);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        if (isBump) {
          ctx.fillStyle = '#000000';
          ctx.lineWidth = px * 0.06;
          ctx.strokeStyle = '#000000';
          ctx.strokeText(it.text, 0, px * 0.04);
        } else if (design.outline) {
          ctx.lineJoin = 'round';
          ctx.lineWidth = Math.max(2, px * 0.14);
          ctx.strokeStyle = design.outlineColor;
          ctx.strokeText(it.text, 0, px * 0.04);
          ctx.fillStyle = design.numbers;
        } else {
          ctx.fillStyle = design.numbers;
        }
        ctx.fillText(it.text, 0, px * 0.04);
        // 6 and 9 are underlined so they can be told apart
        if (it.text === '6' || it.text === '9') {
          const w = ctx.measureText(it.text).width * 0.8;
          ctx.fillRect(-w / 2, px * 0.42, w, Math.max(2, px * 0.08));
        }
        ctx.restore();
      }
    }
  }
  return { map, bump, glow };
}

const envCache = new WeakMap();
function envFor(renderer) {
  if (!renderer) return null;
  if (!envCache.has(renderer)) {
    const pm = new THREE.PMREMGenerator(renderer);
    envCache.set(renderer, pm.fromScene(new RoomEnvironment(), 0.04).texture);
    pm.dispose();
  }
  return envCache.get(renderer);
}

const textureCache = new Map(); // design + die + labels -> Promise<{ map, bump }> (textures)
function texturesFor(layout, design, role) {
  const key = `${JSON.stringify(design)}|${layout.dieType}|${role || ''}`;
  if (!textureCache.has(key)) {
    if (textureCache.size > 40) { // the longest unused goes; dice still on the table simply load it again
      const [old, pictures] = textureCache.entries().next().value;
      textureCache.delete(old);
      pictures.then((t) => { for (const x of Object.values(t)) x?.dispose(); }).catch(() => {});
    }
    textureCache.set(key, paint(layout, design, (v) => faceLabel(layout.dieType, v, role)).then(({ map, bump, glow }) => {
      const m = new THREE.CanvasTexture(map);
      m.colorSpace = THREE.SRGBColorSpace;
      m.anisotropy = 4;
      const bm = new THREE.CanvasTexture(bump);
      let gm = null;
      if (glow) { gm = new THREE.CanvasTexture(glow); gm.colorSpace = THREE.SRGBColorSpace; }
      return { map: m, bump: bm, glow: gm };
    }));
  } else { // used again: back to the end of the queue
    const kept = textureCache.get(key);
    textureCache.delete(key);
    textureCache.set(key, kept);
  }
  return textureCache.get(key);
}

async function makeMaterial(layout, design, role, renderer) {
  const { map, bump, glow } = await texturesFor(layout, design, role);
  const env = envFor(renderer);
  const base = { map, envMap: env, side: THREE.DoubleSide };
  if (design.engraved) Object.assign(base, { bumpMap: bump, bumpScale: 2.2 });
  const looks = {
    plastic: { roughness: 0.32, metalness: 0, clearcoat: 0.6, clearcoatRoughness: 0.2, envMapIntensity: 0.55 },
    matte: { roughness: 0.82, metalness: 0, clearcoat: 0, envMapIntensity: 0.3 },
    metal: { roughness: 0.28, metalness: 1, clearcoat: 0.25, clearcoatRoughness: 0.3, envMapIntensity: 1.25 },
    pearl: { roughness: 0.3, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.15, iridescence: 0.9, iridescenceIOR: 1.35,
      sheen: 0.6, sheenColor: new THREE.Color(design.accent), envMapIntensity: 0.8 },
    glass: { roughness: 0.06, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05, transparent: true, opacity: 0.74, envMapIntensity: 1.1 },
    satin: { roughness: 0.55, metalness: 0, clearcoat: 0.3, clearcoatRoughness: 0.5, envMapIntensity: 0.45 },
    chrome: { roughness: 0.07, metalness: 1, clearcoat: 0.6, clearcoatRoughness: 0.05, envMapIntensity: 1.7 },
    frosted: { roughness: 0.55, metalness: 0, clearcoat: 0.35, clearcoatRoughness: 0.6, transparent: true, opacity: 0.84, envMapIntensity: 0.9 },
    gem: { roughness: 0.03, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.02, transparent: true, opacity: 0.66,
      iridescence: 0.45, iridescenceIOR: 1.6, specularIntensity: 1, envMapIntensity: 1.6 },
    glow: { roughness: 0.4, metalness: 0, clearcoat: 0.4, clearcoatRoughness: 0.3, envMapIntensity: 0.4,
      emissive: new THREE.Color('#ffffff'), emissiveMap: glow, emissiveIntensity: 1.8 },
  };
  return new THREE.MeshPhysicalMaterial({ ...base, ...(looks[design.finish] || looks.plastic) });
}

// A die's visual drawn from a design: the model's wrapper (already scaled for the table) with its
// meshes given the remapped faces and the new material.
export async function drawnDie(template, dieType, design, role, renderer) {
  const layout = faceLayout(dieModel(dieType), dieType, faceMaps()[dieType]);
  const material = await makeMaterial(layout, design, role, renderer);
  const visual = template.clone(true);
  let i = 0;
  visual.traverse((n) => {
    if (n.isMesh) {
      n.geometry = layout.geometries[Math.min(i, layout.geometries.length - 1)];
      n.material = material;
      i++;
    }
  });
  visual.userData.dieColor = design.body;
  return visual;
}

// ---------------------------------------------------------------------------
// Dissolving: a die breaks apart into glowing specks of its own colour
// ---------------------------------------------------------------------------
function addDissolve(material, uniforms) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uDissolve = uniforms.progress;
    shader.uniforms.uEdgeColor = uniforms.edgeColor;
    shader.uniforms.uNoiseScale = uniforms.noiseScale;
    shader.uniforms.uMode = uniforms.mode;
    shader.uniforms.uChar = uniforms.char;
    shader.uniforms.uEdgeGain = uniforms.edgeGain;
    shader.uniforms.uHeight = uniforms.height;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vDisPos;\nvarying float vDisY;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDisPos = position;\nvDisY = (modelMatrix * vec4(transformed, 1.0)).y;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uDissolve;
uniform vec3 uEdgeColor;
uniform float uNoiseScale;
uniform float uMode;
uniform float uChar;
uniform float uEdgeGain;
uniform vec2 uHeight;
varying vec3 vDisPos;
varying float vDisY;
float disHash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float disNoise(vec3 p) {
  vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(disHash(i), disHash(i + vec3(1, 0, 0)), f.x), mix(disHash(i + vec3(0, 1, 0)), disHash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(disHash(i + vec3(0, 0, 1)), disHash(i + vec3(1, 0, 1)), f.x), mix(disHash(i + vec3(0, 1, 1)), disHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
float disN = 0.62 * disNoise(vDisPos * uNoiseScale) + 0.38 * disNoise(vDisPos * uNoiseScale * 2.7);
if (uMode > 0.5) {
  float h = clamp((vDisY - uHeight.x) / max(0.001, uHeight.y - uHeight.x), 0.0, 1.0);
  disN = mix(disN, uMode < 1.5 ? 1.0 - h : h, 0.72);
}
if (uDissolve > 0.0 && disN < uDissolve) discard;`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
if (uDissolve > 0.0) {
  float edge = 1.0 - smoothstep(uDissolve, uDissolve + 0.07, disN);
  gl_FragColor.rgb *= 1.0 - uChar * clamp(uDissolve * 1.8, 0.0, 0.85);
  gl_FragColor.rgb += uEdgeColor * (edge * uEdgeGain + uDissolve * 0.7);
}`);
  };
  material.customProgramCacheKey = () => 'oracle-dissolve-2';
  material.needsUpdate = true;
}

// Gives every mesh of a die its own material copy wired for dissolving (and its shadow too).
export function prepareDissolve(visual, noiseScale) {
  const uniforms = {
    progress: { value: 0 },
    edgeColor: { value: new THREE.Color('#ffffff') },
    noiseScale: { value: noiseScale || 1 },
    mode: { value: 0 },
    char: { value: 0 },
    edgeGain: { value: 3 },
    height: { value: new THREE.Vector2(0, 1) },
  };
  visual.userData.dissolve = uniforms;
  visual.traverse((n) => {
    if (!n.isMesh || !n.material) return;
    n.material = n.material.clone();
    addDissolve(n.material, uniforms);
    n.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    addDissolve(n.customDepthMaterial, uniforms);
  });
  return uniforms;
}

// Each way of going away: how the die is eaten (noise size, top-down / bottom-up), the specks
// (how many, how fast, up / out, gravity, size, twinkle), the light, and the die's own movement.
const FADE_LOOKS = {
  dust: { noise: 1, mode: 0, specks: 1, up: [0.9, 2.7], out: [0.5, 1.6], gravity: 0, size: 0.2, glow: 0.75, edge: 3, char: 0, eat: [0.08, 0.72] },
  burn: { noise: 0.7, mode: 0, specks: 1.1, up: [1.6, 3.2], out: [0.2, 0.7], gravity: -0.6, size: 0.15, glow: 0.95, edge: 5, char: 0.8, eat: [0.06, 0.78], color: '#ff7a1a' },
  shatter: { noise: 0.3, mode: 0, specks: 0.75, up: [1.5, 3.5], out: [2.4, 4.8], gravity: 7, size: 0.36, glow: 0.45, edge: 2, char: 0, eat: [0.02, 0.4] },
  sparkle: { noise: 2.4, mode: 0, specks: 1.4, up: [0.2, 0.9], out: [0.3, 1.3], gravity: 0, size: 0.26, glow: 0.65, edge: 2.4, char: 0, eat: [0.1, 0.7], twinkle: true },
  melt: { noise: 1.3, mode: 1, specks: 0.6, up: [-0.1, 0.4], out: [0.5, 1.2], gravity: 2, size: 0.17, glow: 0.5, edge: 2.6, char: 0, eat: [0.05, 0.85], sink: 1 },
  ascend: { noise: 1, mode: 2, specks: 1, up: [2.4, 4.2], out: [0.05, 0.4], gravity: 0, size: 0.2, glow: 1.15, edge: 3, char: 0, eat: [0.15, 0.75], rise: 2.4 },
};
const MAX_SPECKS = 3200;

// Starts the going-away of some dice. opts: { style, color, duration }. Returns a controller:
// update() each frame (true when finished), and stop() to clean up early.
export function startFade(scene, objects, { style = 'dust', color = '', duration = 2000 } = {}) {
  const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const look = !calm && FADE_LOOKS[style];
  const start = performance.now();
  const total = look ? duration : 600;
  const parts = [];
  const perDie = look ? Math.max(30, Math.min(Math.round(260 * look.specks), Math.floor(MAX_SPECKS / Math.max(1, objects.length)))) : 0;
  for (const obj of objects) {
    obj.updateMatrixWorld(true);
    const base = new THREE.Color(color || (look && look.color) || obj.userData.dieColor || '#ffffff');
    const bright = base.clone().lerp(new THREE.Color('#ffffff'), 0.18).multiplyScalar(1.25);
    // a light that glows: very dark colours are lifted to mid-brightness, keeping their hue
    const hsl = {};
    bright.getHSL(hsl);
    if (hsl.l < 0.5) bright.setHSL(hsl.h, Math.max(hsl.s, 0.35), 0.5);
    const box = new THREE.Box3().setFromObject(obj);
    const center = box.getCenter(new THREE.Vector3());
    const u = obj.userData.dissolve;
    if (u && look) {
      u.edgeColor.value.copy(bright).multiplyScalar(1.2);
      u.noiseScale.value = (obj.userData.noiseScale || u.noiseScale.value) * look.noise;
      u.mode.value = look.mode;
      u.char.value = look.char;
      u.edgeGain.value = look.edge;
      u.height.value.set(box.min.y, box.max.y);
    }
    const part = { obj, center, color: bright, y0: obj.position.y, sy0: obj.scale.y, size: obj.scale.x };
    if (look) Object.assign(part, makeSpecks(scene, obj, center, perDie, look, bright));
    parts.push(part);
  }

  const update = () => {
    const t = Math.min(1, (performance.now() - start) / total);
    for (const p of parts) {
      if (!look) {
        p.obj.traverse((n) => { if (n.material) { n.material.transparent = true; n.material.opacity = Math.max(0, 1 - t); } });
        continue;
      }
      const eat = Math.min(1, Math.max(0, (t - look.eat[0]) / look.eat[1]));
      const u = p.obj.userData.dissolve;
      if (u) u.progress.value = eat <= 0 ? 0 : 0.02 + eat * 1.02;
      if (look.sink) { p.obj.position.y = p.y0 - eat * look.sink * 0.9; p.obj.scale.y = p.sy0 * (1 - eat * 0.45); }
      if (look.rise) p.obj.position.y = p.y0 + eat * eat * look.rise;
      p.glow.material.opacity = look.glow * Math.sin(Math.min(1, t / 0.9) * Math.PI) ** 1.3;
      p.glow.position.y = (look.rise ? p.obj.position.y : p.center.y);
      p.glow.scale.setScalar((3.4 + t * 2.2) * p.size);
      const pos = p.specks.geometry.attributes.position;
      const col = p.specks.geometry.attributes.color;
      for (let k = 0; k < p.count; k++) {
        const age = t - p.born[k];
        const life = age <= 0 ? 0 : Math.max(0, 1 - age / (1.05 - p.born[k]));
        const sec = Math.max(0, age) * (total / 1000);
        pos.setXYZ(k,
          p.start[k * 3] + p.vel[k * 3] * sec,
          p.start[k * 3 + 1] + p.vel[k * 3 + 1] * sec - 0.5 * look.gravity * sec * sec,
          p.start[k * 3 + 2] + p.vel[k * 3 + 2] * sec);
        let a = age <= 0 ? 0 : Math.min(1, age * 8) * life;
        if (look.twinkle) a *= 0.35 + 0.65 * Math.abs(Math.sin(sec * 14 + k * 1.7));
        col.setXYZ(k, p.color.r * a, p.color.g * a, p.color.b * a);
      }
      pos.needsUpdate = true;
      col.needsUpdate = true;
    }
    return t >= 1;
  };
  const stop = () => {
    for (const p of parts) {
      if (p.specks) {
        scene.remove(p.specks, p.glow);
        p.specks.geometry.dispose();
        p.specks.material.dispose();
        p.glow.material.dispose();
      }
    }
  };
  return { update, stop, objects };
}

function makeSpecks(scene, obj, center, count, look, color) {
  const tris = [];
  obj.traverse((n) => {
    if (!n.isMesh) return;
    const pos = n.geometry.attributes.position;
    const idx = n.geometry.index;
    tris.push({ n, pos, idx, triCount: idx ? idx.count / 3 : pos.count / 3 });
  });
  const start = new Float32Array(count * 3);
  const vel = new Float32Array(count * 3);
  const born = new Float32Array(count);
  const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const p = new THREE.Vector3();
  const rnd = Math.random;
  const span = (r) => r[0] + rnd() * (r[1] - r[0]);
  for (let k = 0; k < count && tris.length; k++) {
    const t = tris[Math.floor(rnd() * tris.length)];
    const tri = Math.floor(rnd() * t.triCount);
    for (let j = 0; j < 3; j++) {
      const vi = t.idx ? t.idx.getX(tri * 3 + j) : tri * 3 + j;
      v[j].fromBufferAttribute(t.pos, vi).applyMatrix4(t.n.matrixWorld);
    }
    let a = rnd(); let b = rnd();
    if (a + b > 1) { a = 1 - a; b = 1 - b; }
    p.copy(v[0]).addScaledVector(v[1].clone().sub(v[0]), a).addScaledVector(v[2].clone().sub(v[0]), b);
    start.set([p.x, p.y, p.z], k * 3);
    const out = p.clone().sub(center).setY(0).normalize().multiplyScalar(span(look.out));
    vel.set([out.x, span(look.up), out.z], k * 3);
    // top-down melting frees specks from the top first; rising frees them from the bottom
    const h = look.mode ? Math.min(1, Math.max(0, (p.y - center.y + 1.2) / 2.4)) : rnd();
    born[k] = look.eat[0] + (look.mode === 1 ? 1 - h : h) * look.eat[1] * 0.85 * (look.mode ? 1 : rnd());
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(start.slice(), 3));
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  const specks = new THREE.Points(geo, new THREE.PointsMaterial({
    size: look.size, map: glowTexture(), vertexColors: true, transparent: true,
    blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true,
  }));
  specks.frustumCulled = false;
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture(), color, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false,
  }));
  glow.position.copy(center);
  glow.scale.setScalar(4.2);
  scene.add(specks, glow);
  return { specks, glow, start, vel, born, count };
}

let glowTex = null;
function glowTexture() {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.25, 'rgba(255,255,255,0.75)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  glowTex = new THREE.CanvasTexture(c);
  return glowTex;
}

// Gives back what the graphics card holds for one die. Its shape and pictures are shared, so they stay.
export function freeDie(object) {
  object.traverse((n) => {
    if (n.material) (Array.isArray(n.material) ? n.material : [n.material]).forEach((m) => m.dispose?.());
    n.customDepthMaterial?.dispose?.();
  });
}

// ---------------------------------------------------------------------------
// The designer's preview: one die turning slowly
// ---------------------------------------------------------------------------
let previewRenderer = null; // one for every time the designer opens: a browser allows a page only a few

export class DicePreview {
  constructor(canvas) {
    if (!previewRenderer) {
      previewRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      previewRenderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      previewRenderer.outputColorSpace = THREE.SRGBColorSpace;
    }
    this.renderer = previewRenderer;
    this.canvas = this.renderer.domElement;
    this.canvas.className = canvas.className;
    this.canvas.setAttribute('aria-label', canvas.getAttribute('aria-label') || '');
    canvas.replaceWith(this.canvas);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
    this.camera.position.set(0, 1.2, 6.2);
    this.camera.lookAt(0, 0, 0);
    this.scene.add(new THREE.HemisphereLight(0xfff2ff, 0x2a1240, 2.2));
    const key = new THREE.DirectionalLight(0xffffff, 2.4);
    key.position.set(3, 6, 5);
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xe7a6ff, 1);
    fill.position.set(-4, 2, -3);
    this.scene.add(fill);
    this.holder = new THREE.Group();
    this.scene.add(this.holder);
    this.token = 0;
    this.running = true;
    const loop = (t) => {
      if (!this.running) return;
      requestAnimationFrame(loop);
      this.size();
      this.holder.rotation.y = t / 2600;
      this.holder.rotation.x = Math.sin(t / 3100) * 0.5 + 0.35;
      if (this.fade && this.fade.update()) {
        this.fade.stop();
        this.fade = null;
        this.holder.visible = false;
        setTimeout(() => { this.holder.visible = true; this.afterFade?.(); }, 450);
      }
      this.renderer.render(this.scene, this.camera);
    };
    requestAnimationFrame(loop);
  }

  size() {
    const w = this.canvas.clientWidth; const h = this.canvas.clientHeight;
    if (!w || !h || (this.w === w && this.h === h)) return;
    this.w = w; this.h = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  // dieType: d4 ... d20, or d100 (shows the tens and ones dice). skin: a ready-made skin, or 'custom'.
  async show(dieType, skin, design) {
    const token = ++this.token;
    const pieces = dieType === 'd100' ? [['d10', 'tens'], ['d10', 'ones']] : [[dieType, null]];
    const made = [];
    for (const [type, role] of pieces) {
      const model = dieModel(type);
      model.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(model);
      const scale = 2.1 / Math.max(...box.getSize(new THREE.Vector3()).toArray());
      const center = box.getCenter(new THREE.Vector3());
      const wrap = new THREE.Group();
      model.scale.setScalar(scale);
      model.position.copy(center).multiplyScalar(-scale);
      wrap.add(model);
      const look = skin === 'custom' ? design : { ...SKIN_LOOKS[skin], image: null };
      const visual = await drawnDie(wrap, type, look, role, this.renderer);
      visual.userData.dieColor = look.body;
      visual.userData.noiseScale = scale * 2.4;
      prepareDissolve(visual, scale * 2.4);
      made.push(visual);
    }
    if (token !== this.token || !this.running) return made.forEach(freeDie);
    this.empty();
    made.forEach((v, i) => {
      if (made.length > 1) { v.position.x = i ? 1.15 : -1.15; v.scale.setScalar(0.85); }
      this.holder.add(v);
    });
  }

  empty() {
    this.fade?.stop();
    this.fade = null;
    this.holder.children.forEach(freeDie);
    this.holder.clear();
  }

  // Plays a fade-away on the preview die, then shows it again.
  playFade(style, color, redraw) {
    if (this.fade) return;
    const dice = [...this.holder.children];
    if (!dice.length) return;
    this.holder.updateMatrixWorld(true);
    this.afterFade = redraw;
    this.fade = startFade(this.scene, dice, { style, color });
  }

  dispose() {
    this.running = false;
    this.empty();
    this.canvas.remove();
  }
}
