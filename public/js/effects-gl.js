// The graphics-card part of the battle effects (see effects.js).
//
// Areas: one small program per look (flame, ice, fog...) that works out every pixel of an effect's area
// from moving noise, so it churns, grows and dies down instead of being a flat tint.
// Particles: thousands of small pictures in two passes, solid ones (smoke, stone, ice) and glowing ones.

import { rune } from './effect-runes.js';

const TAU = Math.PI * 2;
const LOOK_IDS = ['fire', 'cold', 'lightning', 'acid', 'poison', 'necrotic', 'radiant', 'force', 'psychic', 'thunder',
  'slashing', 'piercing', 'bludgeoning', 'healing', 'magic'];
const SHAPE_IDS = { burst: 0, aura: 0, target: 0, bolt: 0, cone: 1, line: 2, wall: 3, square: 4, melee: 5 };

// ---------------------------------------------------------------------------
// Areas
// ---------------------------------------------------------------------------

const AREA_VERT = `#version 300 es
layout(location=0) in vec2 corner;
uniform vec4 box;      // the part of the area to draw, in squares around its origin
uniform vec2 origin;   // on the screen, in pixels
uniform vec2 turn;     // cos, sin
uniform float px;      // pixels in a square
uniform vec2 view;
out vec2 at;
void main() {
  at = mix(box.xy, box.zw, corner * .5 + .5);
  vec2 s = origin + vec2(turn.x * at.x - turn.y * at.y, turn.y * at.x + turn.x * at.y) * px;
  gl_Position = vec4(s.x / view.x * 2. - 1., 1. - s.y / view.y * 2., 0., 1.);
}`;

