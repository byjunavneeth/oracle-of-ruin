// Spell and attack effects on the battle map.
//
// Nothing is made per spell: an effect is a SHAPE (cone, burst, wall...) plus a LOOK (fire, cold,
// healing...). A shape says where things happen and how they move; a look says what they are made of.
// Any shape works with any look.
//
// A cast is staged: light gathers at the caster, something flies, it lands with a flash and a shove,
// burns out, and leaves a mark on the ground for a moment.
// Layers, from below: the ground under the tokens (area, marks, circles), solid particles (smoke,
// stone, ice), the glow of the area, glowing particles, and lines (lightning, light from above).
// The areas and particles are drawn by the graphics card (effects-gl.js).
// Positions are board units; sizes and speeds in the tables below are in grid squares.
import { ASH, BLADE, CHIP, CHIP2, CHIP3, FLOATS, GLOW, MOTE, PUFF, Renderer, RING, RUNE1, SHARD, SMOKE, SMOKE2, SPARK,
  SPEAR, SPLAT, STAR, VEIL, VEIL2, WISP } from './effects-gl.js';
import { Bolts } from './effect-bolts.js';
import { drawCircle, drawRow } from './effect-runes.js';

const TAU = Math.PI * 2;
const CONE_HALF = Math.atan(0.5); // a cone is as wide as it is long
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const rnd = (a = 1, b = 0) => b + Math.random() * (a - b);
const lerp = (a, b, t) => a + (b - a) * t;
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const css = (c, a) => `rgba(${c.map((v) => Math.round(v * 255)).join(',')},${clamp(a, 0, 1)})`;

// label and icon for the panel, starting size in feet, and whether it has a width
export const SHAPES = {
  cone: { label: 'Cone', icon: 'fxCone', size: 30 },
  line: { label: 'Line', icon: 'fxLine', size: 60, width: 5 },
  burst: { label: 'Burst', icon: 'fxBurst', size: 20 },
  square: { label: 'Square', icon: 'fxSquare', size: 15 },
  aura: { label: 'Aura', icon: 'fxAura', size: 15 },
  wall: { label: 'Wall', icon: 'fxWall', size: 60, width: 5 },
  bolt: { label: 'Projectile', icon: 'fxBolt', size: 0 },
  melee: { label: 'Melee', icon: 'fxMelee', size: 0 },
  target: { label: 'On target', icon: 'fxTarget', size: 0 }
};

