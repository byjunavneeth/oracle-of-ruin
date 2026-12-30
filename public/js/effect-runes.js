// Runes and the circles made of them. Drawn as lines, so they stay sharp at any zoom.
// Each rune is a path in a box from -0.5 to 0.5 across and -1 to 1 down.

const TAU = Math.PI * 2;

const RUNES = { // cut in stone: straight strokes
  magic: ['M0-1V1M0-1L.5-.45L0 .1', 'M-.4-1V1M-.4-1L.4-.2V1', 'M0-1V1M-.5-.6L0 0L.5-.6', 'M-.5-1L.5 1M.5-1L-.5 1M-.5 0H.5', 'M-.2-1V1M-.2-.7L.45-1M-.2-.1L.45-.4',
    'M-.4-1V1M.4-1V1M-.4-.3L.4 .3', 'M0-1L.5-.35L0 .3L-.5-.35ZM0 .3V1', 'M.4-1L-.4-.3L.4 .3L-.4 1', 'M0-1V1M-.45 .55L0 1L.45 .55M-.35-.3H.35', 'M-.5-1H.5M0-1V1M-.35 .25L.35-.15',
    'M-.4 1V-.4L0-1L.4-.4V1M-.4 .25H.4', 'M0-1V1M-.5-1L0-.45L.5-1M-.5 1L0 .45L.5 1'],
  // grown, not cut: stems, leaves and drops
  healing: ['M0 1V-.2M-.5-1C-.5-.45-.2-.2 0-.2C.2-.2 .5-.45 .5-1M0-1V-.6M-.45 .15C-.35 .5-.1 .6 0 .6C.1 .6 .35 .5 .45 .15', 'M0 1V-1M0 1C0 .3-.5 .3-.5-.35M0 1C0 .3 .5 .3 .5-.35', 'M0-1C.7-.3 .7 .4 0 1C-.7 .4-.7-.3 0-1M0-.35V.45', 'M0 1V-.6M-.5-.75C-.45-.1-.1 .05 0 .1C.1 .05 .45-.1 .5-.75M-.12-1L0-.85L.12-1',
    'M-.45 .75C-.2 .2 .2 .2 .45 .75M0 .33V-1M-.4-.45C-.2-.8 .2-.8 .4-.45', 'M.4-1C-.5-.75-.5-.1 0 0C.5 .1 .5 .75-.4 1', 'M0 1V-1M0-.4C.4-.5 .5-.8 .45-1M0 .1C-.4 0-.5-.3-.45-.5M0 .6C.4 .5 .5 .2 .45 0', 'M-.45 1C-.45-.2 .45-.2 .45 1M0 .1V-1M-.45-.35C-.4-.8-.1-.95 0-1C.1-.95 .4-.8 .45-.35']
};

const paths = {};
export const rune = (kind, i) => (paths[kind] ||= RUNES[kind].map((d) => new Path2D(d)))[i % RUNES[kind].length];

const ring = (p, r, x = 0, y = 0) => { p.moveTo(x + r, y); p.arc(x, y, r, 0, TAU); };
// Runes standing around a ring, their feet towards the middle.
const band = (p, kind, r, size, n, seed) => {
  for (let i = 0; i < n; i++) p.addPath(rune(kind, (i * 7 + Math.floor(seed) * 3 + ((i * i) % 5))), new DOMMatrix().rotate((i / n) * 360).translate(0, -r).scale(size, size));
};
const star = (p, r, n, step) => {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU - TAU / 4;
    const b = ((i + step) / n) * TAU - TAU / 4;
    p.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    p.lineTo(Math.cos(b) * r, Math.sin(b) * r);
  }
};
const ticks = (p, from, to, n, every = 1, far = to) => {
  for (let i = 0; i < n; i++) { const a = (i / n) * TAU; const e = i % every ? to : far; p.moveTo(Math.cos(a) * from, Math.sin(a) * from); p.lineTo(Math.cos(a) * e, Math.sin(a) * e); }
};