const AREA_FRAG = `
precision highp float;
in vec2 at;
uniform vec4 box;
uniform vec2 turn;
uniform int shape, octaves;
uniform vec3 pal[4];       // the look's colours, bright to dark
uniform float len, wide, R; // squares
uniform float T, t, seed;  // a running clock; seconds since it landed
uniform float power, front, decal, blast, rough; // how strong; how far it has spread; what is left on the ground; the opening flash
uniform sampler2D walls;   // distance to the first wall from eye, by angle
uniform vec2 eye;
uniform float walled, waves;
uniform float rest, middle; // an effect that stays: 0..1 how far it has settled, and what is left of its middle then
uniform float spark, age;   // how bright lightning burns right now; 0..1 over the main part, then on
uniform vec4 pops[6];       // smaller blasts inside it: where, how far along, size
uniform float white, lasting, above; // above: 1 = the glow over the tokens, 0 = the ground under them
out vec4 result;
const float HALF = .4636476;

float hash(vec2 p) { vec3 v = fract(p.xyx * .1031); v += dot(v, v.yzx + 33.33); return fract((v.x + v.y) * v.z); }
vec2 lean(vec2 i) { float a = hash(i) * 6.2831853; return vec2(cos(a), sin(a)); }
float noise(vec2 p) { // slopes instead of values, so no grid shows through
  vec2 i = floor(p), f = fract(p), u = f * f * f * (f * (f * 6. - 15.) + 10.);
  return clamp(.5 + .82 * mix(mix(dot(lean(i), f), dot(lean(i + vec2(1, 0)), f - vec2(1, 0)), u.x), mix(dot(lean(i + vec2(0, 1)), f - vec2(0, 1)), dot(lean(i + vec2(1, 1)), f - vec2(1, 1)), u.x), u.y), 0., 1.);
}
float fbm(vec2 p) {
  float v = 0., a = .5;
  for (int i = 0; i < octaves; i++) { v += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.1; a *= .5; }
  return v / (1. - a * 2.);
}
float ridge(vec2 p) { // thin bright veins
  float v = 0., a = .6;
  for (int i = 0; i < octaves - 1; i++) { float n = 1. - abs(noise(p) * 2. - 1.13); v += a * n * n; p = mat2(1.6, 1.2, -1.2, 1.6) * p + 3.7; a *= .5; }
  return v;
}
vec3 hot(float h) { // colour by heat: dark, through the look's colours, to white
  vec3 c = mix(pal[3], pal[2], smoothstep(0., .38, h));
  c = mix(c, pal[1], smoothstep(.35, .66, h));
  c = mix(c, pal[0], smoothstep(.62, .88, h));
  return mix(c, vec3(1), smoothstep(.95, 1.3, h) * white);
}

// How far it is to the wall this point's light and heat run into (large where there is none).
float wallGap(vec2 world) {
  if (walled < .5) return 9.;
  vec2 v = world - eye;
  float at = fract(atan(v.y, v.x) / 6.2831853) * 720.;
  int i = int(at);
  float a = texelFetch(walls, ivec2(i % 720, 0), 0).r, b = texelFetch(walls, ivec2((i + 1) % 720, 0), 0).r;
  return (abs(a - b) < .5 ? mix(a, b, fract(at)) : a) - length(v);
}
// The look's colour for something this bright: only the very middle goes pale.
vec3 lit(float s) { return mix(pal[2], mix(pal[1], pal[0], smoothstep(.7, 1.5, s)), smoothstep(.0, .5, s)) * min(s, 1.4) * .8; }
// Turns a value into a shove in some direction, so what is folded has no grain to it.
vec2 fold(float w) { return vec2(cos(w * 7.), sin(w * 7.)) * .5; }
// A filament thrashing down a beam: never the same bend twice, brighter in places, gone in others.
float strand(vec2 p, float ph, float amp, float freq, float speed, float w) {
  float run = p.x * freq * .5 - T * speed * .45;
  float y = ((noise(vec2(run, ph * 7. + 3.)) - .5) * 2.4 + (noise(vec2(run * 3.1, ph * 5. + 8.)) - .5) * .7) * amp * smoothstep(0., 1.2, p.x);
  float d = abs(p.y / wide - y) / w;
  return (exp(-d * d) + .2 * exp(-d * .9)) * (.25 + 1.3 * smoothstep(.3, .75, noise(vec2(run * 1.7, ph * 3. + 20.))));
}
// Long fibres running out from the caster in a cone, or down a beam.
float fibre(vec2 p, float n, float pull, float sharp) {
  float side = shape == 1 ? atan(p.y, p.x) * n : p.y * n * .5;
  float far = shape == 1 ? length(p) : p.x;
  side += (fbm(vec2(far * 1.1 - T * pull * .4, side * .4) + seed) - .5) * 1.5;
  return pow(max(0., 1. - abs(noise(vec2(side, far * .35 - T * pull)) * 2. - 1.13)), sharp);
}

vec2 world_(vec2 p) { return vec2(turn.x * p.x - turn.y * p.y, turn.y * p.x + turn.x * p.y); }
// col: colour, a: how solid it is on the ground, g: how much it shines
void material(vec2 p, vec2 q, float d, float k, vec2 up, out vec3 col, out float a, out float g) {
  float body = smoothstep(0., .8, d);
  float beam = shape == 2 ? 1. : 0., cone = shape == 1 ? 1. : 0.;
  float mid = shape == 2 ? 1. - smoothstep(0., 1., abs(p.y) / wide) : 0.;
#if LOOK == 0
  // Fire: gas rolling over itself. Bright all through at first; then the outside of every fold cools to soot
  // while the fire shows in the creases, and at last it is only smoke. What stays lit licks upward.
  bool one = shape == 0 && R < 1.4, burns = lasting > .5 || shape == 3 || one; // one: a creature on fire
  float old = burns ? 0. : age;
  vec2 z = shape == 1 ? vec2(q.x * .8, q.y * 1.7) : shape == 2 ? vec2(q.x * .8, q.y * 2.1) : burns ? world_(p) * vec2(1.5, .8) + vec2(0, T * 1.7) : q * 1.05;
  float w = fbm(z * .75 + seed + T * .15);
  z += fold(w) * .75 + seed;
  float b = 0., am = .55; vec2 y = z * 1.2;
  for (int i = 0; i < octaves; i++) { b += am * abs(noise(y) * 2. - 1.); y = mat2(1.6, 1.2, -1.2, 1.6) * y + vec2(3.1, T * .45); am *= .55; }
  b = clamp(b * 1.75, 0., 1.);
  float young = .2 + b * .52 + (w - .5) * .5 + (1. - k) * .34 * exp(-t * 3.), late = 0.;
  if (old > .02) late = (.92 - b * .85) * smoothstep(.4 + old * .16, .62 + old * .16, fbm(z * .8 + 9.));
  float h = mix(young, late, smoothstep(shape == 1 || shape == 2 ? .5 : .3, shape == 1 || shape == 2 ? 1. : .85, old + (w - .5) * .5));
  if (burns) { // separate tongues, with the ground between them
    float n = fbm(z * 1.1 + fold(b) * .3);
    h = smoothstep(.3, .72, n + (w - .5) * .5 + (shape == 3 || one ? .12 + lasting * (one ? .3 : .12) : 0.)) * (lasting > .5 ? .84 : 1.05) - b * .24;
  }
  h *= one ? 1. : .4 + .6 * body;
  h += mid * mid * .28 * (1. - old) + cone * (fibre(p, 6., 3.4, 3.) - .3) * .3 + blast * .12;
  for (int i = 0; i < 6; i++) { // a pocket going up: a ring of flame thrown out, hot inside
    if (pops[i].w <= 0. || pops[i].z >= 1.) continue;
    vec2 v = p - pops[i].xy;
    float e = 1. - pops[i].z, far = length(v); if (far > pops[i].w * 2.6 + .6) continue;
    float run = pops[i].w * (1.7 - 1.5 * e * e) * (.85 + .3 * noise(v / max(far, .01) * 3. + seed));
    h += (exp(-pow((far - run) * 5., 2.)) * .3 + smoothstep(run, 0., far) * .3 * e) * e;
  }
  float flame = smoothstep(.16, .46, h), thin_ = 0., bulge = 0.;
  if (old > .08) { thin_ = smoothstep(.25, .75, fbm(z * .7 - T * .1 + 4.)); bulge = fbm(z * 1.2 + vec2(.12, .16)) - fbm(z * 1.2); } // smoke is lit from one side, and from the fire in it
  float soot = burns ? 0. : smoothstep(.1, .7, old) * smoothstep(1.9, .9, old) * (.25 + .6 * thin_) * smoothstep(0., .6, d + (thin_ - .4) * .6);
  col = mix(vec3(.12, .1, .09) * (.7 + b * .8 + bulge * 3.) + pal[2] * .16 * smoothstep(.0, .3, h), hot(h), flame);
  a = max(flame * .95, soot);
  g = smoothstep(.45, 1.1, h) * (lasting > .5 ? .25 : .5);
#elif LOOK == 1
  // Cold: frost growing like ferns; a cone is a blizzard, a line a pale ray with mist winding round it.
  vec2 warp = vec2(fbm(p * 1.4 + seed), fbm(p * 1.4 + seed + 9.)) - .5;
  float fern = pow(ridge(p * 1.6 + warp * 2.2 + seed), 2.6), fine = pow(ridge(p * 4.1 + warp * 5.), 2.2);
  float mist = fbm(q * 1.1 + vec2(T * .25, 0) + seed);
  float glint = pow(max(0., sin(T * 2.2 + noise(p * 5.) * 40.)), 26.) * smoothstep(.62, .85, noise(p * 7. + seed));
  float snow = max(cone, beam) * fibre(p, 26., 4.5, 6.) * .7;
  col = mix(pal[2], pal[1], .35 + fern * .5) + (fern * .5 + fine * .3 + glint) * mix(pal[0], vec3(1), white * .6) * .8;
  col = mix(col, pal[0], smoothstep(.42, .85, mist) * .7) + snow * pal[0] * .8;
  a = .4 + fern * .35 + smoothstep(.4, .8, mist) * .3 + snow * .5;
  g = smoothstep(.6, 1.3, fern) * .5 + glint * 1.4 + smoothstep(.5, .9, mist) * .25 + snow * .7 + blast * .5;
  if (shape == 2) {
    float s = exp(-pow(p.y / wide / (.16 + .2 * noise(vec2(p.x * 1.6 - T * 9., seed))), 2.)) * (.55 + .6 * mist); // a white heart, ragged at the sides
    col = col * .7 + lit(s); g = g * .5 + s * .6; a += s * .6;
  }
#elif LOOK == 2
  // Lightning: the bolts are drawn from what they strike (effect-bolts.js). This is the air they light up.
  float haze = fbm(q * 1.1 + T * .35 + seed), thin = fbm(q * 2.6 - T * .5);
  float lit_ = lasting > .5 ? .25 + spark : spark;
  col = mix(pal[3], pal[1], haze * .5 + lit_ * .35);
  a = smoothstep(.3, .8, haze) * (.14 + lit_ * .16 + lasting * .12);
  g = (smoothstep(.35, .9, haze) * .42 + thin * .1) * lit_ + mid * .22 * lit_ + blast * .5;
#elif LOOK == 3
  // Acid: a heaving, corroding mass with molten seams; a cone or line is flung liquid.
  float w = fbm(q * .8 + seed + T * .08);
  vec2 z = q * mix(vec2(1.2), vec2(.7, 1.5), max(beam, cone)) + fold(w) * 1.5;
  float heave = fbm(z + vec2(T * .1, -T * .07));
  float seams = pow(max(0., 1. - abs(noise(z * 1.7 + fold(heave) * 1.2) * 2. - 1.13)), 6.);
  float froth = pow(noise(p * 9. + vec2(T * .9, sin(T) * .4) + fold(heave) * 2.), 5.) * 2.;
  vec2 e = vec2(.07, 0);
  vec2 slope = vec2(fbm(z + e.xy), fbm(z + e.yx)) - fbm(z);
  float wet = pow(clamp(dot(normalize(vec3(-slope * 8., 1.)), normalize(vec3(-.5, -.6, .7))), 0., 1.), 16.);
  col = mix(pal[3] * .55, pal[2] * .8, smoothstep(.34, .8, heave)) + pal[1] * (seams * .6 + .03) + pal[0] * (wet * .75 + froth * .25);
  a = .62 + .3 * smoothstep(.3, .6, heave) + seams * .2;
  if (shape == 1 || shape == 2) a *= smoothstep(.28, .44, heave + body * .22); // breaks up into gouts
  g = seams * .42 + wet * .4 + froth * .3 + blast * .45;
#elif LOOK == 4
  // Poison: a heavy fog that coils over itself, lit sickly from inside.
  vec2 w = vec2(fbm(q * .7 + T * .13 + seed), fbm(q * .7 - T * .11 + 4. + seed));
  float n = fbm(q * 1.0 + w * 3.2 + vec2(T * .08, 0)), deep = fbm(q * 2.1 - w * 2.2 - T * .14);
  float coil = pow(max(0., 1. - abs(noise(q * .9 + w * 2.4) * 2. - 1.13)), 1.6);
  float side_ = fbm((q + vec2(.13, .17)) * 1.0 + w * 3.2 + vec2(T * .08, 0)) - n; // rolls of fog, lit from one side
  col = mix(pal[3] * .6, pal[2], smoothstep(.2, .7, n * .7 + deep * .4)) + pal[1] * coil * n * .3 + pal[1] * side_ * 2.6;
  col = max(col, pal[3] * .4);
  a = smoothstep(.16, .62, n + coil * .15) * .88;
  g = coil * .1 * smoothstep(.35, .8, n) + max(0., side_) * .9 + blast * .3;
  if (shape == 2) { float s = fibre(p, 5., 2.2, 4.) * smoothstep(.2, .6, n); col += pal[1] * s * .5; a += s * .3; g += s * .25; } // blown along in long coils
#elif LOOK == 5
  // Necrotic: light eaten away, threads drawn inward; a cone reaches out like fingers, a line is a black ray.
  float r = length(p);
  // Drawn inward for ever: two copies take turns, each starting over while it cannot be seen.
  float veins = 0.;
  vec2 bend = fold(fbm(p * 1.2 + T * .12 + seed)) * 1.1;
  for (float i = 0.; i < 2.; i++) {
    float turn_ = fract(T * .3 + i * .5);
    vec2 z = (shape == 0 || shape == 4 ? p * 1.1 + p / max(r, .001) * turn_ * 1.7 : q * 1.2 + vec2(turn_ * 1.2, 0)) + bend + i * 13.7;
    veins += (pow(ridge(z), 1.7) + .5 * pow(ridge(z * .5 + 9.), 3.)) * (1. - abs(turn_ * 2. - 1.));
  }
  float murk = fbm(q * 1.3 + T * .15 + seed);
  float reach = cone * fibre(p, 9., 1.2, 5.);
  col = pal[3] * .4 + pal[1] * smoothstep(.3, 1.1, veins) * 1.1 + pal[2] * smoothstep(.45, .75, murk) * .5 + pal[0] * smoothstep(.85, 1.5, veins) * .8 + (pal[1] + pal[0] * .5) * reach;
  a = .6 + .35 * smoothstep(.25, .6, murk);
  g = smoothstep(.4, 1.3, veins) * .8 + reach * .8 + blast * .35;
  if (shape == 2) {
    float s = strand(p, 0., .6, 2.1, 8., .09) + strand(p, 2.1, .6, 2.1, 8., .09) + strand(p, 4.2, .6, 2.1, 8., .09);
    float core = exp(-pow(p.y / wide * 3.4, 2.));
    col = mix(pal[1] * .7 + pal[0] * s, vec3(.01, 0., .02), core * .92); a = max(core, .45 * mid) + s * .5; g = s * .9 * (1. - core * .6);
  }
#elif LOOK == 6
  // Radiant: shafts of light; a line is a burning beam.
  float r = length(p);
  vec2 dir = p / max(r, .001), across = shape == 1 ? vec2(atan(p.y, p.x) * 9., 3.) : vec2(p.y * 2.2, 3.);
  float shafts = shape == 0 || shape == 4 ? noise(dir * 3.6 + seed + T * .22) * .6 + noise(dir * 9. - T * .3) * .4
    : noise(across * 1.6 + vec2(seed, T * .4)) * .6 + noise(across * 4. - vec2(0, T * .6)) * .4;
  shafts = smoothstep(.38, .82, shafts);
  float core = shape == 2 ? exp(-pow(p.y / wide * 2.2, 2.)) : exp(-r / max(R, .6) * 2.6);
  float dust = pow(ridge(q * 1.6 + T * .2 + seed), 4.) * .5;
  float cloud = fbm(q * 1.3 + T * .12);
  float h = .2 + shafts * .5 + core * .6 + blast * .5 + (cloud - .5) * .35;
  col = hot(h * 1.05);
  a = .16 + shafts * .38 + core * .5 + cloud * .12;
  g = shafts * .34 + core * .42 + dust * .6 + blast * .4;
  if (shape == 2) { float s = pow(abs(core), 5.) * 1.2 + fibre(p, 9., 5., 8.) * .5; col = col * .8 + lit(s); g = g * .6 + s * .5; }
#elif LOOK == 7
  // Force: raw power moving like water, folded over itself in long glowing currents.
  float r = length(p), spin = (shape == 0 || shape == 4) ? T * .35 + 1.8 / (r * .5 + .7) : 0.;
  vec2 z = (mat2(cos(spin), sin(spin), -sin(spin), cos(spin)) * (spin == 0. ? q : p)) * .95 + seed;
  for (float i = 1.; i < 5.; i++) z += vec2(sin(z.y * 1.25 + T * .9 + i * 1.7), cos(z.x * 1.15 - T * .75 + i * 2.3)) * (.62 / sqrt(i));
  float depth = fbm(z * .8), run = sin(z.x * 1.5 + z.y * 1.1 + depth * 5.);
  float flow = .5 + .5 * run, currents = pow(1. - abs(run), 7.) + .5 * pow(1. - abs(sin(z.y * 2.3 - z.x * 1.2 + depth * 7.)), 11.);
  currents += cone * fibre(p, 6., 3.4, 7.) * .8;
  float rim = smoothstep(.4, .0, d) * smoothstep(-.02, .08, d) * noise(p * 2. + T);
  float sheen = pow(flow, 5.) * smoothstep(.35, .7, depth);
  col = mix(pal[3], pal[2], smoothstep(.15, .75, flow * .6 + depth * .5)) + pal[1] * sheen * .4 + lit(currents * .9) + rim * .3 * pal[1];
  a = .34 + flow * .3 + currents * .4;
  g = sheen * .3 + currents * .6 + rim * .25 + blast * .5;
  if (shape == 2) {
    float swell = pow(.5 + .5 * sin(p.x * 2.4 - p.y * p.y / wide * 1.6 - T * 15. + depth * 3.), 5.); // the beam is driven on in pulses
    float s = exp(-pow(p.y / wide / (.13 + .22 * swell), 2.)) * (.7 + swell * .7) + strand(p, 2., .9, 2.6, 13., .07) * .7;
    col = col * .7 + lit(s); a += s * .6; g = g * .35 + s * .6;
  }
#elif LOOK == 8
  // Psychic: thought bending in waves.
  float r = length(p), w = fbm(q * 1.1 + vec2(sin(T * .7), cos(T * .6)) + seed);
  float turnings = shape == 0 || shape == 4 ? atan(p.y, p.x) * 2. : 0.;
  float rings = .5 + .5 * sin((shape == 2 || shape == 3 ? p.x * 4. : r * 5.) + turnings - T * 5.5 + w * 11.);
  float fine = .5 + .5 * sin((p.x + p.y) * 7. + w * 17. + T * 3.);
  float h = rings * .6 + fine * .3 * w;
  col = mix(pal[3], pal[2], smoothstep(.1, .5, h)); col = mix(col, pal[1], smoothstep(.45, .75, h)); col += pal[0] * pow(rings, 9.) * .6;
  a = .24 + h * .55;
  g = pow(rings, 5.) * .42 + blast * .4;
  if (shape == 2) { float s = 0.; for (float i = 0.; i < 3.; i++) { float y = sin(p.x * (2.6 + i * 1.7) - T * (13. - i * 9.) + i) * (.2 + .6 * noise(vec2(p.x * .8 - T * 2., i * 5.))); float e = abs(p.y / wide - y) / .07; s += (exp(-e * e) + .15 * exp(-e)) * (.8 - i * .2); } // brain waves
    col = col * .7 + lit(s); a = a * .5 + s * .5; g = g * .4 + s * .7; }
#elif LOOK == 9
  // Thunder: air slammed outward. The dust is driven ahead of the blast and leaves the middle bare; the fronts are in shock().
  float dust = fbm(q * 1.7 + seed + vec2(0, T * .15) + fbm(q * .9 - T * .1) * 1.6);
  float x = shape == 2 ? p.x + p.y * p.y / wide * .5 : k * len;
  float still = shape == 0 || shape == 4 ? lasting : shape == 1 ? lasting : 1.;
  float at_ = k - 1.05 * (1. - pow(1. - min(t / .6, 1.), 2.6)); // behind the front (< 0) or ahead of it
  float driven = mix(smoothstep(.04, -.04, at_) * (.3 + .9 * exp(min(at_, 0.) * 3.2)), 1., still);
  vec2 dir = p / max(length(p), .001);
  float rays = mix(smoothstep(.35, .8, noise(dir * 9. + seed) * .6 + noise(dir * 23. - seed) * .4) * exp(-t * 3.), 0., still);
  float wave = shape == 2 ? pow(.5 + .5 * sin((p.x + p.y * p.y / wide * 1.1 + (noise(p * 2.4 + seed) - .5) * .5) * 2.6 - T * 19.), 22.) * (.3 + .8 * noise(vec2(p.y * 7., floor(p.x)))) : lasting > .5 ? .3 * pow(.5 + .5 * sin(k * 9. - T * 4.5 + dust * 4.), 14.) * smoothstep(.1, .35, k) : 0.;
  col = mix(pal[3], pal[1], smoothstep(.25, .8, dust + rays * .25)) + pal[0] * (wave * .7 + rays * .25);
  a = (smoothstep(.2, .65, dust) * .8 + rays * .3) * driven + wave * .5;
  g = wave * .8 + (smoothstep(.55, .9, dust) * .25 + rays * .4) * driven + blast * .5;
#elif LOOK == 10 || LOOK == 11
  // Blades and points: cuts of light crossing the area.
  vec2 z = shape == 0 || shape == 4 ? mat2(.83, .56, -.56, .83) * p : p;
  float cuts = 0.;
  int many = shape == 2 || shape == 3 ? 12 : 3; // a narrow strip needs more of them
  for (int i = 0; i < many; i++) {
    float beat = floor(T * 5. + float(i) * .33) + float(i) * 17.;
    vec2 y = z; float a1 = (hash(vec2(beat, seed)) - .5) * (LOOK == 10 ? (many > 3 ? 1.5 : 2.6) : .5); y = mat2(cos(a1), sin(a1), -sin(a1), cos(a1)) * y;
    // One thin cut in each strip, sharp at both ends, opened along its length and gone again.
    float strip = LOOK == 10 ? 1.5 : .8, v = y.y + y.x * y.x * (LOOK == 10 ? .07 : 0.), row = floor(v / strip), run = fract(T * 5. + float(i) * .33);
    float h1 = hash(vec2(row, beat)), h2 = hash(vec2(beat, row + 5.)), size = max(R, max(len, wide));
    float mid_ = shape == 1 || shape == 2 || shape == 3 ? len * (.2 + h1 * .7) : (h1 - .5) * 1.3 * size, half_ = 1. + h2 * min(size, 4.) * .4;
    float u = (y.x - mid_) / half_, open_ = smoothstep(-1., 1., run * 4. - 1. - u), w1 = (LOOK == 10 ? .085 : .05) * max(0., 1. - u * u);
    float off = abs(v - (row + .25 + h2 * .5) * strip);
    cuts += step(.35, h2) * open_ * (1. - run) * (smoothstep(w1, w1 * .3, off) + .25 * exp(-off * 14.) * max(0., 1. - u * u)) * step(abs(u), 1.);
  }
  float wind = fibre(p, 12., 5., 8.) * max(beam, cone);
  col = mix(pal[2], pal[0], clamp(cuts * 2. + wind, 0., 1.)) + cuts * white;
  a = .1 + cuts * .9 + wind * .25;
  g = cuts * 1.3 + wind * .35 + blast * .3;
#elif LOOK == 12
  // Bludgeoning: the ground heaves and splits.
  float w = fbm(p * 1.3 + seed);
  float crack = smoothstep(.86, .97, 1. - abs(noise(p * .85 + fold(w) * 1.1 + seed) * 2. - 1.13)) + .6 * smoothstep(.88, .98, 1. - abs(noise(p * 1.9 + fold(w) * 1.3 + 7.) * 2. - 1.13));
  if (shape == 1 || shape == 2) crack += fibre(p, 5., 0., 16.);
  if (shape == 0 || shape == 4) { // split outward from the blow, pressed in at the middle
    float r = length(p), jag_ = noise(p / max(r, .001) * (2.6 + R * .3) + seed + (fbm(p * 1.7 + seed) - .5) * .7);
    crack = max(crack * smoothstep(.1, .6, k), smoothstep(.055 / max(r, .5), 0., abs(jag_ - .5)) * smoothstep(1., .55, k + (w - .5) * .5) * 1.1);
  }
  float dust = fbm(q * 1.5 + seed + T * .08);
  col = mix(pal[3], pal[1], smoothstep(.3, .8, dust));
  col = mix(col, pal[3] * .15, clamp(crack, 0., 1.));
  float kicked = exp(-t * 2.2) * (1. - lasting); // the dust it throws up, hanging highest at the rim
  col += pal[0] * kicked * smoothstep(.45, .8, dust) * .5;
  a = smoothstep(.3, .75, dust) * (.4 + .4 * k * k + kicked * .3) + clamp(crack, 0., 1.) * .8;
  g = blast * .35 + kicked * smoothstep(.55, .85, dust) * .2;
#elif LOOK == 13
  // Healing: warm light moving like water.
  float w = fbm(q * 1.2 + T * .16 + seed);
  float net = pow(max(0., 1. - abs(noise(q * 1.1 + fold(w) * 1.5 + T * .22) * 2. - 1.13)), 7.) + .5 * pow(max(0., 1. - abs(noise(q * 2.1 - fold(w) * 1.6 - T * .2) * 2. - 1.13)), 8.);
  float breath = .5 + .5 * sin(k * 7. - T * 2.6 + w * 5.);
  col = mix(pal[2], pal[1], w + net * .4) + pal[0] * net * .35;
  a = .16 + w * .28 + net * .3 + breath * .1;
  g = net * .32 + breath * .16 * (1. - k) + w * .1 + blast * .4;
  if (shape == 2) { float s = (strand(p, 0., .8, 1.1, 5., .22) + strand(p, 3.14, .8, 1.3, 6., .16)) * .6; col = col * .8 + lit(s); g = g * .6 + s * .45; a += s * .5; }
#else
  // Magic: stars and cloud wheeling round.
  float r = length(p), spin = T * .35 + 1.6 / (r * .5 + .7);
  vec2 z = shape == 0 || shape == 4 ? mat2(cos(spin), sin(spin), -sin(spin), cos(spin)) * p : q;
  float w = fbm(z * 1.1 + seed), n = fbm(z * 1.5 + fold(w) * 1.4 + T * .1);
  float stars = pow(noise(z * 6.5 + seed), 14.) * 3.5 * (.5 + .5 * sin(T * 5. + n * 30.));
  float threads = pow(max(0., 1. - abs(noise(z * 1.4 + fold(w) * 1.5) * 2. - 1.13)), 9.) + cone * fibre(p, 7., 2.6, 8.);
  col = mix(pal[3], pal[2], smoothstep(.25, .6, n)); col = mix(col, pal[1], smoothstep(.55, .85, n)); col += lit(threads * .8) + pal[0] * stars * .6;
  a = .2 + smoothstep(.3, .8, n) * .5 + threads * .3;
  g = smoothstep(.5, .9, n) * .35 + stars * .5 + threads * .4 + blast * .45;
  if (shape == 2) { float s = strand(p, 0., .3, 2., 8., .16); for (int i = 1; i < 4; i++) s += strand(p, float(i) * 1.3, .85, 1.9 + float(i) * .4, 9., .06) * .8; col = col * .7 + lit(s); g = g * .4 + s * .6; a += s * .5; }
#endif
}

// Fronts of pressure bursting out one after another: a hard torn edge with what it drags along streaming
// back behind it. Off a wall they come back.
float shock(vec2 p, float gap) {
  float n = shape == 0 || shape == 4 ? waves : shape == 1 && waves > 1. ? waves : 0., sum = 0.;
  if (n < .5 || lasting > .5) return 0.;
  float r = length(p), reach = shape == 1 ? len : R;
  vec2 dir = p / max(r, .001);
#if LOOK == 7
  float s = r + (fbm(dir * 2.2 + r * .25 + T * .8 + seed) - .5) * (.5 + R * .16); // rolls like a breaker
  float torn = .55 + .7 * noise(dir * 4. + seed + T);
#else
  float s = r + (fbm(dir * 5. + seed) - .5) * (.25 + R * .06);
  float torn = .3 + 1.1 * noise(dir * 8. + seed);
#endif
  float streaks = .35 + 1. * noise(vec2(dot(dir, vec2(31., 17.)), dot(dir, vec2(-19., 29.))) + seed);
  for (float i = 0.; i < n; i++) {
    float tt = (t - i * .17) / .75;
    if (tt <= 0. || tt >= 1.) continue;
    float run = reach * 1.4 * (1. - pow(1. - tt, 1.8)), tail = .12 + reach * .11 * (1. - tt * .5);
    float x = s - run, y = s + 2. * max(gap, 0.) - run;
    float edge = exp(-x * x * 160.) * torn, drag = smoothstep(.05, -.02, x) * exp(min(x, 0.) / tail) * streaks;
    float back = gap < 8. ? exp(-y * y * 60.) * .5 * torn : 0.;
    sum += (edge * .55 + drag * .7 + back) * (1. - tt * .8) * (1. - i * .14) * smoothstep(.12, .45, run / reach); // it only takes shape once it is clear of the middle
  }
#if LOOK == 0
  sum *= .5 * smoothstep(.3, .7, fbm(p * 2.2 + seed));
#endif
  return sum * smoothstep(1.12, .72, r / reach);
}

// A weapon's path: a sweeping crescent, a thrust, or a heavy blow; magic trails its own stuff along it.
vec3 swing(vec2 p) {
  p /= 1.3;
  float reach = smoothstep(0., .17, t), gone = 1. - smoothstep(.16, .5, t);
#if LOOK == 11
  float tip = mix(-1., .75, reach);
  float along = clamp((tip - p.x) / 1.7, 0., 1.);
  float needle = smoothstep(.11 * (1. - along) * smoothstep(0., .12, tip - p.x) + .004, 0., abs(p.y)) * step(p.x, tip) * step(-1.1, p.x);
  float star = exp(-length(p * vec2(1., 3.4)) * 5.) + exp(-length(p * vec2(3.4, 1.)) * 5.);
  return (hot(.95 - along * .5) * needle * 1.5 + pal[0] * star * exp(-max(0., t - .1) * 11.) * step(.1, t) * 1.6) * gone;
#elif LOOK == 12
  float r = length(p), hit = exp(-t * 10.);
  vec2 dir = p / max(r, .001);
  float n = noise(dir * 5. + seed), run = .2 + (1. - exp(-t * 8.)) * (.65 + .3 * n); // dust and grit jumping outward, no two sides alike
  float ring = smoothstep(.2, .0, abs(r - run)) * smoothstep(.25, .7, noise(dir * 11. - seed)) * (1. - smoothstep(.0, .32, t));
  return pal[0] * (exp(-r * 3.) * hit * 1.5) + pal[1] * ring * .28;
#else
  vec2 c = p + vec2(.62, 0);
  float r = length(c), a = atan(c.y, c.x);
#if LOOK != 10
  r += (fbm(vec2(a * 3. - T * 5., r * 3.) + seed) - .5) * .28;
#endif
  float head = mix(-1.45, 1.35, reach);
  float tail = head - a;
  float bow = 1. - pow(abs(a) / 1.5, 2.); // thin at both ends
#if LOOK == 10
  float inner = 1.13 - .2 * max(bow, 0.);
#else
  float torn = fbm(vec2(a * 4. - T * 3., r * 7.) + seed); // streams off the blade behind the edge
  float inner = 1.13 - (.12 + .75 * smoothstep(.35, .75, torn) * smoothstep(0., .9, tail)) * max(bow, 0.);
#endif
  float blade = smoothstep(1.15, 1.1, r) * smoothstep(inner, 1.12, r) * step(0., tail) * smoothstep(1.5, 1.2, abs(a));
  float streak = .55 + .45 * noise(vec2(r * 26., a * 1.6 + seed));
  float glow = exp(-abs(r - 1.08) * 6.) * smoothstep(-.15, .1, tail) * smoothstep(1.6, .9, abs(a)) * .35;
  float fade = exp(-max(tail, 0.) * (1.1 - gone * .6));
#if LOOK != 10
  blade *= .35 + .9 * smoothstep(.3, .7, torn) + .6 * smoothstep(1., 1.12, r);
#endif
  return (hot(.4 + .7 * smoothstep(.92, 1.12, r) * exp(-max(tail, 0.) * .7)) * blade * streak * 1.7 + pal[1] * glow) * fade * gone;
#endif
}

// --- Walls that stand on the map ------------------------------------------------------------------
// Each is built of its own stuff, rises from one end to the other and then stays put. They are seen a
// little from the side: what is tall leans up the picture, what is solid throws a shadow, the rest light.
float strip(vec2 p) { return min(wide - abs(p.y), min(p.x, len - p.x)); } // > 0 on the ground it takes up
vec2 upward() { return vec2(-turn.y, -turn.x); } // up the picture, as the wall lies
float cE, cI; vec2 cO; // cells(): how far from the crack around this cell, its number, where in it
void cells(vec2 x) {
  vec2 n = floor(x), id = n; float f1 = 9., f2 = 9.;
  for (int j = -1; j < 2; j++) for (int i = -1; i < 2; i++) {
    vec2 c = n + vec2(i, j), o = c + .15 + .7 * vec2(hash(c + seed), hash(c + seed + 31.7)) - x;
    float e = dot(o, o);
    if (e < f1) { f2 = f1; f1 = e; id = c; cO = -o; } else if (e < f2) f2 = e;
  }
  cE = sqrt(f2) - sqrt(f1); cI = hash(id + 7.3);
}
// col, a: the wall itself; g: how much of it shines over the tokens; solid: 1 throws a shadow, 0 gives light.
void barrier(vec2 p, vec2 world, out vec3 col, out float a, out float g, out float solid) {
  float u = p.x, d = strip(p), v = p.y / wide, body = smoothstep(0., .1, d), s = max(wide, .22);
  vec2 up = upward();
  solid = 0.;
#if LOOK == 0
  // An unbroken bank of flame, its tongues streaming up the picture.
  float lean = strip(p - up * .3) - .02, taller = strip(p - up * .6) - .22;
  vec2 z = vec2(world.x * 2., world.y * 1.05 + T * 1.7);
  float w = fbm(z * .7 + seed), n = fbm(z * 1.5 + fold(w) * .55 + seed);
  float f = max(max(d * 1.5 + .1, lean), taller) + (n - .5) * 1.1 + (w - .5) * .3;
  a = smoothstep(-.02, .22, f);
  float h = .22 + smoothstep(0., .75, f) * .42 + (n - .5) * .9 + smoothstep(.0, .4, d) * .12;
  col = hot(h); g = smoothstep(.45, 1.05, h) * .6;
#elif LOOK == 1
  // Ice: crystals shoved up against each other, clear in the middle and white where they break.
  vec2 z = vec2(u * 2.3 + p.y * .5, p.y * .95) + (fbm(p * 1.7 + seed) - .5) * .5;
  cells(z);
  float edge = cE, id = cI; vec2 o = cO;
  float cut = d + ((id - .5) * .3 + (noise(p * 6. + seed) - .5) * .06) * min(1., wide * 2.) + .02;
  a = smoothstep(-.01, .03, cut) * .93;
  float a1 = id * 6.28, facet = dot(normalize(o + .001), vec2(cos(a1), sin(a1))) > .1 ? .16 : -.1; // two planes to each
  float face = .42 + facet + dot(o, vec2(-.45, -.55)) * .55 + (id - .5) * .4;
  float frost = fbm(p * 4. + id * 9.), vein = pow(ridge(p * 2.3 + fold(frost) * .5 + id * 5.), 5.);
  col = mix(mix(pal[3], vec3(.1, .2, .3), .35), pal[2], smoothstep(-.05, .5, face)); col = mix(col, pal[1], smoothstep(.35, 1., face + (frost - .5) * .5) * .85);
  col = mix(col, pal[0], clamp(vein * .5 + smoothstep(.07, .0, edge) * .35 + smoothstep(.09, .0, cut) * .55 + smoothstep(.55, .8, frost) * .35, 0., 1.));
  float wink = pow(noise(p * 11. + seed), 10.) * 8. * (.5 + .5 * sin(T * 1.6 + id * 40.));
  g = (wink * .6 + smoothstep(.06, 0., edge) * .08) * a; solid = .85;
#elif LOOK == 2
  // A fence of lightning: arcs that writhe along it and never let go.
  float sum = 0.;
  for (float i = 0.; i < 4.; i++) {
    float y = (noise(vec2(u * 1.1 + i * 9.1, T * (.8 + i * .23) + i)) - .5) * 2.1 + (noise(vec2(u * 4.3 - i * 5., T * 2.6 + i * 3.)) - .5) * .8 + (noise(vec2(u * 13. + i, T * 5.)) - .5) * .25;
    float off = abs(v - y * .95) * s, live = .35 + .9 * noise(vec2(u * .7 - T * 2.3 * (mod(i, 2.) * 2. - 1.), i * 7.));
    sum += (smoothstep(.035, .008, off) + .022 / (off + .03)) * live * (i < 2. ? 1. : .55);
  }
  sum *= smoothstep(-.02, .06, d);
  float haze = fbm(p * 2. + T * .4 + seed);
  col = mix(mix(pal[3], pal[2], haze), mix(pal[1], vec3(1), white * smoothstep(.8, 1.3, sum)), smoothstep(.25, 1., sum));
  body = smoothstep(-.05, .4 * min(1., wide * 2.), d + (haze - .5) * .3);
  a = clamp(body * (.04 + smoothstep(.35, .8, haze) * .4) + sum * .75, 0., 1.); g = sum * .55 + haze * body * .12;
#elif LOOK == 6
  // A curtain of light: shafts standing on a burning line.
  float tall = 0.;
  for (float i = 0.; i < 5.; i++) tall = max(tall, smoothstep(-.04, .12, strip(p - up * i * .17)) * (1. - i * .19));
  float along = u * 1. , shaft = smoothstep(.3, .8, noise(vec2(along * 3.2 + seed, T * .35)) * .6 + noise(vec2(along * 9., T * -.6)) * .4);
  float line = exp(-pow(p.y / (.05 + s * .1), 2.)) * smoothstep(0., .15, min(u, len - u));
  float dust = pow(noise(world * 9. + vec2(0, T * 1.6)), 8.) * 5.;
  col = hot(.42 + shaft * .3 + line * .6); a = tall * (.24 + shaft * .42) + line * .8;
  g = tall * shaft * .3 + line * .75 + dust * tall * .5;
#elif LOOK == 7
  // Force: a pane of it, bright at the rim, light sliding through.
  float w = fbm(p * 1.1 + vec2(-T * .2, seed));
  float rim = exp(-pow((d - .06) / .035, 2.)) + .3 * exp(-pow((d - .13) / .05, 2.));
  float sheen = pow(.5 + .5 * sin(u * 1.5 - T * 1.2 + v * .9 + w * 5.), 9.), wave = pow(1. - abs(noise(vec2(u * 1.4 - T * .5, v * 1.1 + w * 2.)) * 2. - 1.), 9.);
  col = mix(mix(pal[3], pal[2], .5 + w * .6), pal[1], sheen * .6 + wave * .4); col = mix(col, pal[0], clamp(rim, 0., 1.) * .8);
  a = body * (.2 + smoothstep(.35, .7, w) * .2 + sheen * .25 + wave * .22) + rim * .7; g = rim * .5 + (sheen * .3 + wave * .3) * body;
#elif LOOK == 8
  // Thought: waves braided together, beating.
  float sum = 0.;
  for (float i = 0.; i < 3.; i++) {
    float y = sin(u * 2.4 + T * 1.7 + i * 2.094) * (.62 + .2 * sin(T * .9 + u)) + (noise(vec2(u * 2.6 + i * 6., T * .7)) - .5) * .5;
    float off = abs(v - y) * s;
    sum += (smoothstep(.03, .008, off) * .8 + .018 / (off + .035)) * (.4 + 1.1 * noise(vec2(u * .9 - T * 1.6, i * 5.)));
  }
  sum *= smoothstep(-.02, .08, d);
  float w = fbm(p * 1.6 + fold(fbm(p + T * .2)) * .6 + seed), beat = .75 + .25 * sin(T * 3. - u * 1.5);
  col = mix(mix(pal[3], pal[2], w), mix(pal[1], pal[0], smoothstep(.7, 1.3, sum)), smoothstep(.2, .9, sum));
  body = smoothstep(-.05, .3 * min(1., wide * 2.), d + (w - .5) * .3);
  a = clamp(body * (.12 + smoothstep(.3, .75, w) * .45) + sum * .6, 0., 1.); g = sum * .42 * beat + body * w * .1;
#elif LOOK == 10
  // Blades: a storm of them sweeping along it, both ways at once, each drawing its streak behind it.
  float sum = 0., blur = 0., steel = 0.;
  float files = clamp(floor(wide * 11. + .5), 3., 14.);
  for (float i = 0.; i < files; i++) {
    float way = mod(i, 2.) * 2. - 1., x = u * .8 - way * T * (1.5 + i * .27) + i * .37, id = floor(x), h1 = hash(vec2(id, i)), h2 = hash(vec2(i, id + 5.));
    float f = (x - id - .5) / .8 * way; // > 0 ahead
    float y = p.y - ((i + .5) / files * 2. - 1.) * wide * .9 - (h1 - .5) * wide * .5, bend = y - (h2 - .5) * f * .5 - (h2 > .5 ? 1. : -1.) * f * f * .45;
    float half_ = .24 + h1 * .16, thin = .032 * max(0., 1. - f * f / (half_ * half_));
    float m_ = smoothstep(thin + .006, thin * .4, abs(bend)) * step(abs(f), half_) * step(.2, h2);
    if (m_ > sum) { sum = m_; steel = .45 + .55 * smoothstep(-.01, .012, bend) + .3 * pow(max(0., sin(T * 3. + h1 * 20.)), 8.); }
    blur += smoothstep(.05, 0., abs(bend)) * smoothstep(.15, -.15, f) * smoothstep(-.6, -.1, f) * .4 * step(.2, h2);
  }
  float in_ = smoothstep(-.08, .05, d);
  col = mix(mix(pal[3], pal[2], .3), pal[1], clamp(blur, 0., 1.)); col = mix(col, mix(pal[2], pal[0], steel), sum);
  a = clamp(sum + blur * .45 + .1 * smoothstep(0., .3, d), 0., 1.) * in_; g = (sum * steel * .3 + blur * .1) * in_; solid = .25;
#elif LOOK == 11
  // Thorns: tangled stems with spikes standing out of them on every side.
  float stem = 0., shade = 0., spike = 0., tone = 0.;
  float stems = clamp(floor(wide * 6. + 1.5), 3., 9.);
  for (float i = 0.; i < stems; i++) {
    float lane = ((i + .5) / stems * 2. - 1.) * .75, bend_ = .9;
    float y = lane + ((noise(vec2(u * 1.5 + i * 11., seed + i)) - .5) * 1.4 + sin(u * 2.6 + i * 1.7 + seed) * .22) * bend_;
    float off = (v - y * .85) * s, r_ = .06 + .025 * noise(vec2(u * 3., i));
    float m_ = smoothstep(r_, r_ - .02, abs(off));
    shade = mix(shade, .55 - off / r_ * .45, m_); stem = max(stem, m_);
    for (float k = -1.; k < 2.; k++) { // spikes
      float id = floor(u * 3.2) + k, h1 = hash(vec2(id, i + seed)), h2 = hash(vec2(i + 4., id)), x0 = (id + .2 + h1 * .6) / 3.2;
      float y0 = (lane + ((noise(vec2(x0 * 1.5 + i * 11., seed + i)) - .5) * 1.4 + sin(x0 * 2.6 + i * 1.7 + seed) * .22) * bend_) * .85 * s;
      float side = h2 > .5 ? 1. : -1.; vec2 q = p - vec2(x0, y0); q.y *= side; q.x -= q.y * (h1 - .5) * 1.3;
      float l_ = .2 + h2 * .18, k_ = q.y / l_, m2 = step(0., k_) * step(k_, 1.) * smoothstep(.05 * (1. - k_) + .012, .05 * (1. - k_), abs(q.x));
      if (m2 > spike) { spike = m2; tone = k_ * .75 + (q.x < 0. ? .25 : 0.); }
    }
  }
  float ends = smoothstep(-.02, .06, min(u, len - u));
  col = mix(mix(pal[3] * .45, pal[3] * 1.15, shade), mix(pal[3], pal[0], tone), spike);
  float under_ = smoothstep(-.02, .22, d + (fbm(p * 3. + seed) - .55) * .5) * .5; a = max(max(stem, spike), under_) * ends;
  col = mix(vec3(.05, .045, .03), col, clamp(max(stem, spike) / max(a, .01), 0., 1.)); g = spike * tone * .1; solid = 1.;
#elif LOOK == 12
  // Stone: courses of rough blocks, lit from the upper left.
  float rows = max(1., floor(wide * 2. / .42 + .5)), row = clamp(floor((v * .5 + .5) * rows), 0., rows - 1.), size = .62;
  float x = u / size + mod(row, 2.) * .5 + (hash(vec2(row, seed)) - .5) * .2, id = floor(x), h1 = hash(vec2(id, row + seed));
  vec2 half_ = vec2(size * .5, wide / rows), q = vec2((x - id - .5) * size, p.y - ((row + .5) / rows * 2. - 1.) * wide);
  float grain = fbm(p * 5. + h1 * 20.), e = min(half_.x - abs(q.x), half_.y - abs(q.y)) - .018 - (noise(p * 7. + seed) - .5) * .035;
  float in_ = smoothstep(0., .025, e), bevel = smoothstep(.09, 0., e);
  vec2 n_ = half_.x - abs(q.x) < half_.y - abs(q.y) ? vec2(sign(q.x), 0.) : vec2(0., sign(q.y));
  n_ = vec2(turn.x * n_.x - turn.y * n_.y, turn.y * n_.x + turn.x * n_.y);
  float tone = .5 + (h1 - .5) * .3 + (grain - .5) * .55 - dot(n_, vec2(.55, .75)) * bevel * .42;
  float crack_ = smoothstep(.93, .99, 1. - abs(noise(p * 2.2 + h1 * 30.) * 2. - 1.));
  vec3 stone = mix(vec3(.2, .19, .18), vec3(.78, .74, .68), clamp(tone, 0., 1.)) * mix(vec3(1), pal[1] * 1.35, .45);
  col = mix(vec3(.09, .075, .06), stone * (1. - crack_ * .22), in_); a = smoothstep(-.03, .0, min(u, len - u)) * smoothstep(-.015, .01, d); g = 0.; solid = 1.;
#elif LOOK == 13 || LOOK == 14
  // A veil of light between two rails; its runes are drawn by effect-runes.js.
  float w = fbm(p * 1.4 + fold(fbm(p * .8 + T * .15 + seed)) * .7), rail = exp(-pow((d - .05) / .025, 2.)), breath = .8 + .2 * sin(T * 1.6 - u * .8);
  float veil = pow(1. - abs(noise(vec2(u * 1.3 - T * .3, v + w * 2.4)) * 2. - 1.), 5.);
  col = mix(mix(pal[3], pal[2], .4 + w * .6), pal[1], veil * .5 + rail * .7); a = body * (.14 + smoothstep(.3, .75, w) * .26 + veil * .16) + rail * .7; g = (rail * .45 + veil * body * .16) * breath;
#else
  // Acid, fog, the dark and the storm: the same stuff as elsewhere, but banked up without a gap.
  float kw = fbm(p * 1.3 + vec2(T * .12, seed));
  vec3 c1; float a1, g1;
  material(p, vec2(u - T * (LOOK == 9 ? .5 : .12), p.y + T * .1) * 1.35, d + .4, abs(v) * .5, vec2(0, -1), c1, a1, g1);
  float slim = min(1., wide * 2.), cut = d + (kw - .5) * (LOOK == 3 ? .16 : .42) * slim;
  float hold = smoothstep(-.06, LOOK == 3 ? .02 : .26 * slim, cut);
  col = c1; a = max(a1, LOOK == 3 ? .85 : .62) * hold; g = g1 * hold * .8;
  col = mix(pal[3] * (LOOK == 5 ? .25 : .7), col, clamp(a1 + .25, 0., 1.));
#if LOOK == 3
  float skin = smoothstep(.12, .0, abs(cut - .05)); col = mix(col, pal[0], skin * .5); solid = .5; // a thick, bright lip
  vec2 b_ = p * 3.2 + vec2(0, T * .25); cells(b_); float pop_ = fract(T * .5 + cI), ball = length(cO) - .28 * pop_;
  float bub = smoothstep(.05, .0, abs(ball)) * step(.55, cI) * (1. - pop_) * hold; col = mix(col, pal[0], bub * .8); g += bub * .3;
#elif LOOK == 9
  float puls = pow(.5 + .5 * sin(u * 2.1 - T * 6. + v * v * 1.6 + kw * 3.), 14.) * hold; col = mix(col, pal[0], puls * .7); g += puls * .5; // thunder running along it
#endif
#endif
}
void standing(vec2 p, vec2 world) {
  vec3 col; float a, g, solid;
  barrier(p, world, col, a, g, solid);
  // It goes up from one end to the other, its leading edge alight.
  float tip = len * front * (2. - front) + (noise(vec2(p.y * 5., seed)) - .5) * .35 * (1. - front) + front * .9 - .1;
  float there = smoothstep(0., .22, tip - p.x), lead = exp(-pow((tip - p.x) * 3.2, 2.)) * (1. - front * front * front) * smoothstep(-.1, .3, wide - abs(p.y) + (noise(p * 5. + T * 3.) - .5) * .5) * (.35 + .9 * noise(p * vec2(3., 7.) - T * 4.));
  if (above > .5) {
    vec3 c = col * (1. - exp(-g * 1.3)) * there * power + mix(pal[2], pal[1], lead) * lead * (1. - solid * .6) * .8 * min(1., power * 2.);
    float x = max(c.r, max(c.g, c.b));
    result = vec4(c / max(1., x), clamp(x, 0., 1.));
    return;
  }
  // Under it: its shadow, or its light on the ground.
  float out_ = max(0., -strip(p)), low = strip(p + upward() * .13 - vec2(turn.x, -turn.y) * .07);
  vec4 floor_ = vec4(0., 0., 0., smoothstep(-.1, .08, low) * .5 * solid);
  float glow_ = exp(-out_ * 4.5) * (1. - solid) * (LOOK == 5 || LOOK == 4 || LOOK == 9 ? .16 : .34) * white;
  floor_ += vec4(pal[2], 1.) * glow_ * (1. - floor_.a);
  vec2 margin = min(at - box.xy, box.zw - at);
  floor_ *= smoothstep(0., .35, min(margin.x, margin.y));
  vec4 o = vec4(min(col, 1.), 1.) * clamp(a, 0., 1.);
  result = (o + floor_ * (1. - o.a)) * there * power;
}
void main() {
  vec2 p = at, up = vec2(turn.y, turn.x);
  if (shape == 3) { standing(p, vec2(turn.x * p.x - turn.y * p.y, turn.y * p.x + turn.x * p.y)); return; }
  float r = length(p), d, k;
  if (shape == 5) {
    vec3 c = above > .5 ? swing(p) * power : vec3(0);
    float x = max(c.r, max(c.g, c.b));
    result = vec4(c, clamp(x, 0., 1.));
    if (above > .5 || decal <= 0.) return;
  }
  if (shape == 1) { d = min(len - r, r * sin(HALF - min(abs(atan(p.y, p.x)), 1.9))); k = r / len; }
  else if (shape == 2) { d = min(wide - abs(p.y), min(p.x, len - p.x)); k = p.x / len; }
  else if (shape == 3) { d = min(wide - abs(p.y), min(p.x, len - p.x)); k = abs(p.y) / wide; }
  else if (shape == 4) { d = wide - max(abs(p.x), abs(p.y)); k = max(abs(p.x), abs(p.y)) / wide; }
  else { d = R - r; k = r / R; }

  // Where the stuff comes from: thrown forward, blown outward, or rising where it stands.
  vec2 q;
  vec2 world = vec2(turn.x * p.x - turn.y * p.y, turn.y * p.x + turn.x * p.y);
  if (shape == 1) q = vec2(r - (lasting > .5 ? T * 1.6 : t * 9.), atan(p.y, p.x) * (1.6 + r * .55));
  else if (shape == 2) q = vec2(p.x - (lasting > .5 ? T * 1.6 : t * 11.), p.y);
  else if (lasting > .5 || shape == 3) q = world + vec2(0, T * .35);
  else q = p / (.35 + .65 * (1. - exp(-t * 4.)));

  // Against a wall it piles up, curls and burns brightest.
  float gap = wallGap(world), near = gap < 8. ? exp(-max(gap, 0.) * 1.7) : 0.;
  q += (vec2(fbm(p * 1.3 + T * .5), fbm(p * 1.3 - T * .5 + 6.)) - .5) * near * 2.2;

  // Every look ends in its own way: tongues, crystals, drifting fog, rays...
  vec2 dir = p / max(r, .001);
  bool round_ = shape == 0 || shape == 4;
  float deep = shape == 1 ? len * .3 : shape == 2 || shape == 3 || shape == 4 ? wide : R, soft, cut;
#if LOOK == 0
  soft = .3; cut = (fbm(p * 2. + vec2(0, T * 2.2) + seed) - .54) * 1.7;
#elif LOOK == 1
  soft = .14; cut = round_ ? -abs(noise(dir * (4. + R * .8) + seed) * 2. - 1.) * (.15 + 1.5 * noise(dir * 2.3 + seed + 4.)) - abs(noise(dir * (9. + R * 2.) - seed) - .5) * .5 : (fbm(p * 2. + seed) - .6) * 1.3;
  if (!round_) soft = .45;
#elif LOOK == 2
  soft = 1.5; cut = (noise(p * 1.3 + floor(T * 12.)) - .5) * .9;
#elif LOOK == 3
  soft = .1; cut = (fbm(p * 1.5 + seed + T * .15) - .55) * 1.7;
#elif LOOK == 4
  soft = 1.5; cut = (fbm(p * .9 + T * .22 + seed) - .5) * 2.2;
#elif LOOK == 5
  soft = .9; cut = (fbm(round_ ? vec2(noise(dir * 3. + seed) * 5., r * .7 + T * .7) : p * 1.4 + T * .5 + seed) - .5) * 2.;
#elif LOOK == 6
  soft = 1.1; cut = (noise((round_ ? dir * 5. : p) + seed + T * .2) - .55) * 1.4;
#elif LOOK == 7
  soft = .35; cut = (fbm(p * .9 + T * .4 + seed) - .52) * 1.6;
#elif LOOK == 8
  soft = .6; cut = -.2 + .3 * sin(dot(round_ ? dir : p * .4, vec2(3., 5.)) * 3. + noise((round_ ? dir * 2. : p) + T * .8) * 9.);
#elif LOOK == 9
  soft = .8; cut = (fbm(p * 1.2 + seed + (round_ ? dir * T * .3 : vec2(0))) - .5) * 1.4;
#elif LOOK == 12
  soft = .5; cut = (fbm(p * 1.8 + seed) - .52) * 1.6;
#elif LOOK == 13
  soft = 1.3; cut = (fbm(p * .8 + seed + T * .2) - .5) * .8;
#else
  soft = .7; cut = (fbm(p * 1.1 + seed + T * .3) - .5) * 1.6;
#endif
  float fit = min(1., deep / 1.1);
  soft = mix(soft, min(soft, .4), rest); cut *= 1. - .6 * rest; // settled, it reaches its edge
  float ragged = cut * fit;
  float inside = smoothstep(-.02, max(.08, soft * fit), d + min(ragged, .15)) * smoothstep(0., .1, gap);
  float way = k;
#if LOOK == 5
  if (shape == 0 || shape == 4) way = 1. - k; // the dark closes in from the edge
#endif
  float spread = lasting > .5 ? 1. : smoothstep(.0, LOOK == 4 || LOOK == 13 || LOOK == 5 ? .5 : .22, front * (LOOK == 4 || LOOK == 13 || LOOK == 5 ? 1.5 : 1.25) - way + ragged * .22);
  vec3 col; float a, g;
  material(p, q, d + ragged, k, up, col, a, g);
#if LOOK == 13 || LOOK == 14
  // Held back, so that the circles and runes in it can be read.
  float calm_ = smoothstep(.1, .8, age);
  col = mix(col, mix(pal[3], pal[2], .5 + .5 * a), .45 * calm_); a *= mix(.85, .5, calm_); g *= mix(.8, .22, calm_);
#endif
  float heat = near * (lasting > .5 ? .35 : 1.);
  g += heat * (.2 + g) * .45; a += heat * a * .4;
  col += pal[0] * exp(-max(gap, 0.) * 6.) * step(gap, 8.) * (lasting > .5 ? .08 : .2); // its light on the wall
  float m = inside * spread * power;
  if (rest > 0.) { // the middle clears, a soft band along the edge stays
    float band = clamp(deep * .22, .2, .8), edge = exp(-pow(max(d, 0.) / band, 2.) * .8);
    m *= mix(1., middle + (.62 - min(middle, .5)) * edge, rest);
  }
  // The light fades out before the edge of what is drawn.
  vec2 margin = min(at - box.xy, box.zw - at);
  float rim = smoothstep(0., .8, min(margin.x, margin.y));

  if (above > .5) {
    vec3 c = col * (1. - exp(-g * 1.15)) * m;
    // The opening flash, and the wave of pressure running out ahead of it.
    float flat_ = shape == 1 || shape == 2 ? max(0., -p.x) + abs(p.y) * .6 : r;
    float ball = exp(-flat_ / max(R * .42, .55) * 1.6);
    c += mix(pal[1], mix(pal[0], vec3(1), white * .6), smoothstep(.45, .95, ball)) * blast * blast * ball * .7 * rim;
    float ring = shock(p, gap) * (shape == 1 ? inside : 1.);
    c += mix(pal[1], pal[0], clamp(ring, 0., 1.)) * ring * (LOOK == 12 ? .5 : .85) * rim;
    float x = max(c.r, max(c.g, c.b));
    result = vec4(c / max(1., x), clamp(x, 0., 1.));
    return;
  }

  vec4 o = vec4(col, 1.) * clamp(a * m, 0., 1.);
  o.rgb = min(o.rgb, o.a * 1.);
  if (rest > 0. && shape != 3) { // and a breath of its colour, the same for every look, so that the area is always there
    float tint = exp(-max(d, 0.) / clamp(deep * .14, .1, .45)) * smoothstep(-.04, .02, d) * smoothstep(0., .1, gap) * rest * power * .34;
    o += vec4(pal[2], 1.) * tint * (1. - o.a);
  }
  if (decal > 0.) { // what it leaves behind
    float n = fbm(p * 2.2 + seed), on = smoothstep(.0, .5, d + (n - .5) * 1.3) * decal * (shape == 5 ? 1. : spread);
    vec4 mark = vec4(0);
#if LOOK == 0
    // Char, cinders winking in it, and patches that go on burning and shrink.
    float cinder = smoothstep(.45, .75, fbm(p * 1.3 + seed * 3.)) * pow(noise(p * 13. + fold(n) * 3. + seed), 7.) * 5. * (.4 + .6 * noise(p * 5. + T * 1.6)) + pow(ridge(p * 3.1 + fold(n) + seed), 4.) * .3;
    mark = vec4(vec3(.03, .024, .02), 1.) * on * (.3 + n * .6);
    mark.rgb += pal[2] * cinder * on * decal;
    float patch_ = smoothstep(0., .14, fbm(p * .85 + seed * 2.) - mix(.72, .5, decal)) * smoothstep(0., .5, d) * smoothstep(.8, 1.1, age);
    vec2 up_ = world_(p);
    float lick = patch_ <= 0. ? 0. : fbm(vec2(up_.x * 4.6, up_.y * 2.1 + T * 2.8) + fold(fbm(up_ * 1.4 + T * .5)) * .5 + seed);
    float fire_ = patch_ * smoothstep(.4, .8, lick + patch_ * .12);
    mark = mix(mark, vec4(hot(.12 + fire_ * .68), 1.), smoothstep(0., .5, fire_) * .95);
    mark.rgb += pal[2] * patch_ * .16;
#elif LOOK == 1
    float fern = pow(ridge(p * 1.6 + fold(n) * 1.4 + seed), 2.6);
    mark = vec4(mix(pal[1], pal[0], min(fern, 1.)), 1.) * on * (.14 + min(fern, 1.) * .5);
#elif LOOK == 3
    mark = vec4(pal[3] * .8, 1.) * on * smoothstep(.4, .65, n) * .75;
#elif LOOK == 2
    // The figure it burns: branches running out from where it came down, glowing, then black.
    vec2 z2 = round_ ? vec2(noise(dir * 2.6 + seed) * 7., r * .55) : p * vec2(.5, 1.6);
    float fig = pow(ridge(z2 + fold(fbm(p * 1.5 + seed)) * .55), 6.), ember = pow(decal, 3.);
    mark = vec4(vec3(.03, .025, .03), 1.) * on * clamp(fig * .7 + n * .12, 0., 1.);
    mark.rgb += vec3(1., .36, .08) * fig * on * ember * smoothstep(.45, .8, noise(p * 5. + T * 1.5)) * .55;
#elif LOOK == 9 || LOOK == 12
    float w = fbm(p * 1.3 + seed);
    float crack = smoothstep(.87, .97, 1. - abs(noise(p * .85 + fold(w) * 1.1 + seed) * 2. - 1.13)) + .6 * smoothstep(.9, .98, 1. - abs(noise(p * 1.9 + fold(w) * 1.3 + 7.) * 2. - 1.13));
    mark = vec4(vec3(.05, .04, .04), 1.) * on * (min(crack, 1.) * .85 * smoothstep(1.1, .3, k) + n * .16);
#elif LOOK == 7 || LOOK == 14 || LOOK == 13 || LOOK == 8
    mark = vec4(mix(pal[2], pal[1], n), 1.) * on * (pow(ridge(p * 1.5 + fold(n) + seed), 3.) * .75 * (.75 + .25 * sin(T * 3. + n * 12.)) + n * .14) * decal;
#elif LOOK == 6
    mark = vec4(pal[1], 1.) * on * (pow(ridge(p * 1.7 + n + seed), 3.) * .6 + .12) * decal;
#elif LOOK == 4
    mark = vec4(pal[2] * .7, 1.) * on * smoothstep(.35, .7, fbm(p * 1.1 + T * .12 + seed)) * .5 * decal;
#elif LOOK == 5
    mark = vec4(pal[3] * .4, 1.) * on * n * .7;
#elif LOOK == 10 || LOOK == 11
    // The ground is scored where they passed.
    float cut_ = 0.;
    for (float i = 0.; i < 9.; i++) {
      float h1 = hash(vec2(i, seed)), h2 = hash(vec2(seed, i + 3.)), a1 = LOOK == 10 ? h1 * 6.28 : -.59 + (h1 - .5) * .3;
      vec2 size_ = shape == 2 || shape == 3 ? vec2(len, wide * 2.) : vec2(R * 1.5), at_ = (vec2(h2, hash(vec2(i * 3., seed + 1.))) - (shape == 2 || shape == 3 ? vec2(0., .5) : vec2(.5))) * size_;
      if (shape == 1) at_ = vec2(len * (.25 + h2 * .65), 0.) + vec2(0., (h1 - .5) * len * .5);
      vec2 y = mat2(cos(a1), -sin(a1), sin(a1), cos(a1)) * (p - at_);
      float l_ = .5 + h2 * .7, u = y.x / l_;
      cut_ = max(cut_, step(abs(u), 1.) * smoothstep(.045 * (1. - u * u), .0, abs(y.y + y.x * y.x * (LOOK == 10 ? .12 : 0.))));
    }
    mark = vec4(vec3(.05, .04, .035), 1.) * cut_ * .7 * smoothstep(0., .1, d) * decal;
#endif
    if (gap < 8.) { // thickest where it piled up against a wall
      float skirt = exp(-max(gap, 0.) * 2.6) * smoothstep(.25, .7, fbm(p * 3.2 + seed) + exp(-max(gap, 0.) * 7.) * .4) * smoothstep(0., .4, d) * decal * spread;
#if LOOK == 0
      mark = mix(mark, vec4(.02, .016, .014, 1.), skirt * .85); mark.rgb += pal[2] * skirt * pow(noise(p * 9. + T * .7), 5.) * 2.5;
#elif LOOK == 1
      mark = mix(mark, vec4(mix(pal[1], pal[0], .7), 1.), skirt * .85);
#elif LOOK == 3
      mark = mix(mark, vec4(pal[2] * .75 + pal[1] * pow(noise(p * 6. + vec2(0, T)), 4.), 1.), skirt * .85);
#elif LOOK == 4 || LOOK == 5
      mark = mix(mark, vec4(pal[LOOK == 4 ? 2 : 3] * .6, 1.), skirt * .6);
#elif LOOK == 2 || LOOK == 9 || LOOK == 12
      mark = mix(mark, vec4(.05, .042, .04, 1.), skirt * .55);
#elif LOOK != 10 && LOOK != 11
      mark = mix(mark, vec4(pal[1], 1.), skirt * .35);
#endif
    }
    o = o + mark * (1. - o.a);
  }
  result = o;
}`;

