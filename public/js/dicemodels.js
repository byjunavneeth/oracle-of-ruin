// The shapes of the dice, worked out from geometry: no model files. Every die has flat numbered
// faces with bevelled edges between them. The same shapes are used for the picture, for the physics
// and for reading which number is on top, so all browsers agree on every roll.
import * as THREE from 'three';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const PHI = (1 + Math.sqrt(5)) / 2;
// How far a face is drawn in from its edges, which sets the width of the bevel.
const BEVEL = { d4: 0.1, d6: 0.13, d8: 0.09, d10: 0.09, d12: 0.09, d20: 0.08 };

// The corners of each die.
function corners(type) {
  if (type === 'd4') return [V(1, 1, 1), V(1, -1, -1), V(-1, 1, -1), V(-1, -1, 1)];
  const signs = [-1, 1];
  if (type === 'd6') return signs.flatMap((x) => signs.flatMap((y) => signs.map((z) => V(x, y, z))));
  if (type === 'd8') return [V(1, 0, 0), V(-1, 0, 0), V(0, 1, 0), V(0, -1, 0), V(0, 0, 1), V(0, 0, -1)];
  if (type === 'd10') {
    // a pentagonal trapezohedron: ten corners zigzag round the middle at the height that keeps each kite flat
    const h = 1.05;
    const zig = h * Math.tan(Math.PI / 10) ** 2;
    const ring = [...Array(10).keys()].map((i) => V(Math.cos(i * Math.PI / 5), i % 2 ? zig : -zig, Math.sin(i * Math.PI / 5)));
    return [V(0, h, 0), V(0, -h, 0), ...ring];
  }
  const cyc = (a, b, c) => [V(a, b, c), V(c, a, b), V(b, c, a)];
  if (type === 'd12') return [...corners('d6'), ...signs.flatMap((s) => signs.flatMap((t) => cyc(0, s / PHI, t * PHI)))];
  if (type === 'd20') return signs.flatMap((s) => signs.flatMap((t) => cyc(0, s, t * PHI)));
  throw new Error(`No shape for ${type}`);
}

// The flat faces round those corners: each { normal, points } with its points in order, seen from outside.
function hullFaces(points) {
  const faces = [];
  const n = V(0, 0, 0);
  for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) for (let k = j + 1; k < points.length; k++) {
    n.crossVectors(points[j].clone().sub(points[i]), points[k].clone().sub(points[i]));
    if (n.lengthSq() < 1e-9) continue;
    n.normalize();
    let d = n.dot(points[i]);
    if (d < 0) { n.negate(); d = -d; }
    if (points.some((p) => n.dot(p) > d + 1e-6) || faces.some((f) => f.normal.dot(n) > 0.9999)) continue;
    const on = points.filter((p) => n.dot(p) > d - 1e-6);
    const c = on.reduce((s, p) => s.add(p), V(0, 0, 0)).multiplyScalar(1 / on.length);
    const u = on[0].clone().sub(c).normalize();
    const w = V(0, 0, 0).crossVectors(n, u);
    const angle = (p) => Math.atan2(p.clone().sub(c).dot(w), p.clone().sub(c).dot(u));
    faces.push({ normal: n.clone(), center: c, points: on.sort((a, b) => angle(a) - angle(b)) });
  }
  return faces;
}

// Numbers the faces: opposite faces add up the usual way, and neighbours are kept far apart.
function numberFaces(type, faces) {
  const count = faces.length;
  if (type === 'd4') return faces.forEach((f, i) => { f.value = i + 1; });
  const opposite = (v) => (type === 'd10' ? (v >= 9 ? 19 - v : 9 - v) : count + 1 - v);
  const other = (f) => faces.reduce((a, b) => (b.normal.dot(f.normal) < a.normal.dot(f.normal) ? b : a));
  const face = (v) => (type === 'd10' ? v % 10 : v);
  faces[0].value = count;
  other(faces[0]).value = opposite(count);
  for (let v = count - 1; v > 0; v--) {
    if (faces.some((f) => f.value === v)) continue;
    // the free face whose nearest numbered neighbours are most unlike this number
    const score = (f) => faces.reduce((s, g) => (g.value ? s + Math.exp(3 * g.normal.dot(f.normal)) / (1 + Math.abs(face(g.value) - face(v))) : s), 0);
    const best = faces.filter((f) => !f.value).reduce((a, b) => (score(b) < score(a) - 1e-9 ? b : a));
    best.value = v;
    other(best).value = opposite(v);
  }
  return undefined;
}

const shapes = new Map();
function shape(type) {
  if (shapes.has(type)) return shapes.get(type);
  const points = corners(type);
  const faces = hullFaces(points);
  numberFaces(type, faces);
  const tris = [];
  const center = V(0, 0, 0);
  const add = (a, b, c) => { // always facing outwards
    const n = V(0, 0, 0).crossVectors(b.clone().sub(a), c.clone().sub(a));
    if (n.lengthSq() < 1e-12) return;
    if (n.dot(a.clone().add(b).add(c).sub(center)) < 0) tris.push(a, c, b); else tris.push(a, b, c);
  };
  const fan = (list) => { for (let i = 1; i < list.length - 1; i++) add(list[0], list[i], list[i + 1]); };
  for (const f of faces) {
    f.inner = f.points.map((p) => p.clone().lerp(f.center, BEVEL[type]));
    fan(f.inner);
  }
  const inner = (f, p) => f.inner[f.points.indexOf(p)];
  // the strip along each edge
  for (let i = 0; i < faces.length; i++) for (let j = i + 1; j < faces.length; j++) {
    const shared = faces[i].points.filter((p) => faces[j].points.includes(p));
    if (shared.length === 2) fan([inner(faces[i], shared[0]), inner(faces[i], shared[1]), inner(faces[j], shared[1]), inner(faces[j], shared[0])]);
  }
  // the little cap on each corner
  for (const p of points) {
    const round = faces.filter((f) => f.points.includes(p));
    const axis = p.clone().normalize();
    const u = round[0].normal.clone().addScaledVector(axis, -round[0].normal.dot(axis)).normalize();
    const w = V(0, 0, 0).crossVectors(axis, u);
    fan(round.sort((a, b) => Math.atan2(a.normal.dot(w), a.normal.dot(u)) - Math.atan2(b.normal.dot(w), b.normal.dot(u))).map((f) => inner(f, p)));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(tris.flatMap((p) => p.toArray())), 3));
  geometry.computeVertexNormals();
  const out = { geometry, faceMap: Object.fromEntries(faces.map((f) => [f.value, { normal: f.normal.toArray(), center: f.center.toArray() }])) };
  shapes.set(type, out);
  return out;
}

const PLAIN = new THREE.MeshStandardMaterial({ color: 0xbbbbbb });

/** A new object of a die's shape. */
export function dieModel(type) {
  const group = new THREE.Group();
  group.add(new THREE.Mesh(shape(type).geometry, PLAIN));
  return group;
}

/** Which way each number faces, for every die: { d20: { 1: { normal, center }, ... }, ... }. */
export function faceMaps() {
  return Object.fromEntries(['d4', 'd6', 'd8', 'd10', 'd12', 'd20'].map((t) => [t, shape(t).faceMap]));
}