// A look's particles: w = share of the particles, size = [start, end], life = [min, max] seconds,
// glow = shines (otherwise solid, like smoke or stone), rise = drift up the screen, spin = turning,
// core = how white-hot the middle is, ramp = colours over its life (the look's own when left out),
// along = points where it flies, long = stretched, stir = wanders about, flicker, late = fades in slowly.
// extra: the things only this look has. n: how many a square; how: they 'grow' where they stand as it
// reaches them, 'fly' out from the caster or the middle, or 'drift'. only / not: shapes it belongs to.
// rest: what is thrown out once, where it lands: { n: per square of area, ...a particle }.
const SMOKE_RAMP = ['#6a5f66', '#3a343c', '#1c181e'];
const STONE = ['#a59a90', '#776c63', '#443d38'];
const DUST = ['#e4d6bd', '#b89d7a', '#75614a'];
const FUMES = [SMOKE, SMOKE2];
const CARVED = [0, 1, 2, 3].map((i) => RUNE1 + i); // runes of magic
const GROWN = [4, 5, 6, 7].map((i) => RUNE1 + i); // runes of healing
const VEILS = [WISP, VEIL, VEIL2];
const EMBER = ['#fff2c0', '#ffb040', '#ee5312', '#4a1206']; // glowing cinders, whatever colour the spell has
const ROCKS = [CHIP, CHIP2, CHIP3];
// open: how a blast begins. 'out' is thrown from the middle, 'in' is dragged to it, 'swirl' turns around it,
// 'still' appears where it is. spread: seconds to fill the area. last: how long it goes on, compared to others.
// flash: how bright the first moment is. wind: on a creature it circles instead of hitting.
export const LOOKS = {
  fire: { label: 'Fire', ramp: ['#fff0b0', '#ffa32a', '#f2430f', '#5e1206'], open: 'out', spread: 0.3, last: 1.8, flash: 1, mark: null, extra: [
    { n: 2.4, how: 'drift', sprite: MOTE, glow: 1, size: [0.05, 0.014], life: [1.2, 3.2], alpha: 1, core: 0.8, rise: 1.3, wild: 0.7, stir: 3, flicker: 1 },
    { n: 0.5, how: 'drift', sprite: FUMES, size: [0.5, 1.5], life: [1.4, 2.6], alpha: 0.2, rise: 1.2, ramp: SMOKE_RAMP, late: 0.4, spin: 0.4 }],
  linger: { n: 0.6, time: 5, rate: 7, parts: [ // what burns on is drawn on the ground; this is what rises from it
    { w: 0.8, sprite: MOTE, glow: 1, size: [0.045, 0.014], life: [0.8, 2.2], alpha: 1, core: 0.8, rise: 1.2, wild: 0.4, stir: 2.4, flicker: 1 },
    { w: 0.2, sprite: FUMES, size: [0.25, 0.95], life: [1.2, 2.2], alpha: 0.16, rise: 1.1, ramp: SMOKE_RAMP, late: 0.3, spin: 0.5, wild: 0.1 }] },
  parts: [
    { w: 0.9, sprite: MOTE, glow: 1, size: [0.055, 0.015], life: [0.6, 1.9], alpha: 1, core: 0.8, rise: 1.5, wild: 1.8, stir: 3.2, flicker: 1 },
    { w: 0.1, sprite: FUMES, size: [0.4, 1.1], life: [0.9, 1.8], alpha: 0.16, rise: 1.1, ramp: SMOKE_RAMP, late: 0.4, spin: 0.5 }] },
  cold: { label: 'Cold', ramp: ['#ffffff', '#c4ecff', '#5fb2f2', '#1f5796'], open: 'out', spread: 0.34, last: 1.25, flash: 0.5, mark: null, extra: [
    { n: 0.8, how: 'fly', only: ['cone', 'line'], sprite: SHARD, size: [0.22, 0.16], life: [0.35, 0.7], alpha: 0.95, core: 0.6, along: true, over: 1.02 },
    { n: 1, how: 'drift', sprite: MOTE, glow: 1, size: [0.055, 0.025], life: [1, 2.4], alpha: 0.9, core: 0.9, wild: 0.5, stir: 1.4, flicker: 1 }],
  linger: { n: 0.55, time: 3.6, rate: 5, parts: [
    { w: 0.5, sprite: FUMES, size: [0.4, 1], life: [1, 1.8], alpha: 0.18, ramp: ['#ffffff', '#d6f0ff', '#a9cfe8'], late: 0.3, stir: 0.4 },
    { w: 0.5, sprite: MOTE, glow: 1, size: [0.055, 0.02], life: [0.6, 1.4], alpha: 1, core: 1, stir: 0.8, flicker: 1 }] },
  parts: [
    { w: 0.32, sprite: [SMOKE, PUFF], size: [0.5, 1.3], life: [0.8, 1.7], alpha: 0.26, ramp: ['#ffffff', '#d6f0ff', '#a9cfe8'], late: 0.2, stir: 0.5 },
    { w: 0.24, sprite: SHARD, size: [0.24, 0.16], life: [0.4, 0.9], alpha: 1, core: 0.6, along: true },
    { w: 0.44, sprite: MOTE, glow: 1, size: [0.06, 0.025], life: [0.8, 2], alpha: 0.95, core: 0.9, wild: 0.9, stir: 1.2, flicker: 1 }],
  rest: [{ n: 0.6, sprite: SHARD, size: [0.24, 0.17], life: [0.7, 1.3], alpha: 1, core: 0.5, along: true, fling: 1.02, hop: 0.6 }] },
  lightning: { label: 'Lightning', ramp: ['#ffffff', '#cfe0ff', '#7f92ff', '#3d2bc4'], open: 'still', spread: 0.08, last: 1.3, flash: 0.8, mark: 'zap', extra: [],
  linger: { time: 3.4, rate: 55, light: 1.3, ramp: EMBER, parts: [ // where it struck: cinders and a thread of smoke
    { w: 0.85, sprite: MOTE, glow: 1, size: [0.075, 0.02], life: [0.7, 1.9], alpha: 1, core: 0.7, rise: 0.8, wild: 0.6, stir: 1.8, flicker: 1, ramp: EMBER },
    { w: 0.15, sprite: FUMES, size: [0.15, 0.7], life: [0.9, 1.7], alpha: 0.18, rise: 0.9, ramp: SMOKE_RAMP, late: 0.3 }] },
  parts: [{ w: 1, sprite: MOTE, glow: 1, size: [0.045, 0.014], life: [0.3, 0.9], alpha: 0.8, core: 1, wild: 1.6, stir: 3, flicker: 1 }] },
  acid: { label: 'Acid', ramp: ['#f2ffb0', '#b4ee2c', '#61a30f', '#234305'], open: 'out', spread: 0.32, last: 1.25, flash: 0.35, mark: null, extra: [
    { n: 0.5, how: 'grow', sprite: SPLAT, size: [0.14, 0.32], life: [0.9, 1.9], alpha: 0.75, core: 0.6, wild: 0 },
    { n: 0.8, how: 'fly', only: ['cone', 'line', 'bolt', 'target', 'melee'], sprite: SPLAT, size: [0.18, 0.1], life: [0.35, 0.7], alpha: 0.95, core: 0.6, hop: 0.8, spin: 4, over: 1 },
    { n: 0.4, how: 'drift', sprite: FUMES, size: [0.35, 1.2], life: [1, 2], alpha: 0.26, rise: 1.3, late: 0.3, ramp: ['#e2ecc0', '#a9b98a', '#6d7a5a'] }],
  linger: { n: 0.5, time: 3.8, rate: 7, light: 0.7, parts: [
    { w: 0.55, sprite: FUMES, size: [0.18, 0.75], life: [0.9, 1.7], alpha: 0.26, rise: 1.1, late: 0.25, ramp: ['#e2ecc0', '#a9b98a', '#6d7a5a'] },
    { w: 0.45, sprite: MOTE, glow: 1, size: [0.06, 0.02], life: [0.4, 0.9], alpha: 1, core: 0.5, rise: 0.8, wild: 0.6 }] },
  parts: [
    { w: 0.4, sprite: SPLAT, size: [0.15, 0.07], life: [0.4, 0.9], alpha: 0.95, core: 0.6, wild: 1.2, hop: 0.8, spin: 5 },
    { w: 0.3, sprite: MOTE, size: [0.12, 0.05], life: [0.3, 0.8], alpha: 1, core: 0.5, wild: 2, hop: 0.7 },
    { w: 0.2, sprite: FUMES, size: [0.35, 1.1], life: [0.9, 1.8], alpha: 0.28, rise: 0.8, late: 0.25 },
    { w: 0.1, sprite: MOTE, glow: 1, size: [0.07, 0.02], life: [0.4, 0.9], alpha: 1, core: 0.5, rise: 0.6, wild: 1 }],
  rest: [{ n: 0.9, sprite: SPLAT, size: [0.2, 0.12], life: [0.4, 0.8], alpha: 1, core: 0.6, hop: 1.1, fling: 1.05, spin: 5 }] },
  poison: { label: 'Poison', ramp: ['#d3ee86', '#86b83c', '#457a33', '#1c3620'], open: 'still', spread: 0.6, last: 2, flash: 0.1, mark: null, extra: [
    { n: 0.5, how: 'fly', only: ['cone', 'line'], sprite: FUMES, size: [0.4, 1.4], life: [0.6, 1.2], alpha: 0.3, spin: 1.5, over: 0.95 },
    { n: 0.5, how: 'drift', sprite: VEILS, glow: 1, size: [0.6, 1.3], life: [1, 2], alpha: 0.26, stir: 1, wild: 0.3, late: 0.35, spin: 0.5, rise: 0.3 }],
  linger: { n: 0.45, time: 4.2, rate: 4.5, parts: [
    { w: 0.8, sprite: FUMES, size: [0.6, 1.4], life: [1.2, 2], alpha: 0.2, wild: 0.3, stir: 0.7, late: 0.3, spin: 0.7 },
    { w: 0.2, sprite: VEILS, glow: 1, size: [0.4, 0.9], life: [1, 1.7], alpha: 0.2, wild: 0.3, stir: 1, late: 0.3, spin: 0.5 }] },
  parts: [
    { w: 0.66, sprite: FUMES, size: [0.6, 1.7], life: [1.1, 2.1], alpha: 0.24, wild: 0.5, stir: 0.8, late: 0.25, spin: 0.7 },
    { w: 0.34, sprite: MOTE, glow: 1, size: [0.055, 0.025], life: [1, 2], alpha: 0.7, core: 0.2, rise: 0.4, stir: 1.8, flicker: 1 }] },
  necrotic: { label: 'Necrotic', ramp: ['#c79bff', '#6e2fb5', '#2c1147', '#0b0412'], open: 'in', spread: 0.5, last: 1.5, flash: 0, mark: null, extra: [
    { n: 0.5, how: 'fly', only: ['cone', 'line', 'melee', 'target', 'bolt'], sprite: VEILS, glow: 1, size: [0.5, 1], life: [0.45, 0.9], alpha: 0.5, core: 0.1, along: true, stir: 1.2, over: 0.95 },
    { n: 0.7, how: 'drift', sprite: ASH, size: [0.075, 0.04], life: [1, 2.2], alpha: 1, spin: 3, stir: 1.4, rise: 1, ramp: ['#1a0a2b', '#07030c'] }],
  linger: { n: 0.6, time: 3.8, rate: 6, parts: [
    { w: 0.55, sprite: FUMES, size: [0.35, 0.9], life: [0.8, 1.5], alpha: 0.4, rise: 0.8, stir: 0.7, ramp: ['#3c1a5c', '#1a0a2b', '#07030c'], late: 0.25 },
    { w: 0.45, sprite: MOTE, glow: 1, size: [0.055, 0.02], life: [0.8, 1.6], alpha: 1, core: 0.3, rise: 1, stir: 1.8, flicker: 1 }] },
  parts: [
    { w: 0.42, sprite: FUMES, size: [0.6, 1.4], life: [0.8, 1.6], alpha: 0.42, wild: 0.3, stir: 0.6, ramp: ['#3c1a5c', '#1a0a2b', '#07030c'], late: 0.2 },
    { w: 0.26, sprite: VEILS, glow: 1, size: [0.5, 1], life: [0.6, 1.3], alpha: 0.42, core: 0.1, along: true, wild: 0.4, stir: 0.9, late: 0.2 },
    { w: 0.32, sprite: MOTE, glow: 1, size: [0.06, 0.02], life: [0.8, 1.7], alpha: 1, core: 0.3, rise: 0.8, stir: 1.8, flicker: 1 }] },
  radiant: { label: 'Radiant', ramp: ['#fffdf0', '#ffe98f', '#ffc23a', '#a9640c'], open: 'still', spread: 0.16, last: 1.4, flash: 1, wind: true, mark: 'circles', extra: [
    { n: 0.25, how: 'grow', only: ['target', 'bolt', 'melee'], sprite: STAR, glow: 1, size: [0.8, 1.5], life: [0.25, 0.6], alpha: 0.9, core: 1, wild: 0, up: true },
    { n: 1, how: 'drift', sprite: MOTE, glow: 1, size: [0.075, 0.02], life: [1.2, 2.6], alpha: 1, core: 0.8, rise: 1.3, stir: 0.9, flicker: 1 },
    { n: 0.3, how: 'drift', sprite: PUFF, glow: 1, size: [0.5, 1.2], life: [0.9, 1.7], alpha: 0.14, core: 0, rise: 0.4, late: 0.3 }],
  linger: { n: 0.7, time: 3.6, rate: 7, parts: [
    { w: 0.85, sprite: MOTE, glow: 1, size: [0.065, 0.02], life: [0.9, 1.9], alpha: 1, core: 0.8, rise: 1.4, stir: 0.7, flicker: 1 },
    { w: 0.15, sprite: STAR, glow: 1, size: [0.05, 0.22], life: [0.4, 0.8], alpha: 0.8, core: 1, up: true }] },
  parts: [
    { w: 0.1, sprite: STAR, glow: 1, size: [0.06, 0.28], life: [0.35, 0.8], alpha: 0.85, core: 1, up: true },
    { w: 0.72, sprite: MOTE, glow: 1, size: [0.075, 0.02], life: [0.8, 1.9], alpha: 1, core: 0.9, rise: 1.4, stir: 0.7, flicker: 1 },
    { w: 0.18, sprite: PUFF, glow: 1, size: [0.4, 0.9], life: [0.4, 0.9], alpha: 0.14, core: 0.1, rise: 0.5 }] },
  force: { label: 'Force', ramp: ['#ffffff', '#e2b8ff', '#9a4dff', '#33107a'], open: 'swirl', spread: 0.34, last: 1.25, flash: 0.6, wind: true, mark: null, extra: [
    { n: 0.6, how: 'fly', sprite: VEILS, glow: 1, size: [0.4, 0.9], life: [0.5, 1], alpha: 0.42, core: 0.15, along: true, stir: 1.4, over: 0.95 }],
  linger: { n: 0.7, time: 3.4, rate: 6, parts: [
    { w: 0.3, sprite: PUFF, glow: 1, size: [0.35, 0.85], life: [0.9, 1.6], alpha: 0.18, core: 0, wild: 0.3, stir: 1, late: 0.3 },
    { w: 0.7, sprite: MOTE, glow: 1, size: [0.065, 0.02], life: [0.7, 1.5], alpha: 1, core: 0.6, rise: 0.5, stir: 2, flicker: 1 }] },
  parts: [
    { w: 0.3, sprite: VEILS, glow: 1, size: [0.35, 0.8], life: [0.5, 1.1], alpha: 0.4, core: 0.15, along: true, wild: 0.4, stir: 1.4, late: 0.15 },
    { w: 0.6, sprite: MOTE, glow: 1, size: [0.075, 0.02], life: [0.5, 1.2], alpha: 1, core: 0.7, wild: 0.8, stir: 2.2 },
    { w: 0.1, sprite: PUFF, glow: 1, size: [0.4, 1], life: [0.4, 0.8], alpha: 0.16, core: 0 }],
  rest: [{ n: 0.35, sprite: ROCKS, size: [0.075, 0.053], life: [0.5, 1], alpha: 1, spin: 8, ramp: STONE, hop: 1, fling: 1.02 }] },
  psychic: { label: 'Psychic', ramp: ['#ffe6fa', '#ff7fd8', '#bd2cb0', '#440a56'], open: 'still', spread: 0.42, last: 1.35, flash: 0.3, wind: true, mark: 'circles', extra: [
    { n: 0.4, how: 'drift', sprite: VEILS, glow: 1, size: [0.5, 1.2], life: [0.8, 1.6], alpha: 0.32, core: 0.1, stir: 2.2, spin: 1.4, late: 0.25 }],
  linger: { n: 0.6, time: 3, rate: 5, parts: [
    { w: 0.25, sprite: VEILS, glow: 1, size: [0.3, 0.7], life: [0.8, 1.4], alpha: 0.24, core: 0, stir: 2, spin: 1.2, late: 0.3 },
    { w: 0.75, sprite: MOTE, glow: 1, size: [0.06, 0.02], life: [0.6, 1.2], alpha: 1, core: 0.5, stir: 3.4, flicker: 1 }] },
  parts: [
    { w: 0.3, sprite: VEILS, glow: 1, size: [0.4, 1], life: [0.6, 1.3], alpha: 0.36, core: 0.1, wild: 0.5, stir: 2.4, spin: 1.6, late: 0.2 },
    { w: 0.7, sprite: MOTE, glow: 1, size: [0.07, 0.02], life: [0.6, 1.3], alpha: 1, core: 0.5, stir: 3.8, flicker: 1 }] },
  thunder: { label: 'Thunder', ramp: ['#ffffff', '#c3d5f0', '#7488ae', '#2e3a54'], open: 'out', spread: 0.24, last: 1, flash: 0.8, mark: null, extra: [
    { n: 0.7, how: 'fly', sprite: FUMES, size: [0.4, 1.4], life: [0.5, 1], alpha: 0.32, spin: 2, over: 1.05, ramp: ['#e6eaf0', '#a7b0bd', '#6c7583'] },
    { n: 0.7, how: 'grow', sprite: ROCKS, size: [0.070, 0.052], life: [0.5, 0.9], alpha: 1, spin: 6, hop: 2, ramp: STONE, wild: 0.5 }],
  linger: { n: 0.5, time: 3.2, rate: 4, parts: [
    { w: 1, sprite: FUMES, size: [0.5, 1.4], life: [0.9, 1.7], alpha: 0.2, stir: 0.4, late: 0.25, spin: 0.6, ramp: ['#d9dfe8', '#9aa5b5', '#5b6475'] }] },
  parts: [
    { w: 0.6, sprite: FUMES, size: [0.45, 1.5], life: [0.6, 1.2], alpha: 0.22, ramp: ['#d9dfe8', '#9aa5b5', '#5b6475'], late: 0.12 },
    { w: 0.4, sprite: MOTE, glow: 1, size: [0.06, 0.02], life: [0.3, 0.8], alpha: 0.9, core: 0.5, wild: 2 }],
  rest: [{ n: 1, sprite: ROCKS, size: [0.075, 0.046], life: [0.5, 1.1], alpha: 1, spin: 9, ramp: STONE, hop: 1.4, fling: 1.1 }] },
  slashing: { label: 'Slashing', ramp: ['#ffffff', '#dfe8f2', '#93a4b8', '#46515f'], open: 'out', spread: 0.2, last: 1.2, flash: 0.2, mark: null, extra: [
    { n: 0.8, how: 'fly', not: ['melee', 'bolt', 'target'], sprite: BLADE, glow: 1, size: [0.9, 1.4], life: [0.22, 0.45], alpha: 0.9, core: 0.8, along: true, wild: 0, over: 1 },
    { n: 0.5, how: 'drift', not: ['melee', 'bolt', 'target'], sprite: FUMES, size: [0.3, 0.9], life: [0.6, 1.2], alpha: 0.2, ramp: DUST, late: 0.2 }],
  parts: [
    { w: 0.6, sprite: SPARK, glow: 1, size: [0.22, 0.07], life: [0.12, 0.34], alpha: 0.9, core: 0.8, along: true, wild: 2 },
    { w: 0.4, sprite: MOTE, glow: 1, size: [0.05, 0.02], life: [0.3, 0.7], alpha: 1, core: 0.8, wild: 1.5, ramp: ['#fff1c9', '#ffb25a', '#8a3c12'] }] },
  piercing: { label: 'Piercing', ramp: ['#ffffff', '#f3e8d0', '#c0a878', '#5f4f33'], open: 'out', spread: 0.2, last: 1.2, flash: 0.2, mark: null, extra: [
    { n: 1, how: 'fly', not: ['melee', 'bolt', 'target'], sprite: SPEAR, glow: 1, size: [0.7, 0.6], life: [0.2, 0.4], alpha: 0.95, core: 0.7, along: true, wild: 0, over: 1 },
    { n: 0.8, how: 'grow', not: ['melee', 'bolt', 'target'], sprite: FUMES, size: [0.15, 0.6], life: [0.4, 0.9], alpha: 0.3, ramp: DUST }],
  parts: [
    { w: 0.6, sprite: SPARK, glow: 1, size: [0.22, 0.07], life: [0.1, 0.3], alpha: 0.9, core: 0.7, along: true, wild: 2 },
    { w: 0.4, sprite: ROCKS, size: [0.053, 0.030], life: [0.3, 0.6], alpha: 1, spin: 9, hop: 0.6, ramp: STONE }] },
  bludgeoning: { label: 'Bludgeoning', ramp: ['#f7e8cc', '#c8a270', '#80603c', '#392817'], open: 'out', spread: 0.24, last: 1.1, flash: 0.15, mark: null, extra: [
    { n: 1.5, how: 'grow', sprite: ROCKS, size: [0.099, 0.070], life: [0.55, 1.1], alpha: 1, spin: 6, hop: 2.2, ramp: STONE, wild: 0.7 },
    { n: 1.6, how: 'fly', only: ['cone', 'line'], sprite: ROCKS, size: [0.104, 0.070], life: [0.4, 0.8], alpha: 1, spin: 9, hop: 1.4, ramp: STONE, over: 1.02 },
    { n: 0.9, how: 'fly', only: ['cone', 'line'], sprite: FUMES, size: [0.4, 1.4], life: [0.6, 1.1], alpha: 0.45, spin: 1.5, over: 1, ramp: DUST }],
  linger: { n: 0.5, time: 2.8, rate: 4, parts: [
    { w: 1, sprite: FUMES, size: [0.4, 1.2], life: [0.9, 1.6], alpha: 0.24, late: 0.2, spin: 0.5, ramp: DUST }] },
  parts: [
    { w: 0.55, sprite: FUMES, size: [0.4, 1.3], life: [0.6, 1.1], alpha: 0.34, late: 0.05, ramp: DUST },
    { w: 0.45, sprite: ROCKS, size: [0.075, 0.053], life: [0.4, 0.9], alpha: 1, spin: 8, wild: 1.6, ramp: STONE, hop: 1 }],
  rest: [{ n: 1.2, sprite: ROCKS, size: [0.093, 0.058], life: [0.6, 1.1], alpha: 1, spin: 7, ramp: STONE, hop: 1.3, fling: 1.05 }] },
  healing: { label: 'Healing', ramp: ['#f6fff8', '#a8ffc6', '#3fd482', '#0e6a3a'], open: 'still', spread: 0.6, last: 1.9, flash: 0.35, wind: true, mark: 'circles', extra: [
    { n: 0.32, how: 'drift', sprite: GROWN, glow: 1, size: [0.32, 0.4], life: [1.3, 2.4], alpha: 1, core: 0.55, up: true, wild: 0.1, rise: 1.5, late: 0.25 },
    { n: 0.3, how: 'drift', sprite: VEILS, glow: 1, size: [0.45, 1.1], life: [1, 1.9], alpha: 0.22, core: 0.1, rise: 1, stir: 0.9, spin: 0.7, late: 0.3 },
    { n: 1, how: 'drift', sprite: MOTE, glow: 1, size: [0.07, 0.02], life: [1.2, 2.6], alpha: 1, core: 0.8, rise: 1.5, stir: 1.1, flicker: 1, ramp: ['#fffbe0', '#ffe9a0', '#8fe0a0'] }],
  linger: { n: 0.5, time: 3.6, rate: 4, parts: [
    { w: 0.12, sprite: GROWN, glow: 1, size: [0.26, 0.32], life: [1.2, 2], alpha: 0.9, core: 0.5, up: true, wild: 0.1, rise: 1.3, late: 0.3 },
    { w: 0.88, sprite: MOTE, glow: 1, size: [0.06, 0.02], life: [0.9, 1.8], alpha: 1, core: 0.7, rise: 1.3, stir: 1, flicker: 1 }] },
  parts: [
    { w: 0.05, sprite: GROWN, glow: 1, size: [0.28, 0.34], life: [1.1, 2], alpha: 0.95, core: 0.5, up: true, wild: 0.1, rise: 1.5, late: 0.25 },
    { w: 0.79, sprite: MOTE, glow: 1, size: [0.07, 0.02], life: [0.9, 2], alpha: 1, core: 0.8, rise: 1.4, stir: 1, flicker: 1 },
    { w: 0.16, sprite: PUFF, glow: 1, size: [0.35, 0.9], life: [0.7, 1.4], alpha: 0.14, core: 0, rise: 0.7, late: 0.25 }] },
  magic: { label: 'Magic', ramp: null, open: 'swirl', spread: 0.4, last: 1.9, flash: 0.5, wind: true, mark: 'circles', extra: [
    { n: 0.4, how: 'drift', sprite: CARVED, glow: 1, size: [0.3, 0.38], life: [1.1, 2.2], alpha: 1, core: 0.7, up: true, wild: 0.2, rise: 0.8, stir: 0.4, late: 0.2 },
    { n: 0.25, how: 'drift', sprite: VEILS, glow: 1, size: [0.45, 1.1], life: [0.7, 1.4], alpha: 0.24, core: 0.1, stir: 1.4, spin: 1.2, late: 0.25 },
    { n: 0.6, how: 'fly', sprite: MOTE, glow: 1, size: [0.075, 0.03], life: [0.5, 1.1], alpha: 1, core: 0.9, stir: 3, over: 1, flicker: 1 }],
  linger: { n: 0.6, time: 3.4, rate: 5, parts: [
    { w: 0.12, sprite: CARVED, glow: 1, size: [0.24, 0.3], life: [1, 1.8], alpha: 0.9, core: 0.6, up: true, wild: 0.1, rise: 0.8, late: 0.25 },
    { w: 0.88, sprite: MOTE, glow: 1, size: [0.06, 0.02], life: [0.8, 1.6], alpha: 1, core: 0.8, rise: 0.7, stir: 2.2, flicker: 1 }] },
  parts: [
    { w: 0.06, sprite: CARVED, glow: 1, size: [0.26, 0.32], life: [0.9, 1.8], alpha: 1, core: 0.6, up: true, wild: 0.2, rise: 0.8, late: 0.2 },
    { w: 0.76, sprite: MOTE, glow: 1, size: [0.075, 0.02], life: [0.7, 1.6], alpha: 1, core: 0.8, rise: 0.4, stir: 2.4, flicker: 1 },
    { w: 0.18, sprite: VEILS, glow: 1, size: [0.35, 0.85], life: [0.6, 1.3], alpha: 0.3, core: 0.1, along: true, stir: 1.6, late: 0.2 }] }
};