// Bends the finished picture: rings of pressure push it aside, heat makes it swim.
const BEND_FRAG = `#version 300 es
precision highp float;
in vec2 at;
uniform sampler2D scene, walls;
uniform vec2 origin, view, eye, size; // size: of the whole picture, on the screen
uniform vec2 corner0;
uniform float px, R, t, T, waves, force, haze, walled;
out vec4 result;
float hash(vec2 p) { vec3 v = fract(p.xyx * .1031); v += dot(v, v.yzx + 33.33); return fract((v.x + v.y) * v.z); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
void main() {
  float r = length(at), gap = 9.;
  vec2 dir = at / max(r, .001), push = vec2(0);
  if (walled > .5) { vec2 v = at - eye; gap = texelFetch(walls, ivec2(int(fract(atan(v.y, v.x) / 6.2831853) * 720.) % 720, 0), 0).r - length(v); }
  float light = 0.;
  for (float i = 0.; i < waves; i++) {
    float tt = (t - i * .17) / .85;
    if (tt <= 0. || tt >= 1.) continue;
    float run = R * 1.45 * (1. - pow(1. - tt, 2.4)), w = .28 + R * .06, soft = (1. - tt) * (1. - i * .17);
    float x = (r - run) / w, y = (r + 2. * gap - run) / w;
    push -= dir * x * exp(-x * x) * soft;
    light += exp(-x * x * 3.) * soft;
    if (gap > 0. && gap < 8.) push += dir * y * exp(-y * y) * soft * .7 * exp(-gap * .45);
  }
  push *= force * smoothstep(0., .5, gap);
  float swim = haze * smoothstep(1.05, .6, r / R) * smoothstep(0., .5, gap);
  push += (vec2(noise(at * 3.2 + vec2(0, T * 3.4)), noise(at * 3.2 + vec2(7, T * 3.1))) - .5) * swim;
  if (dot(push, push) < 1e-5) discard;
  vec2 s = (corner0 + origin + (at + push) * px) / size;
  result = texture(scene, vec2(s.x, s.y));
  result.rgb += light * force * .05 * result.a;
}`;

