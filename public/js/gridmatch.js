// Finding the grid printed on a battle-map picture.
//
// A grid line is a thin line, darker or lighter than both its sides, that runs right across the map. Every
// pixel is scored by how much it stands out from its own surroundings, so a faint line in a dark room counts
// as much as a bold one in the light. The scores are added up along each column and row, and the spacing is
// the one whose evenly spaced lines stand out most in both directions together. The lines found are then
// measured one by one, so the size is exact enough to stay on them from one side of the map to the other.
const SIDE = 2400; // the picture is looked at this large at most
const TILE = 32; // the surroundings a pixel is compared with
const SURE = 18; // how far a real grid stands out; planks, tiles and walls stay below 13

function brightness(img, W, H) {
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, W, H);
  const { data } = g.getImageData(0, 0, W, H);
  const L = new Float32Array(W * H);
  for (let i = 0, p = 0; i < L.length; i++, p += 4) L[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  return L;
}

// How strongly each column (step 1) or row (step W) looks like a line: above zero for a dark one, below for a light one.
function profile(L, W, H, across) {
  const step = across ? 1 : W;
  const D = 2; // compared with what lies this far to each side
  const R = new Float32Array(W * H);
  for (let y = across ? 0 : D; y < (across ? H : H - D); y++) {
    for (let x = across ? D : 0; x < (across ? W - D : W); x++) {
      const i = y * W + x;
      const v = L[i];
      const a = L[i - D * step];
      const b = L[i + D * step];
      const dark = Math.min(a, b) - v;
      const light = v - Math.max(a, b);
      R[i] = dark > 0 ? dark : light > 0 ? -light : 0;
    }
  }
  const out = new Float64Array(across ? W : H);
  for (let ty = 0; ty < H; ty += TILE) {
    for (let tx = 0; tx < W; tx += TILE) {
      const y1 = Math.min(H, ty + TILE);
      const x1 = Math.min(W, tx + TILE);
      let sum = 0;
      for (let y = ty; y < y1; y++) for (let x = tx, i = y * W + tx; x < x1; x++, i++) sum += Math.abs(R[i]);
      const usual = sum / ((y1 - ty) * (x1 - tx)) + 0.4;
      for (let y = ty; y < y1; y++) {
        for (let x = tx, i = y * W + tx; x < x1; x++, i++) out[across ? x : y] += Math.max(-2.5, Math.min(2.5, R[i] / usual));
      }
    }
  }
  const n = across ? H : W;
  for (let i = 0; i < out.length; i++) out[i] /= n;
  return out;
}

// One kind of line (dark or light) out of a profile, with single huge lines (walls) held down.
function lines(raw, sign) {
  const n = raw.length;
  const p = Float64Array.from(raw, (v) => Math.max(0, v * sign));
  const full = p.slice();
  const top = Float64Array.from(p).sort()[Math.floor(n * 0.985)] || 0;
  for (let i = 0; i < n; i++) p[i] = Math.min(p[i], top);
  const s = new Float64Array(n);
  for (let i = 1; i < n - 1; i++) s[i] = (p[i - 1] + 2 * p[i] + p[i + 1]) / 4;
  let mean = 0;
  for (const v of s) mean += v / n;
  let dev = 0;
  for (const v of s) dev += (v - mean) ** 2 / n;
  return { s, full, n, mean, dev: Math.sqrt(dev) || 1e9 };
}

// How far lines spaced P apart stand out, at the best shift: in standard errors.
function comb(a, P, bins) {
  const m = Math.floor(P);
  bins.fill(0, 0, m + 1);
  const { s, n } = a;
  for (let i = 0, f = 0; i < n; i++, f += 1) {
    if (f >= P) f -= P;
    const j = f | 0;
    const part = f - j;
    bins[j] += s[i] * (1 - part);
    bins[j + 1 >= P ? 0 : j + 1] += s[i] * part;
  }
  let best = 0;
  for (let j = 1; j < m; j++) if (bins[j] > bins[best]) best = j;
  const count = n / P;
  return { z: ((bins[best] / count - a.mean) * Math.sqrt(count)) / a.dev, at: best };
}