// What a wall does when the effect reaches it: { p: how many a square of wall, out, along: speed off it and
// along it, facing: points straight out of it, ...a particle }.
const STEAM = { sprite: FUMES, size: [0.2, 0.9], life: [0.9, 2], alpha: 0.24, rise: 1.1, late: 0.25, ramp: ['#e2ecc0', '#a9b98a', '#6d7a5a'] };
const ROCKFALL = { sprite: ROCKS, size: [0.070, 0.046], life: [0.5, 1.1], alpha: 1, spin: 8, hop: 1.2, ramp: STONE };
const RUBBLE_DUST = { sprite: FUMES, size: [0.35, 1.2], life: [0.8, 1.6], alpha: 0.32, late: 0.1, ramp: DUST };
const AT_WALL = {
  fire: [{ p: 7, out: 1.6, along: 2.5, sprite: MOTE, glow: 1, size: [0.055, 0.015], life: [0.7, 2], alpha: 1, core: 0.8, rise: 1.6, stir: 3, flicker: 1 }, { p: 1.2, out: 0.3, along: 0.5, sprite: FUMES, size: [0.3, 1.1], life: [1.2, 2.4], alpha: 0.24, rise: 1, ramp: SMOKE_RAMP, late: 0.4 }],
  cold: [{ p: 3.2, facing: true, how: 'grow', sprite: SHARD, size: [0.34, 0.34], life: [1.8, 3.4], alpha: 0.95, core: 0.5 }, { p: 2, out: 0.4, along: 0.3, sprite: MOTE, glow: 1, size: [0.055, 0.02], life: [0.8, 2], alpha: 1, core: 1, flicker: 1 }],
  lightning: [{ p: 2, out: 2.5, along: 1.5, sprite: MOTE, glow: 1, size: [0.05, 0.015], life: [0.4, 1.1], alpha: 1, core: 0.8, hop: 0.6, ramp: EMBER }],
  acid: [{ p: 2.6, out: 0.15, along: 0.2, sprite: SPLAT, size: [0.2, 0.3], life: [1.4, 3], alpha: 0.85, core: 0.6 }, { p: 1.6, out: 0.4, along: 0.2, ...STEAM }],
  poison: [{ p: 2, out: 0.15, along: 1.6, sprite: FUMES, size: [0.5, 1.4], life: [1.2, 2.4], alpha: 0.26, stir: 0.6, late: 0.2, spin: 0.8 }],
  necrotic: [{ p: 2, out: 0.1, along: 1.4, sprite: VEILS, glow: 1, size: [0.4, 0.95], life: [0.9, 1.8], alpha: 0.45, core: 0.1, turned: true, stir: 0.6, late: 0.2 }, { p: 1.2, out: 0.1, along: 0.4, sprite: FUMES, size: [0.4, 1], life: [1, 2], alpha: 0.4, ramp: ['#3c1a5c', '#1a0a2b', '#07030c'] }],
  radiant: [{ p: 5, out: 1, along: 0.8, sprite: MOTE, glow: 1, size: [0.075, 0.02], life: [0.7, 1.7], alpha: 1, core: 1, rise: 0.8, flicker: 1 }],
  force: [{ p: 1.6, out: 1.5, along: 2, ...ROCKFALL }, { p: 2, out: 0.3, along: 2.4, sprite: VEILS, glow: 1, size: [0.35, 0.9], life: [0.5, 1], alpha: 0.4, core: 0.15, turned: true }],
  psychic: [{ p: 1.6, out: 0.2, along: 1.2, sprite: VEILS, glow: 1, size: [0.35, 0.9], life: [0.7, 1.5], alpha: 0.34, core: 0.1, stir: 2, turned: true }],
  thunder: [{ p: 2.4, out: 1.8, along: 1.2, ...ROCKFALL }, { p: 1.6, out: 0.8, along: 0.6, ...RUBBLE_DUST }],
  bludgeoning: [{ p: 2.6, out: 1.4, along: 1, ...ROCKFALL }, { p: 1.6, out: 0.6, along: 0.6, ...RUBBLE_DUST }],
  slashing: [{ p: 2.4, out: 3, along: 5, sprite: SPARK, glow: 1, size: [0.2, 0.06], life: [0.15, 0.4], alpha: 1, core: 0.8, turned: true, ramp: EMBER }],
  piercing: [{ p: 2.4, out: 4, along: 2, sprite: SPARK, glow: 1, size: [0.2, 0.06], life: [0.15, 0.35], alpha: 1, core: 0.8, turned: true, ramp: EMBER }, { p: 0.8, out: 1, along: 0.6, ...ROCKFALL }],
  healing: [{ p: 0.7, out: 0.1, along: 0.1, sprite: GROWN, glow: 1, size: [0.3, 0.34], life: [1.4, 2.6], alpha: 0.9, core: 0.5, up: true, late: 0.25 }],
  magic: [{ p: 0.9, out: 0.05, along: 0.05, sprite: CARVED, glow: 1, size: [0.3, 0.34], life: [1.2, 2.4], alpha: 1, core: 0.6, up: true, late: 0.2 }]
};
// What happens on a creature it reaches. n: how many; ring: around its edge; pull: drawn off towards the middle.
const ON_CREATURE = {
  fire: [{ n: 16, ring: 0.5, sprite: MOTE, glow: 1, size: [0.055, 0.015], life: [0.6, 1.8], alpha: 1, core: 0.8, rise: 1.6, stir: 2.4, flicker: 1 }],
  cold: [{ n: 9, ring: 0, facing: true, how: 'grow', sprite: SHARD, size: [0.26, 0.26], life: [1.6, 2.8], alpha: 0.95, core: 0.5 }, { n: 5, ring: 0.3, sprite: FUMES, size: [0.2, 0.7], life: [0.9, 1.7], alpha: 0.25, ramp: ['#ffffff', '#d6f0ff', '#a9cfe8'] }],
  lightning: [{ n: 14, ring: 3, sprite: MOTE, glow: 1, size: [0.07, 0.02], life: [0.6, 1.8], alpha: 1, core: 0.8, hop: 0.7, drag: 4, ramp: EMBER }],
  acid: [{ n: 6, ring: 0.3, ...STEAM }, { n: 6, ring: 0, sprite: SPLAT, size: [0.14, 0.2], life: [1.2, 2.4], alpha: 0.9, core: 0.6 }],
  poison: [{ n: 6, ring: 0, spinning: 1.4, sprite: VEILS, glow: 1, size: [0.35, 0.7], life: [0.9, 1.8], alpha: 0.3, turned: true, late: 0.2 }],
  necrotic: [{ n: 12, pull: 1, sprite: VEILS, glow: 1, size: [0.5, 0.25], life: [0.7, 1.3], alpha: 0.6, core: 0.2, turned: true, stir: 0.8 }, { n: 12, pull: 1.2, sprite: MOTE, glow: 1, size: [0.06, 0.02], life: [0.6, 1.2], alpha: 1, core: 0.5, stir: 1.4 }],
  radiant: [{ n: 14, ring: 0.4, sprite: MOTE, glow: 1, size: [0.075, 0.02], life: [0.8, 1.9], alpha: 1, core: 1, rise: 1.6, flicker: 1 }],
  force: [{ n: 8, ring: 2.4, drag: 4, sprite: FUMES, size: [0.2, 0.7], life: [0.4, 0.9], alpha: 0.3, ramp: DUST }],
  thunder: [{ n: 8, ring: 3, drag: 4, sprite: FUMES, size: [0.25, 0.8], life: [0.5, 1], alpha: 0.3, ramp: ['#e6eaf0', '#a7b0bd', '#6c7583'] }],
  bludgeoning: [{ n: 7, ring: 2, drag: 4, ...ROCKFALL }],
  slashing: [{ n: 8, ring: 4, drag: 5, sprite: SPARK, glow: 1, size: [0.18, 0.06], life: [0.15, 0.35], alpha: 1, core: 0.8, turned: true, ramp: EMBER }],
  piercing: [{ n: 8, ring: 4, drag: 5, sprite: SPARK, glow: 1, size: [0.18, 0.06], life: [0.15, 0.35], alpha: 1, core: 0.8, turned: true, ramp: EMBER }],
  healing: [{ n: 4, ring: 0, sprite: GROWN, glow: 1, size: [0.26, 0.32], life: [1.2, 2.2], alpha: 1, core: 0.6, up: true, rise: 1.4, late: 0.2 }, { n: 12, ring: 0.2, sprite: MOTE, glow: 1, size: [0.07, 0.02], life: [0.9, 1.9], alpha: 1, core: 0.9, rise: 1.5, flicker: 1 }],
  magic: [{ n: 6, ring: 0, spinning: 1, sprite: CARVED, glow: 1, size: [0.24, 0.28], life: [1, 1.9], alpha: 1, core: 0.7, up: true, late: 0.15 }]
};

// General magic takes the colour of its spell school.
export const SCHOOLS = {
  Abjuration: '#4aa3ff', Conjuration: '#ffb347', Divination: '#cfdcff', Enchantment: '#ff7ad1',
  Evocation: '#ff6a3c', Illusion: '#a883ff', Necromancy: '#58c98a', Transmutation: '#e0b23a'
};
const PLAIN_MAGIC = '#b48cff';

const mixHex = (a, b, t) => `#${hex(a).map((v, i) => Math.round(lerp(v, hex(b)[i], t) * 255).toString(16).padStart(2, '0')).join('')}`;
const rampOf = (c) => [mixHex(c, '#ffffff', 0.75), mixHex(c, '#ffffff', 0.2), c, mixHex(c, '#120a1a', 0.55)];

// Colours the DM chose for this campaign, by key: a look ("fire"), a school ("Evocation"), or "magic".
let chosen = {};
export const setColors = (colors) => { chosen = colors || {}; };
const colorKey = (look, school) => (look === 'magic' && SCHOOLS[school] ? school : look);

// An effect's own colour comes first, then the campaign's, then the look's own.
const ownColor = ({ look, school, color }) => color || chosen[colorKey(look, school)];
const rampFor = (e) => {
  const c = ownColor(e);
  return c ? rampOf(c) : LOOKS[e.look].ramp || rampOf(SCHOOLS[e.school] || PLAIN_MAGIC);
};

// The colour that stands for an effect in lists and outlines.
export const lookColor = (look, school, color) => {
  const e = { look, school, color };
  return ownColor(e) || (look === 'magic' ? SCHOOLS[school] || PLAIN_MAGIC : rampFor(e)[look === 'necrotic' ? 0 : look === 'cold' ? 2 : 1]);
};

const tables = new Map(); // colours along a ramp, worked out once
function ramp(colors) {
  const key = colors.join();
  if (tables.size > 300) tables.clear();
  if (!tables.has(key)) {
    const c = colors.map(hex);
    const table = Array.from({ length: 32 }, (_, i) => {
      const t = (i / 31) * (c.length - 1);
      const k = Math.min(c.length - 2, Math.floor(t));
      return c[k].map((v, j) => lerp(v, c[k + 1][j], t - k));
    });
    // Where the ramp becomes dark enough to show on a white board.
    table.shift = Math.max(0, table.findIndex(([r, g, b]) => r * 0.3 + g * 0.59 + b * 0.11 < 0.76));
    tables.set(key, table);
  }
  return tables.get(key);
}

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

// Where an effect is on the board right now. env: { cell, feet, token(id), light }.
// `light` (a plain pale board) is used for drawing only. Null when it sits on a token this person cannot see.
export function geometry(e, env) {
  const { cell } = env;
  const ft = (n) => (n / (env.feet || 5)) * cell;
  const caster = e.token ? env.token(e.token) : null;
  const held = e.shape === 'aura' && e.token ? caster : e.shape === 'target' && e.target ? env.token(e.target) : null;
  if (!held && ((e.shape === 'aura' && e.token) || (e.shape === 'target' && e.target))) return null;
  if (!held && !(e.from && e.to)) return null;
  const from = e.from ? { x: e.from[0], y: e.from[1] } : held;
  const to = held ? { x: held.x, y: held.y } : { x: e.to[0], y: e.to[1] };
  const ang = Math.atan2(to.y - from.y, to.x - from.x);
  const reach = (t) => ((t?.size || 1) * cell) / 2;
  const geo = { shape: e.shape, from, to, ang, cell, c: to, R: cell, len: 0, half: 0, squares: 1 };
  if (e.shape === 'cone' || e.shape === 'line') {
    // Both start at the caster's edge.
    const r = caster ? reach(caster) : 0;
    geo.c = { x: from.x + Math.cos(ang) * r, y: from.y + Math.sin(ang) * r };
    geo.len = Math.max(cell, ft(e.size || SHAPES[e.shape].size));
    geo.half = e.shape === 'line' ? Math.max(cell * 0.3, ft(e.width || 5) / 2) : geo.len / 2;
    geo.R = geo.len;
    geo.squares = ((e.shape === 'line' ? geo.len * geo.half * 2 : (geo.len * geo.len) / 2) / cell ** 2);
  } else if (e.shape === 'wall') {
    geo.len = Math.hypot(to.x - from.x, to.y - from.y) || cell;
    geo.half = Math.max(cell * 0.16, ft(e.width || 5) / 2);
    geo.c = from;
    geo.R = geo.len;
    geo.squares = Math.max((geo.len * geo.half * 2) / cell ** 2, geo.len / cell);
  } else if (e.shape === 'burst' || e.shape === 'aura') {
    geo.R = ft(e.size || SHAPES[e.shape].size) + (e.shape === 'aura' ? reach(caster) : 0);
    geo.squares = (Math.PI * geo.R ** 2) / cell ** 2;
  } else if (e.shape === 'square') {
    geo.half = ft(e.size || 15) / 2;
    geo.R = geo.half * 1.2;
    geo.squares = (4 * geo.half ** 2) / cell ** 2;
  } else {
    geo.R = (e.shape === 'target' && held ? reach(held) : cell * 0.5) * 1.25;
    geo.squares = Math.max(1, (Math.PI * geo.R ** 2) / cell ** 2);
  }
  return geo;
}

// Draws the outline of an effect's area into the current path (board units).
export function tracePath(g, geo) {
  const { c, ang, len, half, R } = geo;
  const at = (along, side) => [c.x + Math.cos(ang) * along - Math.sin(ang) * side, c.y + Math.sin(ang) * along + Math.cos(ang) * side];
  g.beginPath();
  if (geo.shape === 'cone') {
    g.moveTo(c.x, c.y);
    g.arc(c.x, c.y, len, ang - CONE_HALF, ang + CONE_HALF);
  } else if (geo.shape === 'line' || geo.shape === 'wall') {
    [[0, -half], [len, -half], [len, half], [0, half]].forEach(([a, s], i) => (i ? g.lineTo(...at(a, s)) : g.moveTo(...at(a, s))));
  } else if (geo.shape === 'square') {
    g.rect(c.x - half, c.y - half, half * 2, half * 2);
    return;
  } else g.arc(c.x, c.y, R, 0, TAU);
  g.closePath();
}

// A random place inside the area.
function inside(geo) {
  const { c, ang, len, half, R } = geo;
  if (geo.shape === 'square') return { x: c.x + rnd(-half, half), y: c.y + rnd(-half, half) };
  if (geo.shape === 'cone') {
    const a = ang + rnd(-CONE_HALF, CONE_HALF);
    const d = len * Math.sqrt(Math.random());
    return { x: c.x + Math.cos(a) * d, y: c.y + Math.sin(a) * d };
  }
  if (geo.shape === 'line' || geo.shape === 'wall') {
    const a = rnd(len);
    const s = rnd(-half, half);
    return { x: c.x + Math.cos(ang) * a - Math.sin(ang) * s, y: c.y + Math.sin(ang) * a + Math.cos(ang) * s };
  }
  const a = rnd(TAU);
  const d = R * Math.sqrt(Math.random());
  return { x: c.x + Math.cos(a) * d, y: c.y + Math.sin(a) * d };
}