// ---------------------------------------------------------------------------
// Particles
// ---------------------------------------------------------------------------

export const FLOATS = 11; // x, y, width, height, turn, picture, core, r, g, b, a
const VERT = `#version 300 es
layout(location=0) in vec2 corner;
layout(location=1) in vec4 place;  // x, y, width, height
layout(location=2) in vec3 kind;   // turn, picture, core
layout(location=3) in vec4 color;
uniform vec2 view;
out vec2 uv; out vec4 tint; out float hot;
void main() {
  float s = sin(kind.x), c = cos(kind.x);
  vec2 p = place.xy + mat2(c, s, -s, c) * (corner * place.zw * .5);
  gl_Position = vec4(p.x / view.x * 2. - 1., 1. - p.y / view.y * 2., 0., 1.);
  uv = (vec2(mod(kind.y, 4.), floor(kind.y / 4.)) + corner * .49 + .5) / vec2(4., 7.);
  tint = color; hot = kind.z;
}`;
const FRAG = `#version 300 es
precision mediump float;
in vec2 uv; in vec4 tint; in float hot;
uniform sampler2D sheet;
out vec4 result;
void main() {
  vec4 s = texture(sheet, uv);           // red: how solid, green: how close to the middle
  float a = s.r * tint.a;
  result = vec4(mix(tint.rgb * (1. - s.b * .75), vec3(1.), s.g * hot) * a, a); // blue: shade
}`;