// Measures the lines themselves: where each one really is, and the even spacing that fits them all best.
function measure(axes, P0, at) {
  let P = P0;
  const o = [...at];
  for (let round = 0; round < 3; round++) {
    const reach = round ? 2 : Math.min(4, P * 0.08);
    const found = axes.map((a, k) => {
      const list = [];
      for (let i = 0; o[k] + i * P < a.n; i++) {
        const mid = o[k] + i * P;
        let top = -1;
        for (let x = Math.max(1, Math.round(mid - reach)); x <= Math.min(a.n - 2, mid + reach); x++) if (top < 0 || a.s[x] > a.s[top]) top = x;
        if (top < 0 || a.s[top] <= a.mean + a.dev) continue; // nothing to see of this line
        let w = 0;
        let c = 0;
        for (let x = Math.max(0, top - 2); x <= Math.min(a.n - 1, top + 2); x++) { w += a.s[x]; c += a.s[x] * x; }
        list.push({ i, x: c / w, w: Math.min(w, 5 * (a.mean + 3 * a.dev)) });
      }
      const W = list.reduce((t, l) => t + l.w, 0) || 1;
      return { list, mi: list.reduce((t, l) => t + l.w * l.i, 0) / W, mx: list.reduce((t, l) => t + l.w * l.x, 0) / W };
    });
    let up = 0;
    let down = 0;
    for (const f of found) for (const l of f.list) { up += l.w * (l.i - f.mi) * (l.x - f.mx); down += l.w * (l.i - f.mi) ** 2; }
    if (!down || Math.abs(up / down - P0) > 1) break;
    P = up / down;
    found.forEach((f, k) => { if (f.list.length) o[k] = f.mx - f.mi * P; });
  }
  return { P, o };
}

// Maps without printed lines are usually drawn a whole number of squares wide and high, at one of a few usual
// sizes, with the walls along the edges of squares. Returns the usual size that divides this picture, if any.
const USUAL = [140, 100, 70, 150, 200, 50];
function fromShape(W0, H0, k, tops) {
  let best = null;
  for (const c of USUAL) {
    if (W0 % c || H0 % c || Math.min(W0, H0) / c < 8 || Math.max(W0, H0) / c > 100) continue;
    let z = 0;
    for (const t of tops) {
      for (const a of [t.ax, t.ay]) {
        let s = 0;
        let m = 0;
        for (let x = c * k; x < a.n - 3; x += c * k, m++) for (let q = -2; q < 2; q++) s += a.s[Math.round(x) + q] / 4;
        z += ((s / m - a.mean) * Math.sqrt(m)) / a.dev;
      }
    }
    if (!best || z > best.z + 2) best = { z, c }; // a rarer size has to fit clearly better
  }
  return best && { size: best.c, ox: 0, oy: 0, guess: true };
}

// The grid of a picture, in its own pixels: { size, ox, oy }, or null. guess: without printed lines, go by its shape.
export function detectGrid(img, guess = false) {
  const W0 = img.naturalWidth || img.width;
  const H0 = img.naturalHeight || img.height;
  if (!W0 || !H0) return null;
  const k = Math.min(1, SIDE / Math.max(W0, H0));
  const W = Math.max(1, Math.round(W0 * k));
  const H = Math.max(1, Math.round(H0 * k));
  if (Math.min(W, H) < 60) return null;
  let L;
  try { L = brightness(img, W, H); } catch { return null; }
  const X = profile(L, W, H, true);
  const Y = profile(L, W, H, false);
  const long = Math.max(W, H);
  const bins = new Float64Array(long + 2);
  const tops = [];
  for (const sign of [1, -1]) {
    const ax = lines(X, sign);
    const ay = lines(Y, sign);
    let best = null;
    for (let P = Math.max(12, long / 110); P < Math.min(W, H) / 2.5; P += (0.6 * P) / long) {
      const x = comb(ax, P, bins);
      const y = comb(ay, P, bins);
      const z = (x.z + y.z) / Math.SQRT2;
      if (!best || z > best.z) best = { z, P, x, y, ax, ay, sign };
    }
    tops.push(best);
  }
  // A dark line has a pale edge beside it, and the other way round: of two that agree, the bolder is the line.
  const bold = (t) => [[t.ax, t.x.at], [t.ay, t.y.at]].reduce((sum, [a, from]) => {
    let s = 0;
    let m = 0;
    for (let x = from; x < a.n - 2; x += t.P, m++) {
      const c = Math.round(x);
      s += Math.max(a.full[c - 1] || 0, a.full[c], a.full[c + 1]);
    }
    return sum + s / (m || 1);
  }, 0);
  const [a, b] = tops;
  const agree = Math.abs(a.P / b.P - 1) < 0.01 && Math.min(a.z, b.z) > SURE;
  const top = (agree ? bold(a) >= bold(b) : a.z >= b.z) ? a : b;
  if (top.z < SURE || Math.min(top.x.z, top.y.z) < SURE / 3) return guess ? fromShape(W0, H0, k, tops) : null;
  const { P, o } = measure([top.ax, top.ay], top.P, [top.x.at, top.y.at]);
  const wrap = (v) => ((v % P) + P) % P;
  // A place in the profile is the middle of that pixel, hence the half.
  return { size: P / k, ox: wrap(o[0] + 0.5) / k, oy: wrap(o[1] + 0.5) / k };
}