// How far an effect reaches in each direction before a wall. clip: { o, points } from the server, the
// points going around o. Worked out once per clip as a table of distances by angle.
const BINS = 720;
const limits = new WeakMap();
function limitOf(clip) {
  if (!clip) return null;
  if (!limits.has(clip)) {
    const [ox, oy] = clip.o;
    const far = new Float32Array(BINS);
    for (let i = 0; i < BINS; i++) {
      const dx = Math.cos((i / BINS) * TAU);
      const dy = Math.sin((i / BINS) * TAU);
      for (let k = 0, j = clip.points.length - 1; k < clip.points.length; j = k++) {
        const [ax, ay] = clip.points[j];
        const sx = clip.points[k][0] - ax;
        const sy = clip.points[k][1] - ay;
        const den = dx * sy - dy * sx;
        if (Math.abs(den) < 1e-9) continue;
        const d = ((ax - ox) * sy - (ay - oy) * sx) / den;
        const u = ((ax - ox) * dy - (ay - oy) * dx) / den;
        if (d > far[i] && u >= -1e-6 && u <= 1.000001) far[i] = d;
      }
    }
    // Where nothing stops it the outline just ends at its reach, all at the same distance. That is open air, not a wall.
    const most = far.reduce((a, b) => Math.max(a, b), 0);
    const open = far.filter((d) => d > most * 0.997).length > 24 ? most * 0.997 : Infinity;
    // Only its open edges are moved out of the way: a long wall can end there too, and has to stay where it is.
    const isOpen = ([x, y]) => Math.hypot(x - ox, y - oy) > open;
    const path = clip.points.flatMap((a, i) => {
      const b = clip.points[(i + 1) % clip.points.length];
      const wide = isOpen(a) && isOpen(b) && Math.hypot((a[0] + b[0]) / 2 - ox, (a[1] + b[1]) / 2 - oy) > open * 0.97;
      return wide ? [a, b].map(([x, y]) => [ox + (x - ox) * 1.6, oy + (y - oy) * 1.6]) : [a, b];
    });
    for (let i = 0; i < BINS; i++) if (far[i] > open) far[i] = 1e6;
    limits.set(clip, { ox, oy, far, path, at: (x, y) => far[((Math.round((Math.atan2(y - oy, x - ox) / TAU) * BINS) % BINS) + BINS) % BINS] });
  }
  return limits.get(clip);
}
// Is a point in the area? (board units)
function within(geo, x, y) {
  const dx = x - geo.c.x;
  const dy = y - geo.c.y;
  if (geo.shape === 'square') return Math.max(Math.abs(dx), Math.abs(dy)) < geo.half;
  if (geo.shape === 'cone') return Math.hypot(dx, dy) < geo.len && Math.cos(Math.atan2(dy, dx) - geo.ang) > Math.cos(CONE_HALF);
  if (geo.shape === 'line' || geo.shape === 'wall') {
    const along = dx * Math.cos(geo.ang) + dy * Math.sin(geo.ang);
    return along > 0 && along < geo.len && Math.abs(dy * Math.cos(geo.ang) - dx * Math.sin(geo.ang)) < geo.half;
  }
  return Math.hypot(dx, dy) < Math.max(geo.R, geo.cell * 1.3);
}

// Where an effect strikes walls: points along them with the way back out (nx, ny), nearest first.
function wallHits(geo, limit) {
  const hits = [];
  for (let i = 0; i < BINS; i++) {
    const d = limit.far[i];
    const e = limit.far[(i + 1) % BINS];
    if (Math.abs(e - d) > d * 0.08 + geo.cell * 0.1) continue; // open air behind a corner
    const a = (i / BINS) * TAU;
    const b = ((i + 1) / BINS) * TAU;
    const x = limit.ox + Math.cos(a) * d;
    const y = limit.oy + Math.sin(a) * d;
    if (!within(geo, x, y)) continue;
    const tx = limit.ox + Math.cos(b) * e - x;
    const ty = limit.oy + Math.sin(b) * e - y;
    const w = Math.hypot(tx, ty) || 1;
    const side = (limit.ox - x) * -ty + (limit.oy - y) * tx > 0 ? 1 : -1;
    hits.push({ x, y, w, nx: (-ty / w) * side, ny: (tx / w) * side, d: Math.hypot(x - geo.c.x, y - geo.c.y) });
  }
  return hits.sort((a, b) => a.d - b.d);
}

const clipTo = (g, clip) => { // g in board units
  g.beginPath();
  limitOf(clip).path.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
  g.clip();
};

// Seconds the main part of a one-off effect keeps going at full strength.
const MAIN = { cone: 1.1, line: 0.95, burst: 0.65, square: 0.7, aura: 0.7, wall: 1.1, bolt: 0.16, melee: 0.12, target: 0.8 };
const mainOf = (e) => MAIN[e.shape] * (POINT.has(e.shape) ? 1 : LOOKS[e.look].last);
const RISE = 0.8; // seconds for a wall to go up from end to end
const FADE = 0.85; // seconds for it to die down
const AFTER = 3.4;
const afterOf = (look) => Math.max(AFTER, (LOOKS[look].linger?.time || 0) + 0.8);
// AFTER: seconds after the main part for the last marks on the ground to go
const GATHER = 0.34; // seconds a spell gathers at its caster before it goes off
const FLY_SPEED = 17; // squares per second
const WEAPONS = new Set(['slashing', 'piercing', 'bludgeoning']);
const SPREADING = new Set(['cone', 'line', 'wall']);
const POINT = new Set(['bolt', 'melee', 'target']);
// How hard the table shakes when it lands, for a large area.
const KICK = { fire: 1.1, thunder: 1.8, bludgeoning: 1.4, force: 1.1, lightning: 1, radiant: 0.6, necrotic: 0.6, cold: 0.5, acid: 0.4 };
// Rings of pressure: how many, how hard they bend the picture; haze: how much the air swims.
const WAVES = { thunder: 4, force: 3, bludgeoning: 2, fire: 2, radiant: 1, lightning: 1, cold: 1, psychic: 3 };
const RINGS = { thunder: 4, force: 3, bludgeoning: 2, fire: 2 }; // the ones that can be seen, not only felt
const PUSH = { thunder: 0.25, force: 0.24, bludgeoning: 0.18, fire: 0.17, radiant: 0.08, lightning: 0.12, cold: 0.07, psychic: 0.09 };
const HAZE = { fire: 0.07, psychic: 0.045, radiant: 0.03, acid: 0.03, necrotic: 0.05 };
// How far the map darkens around a great spell, so its light carries.
const GLOOM = { necrotic: 0.62, healing: 0.25, slashing: 0.2, piercing: 0.2, bludgeoning: 0.25 };
const BLASTS = { fire: 7 }; // smaller bursts inside a big one

// ---------------------------------------------------------------------------
// The layer the battle board draws
// ---------------------------------------------------------------------------

export class EffectLayer {
  constructor() {
    this.casts = []; // what is playing: { e, t0, gather, fly, ended }
    this.parts = [];
    this.last = 0;
    this.slow = 0;
    const phone = window.matchMedia('(pointer: coarse)').matches;
    this.phone = phone;
    this.calm = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.best = phone ? 0.5 : 1;
    this.quality = this.best;
    this.kick = 0; // how much the board shakes now, 0..1
    this.gloom = 0; // how dark the map is now, 0..1
    this.onCue = null; // told when an effect starts and when it lands, for the sounds
    // Ready before the first spell, without holding up the page.
    const warm = () => { this.renderer ||= new Renderer(); this.renderer.warm(); };
    if (window.requestIdleCallback) requestIdleCallback(warm, { timeout: 6000 }); else setTimeout(warm, 2500);
  }

  get active() { return this.casts.length > 0 || this.parts.length > 0 || this.kick > 0 || this.gloom > 0; }

  play(e) {
    const now = performance.now();
    this.casts.push({ e, t0: now, fly: null, gather: 0, due: [], hits: [], met: [], struck: 0, boom: false, ended: 0, seed: Math.random() * 60 });
    if (this.casts.length > 60) this.casts.splice(this.casts.findIndex((c) => !c.e.lasting), 1);
  }

  // The effects that stay on the map: new ones appear already going, missing ones fade out.
  setLasting(list = []) {
    const ids = new Map(list.map((e) => [e.id, e]));
    const now = performance.now();
    for (const c of this.casts) {
      if (!c.e.lasting) continue;
      if (ids.has(c.e.id)) { c.e = ids.get(c.e.id); ids.delete(c.e.id); } else if (!c.ended) c.ended = now;
    }
    for (const e of ids.values()) this.casts.push({ e, t0: now - 60000, seen: now, fly: 0, gather: 0, old: true, due: [], hits: [], met: [], struck: 0, boom: true, ended: 0, seed: Math.random() * 60 });
  }

  clear() { this.casts = []; this.parts = []; this.kick = 0; this.gloom = 0; }

  // Adds one particle. at, v: board units. kind: one of the look's own unless given.
  emit(cast, at, v, { life, least = 0, drag = 0, scale = 1, kind = null, dim = 1 } = {}) {
    if (this.parts.length >= 3200 * this.quality) return;
    const { e } = cast;
    const limit = cast.head || cast.gathering ? null : limitOf(e.clip);
    if (limit && Math.hypot(at.x - limit.ox, at.y - limit.oy) > limit.at(at.x, at.y) + 5) return; // behind a wall
    if (!kind) {
      let list = LOOKS[e.look].parts;
      if (cast.gathering || cast.head) list = list.filter((p) => !p.up && !p.late); // no standing flames or smoke in mid-air
      let pick = Math.random() * list.reduce((sum, p) => sum + p.w, 0);
      kind = list.find((p) => (pick -= p.w) <= 0) || list[0];
    }
    const cell = this.cell;
    const wild = (kind.wild ?? 0.25) * cell;
    const own = ownColor(e);
    // A chosen colour also colours the smoke of clouds, but soot, stone and frost stay what they are.
    const plain = kind.ramp && (!own || kind.ramp === SMOKE_RAMP || kind.ramp === STONE || kind.ramp === EMBER);
    this.parts.push({
      kind, home: cast.head || cast.gathering ? null : cast, limit, clip: (limit && e.clip) || null, x: at.x, y: at.y, vx: v.x + rnd(-wild, wild), vy: v.y + rnd(-wild, wild) - (kind.rise || 0) * cell * 0.6,
      strength: dim * lerp(1, 0.55 - 0.2 * (cast.rest || 0), cast.over || 0), // thinner when it stays, so the tokens in it can be read
      drag, age: 0, life: life ? life * rnd(0.8, 1.2) : Math.max(least, rnd(...kind.life)), size: scale * rnd(0.75, 1.3) * cell,
      sprite: Array.isArray(kind.sprite) ? kind.sprite[Math.random() * kind.sprite.length | 0] : kind.sprite, phase: rnd(TAU), hop: (kind.hop || 0) * rnd(0.5, 1.2),
      turn: kind.up ? rnd(-0.3, 0.3) : rnd(TAU), spin: (kind.spin || 0) * rnd(-1, 1), colors: ramp(plain ? kind.ramp : rampFor(e))
    });
  }

  // Particles for one moment of an effect. `first` is the opening blast; otherwise a steady flow.
  spray(cast, geo, n, first) {
    const { cell, c, ang, R, len, half } = geo;
    const round = ['burst', 'square', 'aura'].includes(geo.shape);
    for (let i = 0; i < n; i++) {
      const steady = !first && Math.random() < cast.over;
      if (geo.shape === 'cone' || geo.shape === 'line') {
        if (steady && Math.random() < 0.7) { this.emit(cast, inside(geo), { x: 0, y: 0 }); continue; }
        const side = geo.shape === 'line' ? rnd(-half, half) * 0.8 : 0;
        const a = ang + (geo.shape === 'cone' ? rnd(-CONE_HALF, CONE_HALF) * 0.94 : 0);
        const life = rnd(0.38, 0.75);
        const far = (len * Math.sqrt(rnd(0.35, 1.1))) / life;
        this.emit(cast, { x: c.x - Math.sin(ang) * side, y: c.y + Math.cos(ang) * side },
          { x: Math.cos(a) * far, y: Math.sin(a) * far }, { life, scale: clamp(len / cell / 7, 0.75, 1.15) * (geo.shape === 'line' ? clamp(half / cell, 0.55, 1) : 1) });
      } else if (geo.shape === 'wall') {
        const p = inside(geo);
        if ((p.x - c.x) * Math.cos(ang) + (p.y - c.y) * Math.sin(ang) > len * cast.risen) continue; // not there yet
        const push = rnd(-0.35, 0.35) * cell;
        this.emit(cast, p, { x: -Math.sin(ang) * push, y: Math.cos(ang) * push }, { scale: clamp(half / cell, 0.55, 1) });
      } else if (round) {
        let p = inside(geo);
        for (let k = 0; steady && k < 12 && within({ ...geo, R: geo.R * 0.84, half: half * 0.84, cell: 0 }, p.x, p.y); k++) p = inside(geo); // near the edge
        if (first) {
          const { open } = LOOKS[cast.e.look];
          const o = { dim: 0.7, scale: clamp(R / cell / 4, 0.8, 1.15) };
          const [dx, dy] = [p.x - c.x, p.y - c.y];
          const k = rnd(0.1, 0.45);
          if (open === 'out') this.emit(cast, { x: lerp(c.x, p.x, k), y: lerp(c.y, p.y, k) }, { x: dx * 5 * (1 - k), y: dy * 5 * (1 - k) }, { ...o, drag: 5, least: rnd(0.45, 0.8) }); // slows down where it should come to rest
          else if (open === 'in') { // dragged off the rim, round and into the middle
            const far = Math.hypot(dx, dy) || 1;
            const [ux, uy] = [(dx / far) * R, (dy / far) * R];
            const q = rnd(0.7, 1);
            this.emit(cast, { x: c.x + ux * q, y: c.y + uy * q }, { x: -ux * 1.5 - uy * 0.8, y: -uy * 1.5 + ux * 0.8 }, { ...o, drag: 0.8, life: rnd(0.4, 0.9) });
          } else if (open === 'swirl') this.emit(cast, { x: lerp(c.x, p.x, k), y: lerp(c.y, p.y, k) }, { x: dx * 2.6 - dy * 3.2, y: dy * 2.6 + dx * 3.2 }, { ...o, drag: 3.4, least: rnd(0.5, 0.9) });
          else this.emit(cast, p, { x: dx * 0.25, y: dy * 0.25 }, { ...o, drag: 1 });
        } else {
          const swirl = geo.shape === 'aura' ? 0.6 : 0.08;
          this.emit(cast, p, { x: -(p.y - c.y) * swirl, y: (p.x - c.x) * swirl });
        }
      } else if (geo.shape === 'melee') {
        // Sparks fly on the way the blade is going.
        const a = ang + rnd(-0.5, 1.5);
        const s = rnd(2, 9) * cell;
        this.emit(cast, c, { x: Math.cos(a) * s, y: Math.sin(a) * s }, { drag: 6, scale: 0.8 });
      } else if (geo.shape === 'target' && (steady || LOOKS[cast.e.look].wind)) {
        // Winds around the creature instead of hitting it.
        const a = rnd(TAU);
        const p = { x: c.x + Math.cos(a) * R, y: c.y + Math.sin(a) * R };
        this.emit(cast, p, { x: (c.x - p.x) * 0.5 - Math.sin(a) * cell * 1.1, y: (c.y - p.y) * 0.5 + Math.cos(a) * cell * 1.1 }, { scale: 0.85 });
      } else {
        const a = rnd(TAU);
        const s = rnd(0.8, 5) * cell;
        this.emit(cast, c, { x: Math.cos(a) * s, y: Math.sin(a) * s }, { drag: 4.5, scale: 0.85 });
      }
    }
  }

