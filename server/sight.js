// Walls, line of sight and exploration: the geometry, without any state or networking.
//
// A wall is { id, a: [x, y], b: [x, y], holes?, solo? } in board units. A hole is a gap or a door in it:
// { id, t: [from, to], door?, open? } with from and to as parts (0..1) of its length. Gaps and open
// doors block nothing. solo: the wall is nothing but its door.
// What was explored is kept as a grid of cells over the board (a "mask"), packed into base64.

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round = (v) => Math.round(v * 10) / 10;
const MASK = 250; // cells along the longer side of the board

// The stretches of walls that stop sight: everything but gaps and open doors.
const solid = new WeakMap();
export function blocking(walls) {
  if (solid.has(walls)) return solid.get(walls);
  const out = [];
  for (const w of walls) {
    if (!w.holes?.length) { out.push(w); continue; }
    const at = (t) => [w.a[0] + (w.b[0] - w.a[0]) * t, w.a[1] + (w.b[1] - w.a[1]) * t];
    let from = 0;
    for (const h of [...w.holes].sort((p, q) => p.t[0] - q.t[0])) {
      if (h.door && !h.open) continue;
      if (h.t[0] > from + 1e-4) out.push({ a: at(from), b: at(h.t[0]) });
      from = Math.max(from, h.t[1]);
    }
    if (from < 1 - 1e-4) out.push({ a: at(from), b: w.b });
  }
  solid.set(walls, out);
  return out;
}

// Every door with its two ends. One lying in several walls on top of each other is one.
export function doorsIn(walls) {
  const all = new Map();
  const far = ([p, q]) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  for (const w of walls) {
    for (const h of w.holes || []) {
      if (!h.door) continue;
      const at = (t) => [round(w.a[0] + (w.b[0] - w.a[0]) * t), round(w.a[1] + (w.b[1] - w.a[1]) * t)];
      const d = all.get(h.id) || { id: h.id, open: Boolean(h.open), a: at(h.t[0]), b: at(h.t[1]) };
      const ends = [d.a, d.b, at(h.t[0]), at(h.t[1])];
      for (const p of ends) for (const q of ends) if (far([p, q]) > far([d.a, d.b]) + 0.5) [d.a, d.b] = [p, q];
      all.set(h.id, d);
    }
  }
  return [...all.values()];
}

// Where the eye of a token is. Standing right on a wall it looks from one side of it, the side it
// came from, instead of seeing both.
export function eye([x, y], walls, from = null) {
  let p = [x, y];
  for (let k = 0; k < 3; k++) {
    const w = blocking(walls).find(({ a, b }) => toSegment(p[0], p[1], a[0], a[1], b[0], b[1]) < 3);
    if (!w) break;
    const l = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) || 1;
    const n = [-(w.b[1] - w.a[1]) / l, (w.b[0] - w.a[0]) / l];
    const side = (q) => (q[0] - w.a[0]) * n[0] + (q[1] - w.a[1]) * n[1];
    const way = Math.sign((from && Math.abs(side(from)) > 1 && side(from)) || side(p)) || 1;
    const go = way * 4 - side(p);
    p = [p[0] + n[0] * go, p[1] + n[1] * go];
  }
  return p;
}

const toSegment = (x, y, ax, ay, bx, by) => {
  const dx = bx - ax;
  const dy = by - ay;
  const t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return Math.hypot(x - ax - dx * t, y - ay - dy * t);
};

// What can be seen from a point: a polygon of [x, y] around it, up to `reach` away (all of the board
// without it). `hit` tells whether any wall cut it short.
export function polygon([px, py], walls, board, reach = 0) {
  const ox = clamp(px, 1, board.w - 1);
  const oy = clamp(py, 1, board.h - 1);
  const segs = [];
  for (const w of blocking(walls)) {
    const [ax, ay] = w.a;
    const [bx, by] = w.b;
    const near = toSegment(ox, oy, ax, ay, bx, by);
    if (near < 0.5 || (reach && near > reach)) continue; // standing in the wall itself: it hides nothing
    // A hair longer at both ends, so that walls that nearly touch leave no slit.
    const l = Math.hypot(bx - ax, by - ay) || 1;
    const ex = ((bx - ax) / l) * 0.5;
    const ey = ((by - ay) / l) * 0.5;
    segs.push([ax - ex, ay - ey, bx + ex, by + ey]);
  }
  const hit = segs.length > 0;
  const { w, h } = board;
  segs.push([0, 0, w, 0], [w, 0, w, h], [w, h, 0, h], [0, h, 0, 0]);
  const angles = [];
  for (const [ax, ay, bx, by] of segs) {
    for (const [x, y] of [[ax, ay], [bx, by]]) {
      const t = Math.atan2(y - oy, x - ox);
      angles.push(t - 1e-5, t + 1e-5);
    }
  }
  if (reach) for (let i = 0; i < 72; i++) angles.push((i / 36 - 1) * Math.PI);
  angles.sort((a, b) => a - b);
  // Each wall is only tried against the rays inside the angle it covers.
  const n = angles.length;
  const best = new Float64Array(n).fill(reach || 1e6);
  const dx = angles.map(Math.cos);
  const dy = angles.map(Math.sin);
  const firstFrom = (t) => {
    let lo = 0;
    let hi = n;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (angles[mid] < t) lo = mid + 1; else hi = mid; }
    return lo;
  };
  for (const [ax, ay, bx, by] of segs) {
    const sx = bx - ax;
    const sy = by - ay;
    const across = (ax - ox) * sy - (ay - oy) * sx;
    const t0 = Math.atan2(ay - oy, ax - ox);
    let span = Math.atan2(by - oy, bx - ox) - t0;
    if (span > Math.PI) span -= 2 * Math.PI;
    if (span < -Math.PI) span += 2 * Math.PI;
    const from = Math.min(t0, t0 + span) - 3e-5;
    const to = Math.max(t0, t0 + span) + 3e-5;
    const test = (lo, hi) => {
      for (let i = firstFrom(lo); i < n && angles[i] <= hi; i++) {
        const den = dx[i] * sy - dy[i] * sx;
        if (Math.abs(den) < 1e-9) continue;
        const d = across / den;
        if (d < 0 || d >= best[i]) continue;
        const u = ((ax - ox) * dy[i] - (ay - oy) * dx[i]) / den;
        if (u >= 0 && u <= 1) best[i] = d;
      }
    };
    test(from, to);
    if (from < -Math.PI) test(from + 2 * Math.PI, Math.PI + 1);
    if (to > Math.PI) test(-Math.PI - 1, to - 2 * Math.PI);
  }
  const pts = angles.map((t, i) => [round(ox + dx[i] * best[i]), round(oy + dy[i] * best[i])]);
  // Points on a straight line between their neighbours say nothing new.
  const out = [];
  for (const p of pts) {
    const b = out[out.length - 1];
    if (b && Math.abs(b[0] - p[0]) < 0.2 && Math.abs(b[1] - p[1]) < 0.2) continue;
    const a = out[out.length - 2];
    if (a && toSegment(b[0], b[1], a[0], a[1], p[0], p[1]) < 0.15) out.pop();
    out.push(p);
  }
  return { points: out, hit };
}

