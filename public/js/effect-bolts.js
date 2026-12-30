// Lightning. A bolt runs from one thing to another: the caster's hand to a creature, on to the next one,
// to a wall, into the ground. It feels its way there, then current runs down that same path several times,
// each time weaker, while the path drifts a little; what it struck is left crawling with sparks.
// Positions are board units, times are milliseconds.

const TAU = Math.PI * 2;
const rnd = (a = 1, b = 0) => b + Math.random() * (a - b);
const LEADER = 45; // how long it takes to get there

// A jagged path from a to b. most: how far it may stray.
function jag(a, b, step, most = Infinity) {
  let pts = [a, b];
  let off = Math.min(Math.hypot(b.x - a.x, b.y - a.y) * 0.13, most);
  for (let i = 0; i < 7 && Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) > step; i++) {
    const out = [pts[0]];
    for (let j = 1; j < pts.length; j++) {
      const p = pts[j - 1];
      const q = pts[j];
      const l = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      const o = rnd(-off, off);
      const k = rnd(0.35, 0.65);
      out.push({ x: p.x + (q.x - p.x) * k - ((q.y - p.y) / l) * o, y: p.y + (q.y - p.y) * k + ((q.x - p.x) / l) * o }, q);
    }
    pts = out;
    off *= 0.56;
  }
  return pts;
}

export class Bolts {
  constructor() { this.list = []; this.glow = 0; }

  // Sends one from a to b. w: thickness; tight: how far it may stray; free: crosses open ground, not cut off at walls.
  strike(a, b, now, cell, { w = 1, tight = Infinity, free = false, hold = 1, forks = 3 } = {}) {
    const pts = jag(a, b, cell * 0.16, tight * 0.8);
    const arms = [];
    const far = Math.hypot(b.x - a.x, b.y - a.y);
    const branch = (from, count, deep, thick) => {
      for (let i = 0; i < count; i++) {
        const j = Math.floor(rnd(from.length * 0.12, from.length * 0.8));
        const p = from[j];
        const q = from[Math.min(from.length - 1, j + 4)];
        const way = Math.atan2(q.y - p.y, q.x - p.x) + rnd(0.3, 0.8) * (Math.random() < 0.5 ? -1 : 1); // onward, not back
        const l = Math.min(far * rnd(0.1, 0.32) * (deep ? 0.5 : 1), tight * rnd(0.7, 1.4), cell * 3);
        const arm = jag(p, { x: p.x + Math.cos(way) * l, y: p.y + Math.sin(way) * l }, cell * 0.14);
        arms.push({ pts: arm, w: thick, at: j / from.length });
        if (!deep && Math.random() < 0.6) branch(arm, 1, true, thick * 0.6);
      }
    };
    branch(pts, forks, false, w * 0.45);
    // The first stroke, then the ones that follow it down the same path.
    const beats = [LEADER];
    for (let i = 0, t = LEADER; i < 1 + rnd(3) * hold; i++) beats.push(t += rnd(55, 130));
    this.list.push({ pts, arms, w, free, born: now, beats, last: beats.at(-1), drift: rnd(TAU), cell });
  }

  // A short spark along a line of points, close to a surface.
  crawl(pts, now, cell, w = 0.35) {
    this.list.push({ pts: pts.map((p, i) => (i && i < pts.length - 1 ? { x: p.x + rnd(-0.09, 0.09) * cell, y: p.y + rnd(-0.09, 0.09) * cell } : p)), arms: [], w, free: false, born: now - LEADER, beats: [LEADER, LEADER + rnd(30, 70)], last: LEADER + 60, drift: rnd(TAU), cell, small: true });
  }

  // How bright a bolt burns now.
  power(b, now) {
    const age = now - b.born;
    if (age < LEADER) return 0.3;
    let sum = 0;
    b.beats.forEach((t, i) => { if (age >= t) sum += Math.exp(-(age - t) / (b.small ? 35 : 60)) * (i ? 0.75 : 1); });
    return Math.min(1.15, sum + (b.small ? 0 : 0.16 * Math.exp(-Math.max(0, age - b.last) / 90)));
  }

  step(now) {
    this.list = this.list.filter((b) => now - b.born < b.last + (b.small ? 90 : 260));
    this.glow = Math.min(1, this.list.reduce((s, b) => s + (b.small ? 0 : this.power(b, now) * b.w * 0.5), 0));
  }

  // colors: [wide glow, near glow, channel, heart] as [r, g, b] 0..1; clip(g) keeps it on this side of the walls.
  draw(g, now, colors, alpha, clip) {
    const css = ([r, gr, b], a) => `rgba(${Math.round(r * 255)},${Math.round(gr * 255)},${Math.round(b * 255)},${a})`;
    for (const free of [true, false]) {
      const list = this.list.filter((b) => b.free === free);
      if (!list.length) continue;
      g.save();
      if (!free) clip(g);
      for (const b of list) {
        const p = this.power(b, now) * alpha;
        const age = now - b.born;
        const done = Math.min(1, age / LEADER);
        const sway = Math.min(age / 400, 1) * b.cell * 0.09;
        const line = (pts, upTo) => {
          g.beginPath();
          const n = Math.max(2, Math.ceil(pts.length * upTo));
          for (let i = 0; i < n && i < pts.length; i++) {
            const loose = Math.sin((i / (pts.length - 1)) * Math.PI) * sway; // held at both ends
            const x = pts[i].x + Math.sin(i * 0.55 + b.drift) * loose;
            const y = pts[i].y + Math.cos(i * 0.47 + b.drift * 2) * loose;
            if (i) g.lineTo(x, y); else g.moveTo(x, y);
          }
          g.stroke();
        };
        [[0.62, 0.07], [0.2, 0.26], [0.075, 0.8], [0.03, 1]].forEach(([wide, a], i) => {
          g.strokeStyle = css(colors[i], Math.min(1, a * p));
          g.lineWidth = b.cell * wide * b.w * (0.75 + 0.25 * p);
          line(b.pts, done);
          if (i === 0) return;
          for (const arm of b.arms) {
            if (arm.at > done) continue;
            const fade = Math.exp(-Math.max(0, age - LEADER) / 150); // the side arms go first
            g.strokeStyle = css(colors[i], Math.min(1, a * p * fade));
            for (const [k, thick] of [[1, 0.6], [0.55, 1]]) { g.lineWidth = b.cell * wide * arm.w * thick; line(arm.pts, k); }
          }
        });
      }
      g.restore();
    }
  }
}