  // What only this look has, each piece as the effect reaches it.
  extras(cast, geo, amount) {
    const { shape, c, cell } = geo;
    const from = SPREADING.has(shape) && shape !== 'wall';
    const reach = from ? 0.4 : LOOKS[cast.e.look].spread;
    const inward = LOOKS[cast.e.look].open === 'in' && ['burst', 'square', 'aura'].includes(shape);
    cast.due = [];
    if (shape === 'wall') return; // built by itself, see barrier() in effects-gl.js
    for (const kind of LOOKS[cast.e.look].extra) {
      if ((kind.only && !kind.only.includes(shape)) || kind.not?.includes(shape)) continue;
      const n = POINT.has(shape) ? Math.ceil(clamp(kind.n * 9, 1, 7) * Math.min(1, amount * 1.5)) : Math.round(clamp(kind.n * geo.squares, 3, 80) * amount);
      for (let i = 0; i < n; i++) {
        let p = inside(geo);
        const far = Math.hypot(p.x - c.x, p.y - c.y);
        const t = kind.how === 'fly' ? rnd(0, mainOf(cast.e) * (from ? 0.75 : WEAPONS.has(cast.e.look) ? 1.1 : 0.25)) : Math.abs((inward ? 1 : 0) - far / (from ? geo.len : Math.max(geo.R, cell))) * reach + rnd(0, 0.12) + (kind.how === 'drift' ? rnd(0, 0.4) : 0);
        let v = { x: 0, y: 0 };
        if (kind.how === 'fly') {
          const life = rnd(...kind.life);
          const start = WEAPONS.has(cast.e.look) && !from ? rnd(0.15, 0.8) : 0.06; // blades fly all over the place, not only out of the middle
          const k = (kind.over || 1) / life / (POINT.has(shape) ? 0.45 : 1);
          v = { x: (p.x - c.x) * k, y: (p.y - c.y) * k, life };
          p = shape === 'aura' ? p : { x: lerp(c.x, p.x, start), y: lerp(c.y, p.y, start) };
        }
        cast.due.push({ t, kind, p, v, scale: shape === 'line' || shape === 'wall' ? clamp(geo.half / cell, 0.55, 1) : POINT.has(shape) ? 0.7 : 1 });
      }
    }
    // A great blast is many: smaller ones go off inside it.
    if (['burst', 'square', 'cone'].includes(shape) && geo.squares > 9 && !cast.e.lasting) {
      for (let i = 0; i < (BLASTS[cast.e.look] || 0) * (0.5 + amount / 2); i++) {
        const p = inside(geo);
        const there = (Math.hypot(p.x - c.x, p.y - c.y) / (from ? geo.len : geo.R)) * reach; // never ahead of the effect itself
        cast.due.push({ t: Math.max(0.1 + i * rnd(0.05, 0.11), there + 0.06), blast: true, p });
      }
    }
    cast.due.sort((a, b) => a.t - b.t);
  }

  // How a wall answers where the effect reaches it. n: squares of wall.
  splash(cast, hit, n) {
    const { cell } = this;
    for (const kind of AT_WALL[cast.e.look]) {
      for (let k = kind.p * n; Math.random() < k; k--) {
        const out = kind.facing ? 0.03 * cell : rnd(0.3, 1) * kind.out * cell;
        const along = kind.facing ? rnd(-0.012, 0.012) * cell : rnd(-1, 1) * kind.along * cell;
        const at = rnd(-0.5, 0.5) * hit.w;
        this.emit(cast, { x: hit.x + hit.nx * cell * 0.13 - hit.ny * at, y: hit.y + hit.ny * cell * 0.13 + hit.nx * at }, { x: hit.nx * out - hit.ny * along, y: hit.ny * out + hit.nx * along },
          { drag: kind.facing ? 0 : 1.6, kind });
      }
    }
  }

  // The creatures in the area that this person can see (never the caster), nearest first.
  creatures(cast, geo, env) {
    const limit = limitOf(cast.e.clip);
    if (POINT.has(geo.shape)) return [{ x: geo.c.x, y: geo.c.y, r: Math.max(geo.R / 1.25, env.cell * 0.42), d: 0 }];
    return (env.tokens?.() || []).filter((t) => t.id !== cast.e.token && within(geo, t.x, t.y) && !(limit && Math.hypot(t.x - limit.ox, t.y - limit.oy) > limit.at(t.x, t.y)))
      .map((t) => ({ id: t.id, x: t.x, y: t.y, r: ((t.size || 1) * env.cell) / 2, d: Math.hypot(t.x - geo.c.x, t.y - geo.c.y) })).sort((a, b) => a.d - b.d).slice(0, 14);
  }

  touch(cast, geo, t, amount) {
    const { cell } = this;
    for (const kind of ON_CREATURE[cast.e.look] || []) {
      for (let k = kind.n * Math.max(0.4, amount) * clamp(t.r / cell / 0.5, 1, 3); Math.random() < k; k--) {
        const a = rnd(TAU);
        const [ca, sa] = [Math.cos(a), Math.sin(a)];
        const at = { x: t.x + ca * t.r * (kind.pull ? rnd(1) : 1), y: t.y + sa * t.r * (kind.pull ? rnd(1) : 1) };
        const s = (kind.facing ? 0.03 : (kind.ring || 0) * rnd(0.3, 1)) * cell;
        let v = { x: ca * s, y: sa * s };
        if (kind.spinning) v = { x: -sa * kind.spinning * cell, y: ca * kind.spinning * cell };
        if (kind.pull && t.d > cell * 0.3) v = { x: (geo.c.x - at.x) * kind.pull, y: (geo.c.y - at.y) * kind.pull };
        this.emit(cast, at, v, { kind, drag: kind.drag || 0, scale: clamp(t.r / cell / 0.5, 0.8, 1.6) });
      }
    }
  }

  // Everything that comes due at this moment of a cast.
  unfold(cast, geo, tt, dt, amount) {
    const { cell } = geo;
    while (cast.due?.length && cast.due[0].t <= tt) {
      const { kind, p, v, blast, scale } = cast.due.shift();
      if (!blast) { this.emit(cast, p, v, { kind, life: v.life || 0, scale }); continue; }
      const limit = limitOf(cast.e.clip);
      if (limit && Math.hypot(p.x - limit.ox, p.y - limit.oy) > limit.at(p.x, p.y)) continue; // behind a wall
      (cast.flashes ||= []).push({ ...p, t: tt, size: rnd(0.7, 1.3) });
      for (let i = 0; i < 16 * amount; i++) { const a = rnd(TAU); const s = rnd(1.5, 6) * cell; this.emit(cast, p, { x: Math.cos(a) * s, y: Math.sin(a) * s }, { drag: 5 }); }
    }
    const spread = SPREADING.has(geo.shape) ? (geo.shape === 'wall' ? 0.65 : 0.42) / geo.len : 0.3 / Math.max(geo.R, cell);
    while (cast.met.length && cast.met[0].d * spread <= tt) this.touch(cast, geo, cast.met.shift(), amount);
    if (!cast.hits.length) return;
    while (cast.struck < cast.hits.length && cast.hits[cast.struck].d * spread <= tt) {
      const hit = cast.hits[cast.struck++];
      this.splash(cast, hit, (hit.w / cell) * Math.max(0.35, amount));
    }
    // While it lasts the walls keep feeding it.
    const flow = (cast.e.lasting ? lerp(2.2, 0.35 - 0.3 * cast.rest, cast.over) : tt < mainOf(cast.e) ? 2.2 : 0) * amount * dt;
    if (flow) for (let n = Math.min(40, cast.struck) * flow; Math.random() < n; n--) { const hit = cast.hits[Math.random() * cast.struck | 0]; if (hit) this.splash(cast, hit, hit.w / cell); }
  }

  // The places where something stays behind for a while: small fires, fumes, sparks.
  settle(cast, geo, amount) {
    const { linger } = LOOKS[cast.e.look];
    if (!linger || cast.e.lasting) return;
    if (cast.e.look === 'lightning') { cast.spots = []; return; } // filled in by what it strikes
    const point = POINT.has(geo.shape);
    if (point && WEAPONS.has(cast.e.look)) return;
    const limit = limitOf(cast.e.clip);
    const n = Math.ceil((point ? 3 : clamp(linger.n * geo.squares, 4, 34)) * Math.sqrt(amount));
    cast.spots = [];
    for (let i = 0; i < n; i++) {
      const p = inside(geo);
      if (limit && Math.hypot(p.x - limit.ox, p.y - limit.oy) > limit.at(p.x, p.y)) continue;
      cast.spots.push({ ...p, from: mainOf(cast.e) * rnd(0.3, 0.9), until: mainOf(cast.e) + linger.time * rnd(0.35, 1) ** (point ? 1.5 : 1), size: rnd(0.65, 1.25) * (point ? 0.8 : 1), seed: rnd(TAU) });
    }
  }

  linger(cast, tt, dt) {
    const { parts, rate } = LOOKS[cast.e.look].linger;
    for (const s of cast.spots) {
      s.left = tt < s.from ? 0 : clamp((s.until - tt) / (s.until - s.from), 0, 1);
      if (!s.left) continue;
      for (let n = rate * dt * Math.max(0.5, this.quality); Math.random() < n; n--) {
        let pick = Math.random();
        const kind = parts.find((p) => (pick -= p.w) <= 0) || parts[0];
        const r = this.cell * 0.16 * s.size;
        this.emit(cast, { x: s.x + rnd(-r, r), y: s.y + rnd(-r, r) * 0.6 }, { x: 0, y: 0 }, { kind, scale: s.size * (0.45 + 0.55 * Math.sqrt(s.left)) });
      }
    }
  }

  // Things thrown out once as it lands: stone, ice, drops.
  debris(cast, geo, amount) {
    if (geo.shape === 'wall') return;
    for (const kind of LOOKS[cast.e.look].rest || []) {
      const n = clamp(kind.n * geo.squares, POINT.has(geo.shape) ? 5 : 8, 90) * amount;
      for (let i = 0; i < n; i++) {
        const p = inside(geo);
        const from = SPREADING.has(geo.shape) ? p : geo.c;
        const k = SPREADING.has(geo.shape) ? 0 : kind.fling * 4;
        const a = rnd(TAU);
        const s = SPREADING.has(geo.shape) ? geo.cell * rnd(0.5, 2) : 0;
        this.emit(cast, from, { x: (p.x - geo.c.x) * k + Math.cos(a) * s, y: (p.y - geo.c.y) * k + Math.sin(a) * s }, { drag: 4, kind, scale: clamp(geo.R / geo.cell / 4, 0.8, 1.4) });
      }
    }
  }

  cue(phase, cast, geo, env, due) {
    if (!this.onCue || (env.now - cast.t0) / 1000 - due > 0.4) return; // too late, e.g. the tab was in the background
    const at = phase === 'start' ? geo.from : geo.c;
    this.onCue(phase, cast.e, { flying: cast.fly > cast.gather, big: clamp((geo.squares - 4) / 60, 0, 1), form: cast.e.shape, walled: phase === 'hit' && cast.hits.length > 12, pan: clamp((at.x * env.scale + env.ox) / env.cw - 0.5, -0.5, 0.5) * 1.2 });
  }

  // How long until it lands: the gathering at the caster, then the way there.
  plan(cast, geo, env) {
    const { e } = cast;
    const far = Math.hypot(geo.to.x - geo.from.x, geo.to.y - geo.from.y) / env.cell;
    const spell = !WEAPONS.has(e.look);
    cast.gather = spell && e.token && e.shape !== 'melee' && e.shape !== 'aura' && !this.calm.matches ? GATHER : 0;
    const speed = FLY_SPEED * (e.look === 'radiant' ? 2 : 1);
    const flight = e.look === 'lightning' ? 0 : e.shape === 'bolt' ? clamp(far / speed, 0.05, 0.9)
      : (e.shape === 'burst' || e.shape === 'square') && e.token && far > 2 ? clamp(far / speed / 1.3, 0.08, 0.6) : 0;
    cast.fly = cast.gather + flight;
  }