export function inside(points, x, y) {
  let inIt = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, ay] = points[i];
    const [bx, by] = points[j];
    if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inIt = !inIt;
  }
  return inIt;
}

// Where a straight path first meets a wall: 0..1 along it, or null when it is clear.
export function firstHit([ax, ay], [bx, by], walls) {
  let best = null;
  const dx = bx - ax;
  const dy = by - ay;
  for (const { a, b } of blocking(walls)) {
    const sx = b[0] - a[0];
    const sy = b[1] - a[1];
    const den = dx * sy - dy * sx;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((a[0] - ax) * sy - (a[1] - ay) * sx) / den;
    const u = ((a[0] - ax) * dy - (a[1] - ay) * dx) / den;
    if (t > 1e-6 && t <= 1 && u >= 0 && u <= 1 && (best === null || t < best)) best = t;
  }
  return best;
}

// ---- the explored mask ----

export function maskSize(board) {
  const unit = Math.max(board.w, board.h) / MASK;
  return { unit, cols: Math.ceil(board.w / unit - 1e-9), rows: Math.ceil(board.h / unit - 1e-9) };
}

export function pack(cells) {
  const bytes = Buffer.alloc(Math.ceil(cells.length / 8));
  for (let i = 0; i < cells.length; i++) if (cells[i]) bytes[i >> 3] |= 1 << (i & 7);
  return bytes.toString('base64');
}

export function unpack(text, length) {
  const bytes = Buffer.from(String(text || ''), 'base64');
  const cells = new Uint8Array(length);
  for (let i = 0; i < length; i++) cells[i] = ((bytes[i >> 3] || 0) >> (i & 7)) & 1;
  return cells;
}

// Sets every cell whose middle lies in the polygon. Returns the cells that changed as runs
// [start, length, start, length...], which is all that undo needs.
export function mark(cells, { unit, cols, rows }, points, value = 1) {
  const runs = [];
  let top = Infinity;
  let bottom = -Infinity;
  for (const [, y] of points) { top = Math.min(top, y); bottom = Math.max(bottom, y); }
  const last = Math.min(rows - 1, Math.ceil(bottom / unit));
  for (let r = Math.max(0, Math.floor(top / unit)); r <= last; r++) {
    const y = (r + 0.5) * unit;
    const xs = [];
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const [ax, ay] = points[i];
      const [bx, by] = points[j];
      if ((ay > y) !== (by > y)) xs.push(((bx - ax) * (y - ay)) / (by - ay) + ax);
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const to = Math.min(cols - 1, Math.floor(xs[k + 1] / unit - 0.5));
      for (let c = Math.max(0, Math.ceil(xs[k] / unit - 0.5)); c <= to; c++) {
        const i = r * cols + c;
        if (cells[i] === value) continue;
        cells[i] = value;
        const n = runs.length;
        if (n && runs[n - 2] + runs[n - 1] === i) runs[n - 1] += 1;
        else runs.push(i, 1);
      }
    }
  }
  return runs;
}

export const fillRuns = (cells, runs, value) => {
  for (let i = 0; i + 1 < runs.length; i += 2) cells.fill(value, runs[i], runs[i] + runs[i + 1]);
};

// The same exploration on a board of other proportions.
export function resample(cells, from, to) {
  const out = new Uint8Array(to.cols * to.rows);
  for (let r = 0; r < to.rows; r++) {
    const sr = Math.min(from.rows - 1, Math.floor(((r + 0.5) / to.rows) * from.rows));
    for (let c = 0; c < to.cols; c++) out[r * to.cols + c] = cells[sr * from.cols + Math.min(from.cols - 1, Math.floor(((c + 0.5) / to.cols) * from.cols))];
  }
  return out;
}

export const boxPoints = ({ x, y, w, h }) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
