// How a player's token walks: never through a wall or a closed door. The DM's hand is not bound by this.
import { blocking } from './sight.js';

const CLEAR = 4; // how far from a wall a token stops, in board units
const EXTRA = 1.5; // walls count as this much longer, so that walls that nearly touch leave no slit

// The first wall a straight step from p to q would cross: { t, at, wall, n } with n pointing back to p's side.
function crossing(p, q, walls) {
  let best = null;
  for (const wall of blocking(walls)) {
    const { a, b } = wall;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!l) continue;
    const u = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    const side = (v) => (v[0] - a[0]) * -u[1] + (v[1] - a[1]) * u[0];
    const s = side(p);
    const e = side(q);
    if (Math.abs(s) < 1e-9 || s * e > 0) continue; // starting right on a wall (put there by the DM) it may leave either way
    const t = s / (s - e);
    if (best && t >= best.t) continue;
    const at = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
    const along = (at[0] - a[0]) * u[0] + (at[1] - a[1]) * u[1];
    if (along < -EXTRA || along > l + EXTRA) continue;
    const way = Math.sign(s);
    best = { t, at, u, n: [-u[1] * way, u[0] * way] };
  }
  return best;
}

export const canStep = (p, q, walls) => !crossing(p, q, walls);

function offWalls([x, y], walls) {
  return blocking(walls).every(({ a, b }) => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t) >= 1;
  });
}

// From p towards q: up to a wall, then along it. `path` holds every point where the way bends, p first.
export function walk(p, q, walls, board) {
  const keep = ([x, y]) => [Math.max(0, Math.min(board.w, x)), Math.max(0, Math.min(board.h, y))];
  const path = [p];
  let here = p;
  let goal = keep(q);
  let blocked = false;
  for (let k = 0; k < 4; k++) {
    const hit = crossing(here, goal, walls);
    if (!hit) { path.push(goal); here = goal; break; }
    blocked = true;
    let next = keep([hit.at[0] + hit.n[0] * CLEAR, hit.at[1] + hit.n[1] * CLEAR]);
    if (crossing(here, next, walls)) { // a tight corner: only as far as the straight way goes
      const l = Math.hypot(hit.at[0] - here[0], hit.at[1] - here[1]);
      const f = Math.max(0, l - CLEAR) / (l || 1);
      next = [here[0] + (hit.at[0] - here[0]) * f, here[1] + (hit.at[1] - here[1]) * f];
      path.push(next);
      here = next;
      break;
    }
    path.push(next);
    const rest = (goal[0] - next[0]) * hit.u[0] + (goal[1] - next[1]) * hit.u[1];
    here = next;
    goal = keep([next[0] + hit.u[0] * rest, next[1] + hit.u[1] * rest]);
    if (Math.abs(rest) < 0.5) break;
  }
  return { at: here, path, blocked };
}

// Where a token of this size rests near p: the closest place of the grid that is not behind a wall.
export function settle(p, size, { grid, board, sight }) {
  const { size: cell, ox = 0, oy = 0, snap = 'auto', show } = grid;
  if (!show || snap === 'off') return p;
  const odd = size < 1 || Math.round(size) % 2 === 1;
  const off = snap === 'center' || (snap === 'auto' && odd) ? cell / 2 : 0;
  const near = (v, o) => Math.round((v - off - o) / cell) * cell + off + o;
  const x = near(p[0], ox);
  const y = near(p[1], oy);
  const spots = [];
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) spots.push([x + i * cell, y + j * cell]);
  return spots.filter(([a, b]) => a >= 0 && b >= 0 && a <= board.w && b <= board.h)
    .sort((a, b) => Math.hypot(a[0] - p[0], a[1] - p[1]) - Math.hypot(b[0] - p[0], b[1] - p[1]))
    .find((s) => canStep(p, s, sight.walls) && offWalls(s, sight.walls)) || p;
}