  // Moves everything on to `env.now`.
  step(env) {
    const dt = clamp((env.now - (this.last || env.now)) / 1000, 0, 0.05);
    // Less of everything while the device cannot keep up, more again once it can.
    const frame = env.now - this.last;
    if (this.last && frame < 250) {
      this.slow = this.slow * 0.95 + (frame > 30 ? 0.05 : 0);
      if (this.slow > 0.6) { this.quality = Math.max(0.2, this.quality * 0.8); this.slow = 0.2; }
      else if (this.slow < 0.02 && this.quality < this.best) this.quality = Math.min(this.best, this.quality + 0.001);
    }
    this.last = env.now;
    this.cell = env.cell;
    env.dt = dt;
    this.kick = this.kick > 0.02 ? this.kick * Math.exp(-dt * 5) : 0;
    const amount = this.quality * (this.calm.matches ? 0.2 : 1);
    this.casts = this.casts.filter((cast) => {
      const geo = cast.geo = geometry(cast.e, env);
      if (cast.ended) return env.now - cast.ended < 700;
      if (!geo) return cast.e.lasting;
      const { e } = cast;
      if (cast.fly === null) {
        this.plan(cast, geo, env);
        this.cue('start', cast, geo, env, 0);
      }
      const t = (env.now - cast.t0) / 1000;
      cast.gathering = t < cast.gather;
      if (cast.gathering) {
        // Drawn in around the caster.
        const n = Math.ceil(70 * dt * amount);
        for (let i = 0; i < n; i++) {
          const a = rnd(TAU);
          const r = rnd(0.7, 1.5) * env.cell;
          this.emit(cast, { x: geo.from.x + Math.cos(a) * r, y: geo.from.y + Math.sin(a) * r }, { x: -Math.cos(a) * r * 4.2 - Math.sin(a) * r * 2, y: -Math.sin(a) * r * 4.2 + Math.cos(a) * r * 2 }, { life: 0.22, scale: 0.55 });
        }
        return true;
      }
      if (t < cast.fly) {
        const k = (t - cast.gather) / (cast.fly - cast.gather);
        const before = cast.head || geo.from;
        cast.head = { x: lerp(geo.from.x, geo.to.x, k), y: lerp(geo.from.y, geo.to.y, k), k };
        const n = Math.ceil((WEAPONS.has(e.look) ? 26 : 150) * dt * amount);
        for (let i = 0; i < n; i++) {
          const b = Math.random();
          const away = rnd(-1, 1) * env.cell * 0.9;
          this.emit(cast, { x: lerp(before.x, cast.head.x, b), y: lerp(before.y, cast.head.y, b) },
            { x: -Math.cos(geo.ang) * env.cell * 2 - Math.sin(geo.ang) * away, y: -Math.sin(geo.ang) * env.cell * 2 + Math.cos(geo.ang) * away }, { life: rnd(0.2, 0.5), scale: 0.6, drag: 3 });
        }
        return true;
      }
      cast.head = null;
      const tt = t - cast.fly;
      const total = clamp(geo.squares * 10, 46, 560) * amount;
      const main = mainOf(e);
      if (!cast.boom) {
        cast.boom = true;
        const limit = limitOf(e.clip);
        cast.hits = limit ? wallHits(geo, limit) : [];
        cast.struck = 0;
        cast.creatures = this.creatures(cast, geo, env);
        cast.met = [...cast.creatures];
        this.extras(cast, geo, amount);
        this.cue('hit', cast, geo, env, cast.fly);
        if (!SPREADING.has(e.shape)) this.spray(cast, geo, total * 0.75, true);
        this.debris(cast, geo, amount);
        this.settle(cast, geo, amount);
        cast.kicks = !this.calm.matches && !this.phone ? (e.look === 'thunder' ? 3 : 1) : 0;
      }
      if (cast.kicks && tt > (e.look === 'thunder' ? 3 - cast.kicks : 0) * 0.2) {
        this.kick = Math.max(this.kick, (KICK[e.look] || 0.15) * clamp(geo.squares / 30, e.shape === 'melee' ? 0.3 : 0.2, 1) * (cast.hits.length ? 1.2 : 1));
        cast.kicks -= 1;
      }
      cast.over = this.over(cast, env.now);
      cast.settled = cast.over > 0.6;
      cast.rest = this.rest(cast, env.now);
      const up = cast.old ? 1 : clamp(tt / RISE, 0, 1);
      cast.risen = up * (2 - up);
      this.unfold(cast, geo, tt, dt, amount);
      if (cast.settled && !cast.due.length && Math.random() < dt * 0.5 * (1 - cast.rest)) { this.extras(cast, geo, amount * 0.12); for (const d of cast.due) d.t = tt + rnd(0, 1.5); cast.due = cast.due.filter((d) => d.kind?.how !== 'fly').sort((a, b) => a.t - b.t); }
      if (tt < main || e.lasting) {
        const opening = (SPREADING.has(e.shape) ? total : total * 0.4) / main;
        const staying = clamp(geo.squares * (e.shape === 'wall' ? 9 : 2.8), 10, 150) * amount * (1 - (e.shape === 'wall' ? 0.4 : 0.8) * cast.rest);
        const rate = lerp(opening, staying, cast.over);
        cast.owed = (cast.owed || 0) + rate * dt;
        const n = Math.floor(cast.owed);
        cast.owed -= n;
        this.spray(cast, geo, n, false);
      }
      if (e.lasting) { // creatures walk in and out, doors open
        cast.creatures = this.creatures(cast, geo, env);
        if (cast.hitsFor !== e.clip) { cast.hitsFor = e.clip; cast.hits = e.clip ? wallHits(geo, limitOf(e.clip)) : []; cast.struck = tt > 1 ? cast.hits.length : 0; if (cast.ends) cast.ends = null; }
      }
      if (e.look === 'lightning') this.storm(cast, geo, env, tt, main, amount);
      if (cast.spots) this.linger(cast, tt, dt);
      return e.lasting || tt < main + afterOf(e.look);
    });

    let alive = 0;
    const T = env.now / 1000;
    for (const p of this.parts) {
      p.age += dt;
      if (p.home?.geo && !within(p.home.geo, p.x, p.y)) p.age += dt * 5 * p.life; // what leaves the area is gone almost at once
      if (p.age >= p.life) continue;
      if (p.drag) { const k = Math.exp(-p.drag * dt); p.vx *= k; p.vy *= k; }
      if (p.kind.stir) {
        const s = p.kind.stir * env.cell * dt * 1.6;
        p.vx += Math.sin(T * 3.1 + p.phase + p.y / env.cell) * s;
        p.vy += Math.cos(T * 2.7 + p.phase * 1.7 + p.x / env.cell) * s;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.turn += p.spin * dt;
      if (p.limit) {
        // Walls: stone and sparks bounce off, smoke and flame roll along them.
        const dx = p.x - p.limit.ox;
        const dy = p.y - p.limit.oy;
        const d = Math.hypot(dx, dy);
        const max = Math.max(0, p.limit.at(p.x, p.y) - env.cell * 0.1);
        if (d > max && d > 1) {
          const turn = 0.03;
          const [ca, sa] = [Math.cos(turn), Math.sin(turn)];
          const next = p.limit.at(p.limit.ox + dx * ca - dy * sa, p.limit.oy + dx * sa + dy * ca);
          const here = max + env.cell * 0.1;
          // Along the wall, from here to a little further round.
          let tx = ((dx * ca - dy * sa) * next - dx * here) / d;
          let ty = ((dx * sa + dy * ca) * next - dy * here) / d;
          const l = Math.hypot(tx, ty) || 1;
          tx /= l; ty /= l;
          const slide = p.vx * tx + p.vy * ty;
          const into = [p.vx - slide * tx, p.vy - slide * ty];
          const back = p.kind.hop || p.kind.along || p.kind.sprite === MOTE ? 0.55 : 0.08;
          p.vx = slide * tx * 0.9 - into[0] * back;
          p.vy = slide * ty * 0.9 - into[1] * back;
          p.x = p.limit.ox + (dx / d) * max;
          p.y = p.limit.oy + (dy / d) * max;
        }
      }
      this.parts[alive++] = p;
    }
    this.parts.length = alive;
    // The map darkens under a great spell and comes back as it burns out.
    let gloom = 0;
    if (!env.light) for (const c of this.casts) {
      const tt = (env.now - c.t0) / 1000 - (c.fly || 0);
      if (c.geo && !c.e.lasting && tt > -0.25 && tt < mainOf(c.e) + 0.25) gloom = Math.max(gloom, (GLOOM[c.e.look] ?? 0.46) * clamp(c.geo.squares / 24, 0.2, 1));
    }
    this.gloom += (gloom - this.gloom) * (1 - Math.exp(-dt * (gloom > this.gloom ? 9 : 3)));
    if (this.gloom < 0.01 && !gloom) this.gloom = 0;
  }

  // 0..1: how far an effect that stays has gone over from its opening to how it looks while it stays. The one
  // is mixed into the other, so there is no moment at which it changes.
  over(cast, now) {
    if (!cast.e.lasting) return 0;
    if (cast.old) return 1;
    const main = mainOf(cast.e);
    const k = clamp(((now - cast.t0) / 1000 - (cast.fly || 0) - main * 0.5) / (main * 0.5 + 2), 0, 1);
    return k * k * (3 - 2 * k);
  }

  // 0..1: how far it has settled down after that: its middle slowly clears so that the map under it can be
  // read, and only its edge stays. One that was there already starts that way.
  rest(cast, now) {
    if (!cast.e.lasting) return 0;
    if (cast.old) return 1;
    const k = clamp(((now - cast.t0) / 1000 - (cast.fly || 0) - mainOf(cast.e)) / 6, 0, 1);
    return k * k * (3 - 2 * k);
  }

  // 0..1: how strongly a cast shows now (fades in, and out at the end).
  strength(cast, now) {
    const tt = (now - cast.t0) / 1000 - (cast.fly || 0);
    if (tt < 0) return 0;
    if (cast.ended) return clamp(1 - (now - cast.ended) / 700, 0, 1);
    const rise = cast.old ? clamp((now - cast.seen) / 700, 0, 1) : clamp(tt / 0.08, 0, 1);
    return cast.e.lasting ? rise : rise * clamp(1 - (tt - mainOf(cast.e)) / FADE, 0, 1);
  }

  // What the graphics card needs to know to draw a cast's area now. above: the glow over the tokens;
  // stays: as it looks while it stays, not as it opens.
  moment(cast, env, above, stays) {
    const { e, geo } = cast;
    const t = (env.now - cast.t0) / 1000 - cast.fly;
    const s = this.strength(cast, env.now);
    const main = mainOf(e);
    const table = ramp(rampFor(e));
    const shift = env.light ? table.shift : 0;
    const reach = SPREADING.has(e.shape) ? 0.42 : LOOKS[e.look].spread; // seconds to fill the area
    const low = this.quality < 0.45;
    const rest = this.rest(cast, env.now);
    // What is left in the middle: next to nothing in a large area, more where it is small or a barrier.
    const middle = e.shape === 'line' ? 0.35 : lerp(0.8, 0.05, clamp((geo.R / geo.cell - 1.2) / 1.6, 0, 1));
    return {
      look: e.look, shape: WEAPONS.has(e.look) && POINT.has(e.shape) ? 'melee' : e.shape, lasting: stays || e.shape === 'wall', above: above ? 1 : 0, seed: cast.seed,
      T: (env.now / 1000) % 600, t, front: e.shape !== 'wall' ? clamp(t / reach, 0, 1) : cast.old ? 1 : clamp(t / RISE, 0, 1),
      spark: cast.bolts?.glow || 0, rest, middle, age: e.lasting && e.look === 'fire' ? 0.5 * (1 - Math.exp((-2 * t) / main)) : t / main, // fire that stays never burns down to soot
      pops: (cast.flashes || []).slice(-6).map((f) => [f.x, f.y, clamp((t - f.t) / 0.45, 0, 1), f.size]),
      power: e.shape === 'wall' ? s * (above ? 0.75 - 0.3 * rest : 1) : s * (above ? (stays ? 0.32 : 0.95 * (1 - 0.55 * clamp((t - 0.25) / main, 0, 1))) : stays ? 0.82 : 1),
      decal: e.lasting || env.light ? 0 : clamp(t / 0.25, 0, 1) * clamp(1 - (t - main - 0.4) / (afterOf(e.look) - 0.5), 0, 1),
      blast: Math.exp(-t * 7) * (this.calm.matches ? 0.3 : 1) * LOOKS[e.look].flash, rough: Math.min(0.8, geo.R / geo.cell * 0.3) * (stays ? 0.5 : 1),
      waves: this.calm.matches ? 0 : RINGS[e.look] || 0, limit: limitOf(e.clip), white: env.light ? 0 : 1, octaves: low ? 3 : 5, fine: low ? 0.5 : this.phone ? 0.6 : ['fire', 'magic', 'healing', 'poison'].includes(e.look) ? 0.8 : 1, // soft as they are, nobody sees it
      pal: [2, 11, 21, 31].flatMap((i) => table[Math.min(31, Math.round(shift + (i / 31) * (31 - shift)))])
    };
  }

  drawArea(g, env, cast, above) {
    g.save();
    if (cast.e.clip) clipTo(g, cast.e.clip);
    g.setTransform(env.dpr, 0, 0, env.dpr, 0, 0);
    if (above && !env.light) g.globalCompositeOperation = 'lighter';
    const over = cast.e.shape === 'wall' ? 0 : this.over(cast, env.now); // walls stand from the start
    this.renderer.drawArea(g, env, cast.geo, this.moment(cast, env, above, over >= 1), over > 0 && over < 1 ? this.moment(cast, env, above, true) : null, over);
    g.restore();
  }

  // Under the tokens; the canvas is already in board units.
  drawGround(g, env) {
    this.step(env);
    this.renderer ||= new Renderer();
    this.renderer.k = Math.min(env.dpr, this.quality < 0.45 ? 1 : 1.5);
    if (this.gloom) {
      g.fillStyle = `rgba(6,3,14,${this.gloom})`;
      g.fillRect(-env.ox / env.scale, -env.oy / env.scale, env.cw / env.scale, env.ch / env.scale);
    }
    for (const cast of this.casts) {
      const { geo } = cast;
      if (!geo || (env.now - cast.t0) / 1000 < (cast.fly || 0)) continue;
      this.drawArea(g, env, cast, false);
      if (LOOKS[cast.e.look].mark === 'circles') { g.save(); if (cast.e.clip) clipTo(g, cast.e.clip); if (!env.light) g.globalCompositeOperation = 'lighter'; this.circles(g, env, cast, false); g.restore(); }
    }
  }

  // Over the tokens; the canvas is in screen pixels.
  drawAbove(g, env) {
    const { scale, ox, oy } = env;
    this.renderer ||= new Renderer();
    const need = (this.parts.length + this.casts.length * 16) * FLOATS;
    for (const k of ['solid', 'glow']) if (!this[k] || this[k].length < need) this[k] = new Float32Array(Math.ceil(need * 1.5));
    const at = { solid: 0, glow: 0 };
    const put = (list, x, y, w, h, turn, sprite, core, [r, gr, b], a) => {
      const px = x * scale + ox;
      const py = y * scale + oy;
      const d = Math.max(w, h) * scale;
      if (a <= 0.003 || px < -d || py < -d || px > env.cw + d || py > env.ch + d || at[list] + FLOATS > this[list].length) return;
      this[list].set([px, py, w * scale, h * scale, turn, sprite, core, r, gr, b, a], at[list]);
      at[list] += FLOATS;
    };
    // Drawn in one go, except that what walls stop is cut off along them.
    const clips = new Set([null]);
    for (const p of this.parts) clips.add(p.clip);
    for (const c of this.casts) if (c.flashes || c.spots) clips.add(c.e.clip || null);
    const pass = (list, blend) => {
      for (const clip of clips) {
        at[list] = 0;
        for (const p of this.parts) if (p.clip === clip && !!p.kind.glow === (list === 'glow')) this.particle(put, list, env, p);
        if (!clip) for (const c of this.casts) this.heads((l, ...rest) => { if (l === list) put(l, ...rest); }, env, c, env.now / 1000);
        if (list === 'glow') for (const c of this.casts) if (c.geo && (c.e.clip || null) === clip) this.flashes(put, env, c);
        if (!at[list]) continue;
        g.save();
        if (clip) this.boardSpaceClip(g, env, clip);
        g.globalCompositeOperation = blend;
        this.renderer.drawParticles(g, env, this[list], at[list] / FLOATS);
        g.restore();
      }
    };
    pass('solid', 'source-over');
    for (const cast of this.casts) if (cast.geo && this.strength(cast, env.now) && (env.now - cast.t0) / 1000 >= cast.fly) this.boardSpace(g, env, () => this.drawArea(g, env, cast, true));
    pass('glow', env.light ? 'source-over' : 'lighter');

    this.boardSpace(g, env, () => {
      g.lineCap = 'round';
      g.lineJoin = 'round';
      for (const cast of this.casts) {
        if (!cast.geo) continue;
        g.save();
        if (cast.e.clip && !cast.head && cast.e.look !== 'lightning') clipTo(g, cast.e.clip);
        this.marks(g, env, cast);
        g.restore();
      }
    });
    this.distort(g, env);
    // The exact area, so it is clear who is in it: one thin line, drawn last so that nothing bends it.
    this.boardSpace(g, env, () => {
      for (const { e, geo, ...cast } of this.casts) {
        const s = geo && !POINT.has(e.shape) ? this.strength({ e, ...cast }, env.now) : 0;
        if (!s) continue;
        g.save();
        if (e.clip) clipTo(g, e.clip);
        tracePath(g, geo);
        g.strokeStyle = css(env.light ? ramp(rampFor(e))[17] : hex(lookColor(e.look, e.school, e.color)), s * 0.7);
        g.lineWidth = 1 / env.scale;
        g.stroke();
        g.restore();
      }
    });
  }

  // Pressure and heat bend everything drawn so far: the map, the tokens, the effects themselves.
  distort(g, env) {
    if (this.phone || this.calm.matches || this.quality < 0.6) return;
    const list = [];
    for (const cast of this.casts) {
      const { e, geo } = cast;
      const t = (env.now - cast.t0) / 1000 - cast.fly;
      if (!geo || t < 0) continue;
      const beam = e.shape === 'line' || e.shape === 'wall';
      const over = this.over(cast, env.now);
      if (e.look !== 'fire' && (beam || over >= 1)) continue;
      const waves = !beam && PUSH[e.look] && t < 0.85 + (WAVES[e.look] - 1) * 0.17 && !(e.shape === 'melee' && e.look !== 'thunder') ? WAVES[e.look] : 0;
      const haze = POINT.has(e.shape) ? 0 : (HAZE[e.look] || 0) * lerp(e.look === 'fire' ? clamp(1.6 - t / mainOf(e) / 2, e.lasting ? 0.5 : 0, 1) : this.strength(cast, env.now), e.look === 'fire' ? 0.5 * (1 - 0.9 * this.rest(cast, env.now)) : 0, over);
      const small = (cast.flashes || []).filter((f) => t - f.t < 0.6).slice(-3);
      if (!waves && !haze && !small.length) continue;
      const area = POINT.has(e.shape) ? { ...geo, R: geo.cell * 1.5 } : e.shape === 'cone' ? { ...geo, R: geo.len } : beam ? { ...geo, c: { x: geo.c.x + (Math.cos(geo.ang) * geo.len) / 2, y: geo.c.y + (Math.sin(geo.ang) * geo.len) / 2 }, R: geo.len / 1.6 } : geo;
      const add = (part) => list.push({ geo: area, t, T: (env.now / 1000) % 600, waves, haze, force: (PUSH[e.look] || 0) * clamp(geo.squares / 20, 0.35, 1), limit: limitOf(e.clip),
        clip: (g2) => {
          if (e.clip) this.boardSpaceClip(g2, env, e.clip);
          if (e.shape !== 'cone' && !beam) return;
          g2.save(); g2.translate(env.ox, env.oy); g2.scale(env.scale, env.scale); tracePath(g2, geo); g2.restore(); g2.clip();
        }, ...part });
      if (waves || haze) add({});
      for (const f of small) add({ geo: { c: f, R: geo.cell * f.size, cell: geo.cell }, t: (t - f.t) * 1.4, waves: 1, haze: 0, force: 0.12 });
    }
    if (list.length) this.renderer.distort(g, env, list.slice(-6));
  }

  particle(put, list, env, p) {
    const t = p.age / p.life;
    const { kind } = p;
    // On a white board pale colours would vanish: start further along the ramp, with no white-hot middle.
    const shift = env.light ? p.colors.shift : 0;
    let a = kind.alpha * p.strength * Math.min(1, t / (kind.late || 0.08), (1 - t) / 0.4);
    if (kind.flicker) a *= 0.55 + 0.45 * Math.sin((env.now / 1000) * 21 + p.phase * 9);
    const jump = p.hop ? Math.sin(Math.PI * Math.min(1, t * 1.25)) * p.hop : 0; // tossed up towards the eye
    // Shoots up past its height, then settles.
    const up = kind.how === 'grow' && !kind.hop ? Math.min(1, t / 0.16) : 1;
    const size = p.size * lerp(kind.size[0], kind.size[1], t) * 1.5 * (1 + jump * 0.55) * (up < 1 ? up * (2.3 - 1.3 * up) : 1);
    const long = kind.along && p.sprite === SPARK ? 1 + Math.min(0.8, (Math.hypot(p.vx, p.vy) / env.cell) * 0.08) : 1;
    put(list, p.x, p.y - jump * env.cell * 0.35, size * long, size,
      kind.along || kind.turned ? Math.atan2(p.vy, p.vx) : p.turn, p.sprite, (kind.core || 0) * (1 - t * 0.8) * (env.light ? 0.1 : 1), p.colors[Math.min(31, Math.floor(shift + t * (32 - shift)))], a);
  }

  // Cuts off along the walls while the canvas is in screen pixels.
  boardSpaceClip(g, env, clip) {
    g.beginPath();
    limitOf(clip).path.forEach(([x, y], i) => g[i ? 'lineTo' : 'moveTo'](x * env.scale + env.ox, y * env.scale + env.oy));
    g.closePath();
    g.clip();
  }

  boardSpace(g, env, draw) {
    g.save();
    g.translate(env.ox, env.oy);
    g.scale(env.scale, env.scale);
    draw();
    g.restore();
  }

  // The smaller blasts inside a big one.
  flashes(put, env, cast) {
    const col = ramp(rampFor(cast.e));
    const lit = LOOKS[cast.e.look].linger?.light;
    const cinder = LOOKS[cast.e.look].linger?.ramp ? ramp(LOOKS[cast.e.look].linger.ramp) : col;
    if (lit && !env.light) for (const s of cast.spots || []) { // the light of a small fire on the ground
      const flick = 0.75 + 0.25 * Math.sin((env.now / 1000) * 11 + s.seed) * Math.sin((env.now / 1000) * 7.3 + s.seed * 3);
      if (s.left) put('glow', s.x, s.y, env.cell * lit * s.size, env.cell * lit * s.size * 0.8, 0, GLOW, 0, cinder[16], 0.3 * flick * Math.min(1, s.left * 3));
    }
    for (const f of cast.flashes || []) {
      const t = ((env.now - cast.t0) / 1000 - cast.fly - f.t) / 0.3;
      if (t >= 1) continue;
      const s = env.cell * f.size;
      put('glow', f.x, f.y, s * (1 + t), s * (1 + t), 0, GLOW, 0, col[13], 0.55 * (1 - t));
      put('glow', f.x, f.y, s * 0.55, s * 0.55, 0, GLOW, env.light ? 0.1 : 1, col[env.light ? 12 : 3], (1 - t) ** 2);
    }
  }

  // The gathering light at the caster, and what flies to the target.
  heads(put, env, cast, T) {
    const { e, geo } = cast;
    if (!geo) return;
    const { cell } = env;
    const col = ramp(rampFor(e));
    const hot = env.light ? 0.1 : 1;
    const pale = col[Math.min(31, 3 + (env.light ? col.shift : 0))];
    const mid = col[13];
    const glow = (x, y, size, c, core, a) => put('glow', x, y, cell * size, cell * size, 0, GLOW, core * hot, c, a);
    if (cast.gathering) {
      const k = (env.now - cast.t0) / 1000 / cast.gather;
      glow(geo.from.x, geo.from.y, 0.8 + k * 1.6, mid, 0, 0.5 * k);
      glow(geo.from.x, geo.from.y, 0.3 + k * 0.6, pale, 1, k);
      put('glow', geo.from.x, geo.from.y, cell * (2.6 - k * 2), cell * (2.6 - k * 2), 0, RING, 0, mid, 0.5 * k);
      return;
    }
    if (!cast.head || WEAPONS.has(e.look)) return; // weapons are drawn as themselves
    const { x, y, k } = cast.head;
    const cos = Math.cos(geo.ang);
    const sin = Math.sin(geo.ang);
    const beat = 1 + 0.15 * Math.sin(T * 40);
    glow(x, y, 2 * beat, mid, 0, 0.32);
    if (e.look === 'cold') {
      put('solid', x, y, cell * 1.5, cell * 0.75, geo.ang, SHARD, 0.8 * hot, col[8], 1);
      put('glow', x, y, cell * 1.7, cell * 0.55, geo.ang, SPARK, 0.7 * hot, pale, 0.8);
    } else if (e.look === 'force') { // a dart of solid power, pressing the air into a bow in front of it
      put('glow', x - cos * cell * 0.5, y - sin * cell * 0.5, cell * 2.6, cell * 0.8, geo.ang, SPARK, 0.7 * hot, col[8], 1);
      for (const o of [0.55, 0.95]) put('glow', x - cos * cell * o, y - sin * cell * o, cell * 1.5, cell * 0.8 * beat, geo.ang + Math.sin(T * 13 + o * 9) * 0.25, o > 0.6 ? VEIL2 : WISP, 0.1 * hot, col[14], 0.6);
      put('glow', x, y, cell * 0.8, cell * 0.34, geo.ang, GLOW, hot, pale, 1);
    } else if (e.look === 'magic') { // a comet with sparks circling it
      put('glow', x - cos * cell * 0.4, y - sin * cell * 0.4, cell * 2.2, cell * 0.8, geo.ang, SPARK, 0.6 * hot, col[8], 0.9);
      for (const w of [0, 2.1, 4.2]) { const r = Math.sin(k * 11 + w) * 0.3 * cell; const back = (0.2 + w * 0.09) * cell; put('glow', x - sin * r - cos * back, y + cos * r - sin * back, cell * 0.4, cell * 0.4, 0, MOTE, hot, pale, 0.9); }
      put('glow', x, y, cell * 0.7, cell * 0.7, T * 3, STAR, hot, pale, 1);
    } else if (e.look === 'psychic') { // a knot of thought, never the same shape
      for (const w of [0, 1.3, 2.6]) put('glow', x, y, cell * (1.1 + 0.25 * Math.sin(T * 9 + w)), cell * (0.8 + 0.25 * Math.cos(T * 7 + w)), (w > 1.5 ? -1 : 1) * T * 4 + w, w ? VEIL : VEIL2, 0.2 * hot, col[6], 0.9);
      put('glow', x - cos * cell * 0.7, y - sin * cell * 0.7, cell * 1.7, cell * 0.8, geo.ang + Math.sin(T * 17) * 0.2, WISP, 0.1 * hot, col[14], 0.7);
      put('glow', x, y, cell * 0.45, cell * 0.45, 0, GLOW, 0.8 * hot, pale, 0.9);
    } else if (e.look === 'acid') {
      put('solid', x, y, cell * 1.1 * beat, cell, T * 9, SPLAT, hot, col[12], 1);
      put('solid', x - cos * cell * 0.5, y - sin * cell * 0.5, cell * 0.8, cell * 0.7, -T * 7, SPLAT, hot, col[18], 0.95);
    } else if (e.look === 'poison') {
      put('solid', x, y, cell * 1.6, cell * 1.6, T * 4, SMOKE, 0, col[20], 0.95);
      for (const w of [0, 2.1, 4.2]) put('glow', x, y, cell * 1.2, cell * 1.2, T * 5 + w, VEIL, 0.1 * hot, col[8], 0.6);
    } else if (e.look === 'necrotic') {
      put('solid', x, y, cell * 1.3, cell * 1.3, T * 5, SMOKE, 0, [0.03, 0.01, 0.05], 1);
      put('glow', x - cos * cell * 0.3, y - sin * cell * 0.3, cell * 2, cell * 1, geo.ang, WISP, 0.4 * hot, col[6], 1);
      glow(x, y, 0.5, pale, 0.6, 0.9);
    } else {
      put('glow', x - cos * cell * 0.45, y - sin * cell * 0.45, cell * 2.4, cell * 1, geo.ang, SPARK, 0.6 * hot, col[8], 0.9);
      if (e.look === 'fire') for (const o of [0.3, 0.65, 1]) put('glow', x - cos * cell * o + rnd(-0.05, 0.05) * cell, y - sin * cell * o + rnd(-0.05, 0.05) * cell, cell * (1.1 - o * 0.45), cell * (0.8 - o * 0.35), T * 9 + o * 7, PUFF, 0.7 * (1 - o) * hot, col[Math.round(4 + o * 14)], 0.8);
      glow(x, y, 0.95 * beat, pale, 1, 1);
    }
  }

  // ---- marks drawn as lines ----

  marks(g, env, cast) {
    const { e } = cast;
    const { cell } = env;
    if (cast.head) {
      if (WEAPONS.has(e.look)) this.arrow(g, cast, cell, e.look);
      return;
    }
    const s = this.strength(cast, env.now);
    if (cast.gathering && LOOKS[e.look].mark === 'circles') this.circles(g, env, cast, true);
    if (!s && !(LOOKS[e.look].mark && !cast.gathering && !cast.ended)) return;
    const full = ramp(rampFor(e));
    const colors = env.light ? full.map((_, i) => full[Math.min(31, i + full.shift)]) : full;
    const { mark } = LOOKS[e.look];
    if (!env.light) g.globalCompositeOperation = 'lighter';
if (mark === 'zap') { // drawn from what struck, see storm()
      const at = env.light ? [22, 15, 9, 10] : [22, 15, 7, 0];
      cast.bolts?.draw(g, env.now, at.map((i) => (i ? colors[i] : [1, 1, 1])), cast.ended ? s : 1, (g2) => { if (e.clip) clipTo(g2, e.clip); });
    }
    if (mark === 'circles') this.circles(g, env, cast, true);
  }

  arrow(g, cast, cell, look) {
    const { head, geo } = cast;
    g.save();
    g.translate(head.x, head.y);
    g.rotate(geo.ang);
    g.scale(1.35, 1.35);
    // The air it cuts through.
    const f = g.createLinearGradient(-cell * 2.1, 0, 0, 0);
    f.addColorStop(0, 'rgba(255,255,255,0)');
    f.addColorStop(1, 'rgba(255,255,255,.5)');
    g.fillStyle = f;
    g.beginPath(); g.moveTo(-cell * 2.1, 0); g.lineTo(0, -cell * 0.05); g.lineTo(0, cell * 0.05); g.fill();
    g.shadowColor = 'rgba(0,0,0,.5)';
    g.shadowBlur = 6;
    g.shadowOffsetY = 5; // it is up in the air
    if (look === 'bludgeoning') {
      g.rotate(head.k * 12);
      const b = g.createRadialGradient(-cell * 0.05, -cell * 0.05, 0, 0, 0, cell * 0.16);
      b.addColorStop(0, '#b8aea4'); b.addColorStop(1, '#4b443e');
      g.fillStyle = b;
      g.beginPath();
      for (const [x, y] of [[-0.14, -0.06], [-0.02, -0.15], [0.13, -0.08], [0.15, 0.06], [0.03, 0.14], [-0.12, 0.1]]) g.lineTo(x * cell, y * cell);
      g.closePath();
      g.fill();
    } else if (look === 'slashing') {
      g.rotate(head.k * 26); // a thrown axe, end over end
      g.strokeStyle = '#6b4a2a';
      g.lineWidth = cell * 0.05;
      g.beginPath(); g.moveTo(-cell * 0.24, 0); g.lineTo(cell * 0.22, 0); g.stroke();
      g.fillStyle = '#dfe6ec';
      g.beginPath(); g.moveTo(cell * 0.08, 0); g.lineTo(cell * 0.06, -cell * 0.2); g.quadraticCurveTo(cell * 0.2, -cell * 0.26, cell * 0.27, -cell * 0.16); g.lineTo(cell * 0.2, 0); g.fill();
    } else {
      g.strokeStyle = '#7a5531';
      g.lineWidth = cell * 0.04;
      g.beginPath(); g.moveTo(-cell * 0.55, 0); g.lineTo(0, 0); g.stroke();
      g.fillStyle = '#e8edf2';
      g.beginPath();
      g.moveTo(cell * 0.2, 0); g.lineTo(-cell * 0.02, -cell * 0.07); g.lineTo(cell * 0.02, 0); g.lineTo(-cell * 0.02, cell * 0.07);
      g.closePath();
      g.fill();
      g.strokeStyle = '#f0e6d2';
      g.lineWidth = cell * 0.028;
      for (const x of [-0.56, -0.5, -0.44]) { g.beginPath(); g.moveTo(cell * (x - 0.07), -cell * 0.07); g.lineTo(cell * x, 0); g.lineTo(cell * (x - 0.07), cell * 0.07); g.stroke(); }
    }
    g.restore();
  }

  // Lightning: what strikes what, and when. Creatures first, one leading to the next, then walls, then the ground.
  storm(cast, geo, env, tt, main, amount) {
    const { e } = cast;
    const { cell, now } = env;
    const { c, ang, len, half } = geo;
    const bolts = cast.bolts ||= new Bolts();
    bolts.step(now);
    const point = POINT.has(e.shape);
    const beam = e.shape === 'line' || e.shape === 'wall';
    const on = (along, side) => ({ x: c.x + Math.cos(ang) * along - Math.sin(ang) * side, y: c.y + Math.sin(ang) * along + Math.cos(ang) * side });
    if (!cast.ends) {
      const ends = cast.creatures.map((t) => ({ ...t, kind: 'creature' }));
      const far = (p, gap) => ends.every((q) => Math.hypot(q.x - p.x, q.y - p.y) > gap * cell);
      for (const h of [...cast.hits].sort(() => Math.random() - 0.5)) if (ends.length < 11 && far(h, 1.3)) ends.push({ x: h.x, y: h.y, r: 0, kind: 'wall' });
      const limit = limitOf(e.clip);
      const want = ends.length + (point ? 2 : beam ? 1 : clamp(7 - ends.length, 2, 6));
      for (let i = 0; i < 60 && ends.length < want; i++) {
        const a = rnd(TAU);
        const p = point ? { x: c.x + Math.cos(a) * cell * rnd(0.8, 1.2), y: c.y + Math.sin(a) * cell * rnd(0.8, 1.2) } : inside(geo);
        const reach = Math.hypot(p.x - c.x, p.y - c.y);
        if (!point && !beam && reach < (e.shape === 'cone' ? len * 0.6 : geo.R * 0.6)) continue;
        if (limit && Math.hypot(p.x - limit.ox, p.y - limit.oy) > limit.at(p.x, p.y)) continue;
        if (far(p, point ? 0.6 : 1)) ends.push({ x: p.x, y: p.y, r: 0, kind: 'ground' });
      }
      cast.ends = ends;
      cast.next = ends.map((end, i) => ({ end, at: e.shape === 'wall' ? RISE * 0.7 * clamp(((end.x - c.x) * Math.cos(ang) + (end.y - c.y) * Math.sin(ang)) / len, 0, 1) + 0.1 : (beam ? 0.05 : 0) + i * 0.035, first: true }));
      if (e.token && !beam && e.shape !== 'cone' && Math.hypot(geo.from.x - c.x, geo.from.y - c.y) > cell * 0.8) for (const at of [0, 0.16, ...(point ? [0.34] : [])]) cast.next.push({ source: true, at });
      if (e.shape === 'line') for (let at = 0; at < main + (e.lasting ? 2.5 : 0); at += 0.19 + Math.max(0, at - main) * 0.3) cast.next.push({ trunk: true, at });
      cast.next = cast.next.filter((q) => q.at > tt - 0.5).sort((a, b) => a.at - b.at); // not the opening again when a door opens later
      cast.again = 0.22;
    }
    const steady = e.lasting && tt > main;
    if (cast.ends.length && tt > cast.again && (tt < main || steady)) { // and again, somewhere
      cast.again = tt + rnd(0.05, 0.11) + cast.over * (rnd(0.07, 0.44) + rnd(0.8, 2.8) * cast.rest);
      if (e.shape === 'wall') { // the fence itself is drawn by the graphics card; now and then it spits
        const a = rnd(0, Math.max(0, len - cell));
        bolts.strike(on(a, rnd(-half, half) * 0.6), on(Math.min(len, a + rnd(1, 2.5) * cell), rnd(-half, half) * 0.6), now, cell, { w: 0.5, tight: half, forks: 1 });
        return;
      }
      if (steady) { cast.ends = [...cast.creatures.map((t) => ({ ...t, kind: 'creature' })), ...cast.ends.filter((q) => q.kind !== 'creature')]; }
      cast.next.push({ end: cast.ends[Math.floor(cast.ends.length * Math.random() ** 1.5)], at: tt });
    }
    while (cast.next.length && cast.next[0].at <= tt) {
      const { end, source, trunk, first } = cast.next.shift();
      if (source) { bolts.strike(geo.from, c, now, cell, { w: 1.25, free: true, forks: 4 }); continue; }
      if (trunk) { bolts.strike(on(0, 0), on(len, rnd(-half, half) * 0.4), now, cell, { w: 1, tight: half, forks: 4 }); continue; }
      // From the nearest creature already struck if that is closer than the source: it jumps on.
      let from = beam ? on(clamp((end.x - c.x) * Math.cos(ang) + (end.y - c.y) * Math.sin(ang) - cell * 1.5, 0, len), 0) : c;
      if (steady && !beam && !point && Math.random() < 0.6 * cast.over) from = cast.ends[Math.floor(Math.random() * cast.ends.length)];
      for (const q of cast.creatures) if (!point && q.d < end.d && Math.hypot(q.x - end.x, q.y - end.y) < Math.hypot(from.x - end.x, from.y - end.y) * 0.8) from = q;
      if (from === end) continue;
      const w = (end.kind === 'creature' ? 1 : end.kind === 'wall' ? 0.8 : 0.6) * (point ? 0.7 : 1) * lerp(1, 0.7 - 0.25 * cast.rest, cast.over);
      if (!(point && end.kind === 'creature')) bolts.strike(from, end, now, cell, { w, tight: beam ? half : Infinity, forks: point ? 1 : end.kind === 'ground' ? 3 : 2 });
      if (first || Math.random() < 0.4) {
        (cast.flashes ||= []).push({ x: end.x, y: end.y, t: tt + 0.04, size: 0.45 });
        for (let i = 0; i < (first ? 12 : 5) * amount; i++) { const a = rnd(TAU); const v = rnd(0.8, 4.5) * cell; this.emit(cast, end, { x: Math.cos(a) * v, y: Math.sin(a) * v }, { drag: 4, kind: ON_CREATURE.lightning[0] }); }
      }
      if (cast.spots && cast.spots.length < 16) cast.spots.push({ x: end.x + (end.r || 0) * rnd(-1.1, 1.1), y: end.y + (end.r || 0) * rnd(-1.1, 1.1), from: tt + 0.15, until: main + rnd(1.8, 3.4), size: rnd(0.8, 1.2), seed: rnd(TAU) });
    }
    // Sparks creep round what was struck and along the walls until it has drained away.
    const left = e.lasting ? lerp(1, 0.5 - 0.42 * cast.rest, cast.over) : clamp(1 - (tt - main) / 1.1, 0, 1);
    for (let n = left * 16 * (env.dt || 0.016); Math.random() < n; n--) {
      const t = cast.creatures[Math.random() * cast.creatures.length | 0];
      if (t) { const a = rnd(TAU); const span = rnd(0.7, 1.9); bolts.crawl(Array.from({ length: 9 }, (_, i) => ({ x: t.x + Math.cos(a + (span * i) / 8) * t.r, y: t.y + Math.sin(a + (span * i) / 8) * t.r })), now, cell); }
      const h = cast.hits[Math.random() * cast.hits.length | 0];
      if (h) { const l = rnd(0.4, 1.2) * cell; bolts.crawl(Array.from({ length: 8 }, (_, i) => ({ x: h.x + h.nx * cell * 0.06 - h.ny * l * (i / 7 - 0.5), y: h.y + h.ny * cell * 0.06 + h.nx * l * (i / 7 - 0.5) })), now, cell, 0.45); }
    }
  }

  // The circles of magic, healing, light and thought. above: the ones that float over the tokens.
  circles(g, env, cast, above) {
    const { e, geo } = cast;
    const { cell } = env;
    const T = (env.now / 1000) * (this.calm.matches ? 0.15 : 1);
    const table = ramp(rampFor(e));
    const at = (i) => table[Math.min(31, i + (env.light ? table.shift : 0))];
    const color = css(at(14), 1);
    const pale = css(at(env.light ? 14 : 4), 1);
    const n = 5 + (Math.max(0, Object.keys(SCHOOLS).indexOf(e.school)) % 4); // each school has its own star
    const magic = e.look === 'magic';
    const draw = (spec) => drawCircle(g, { n, seed: cast.seed, ...spec }, color, pale, 1 / env.scale);
    if (cast.gathering) {
      if (magic || e.look === 'healing') { const k = (env.now - cast.t0) / 1000 / cast.gather; draw({ kind: magic ? 'magic' : 'healing', x: geo.from.x, y: geo.from.y, r: cell * 1.05, turn: T * 1.5, grow: k * 1.3, alpha: k }); }
      return;
    }
    const tt = (env.now - cast.t0) / 1000 - cast.fly;
    const main = mainOf(e);
    // Drawn in, held, then let go: it widens a little as it fades.
    const life = (delay, hold = 0.35) => {
      const t = tt - delay;
      if (t <= 0) return { alpha: 0, grow: 0, out: 0 };
      const out = cast.ended ? clamp((env.now - cast.ended) / 500, 0, 1) : e.lasting ? 0 : clamp((tt - main - hold) / 0.75, 0, 1);
      return { alpha: clamp(t / 0.12, 0, 1) * (1 - out) * (1 - 0.45 * this.over(cast, env.now)) * (cast.old ? clamp((env.now - cast.seen) / 700, 0, 1) : 1), grow: clamp(t / 0.38, 0, 1), out };
    };
    const rest = this.rest(cast, env.now);
    const put = (kind, x, y, r, turn, delay, more = {}) => { const { out, alpha, grow } = life(delay, more.hold); draw({ kind, x, y, r: r * (1 + out * 0.12), turn, grow, ...more, alpha: alpha * (more.alpha ?? 1) * lerp(1, more.left ?? 0, rest) }); };
    const { c, ang, len, half, shape } = geo;
    const round = ['burst', 'aura', 'square'].includes(shape);
    let R = shape === 'square' ? half : geo.R;
    if (round && e.clip) { // in a small room the circle fits the room
      if (cast.fit?.clip !== e.clip) cast.fit = { clip: e.clip, r: [...limitOf(e.clip).far].sort((a, b) => a - b)[BINS / 2] };
      R = Math.min(R, Math.max(cell * 1.2, cast.fit.r * 1.12));
    }
    const spot = (along) => ({ x: c.x + Math.cos(ang) * along, y: c.y + Math.sin(ang) * along });
    if (e.look === 'psychic') { // thought rippling out of each head it reaches
      if (above) return;
      for (const t of cast.creatures || []) for (let i = 0; i < 3; i++) {
        const k = ((tt * 0.9 + i / 3) % 1 + 1) % 1;
        const { alpha } = life(0.1);
        g.strokeStyle = pale; g.globalAlpha = alpha * (1 - k) * 0.7 * (1 - 0.7 * rest); g.lineWidth = Math.max(1 / env.scale, cell * 0.025);
        g.beginPath();
        for (let j = 0; j <= 48; j++) { const a = (j / 48) * TAU; const r = t.r * (1.05 + k * 1.3) + Math.sin(a * 6 + tt * 7 + i * 2) * cell * 0.05 * (0.4 + k); g[j ? 'lineTo' : 'moveTo'](t.x + Math.cos(a) * r, t.y + Math.sin(a) * r); }
        g.stroke();
      }
      g.globalAlpha = 1;
      return;
    }
    if (e.look === 'radiant') {
      if (!above && (round || shape === 'target')) put('halo', c.x, c.y, round ? R * 0.72 : geo.R * 1.15, T * 0.12, 0.05, { alpha: 0.8 });
      return;
    }
    const [great, small] = magic ? ['magic', 'seal'] : ['healing', 'bloom'];
    if (round) {
      if (!above) {
        put(great, c.x, c.y, R * 0.9, T * 0.22, 0);
        if (rest) put(magic ? 'rim' : 'healingRim', c.x, c.y, R * 0.985, T * 0.05, 0, { alpha: rest, left: 0.5 }); // all that stays: runes along the edge
        return;
      }
      if (magic) put('halo', c.x, c.y - cell * 0.1 * Math.sin(T * 1.4), R * 0.5, -T * 0.45, 0.16, { alpha: 0.6 });
      const count = R > cell * 1.6 ? (magic ? 5 : 4) : 0;
      for (let i = 0; i < count; i++) { // floating, each at its own height
        const a = cast.seed + (i / count) * TAU + T * (magic ? 0.28 : 0.12);
        const lift = Math.sin(T * 1.3 + i * 2.1) * 0.09;
        put(small, c.x + Math.cos(a) * R * 0.68, c.y + Math.sin(a) * R * 0.68 + lift * cell * 1.6, clamp(R * 0.17, cell * 0.38, cell * 1.1) * (1 + lift), (i % 2 ? -1 : 1) * T * 0.8, 0.22 + i * 0.07, { seed: cast.seed + i, alpha: 0.8 });
      }
      return;
    }
    if (shape === 'cone' || shape === 'line') {
      if (!above) { put(great, geo.from.x, geo.from.y, cell * 1.05, T * 0.6, 0, { left: 0.3 }); return; }
      // The spell is thrown through one circle after another, standing across its way.
      const many = shape === 'cone' ? 3 : clamp(Math.round(len / cell / 2.4), 2, 9);
      for (let i = 0; i < many; i++) {
        const k = (i + 0.75) / (many + 0.15);
        const p = spot(len * k);
        put(shape === 'cone' ? great : small, p.x, p.y, shape === 'cone' ? len * k * 0.44 : Math.max(half * 1.15, cell * 0.5), T * (i % 2 ? -1.1 : 1.1), k * 0.36, { squash: 0.34, tilt: ang, seed: cast.seed + i, left: 0.25 });
      }
      return;
    }
    if (shape === 'wall') {
      if (above) return;
      // Runes standing in a row between its rails, each lit as the wall reaches it.
      const h = clamp(half * 0.62, cell * 0.13, cell * 0.34);
      const many = Math.max(1, Math.floor(len / (h * (half < cell * 0.25 ? 4.5 : 2.6))));
      const out = life(0).alpha;
      drawRow(g, magic ? 'magic' : 'healing', Array.from({ length: many }, (_, i) => {
        const p = spot((len * (i + 0.5)) / many);
        return { ...p, alpha: out ? clamp((cast.risen - (i + 0.5) / many) * 9, 0, 1) * (cast.ended ? out : 1) * (0.72 + 0.28 * Math.sin(T * 1.5 - i * 0.7)) : 0, i: i * 5 + Math.floor(cast.seed) };
      }), h, ang, color, pale, 1 / env.scale);
      return;
    }
    // On one creature: a circle under it, another rising round it.
    if (!above) put(great, c.x, c.y, Math.max(geo.R, cell * 0.6) * 1.45, T * 0.7, 0, { hold: 0.7, left: 0.6 });
    else { const up = clamp(tt / 0.9, 0, 1); put(small, c.x, c.y + cell * (0.35 - up * 0.7), Math.max(geo.R, cell * 0.6) * 1.05, -T, 0.05, { squash: 1, alpha: 0.8 * (1 - up * 0.6) }); }
  }
}