// The circles, of radius 1: [the lines, the runes]. n: how many points its star has.
const DESIGNS = {
  magic(l, r, n, seed) {
    ring(l, 1); ring(l, 0.975); ring(l, 0.79);
    ticks(l, 0.79, 0.765, n * 8, 4, 0.74);
    band(r, 'magic', 0.882, 0.058, 30, seed);
    star(l, 0.79, n, n > 6 ? 3 : 2);
    ring(l, 0.4); ring(l, 0.375);
    for (let i = 0; i < n; i++) { const a = (i / n) * TAU - TAU / 4; ring(l, 0.035, Math.cos(a) * 0.79, Math.sin(a) * 0.79); }
    band(r, 'magic', 0.6, 0.066, n, seed + 4);
    band(r, 'magic', 0.21, 0.09, 3, seed + 2);
  },
  seal(l, r, n, seed) { // a small one that floats by itself
    ring(l, 1); ring(l, 0.62);
    star(l, 0.62, 3 + (Math.floor(seed) % 3), 1);
    band(r, 'magic', 0.775, 0.105, 12, seed);
    band(r, 'magic', 0, 0.24, 1, seed);
  },
  healing(l, r, n, seed) { // a flower opening
    ring(l, 1); ring(l, 0.8);
    band(r, 'healing', 0.9, 0.066, 18, seed);
    for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU; const [x, y] = [Math.cos(a), Math.sin(a)]; for (const s of [-1, 1]) { l.moveTo(x * 0.1, y * 0.1); l.quadraticCurveTo(x * 0.45 - y * 0.24 * s, y * 0.45 + x * 0.24 * s, x * 0.78, y * 0.78); } }
    ring(l, 0.1);
    band(r, 'healing', 0.5, 0.075, 8, seed + 3);
  },
  bloom(l, r, n, seed) {
    ring(l, 1); ring(l, 0.72);
    band(r, 'healing', 0.86, 0.1, 8, seed);
    band(r, 'healing', 0, 0.4, 1, seed);
  },
  rim(l, r, n, seed) { // what stays of a circle of magic: a thin band of runes
    ring(l, 1); ring(l, 0.93);
    band(r, 'magic', 0.965, 0.024, 60, seed);
  },
  healingRim(l, r, n, seed) {
    ring(l, 1); ring(l, 0.92);
    band(r, 'healing', 0.96, 0.027, 48, seed);
  },
  halo(l, r) { // the sun's rim
    ring(l, 1); ring(l, 0.95);
    ticks(l, 1.02, 1.07, 48, 4, 1.17);
    ticks(l, 0.93, 0.88, 24, 2, 0.8);
  }
};
const made = new Map();
function design(kind, n, seed) {
  const key = `${kind}${n}${Math.floor(seed) % 5}`;
  if (!made.has(key)) { const pair = [new Path2D(), new Path2D()]; DESIGNS[kind](...pair, n, Math.floor(seed) % 5); made.set(key, pair); }
  return made.get(key);
}

// Draws one circle; g in board units. squash: seen from the side, lying across `tilt`. grow: 0..1 how much
// of it has been drawn. px: how big one screen pixel is.
export function drawCircle(g, { x, y, r, turn = 0, squash = 1, tilt = 0, grow = 1, alpha, kind, n = 7, seed = 0 }, color, pale, px) {
  if (alpha <= 0.01 || r <= 0) return;
  const [lines, runes] = design(kind, n, seed);
  g.save();
  g.translate(x, y);
  g.rotate(tilt);
  g.scale(squash, 1);
  g.rotate(turn);
  g.scale(r, r);
  const w = Math.max(px, r * 0.0055) / r;
  g.lineCap = g.lineJoin = 'round';
  const small = r / px < 34; // too small to read: the rings only
  for (const [c, wide, a] of [[color, 8, 0.09], [color, 3, 0.28], [pale, 1, 0.85]]) {
    g.strokeStyle = c;
    g.lineWidth = w * wide;
    g.globalAlpha = alpha * a;
    if (grow < 1) g.setLineDash([6.4 * grow, 7]); // every line is written from its start to its end
    g.stroke(lines);
    if (small || grow < 0.3) continue;
    if (grow < 1) g.setLineDash([(grow - 0.3) * 0.7, 7]);
    g.globalAlpha = Math.min(1, alpha * a * 1.25);
    g.stroke(runes);
  }
  g.restore();
}

// Runes standing in a row. list: { x, y, i, alpha }; h: half their height.
export function drawRow(g, kind, list, h, ang, color, pale, px) {
  const turn = Math.cos(ang) < -0.01 ? ang + Math.PI : ang; // never upside down
  for (const { x, y, i, alpha } of list) {
    if (alpha <= 0.01) continue;
    g.save();
    g.translate(x, y);
    g.rotate(turn);
    g.scale(h, h);
    g.lineCap = g.lineJoin = 'round';
    const w = Math.max(1.2 * px, h * 0.09) / h;
    for (const [c, wide, a] of [[color, 5, 0.16], [color, 2.4, 0.4], [pale, 1, 0.95]]) { g.strokeStyle = c; g.lineWidth = w * wide; g.globalAlpha = alpha * a; g.stroke(rune(kind, i)); }
    g.restore();
  }
}