// The pictures a particle can have, by their place in the sheet.
export const [GLOW, PUFF, SPARK, SHARD, RING, VEIL, STAR, CHIP, SMOKE, VEIL2, CHIP2, WISP, MOTE, SMOKE2, SPIKE, SPLAT, CHIP3, BLADE, SPEAR, ASH,
  RUNE1] = Array.from({ length: 21 }, (_, i) => i); // from RUNE1 on: four runes of magic, four of healing

// 4 x 7 pictures. Red holds the picture, green its hot middle, blue its shaded side.
function spriteSheet() {
  const S = 128;
  const sheet = document.createElement('canvas');
  sheet.width = S * 4;
  sheet.height = S * 7;
  const g = sheet.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#000';
  g.fillRect(0, 0, sheet.width, sheet.height);
  g.globalCompositeOperation = 'lighter';
  const rand = (i) => { const v = Math.sin(i * 91.7 + 4.1) * 43758.5; return v - Math.floor(v); };
  const soft = (x, y, r, stops) => {
    const f = g.createRadialGradient(x, y, 0, x, y, r);
    for (const [at, red, green] of stops) f.addColorStop(at, `rgb(${red},${green},0)`);
    g.fillStyle = f;
    g.beginPath();
    g.arc(x, y, r, 0, TAU);
    g.fill();
  };
  const cell = (i, draw) => {
    g.save();
    g.beginPath();
    g.rect((i % 4) * S, Math.floor(i / 4) * S, S, S);
    g.clip();
    g.translate((i % 4) * S + S / 2, Math.floor(i / 4) * S + S / 2);
    draw();
    g.restore();
  };
  const poly = (pts, color) => { g.fillStyle = color; g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.fill(); };
  cell(GLOW, () => soft(0, 0, 62, [[0, 255, 255], [0.16, 225, 160], [0.42, 80, 10], [0.7, 20, 0], [1, 0, 0]]));
  cell(MOTE, () => { soft(0, 0, 62, [[0, 90, 0], [0.4, 28, 0], [1, 0, 0]]); soft(0, 0, 26, [[0, 255, 255], [0.45, 190, 170], [1, 0, 0]]); });
  cell(SPARK, () => { g.scale(1, 0.09); soft(18, 0, 44, [[0, 255, 255], [0.4, 200, 110], [1, 0, 0]]); soft(0, 0, 62, [[0, 90, 30], [1, 0, 0]]); });
  cell(SHARD, () => { // a splinter with a lit and a shaded face
    poly([[-58, 0], [-10, -15], [58, -1], [4, 16]], 'rgb(200,0,0)');
    poly([[-58, 0], [-10, -15], [58, -1], [-6, 1]], 'rgb(55,170,0)');
    poly([[-58, 0], [-6, 1], [58, -1], [4, 16]], 'rgb(0,0,120)');
  });
  cell(RING, () => soft(0, 0, 60, [[0, 20, 0], [0.6, 25, 0], [0.82, 235, 120], [0.9, 130, 30], [1, 0, 0]]));
  cell(STAR, () => { // a glint: a soft point with faint rays
    for (const [sx, sy, m] of [[1, 0.035, 1], [0.035, 0.72, 1], [0.5, 0.05, 0.5]]) { g.save(); if (m < 1) g.rotate(0.785); g.scale(sx, sy); soft(0, 0, 62, [[0, 230 * m, 230 * m], [0.4, 90 * m, 40], [1, 0, 0]]); g.restore(); }
    soft(0, 0, 40, [[0, 90, 40], [1, 0, 0]]); soft(0, 0, 13, [[0, 255, 255], [1, 0, 0]]);
  });
  cell(SPLAT, () => { // thrown liquid: a lopsided gout with drops torn off it
    for (const [x, y, r] of [[4, 2, 27], [-14, 8, 20], [16, -10, 17], [-4, -14, 16], [22, 12, 11]]) soft(x, y, r, [[0, 150, 20], [0.72, 140, 0], [0.92, 60, 0], [1, 0, 0]]);
    for (let i = 0; i < 9; i++) { const a = rand(i) * TAU; const d = 38 + rand(i + 20) * 20; soft(Math.cos(a) * d, Math.sin(a) * d, 2.5 + rand(i + 40) * 5, [[0, 230, 30], [0.7, 200, 0], [1, 0, 0]]); }
    soft(-6, -9, 13, [[0, 20, 255], [1, 0, 0]]);
  });
  cell(BLADE, () => { // one clean cut, sharp at both ends
    for (const [w, c] of [[13, 'rgb(45,0,0)'], [7, 'rgb(80,50,0)'], [3.2, 'rgb(130,205,0)']]) { g.fillStyle = c; g.beginPath(); g.moveTo(-61, 14); g.quadraticCurveTo(0, -22 - w, 61, 14); g.quadraticCurveTo(0, -22 + w, -61, 14); g.fill(); }
  });
  cell(SPEAR, () => { // a long point flying to the right
    poly([[-60, 0], [20, -5], [60, 0], [20, 5]], 'rgb(190,60,0)');
    poly([[8, 0], [22, -11], [61, 0], [22, 11]], 'rgb(65,190,0)');
  });
for (let i = 0; i < 8; i++) cell(RUNE1 + i, () => {
    soft(0, 0, 60, [[0, 34, 0], [1, 0, 0]]);
    g.scale(42, 42);
    g.lineCap = g.lineJoin = 'round';
    const path = rune(i < 4 ? 'magic' : 'healing', [0, 3, 5, 6][i % 4]);
    for (const [c, w] of [['rgb(26,0,0)', 0.42], ['rgb(45,0,0)', 0.26], ['rgb(200,215,0)', 0.085]]) { g.strokeStyle = c; g.lineWidth = w; g.stroke(path); }
  });
  cell(ASH, () => poly([[-30, -8], [-6, -26], [28, -12], [20, 14], [-2, 10], [-20, 24]], 'rgb(210,0,40)'));

  // Smoke, flame and wisps come from noise, so no two puffs look like a circle.
  const table = Float32Array.from({ length: 4096 }, () => Math.random());
  const at = (x, y) => table[((x & 63) + (y & 63) * 64)];
  const smooth = (v) => v * v * (3 - 2 * v);
  const noise = (x, y) => {
    const i = Math.floor(x); const j = Math.floor(y); const u = smooth(x - i); const v = smooth(y - j);
    return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
  };
  const fbm = (x, y) => { let s = 0; let a = 0.5; for (let o = 0; o < 5; o++) { s += a * noise(x, y); x = x * 2.03 + 5; y = y * 2.03 + 9; a *= 0.5; } return s; };
  const step = (a, b, v) => smooth(Math.max(0, Math.min(1, (v - a) / (b - a))));
  const paint = (i, fn) => {
    const img = g.createImageData(S, S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const u = ((x + 0.5) / S) * 2 - 1;
      const v = ((y + 0.5) / S) * 2 - 1;
      const [r, gr, b] = fn(u, v);
      const k = (x + y * S) * 4;
      img.data[k] = r * 255; img.data[k + 1] = gr * 255; img.data[k + 2] = b * 255; img.data[k + 3] = 255;
    }
    g.putImageData(img, (i % 4) * S, Math.floor(i / 4) * S);
  };
  const cloud = (o, thin) => (u, v) => {
    const wx = fbm(u * 1.6 + o, v * 1.6) - 0.5;
    const wy = fbm(u * 1.6 + 7, v * 1.6 + o) - 0.5;
    const n = fbm(u * 2.4 + wx * 2.2 + o, v * 2.4 + wy * 2.2 + 3);
    const lit = fbm(u * 2.4 + wx * 2.2 + o + 0.18, v * 2.4 + wy * 2.2 + 3.18);
    const a = step(1, 0.15, Math.hypot(u, v) + (0.5 - n) * 0.9) * step(thin, thin + 0.4, n);
    return [a, a * step(0.6, 0, Math.hypot(u, v)) * 0.5, Math.max(0, Math.min(1, 0.35 + (n - lit) * 5)) * (a > 0.01 ? 0.75 : 0)];
  };
  paint(SMOKE, cloud(2, 0.22));
  paint(SMOKE2, cloud(21, 0.3));
  paint(PUFF, (u, v) => { const [a, h] = cloud(33, 0.12)(u, v); return [a, h, 0]; });
  // Threads of vapour: several strands, thin and thick, that fade before they end.
  const veil = (o) => (u, v) => {
    let sum = 0;
    for (let i = 0; i < 3; i++) {
      const y = Math.sin(u * (1.7 + i * 0.6) + o + i * 1.9) * 0.2 + (fbm(u * 1.5 + o + i * 9, i * 3 + o) - 0.5) * 0.75;
      const w = (0.05 + 0.13 * fbm(u * 2 + i * 5 + o, 4)) * (1 - 0.6 * u * u);
      sum += Math.exp(-(((v - y) / w) ** 2)) * (i ? 0.45 : 0.8);
    }
    const a = Math.min(1, sum) * step(1, 0.25, Math.abs(u)) * step(1, 0.6, Math.abs(v)) * (0.25 + 1.1 * fbm(u * 3 + o, v * 3 + 6));
    return [Math.min(1, a) * 0.85, Math.min(1, a) ** 3 * 0.5, 0];
  };
  paint(WISP, veil(1.3));
  paint(VEIL, veil(7.1));
  paint(VEIL2, veil(12.7));
  // Broken stone: a lump cut by a few planes, each catching the light its own way.
  const rock = (o) => {
    const cuts = Array.from({ length: 9 }, (_, i) => { const a = (i / 9) * TAU + rand(i + o) * 0.6; const tilt = 0.35 + rand(i * 3 + o) * 0.9; return [Math.cos(a) * tilt, Math.sin(a) * tilt, 0.42 + rand(i * 7 + o) * 0.3]; });
    cuts.push([0.1, -0.15, 0.5]);
    return (u, v) => {
      let top = 9; let lean = cuts[0];
      for (const c of cuts) { const h = c[2] - (u * c[0] + v * c[1]); if (h < top) { top = h; lean = c; } }
      const light = 0.62 - (lean[0] * -0.45 + lean[1] * -0.65) * 0.75 + (fbm(u * 7 + o, v * 7) - 0.5) * 0.5;
      return [step(0, 0.05, top) * 0.95, step(0.75, 1.1, 1 - light + 0.35) * 0.18, Math.max(0, Math.min(1, light))];
    };
  };
  paint(CHIP, rock(3));
  paint(CHIP2, rock(41));
  paint(CHIP3, rock(77));
  // Ice: a few slim crystals, clear at the edges, rooted in frost.
  const crystals = [[0, 0.95, 0.15], [-0.42, 0.62, 0.11], [0.36, 0.7, 0.12]];
  paint(SPIKE, (u, v) => {
    let best = [0, 0, 0];
    for (const [a, l, w] of crystals) {
      const x = u * Math.cos(a) + (v - 0.85) * Math.sin(a);
      const h = (u * Math.sin(a) - (v - 0.85) * Math.cos(a)) / (l * 1.75);
      if (h < 0 || h > 1) continue;
      const wide = w * Math.min(1, (1 - h) * 2.4) * (0.75 + 0.25 * h);
      const e = Math.abs(x) / Math.max(wide, 0.001);
      if (e > 1) continue;
      const left = x < -wide * 0.15;
      const a1 = (0.5 + 0.4 * step(0.55, 1, e) + 0.2 * noise(x * 14, h * 9)) * step(0, 0.3, h);
      if (a1 > best[0]) best = [Math.min(1, a1), left ? 0.55 + 0.4 * step(0.6, 1, e) : 0.12, left ? 0 : 0.45 + 0.3 * h];
    }
    return best;
  });
  return sheet;
}

// ---------------------------------------------------------------------------

export class Renderer {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.gl = null; });
    this.canvas.addEventListener('webglcontextrestored', () => this.start());
    this.start();
  }

  start() {
    const gl = this.canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false });
    if (!gl) return; // no graphics card: the outlines, runes and lightning still show
    this.later = gl.getExtension('KHR_parallel_shader_compile');
    this.areas = new Map();
    const corners = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const base = () => { const v = gl.createVertexArray(); gl.bindVertexArray(v); gl.bindBuffer(gl.ARRAY_BUFFER, corners); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); return v; };
    this.quad = base();
    this.many = base();
    this.buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    [[1, 4, 0], [2, 3, 4], [3, 4, 7]].forEach(([loc, n, at]) => {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, n, gl.FLOAT, false, FLOATS * 4, at * 4);
      gl.vertexAttribDivisor(loc, 1);
    });
    this.sprites = this.program(VERT, FRAG);
    this.bend = this.program(AREA_VERT, BEND_FRAG);
    const texture = (unit, filter) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, filter);
      for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
    };
    texture(1, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, 720, 1, 0, gl.RED, gl.FLOAT, null);
    texture(2, gl.LINEAR);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, spriteSheet());
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.gl = gl;
  }

  // Programs are built in the background; until one is ready its effect plays without it.
  program(vert, frag) {
    const gl = this.canvas.getContext('webgl2');
    const shader = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const p = gl.createProgram();
    gl.attachShader(p, shader(gl.VERTEX_SHADER, vert));
    gl.attachShader(p, shader(gl.FRAGMENT_SHADER, frag));
    gl.linkProgram(p);
    return { p, at: {}, ready: false };
  }

  use(prog) {
    const { gl } = this;
    if (!prog.ready) {
      if (prog.failed || (this.later && !gl.getProgramParameter(prog.p, this.later.COMPLETION_STATUS_KHR))) return false;
      if (!gl.getProgramParameter(prog.p, gl.LINK_STATUS)) {
        prog.failed = true;
        console.warn('[effects]', gl.getProgramInfoLog(prog.p), ...gl.getAttachedShaders(prog.p).map((s) => gl.getShaderInfoLog(s)));
        return false;
      }
      prog.ready = true;
      for (let i = gl.getProgramParameter(prog.p, gl.ACTIVE_UNIFORMS) - 1; i >= 0; i--) {
        const { name } = gl.getActiveUniform(prog.p, i);
        prog.at[name.replace('[0]', '')] = gl.getUniformLocation(prog.p, name);
      }
    }
    gl.useProgram(prog.p);
    return true;
  }

  area(look) {
    if (!this.areas.has(look)) this.areas.set(look, this.program(AREA_VERT, `#version 300 es\n#define LOOK ${LOOK_IDS.indexOf(look)}\n${AREA_FRAG}`));
    return this.areas.get(look);
  }

  // Gets the looks ready one after another while nothing else is going on.
  warm(looks = [...LOOK_IDS]) {
    if (!this.gl || !looks.length) return;
    this.area(looks.shift());
    setTimeout(() => this.warm(looks), 250);
  }

  size(env, k) {
    const { canvas } = this;
    const cw = Math.round(env.cw * k);
    const ch = Math.round(env.ch * k);
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
  }

  // Draws one effect's area onto g, which is in screen pixels. s: what effects.js says about this moment.
  // next, over: what it is turning into, and how far (0..1) it has.
  drawArea(g, env, geo, s, next, over) {
    const { gl, canvas } = this;
    if (!gl || !this.use(this.area(s.look))) return;
    const { at } = this.area(s.look);
    const { cell } = geo;
    const melee = s.shape === 'melee';
    const shape = SHAPE_IDS[s.shape];
    const pad = shape === 3 ? 0.9 : s.lasting ? 0.5 : 1.4;
    const R = geo.R / cell;
    const len = geo.len / cell;
    const half = geo.half / cell;
    const box = melee ? [-1.9, -1.9, 1.9, 1.9]
      : shape === 1 ? [-pad, -len * 0.47 - pad, len + pad, len * 0.47 + pad]
        : shape === 2 || shape === 3 ? [-pad, -half - pad, len + pad, half + pad]
          : [-R * 1.3 - pad, -R * 1.3 - pad, R * 1.3 + pad, R * 1.3 + pad];
    const ang = shape === 0 || shape === 4 ? 0 : geo.ang;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    const x = geo.c.x * env.scale + env.ox;
    const y = geo.c.y * env.scale + env.oy;
    const px = cell * env.scale;
    // The part of the screen it covers.
    const xs = [];
    const ys = [];
    for (const u of [box[0], box[2]]) for (const v of [box[1], box[3]]) { xs.push(x + (cos * u - sin * v) * px); ys.push(y + (sin * u + cos * v) * px); }
    const x0 = Math.max(0, Math.floor(Math.min(...xs)));
    const y0 = Math.max(0, Math.floor(Math.min(...ys)));
    const x1 = Math.min(env.cw, Math.ceil(Math.max(...xs)));
    const y1 = Math.min(env.ch, Math.ceil(Math.max(...ys)));
    if (x1 <= x0 || y1 <= y0) return;
    this.size(env, this.k);
    // Soft shapes do not need every pixel: drawn smaller, then stretched. More so while the device struggles.
    // While one look turns into another both are drawn, so it goes down and comes back little by little.
    const k = Math.min(this.k, s.fine) * (next ? 1 - 0.35 * Math.sin(Math.PI * over) : 1);
    const w = Math.max(1, Math.round((x1 - x0) * k));
    const h = Math.max(1, Math.round((y1 - y0) * k));
    gl.viewport(0, 0, w, h);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, w, h);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.BLEND);
    gl.uniform4f(at.box, ...box);
    gl.uniform2f(at.origin, x - x0, y - y0);
    gl.uniform2f(at.view, x1 - x0, y1 - y0);
    gl.uniform2f(at.turn, cos, sin);
    gl.uniform1f(at.px, px);
    gl.uniform1i(at.shape, shape);
    gl.uniform1i(at.octaves, s.octaves);
    gl.uniform3fv(at.pal, s.pal);
    if (at.pops) {
      const pops = this.pops ||= new Float32Array(24);
      pops.fill(0);
      s.pops.forEach(([u, v, age, size], i) => { const [dx, dy] = [(u - geo.c.x) / cell, (v - geo.c.y) / cell]; pops.set([dx * cos + dy * sin, dy * cos - dx * sin, age, size], i * 4); });
      gl.uniform4fv(at.pops, pops);
    }
    gl.uniform1f(at.len, len);
    gl.uniform1f(at.wide, half);
    gl.uniform1f(at.R, R);
    gl.uniform1f(at.walled, s.limit ? 1 : 0);
    if (s.limit) this.walls(at, s.limit, geo);
    gl.uniform1i(at.walls, 1);
    gl.bindVertexArray(this.quad);
    const put = (s) => {
      for (const name of ['T', 't', 'seed', 'power', 'front', 'decal', 'blast', 'rough', 'white', 'above', 'waves', 'spark', 'age', 'rest', 'middle']) if (at[name]) gl.uniform1f(at[name], s[name]);
      gl.uniform1f(at.lasting, s.lasting ? 1 : 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    put(s);
    gl.enable(gl.BLEND);
    if (next) { // an even mix of the two
      gl.blendColor(over, over, over, over);
      gl.blendFunc(gl.CONSTANT_COLOR, gl.ONE_MINUS_CONSTANT_COLOR);
      put(next);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }
    gl.disable(gl.SCISSOR_TEST);
    g.drawImage(canvas, 0, canvas.height - h, w, h, x0, y0, x1 - x0, y1 - y0);
  }

  walls(at, limit, geo) {
    const { gl } = this;
    const table = this.table ||= new Float32Array(720);
    for (let i = 0; i < 720; i++) table[i] = limit.far[i] / geo.cell;
    gl.activeTexture(gl.TEXTURE1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 720, 1, gl.RED, gl.FLOAT, table);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform2f(at.eye, (limit.ox - geo.c.x) / geo.cell, (limit.oy - geo.c.y) / geo.cell);
  }

  // Bends what is already on the canvas behind g. list: { geo, t, T, waves, force, haze, limit, clip(g) }.
  distort(g, env, list) {
    const { gl, canvas } = this;
    if (!gl || !this.use(this.bend)) return;
    const { at } = this.bend;
    gl.activeTexture(gl.TEXTURE2);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, g.canvas);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.activeTexture(gl.TEXTURE0);
    this.size(env, this.k);
    for (const s of list) {
      const { geo } = s;
      const x = geo.c.x * env.scale + env.ox;
      const y = geo.c.y * env.scale + env.oy;
      const px = geo.cell * env.scale;
      const r = (geo.R / geo.cell) * 1.5 + 1;
      const x0 = Math.max(0, Math.floor(x - r * px));
      const y0 = Math.max(0, Math.floor(y - r * px));
      const x1 = Math.min(env.cw, Math.ceil(x + r * px));
      const y1 = Math.min(env.ch, Math.ceil(y + r * px));
      if (x1 <= x0 || y1 <= y0) continue;
      const w = Math.min(canvas.width, Math.round((x1 - x0) * this.k));
      const h = Math.min(canvas.height, Math.round((y1 - y0) * this.k));
      gl.viewport(0, 0, w, h);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.disable(gl.BLEND);
      gl.uniform4f(at.box, -r, -r, r, r);
      gl.uniform2f(at.origin, x - x0, y - y0);
      gl.uniform2f(at.corner0, x0, y0);
      gl.uniform2f(at.view, x1 - x0, y1 - y0);
      gl.uniform2f(at.size, env.cw, env.ch);
      gl.uniform2f(at.turn, 1, 0);
      gl.uniform1i(at.scene, 2);
      gl.uniform1i(at.walls, 1);
      gl.uniform1f(at.walled, s.limit ? 1 : 0);
      if (s.limit) this.walls(at, s.limit, geo);
      for (const [k, v] of Object.entries({ px, R: geo.R / geo.cell, t: s.t, T: s.T, waves: s.waves, force: s.force, haze: s.haze })) gl.uniform1f(at[k], v);
      gl.bindVertexArray(this.quad);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.enable(gl.BLEND);
      g.save();
      s.clip(g);
      g.drawImage(canvas, 0, canvas.height - h, w, h, x0, y0, x1 - x0, y1 - y0);
      g.restore();
    }
  }

  // Draws particles; sizes in screen pixels.
  drawParticles(g, env, data, count) {
    const { gl, canvas } = this;
    if (!gl || !count || !this.use(this.sprites)) return;
    this.size(env, this.k);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(this.sprites.at.view, env.cw, env.ch);
    gl.bindVertexArray(this.many);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, count * FLOATS), gl.DYNAMIC_DRAW);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    g.drawImage(canvas, 0, 0, env.cw, env.ch);
  }
}
