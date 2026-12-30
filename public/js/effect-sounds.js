// Sounds for the spell and attack effects. They are made in code, so there are no files to load.
//
// A spell is heard in two parts: its school as it is cast, then its damage type where it lands.
// Each recipe layers what the real thing is made of: the first crack, the body, the weight below it
// and what trails off. `big` runs from 0 for a single target to 1 for a huge area, which makes it
// longer, lower and fuller. The kit the recipes use is further down.

const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// How things ring when struck: [times the base note, loudness, seconds].
const BELL = [[0.5, 0.35, 2.2], [1, 1, 1.8], [1.19, 0.5, 1.2], [1.5, 0.35, 1], [2, 0.6, 1], [2.74, 0.35, 0.6], [4.1, 0.2, 0.35]];
const BLADE = [[1, 0.7, 0.7], [1.47, 0.9, 0.55], [2.09, 0.8, 0.5], [2.56, 0.6, 0.35], [3.94, 0.45, 0.25], [5.2, 0.3, 0.15]];
const GLASS = [[1, 1, 0.5], [2.32, 0.7, 0.35], [4.25, 0.45, 0.2], [6.63, 0.25, 0.12]];
const HARP = [[1, 1, 1.1], [2, 0.45, 0.7], [3, 0.2, 0.45], [4, 0.1, 0.3]];
const WOOD = [[1, 1, 0.09], [2.57, 0.6, 0.05], [4.9, 0.3, 0.03]];

// ---------------------------------------------------------------------------
// Recipes. f: frequencies passed through over the length; at: seconds after the start.
// level evens out the loudness between recipes; air: how much of the hall is heard; drive: grit.
// ---------------------------------------------------------------------------

const RECIPES = {
  // ---- damage types ----
  fire: { level: 0.53, air: 0.35, drive: 1.6, breath: 700,
    beam(k, d) { k.noise({ color: 'brown', dur: d * 1.2, f: [420, 760, 300], q: 0.7, gain: 2, attack: 0.03, hold: d * 0.6, flutter: [23, 0.55] }); k.growl({ dur: d, f: [98, 110, 70], gain: 0.6, attack: 0.03 }); k.texture('crackle', { dur: d, gain: 0.8, rate: 1.3 }); }, make(k, big) { // a dragon's breath: whump, roar, the pops inside it, embers
    const d = 1.4 + big * 1.4;
    k.weight(big, [55, 65.4]);
    k.boom({ dur: 0.7 + big * 0.7, f: [130 - big * 40, 36], gain: 0.3 + big * 0.1 });
    k.noise({ color: 'pink', dur: 0.5, f: [260, 2100, 450], q: 0.6, gain: 1.1, attack: 0.03 });
    k.noise({ color: 'brown', dur: d, type: 'lowpass', f: [900, 1400, 520, 140], gain: 1.6, attack: 0.05, hold: d * 0.3, flutter: [11, 0.4] });
    k.growl({ dur: d * 0.8, f: [62, 84, 44], gain: 0.5 + big * 0.3, attack: 0.08 });
    for (const p of [-0.6, 0.6]) k.noise({ color: 'pink', dur: d * 0.95, f: [rnd(650, 900), rnd(1100, 1700), 430], q: 0.8, gain: 0.95, attack: 0.08, hold: d * 0.2, flutter: [rnd(13, 19), 0.55], pan: p });
    k.many(2 + big * 5, (i) => k.boom({ at: 0.12 + i * rnd(0.06, 0.11), dur: 0.3, f: [rnd(110, 190), 48], gain: 0.3, pan: rnd(-0.8, 0.8) }));
    k.texture('crackle', { at: 0.1, dur: d * 1.6, gain: 2.3, attack: 0.1, hold: d * 0.6, rate: 0.85 });
    k.slam({ snap: 1600, slap: 420, drop: 120, gain: 0.7 });
    k.noise({ color: 'brown', at: 0.35, dur: d * 1.3, f: [300, 170, 240, 120], q: 1.6, gain: 1.1, attack: 0.3, hold: d * 0.4, flutter: [5.5, 0.8], pan: 0.3 }); // the fire breathing in after the blast
  } },
  cold: { level: 1.64, air: 0.55, breath: 2400,
    beam(k, d) { for (const [f, p] of [[1900, -0.6], [2870, 0.6], [4300, 0]]) k.noise({ color: 'white', dur: d * 1.2, f: [f * 1.2, f, f * 0.9], q: 24, gain: 1, attack: 0.04, hold: d * 0.6, pan: p }); k.texture('ice', { dur: d, gain: 0.7, rate: 0.6 }); }, make(k, big) { // a killing wind, then the ground splits with ice
    const d = 1.2 + big * 0.9;
    k.weight(big, [73.4, 87.3]);
    k.noise({ color: 'pink', dur: 0.3, f: [900, 5200], q: 1.2, gain: 0.7, attack: 0.24 });
    k.boom({ at: 0.06, dur: 0.5 + big * 0.5, f: [130, 40], gain: 0.3 });
    k.noise({ at: 0.06, dur: 0.07, type: 'highpass', f: [1800], gain: 0.9, attack: 0.001 });
    k.texture('ice', { at: 0.05, dur: 1.4, gain: 1.2, rate: 0.8 - big * 0.2 });
    k.many(4 + big * 4, (i) => k.noise({ at: 0.08 + i * rnd(0.05, 0.1), dur: 0.035, f: [rnd(1200, 3200), 600], q: 2, gain: rnd(0.6, 1.1), attack: 0.0005, pan: rnd(-0.8, 0.8) })); // splitting
    k.many(3 + big * 3, (i) => k.strike({ at: 0.1 + i * rnd(0.05, 0.1), f: rnd(900, 2100), modes: GLASS, gain: 0.1, pan: rnd(-0.8, 0.8) }));
    for (const [f, p] of [[430, -0.7], [760, 0.7], [1180, 0]]) k.noise({ color: 'pink', at: 0.05, dur: d * 1.5, f: [f, f * 1.3, f * 0.75], q: 13, gain: 0.9, attack: d * 0.35, pan: p });
    k.choir({ at: 0.15, dur: d, notes: [293.7, 349.2, 440], vowel: 'ee', gain: 0.16 + big * 0.12, attack: 0.3 });
    k.slam({ snap: 5200, slap: 1500, drop: 110, gain: 0.5 });
    k.groan({ at: 0.35, dur: 1.1 + big * 0.8, f: 61, gain: 0.35 }); // the frozen ground straining
  } },
  lightning: { level: 0.38, air: 0.5, drive: 2.4, breath: 0, stuff: 'arc',
    beam(k, d) { for (const [f, p] of [[120, -0.5], [121.5, 0.5], [240, 0]]) k.tone({ dur: d, type: 'square', f: [f, f], gain: 0.16, attack: 0.005, hold: d * 0.7, low: 3200, wobble: [47, 26], pan: p }); k.texture('arc', { dur: d * 1.1, gain: 1.3, hold: d * 0.6, rate: 1.2 }); }, make(k, big) { // torn air, the arc, the sky answering
    k.weight(big, [49, 58.3]);
    k.noise({ dur: 0.06, type: 'highpass', f: [600], gain: 1.8, attack: 0.0005 });
    k.many(6 + big * 6, (i) => k.noise({ at: 0.015 + i * rnd(0.012, 0.04), dur: rnd(0.02, 0.07), f: [rnd(1800, 6000), rnd(400, 1200)], q: 0.8, gain: rnd(0.5, 1.3), attack: 0.0005, pan: rnd(-0.9, 0.9) }));
    k.texture('arc', { dur: 0.8 + big * 0.7, gain: 2.6, hold: 0.3, attack: 0.004 });
    k.boom({ at: 0.01, dur: 0.6 + big * 0.7, f: [170, 34], gain: 0.45 });
    k.tone({ dur: 0.28, type: 'sawtooth', f: [2400, 180, 60], gain: 0.35, attack: 0.001, low: 5000 });
    k.noise({ color: 'brown', at: 0.08, dur: 1.4 + big * 1.8, type: 'lowpass', f: [800, 260, 80], gain: 0.9 + big * 0.3, attack: 0.04, flutter: [6, 0.65] });
    k.many(3 + big * 2, (i) => { const at = 0.22 + i * rnd(0.09, 0.17); k.noise({ at, dur: 0.05, type: 'highpass', f: [1200], gain: 0.9 - i * 0.12, attack: 0.0004, pan: rnd(-0.9, 0.9) }); k.boom({ at, dur: 0.2, f: [140, 45], gain: 0.4 }); }); // it strikes again
  } },
  acid: { level: 0.83, air: 0.4, drive: 1.5, breath: 3200, stuff: 'sizzle',
    beam(k, d) { k.noise({ color: 'pink', dur: d, f: [2400, 1500, 900], q: 1.1, gain: 1.3, attack: 0.02, hold: d * 0.6, flutter: [31, 0.35] }); k.noise({ color: 'brown', dur: d, type: 'lowpass', f: [700, 350], gain: 1.1, attack: 0.03, hold: d * 0.5, flutter: [9, 0.7] }); k.texture('sizzle', { dur: d * 1.3, gain: 1.4, attack: 0.05, hold: d * 0.5, rate: 0.8 }); }, make(k, big) { // a heavy wave of it lands, and what it lands on is eaten away
    const d = 1.5 + big * 1.1;
    k.weight(big, [51.9, 55]);
    k.boom({ dur: 0.5 + big * 0.4, f: [125, 36], gain: 0.4 });
    k.noise({ color: 'pink', dur: 0.4, type: 'lowpass', f: [5200, 1500, 300], gain: 1.3, attack: 0.006 });
    k.noise({ color: 'pink', at: 0.07, dur: 0.45, f: [1300, 480], q: 0.8, gain: 0.9, attack: 0.05, pan: -0.5 });
    k.noise({ color: 'pink', at: 0.13, dur: 0.5, f: [1000, 380], q: 0.8, gain: 0.8, attack: 0.05, pan: 0.5 });
    k.texture('sizzle', { at: 0.05, dur: d * 1.5, gain: 2.8, attack: 0.12, hold: d * 0.5 });
    for (const [f, p] of [[2600, -0.6], [3700, 0.6]]) k.noise({ at: 0.1, dur: d * 1.2, f: [f, f * 0.55, f * 0.8], q: 2.2, gain: 0.7, attack: 0.18, hold: d * 0.3, flutter: [rnd(7, 12), 0.5], pan: p }); // steam
    k.growl({ at: 0.05, dur: d, f: [78, 52, 41], gain: 0.55, attack: 0.15 });
    k.groan({ at: 0.18, dur: d * 1.1, f: 104, gain: 0.3 + big * 0.12 }); // iron giving way
    k.slam({ snap: 2200, slap: 520, drop: 105, gain: 0.6 });
    k.many(4 + big * 4, (i) => k.noise({ color: 'brown', at: 0.35 + i * rnd(0.12, 0.2), dur: rnd(0.12, 0.25), f: [rnd(260, 420), rnd(130, 190)], q: 3, gain: rnd(1, 1.8), attack: 0.03, pan: rnd(-0.7, 0.7) })); // stone slumping
  } },
  poison: { level: 0.56, air: 0.55, drive: 1.3, breath: 1500, stuff: 'rattle',
    beam(k, d) { k.texture('rattle', { dur: d * 1.2, gain: 1.1, attack: 0.03, hold: d * 0.6, rate: 1.25 }); k.noise({ color: 'pink', dur: d * 1.2, f: [3300, 2100, 1300], q: 3, gain: 1.3, attack: 0.08, hold: d * 0.5, flutter: [4, 0.6] }); }, make(k, big) { // a great serpent: the rattle, the breath, a tomb's worth of voices
    const d = 1.8 + big * 1.2;
    k.weight(big, [46.2, 49]);
    k.boom({ at: 0.04, dur: 0.8 + big * 0.4, f: [98, 34], gain: 0.2 });
    k.texture('rattle', { dur: d * 0.7, gain: 2, attack: 0.05, hold: d * 0.2 });
    for (const [f, q, p] of [[620, 2.5, 0], [1750, 2, -0.7], [3900, 1.4, 0.7]]) k.noise({ color: 'pink', at: 0.03, dur: d, f: [f * 1.35, f, f * 0.7], q, gain: 2.2, attack: 0.16, hold: d * 0.25, flutter: [rnd(3, 6), 0.35], pan: p });
    k.growl({ at: 0.08, dur: d, f: [55, 46, 37], gain: 0.55, attack: 0.25 });
    k.choir({ at: 0.15, dur: d, notes: [92.5, 98, 138.6], vowel: 'oo', gain: 0.4, attack: 0.4, fall: 0.88 });
    k.many(3, (i) => k.noise({ at: 0.4 + i * 0.27, dur: 0.42, f: [rnd(1800, 2600), rnd(2800, 3600), rnd(1100, 1600)], q: 5, gain: 0.7, attack: 0.16, pan: i - 1 }));
  } },
  necrotic: { level: 0.52, air: 0.8, drive: 1.4, breath: 480,
    beam(k, d) { k.choir({ dur: d * 1.3, notes: [41.2, 61.7, 65.4], vowel: 'oo', gain: 1.3, attack: 0.05, fall: 0.8 }); k.noise({ color: 'pink', dur: d, f: [380, 1500, 240], q: 6, gain: 1.4, attack: d * 0.6, flutter: [13, 0.7] }); }, make(k, big) { // life pulled out of the room, a dead heart, a choir underneath
    const d = 1.8 + big * 1.2;
    k.weight(big, [41.2, 43.7]);
    k.noise({ color: 'pink', dur: 0.36, f: [220, 2200], q: 1.1, gain: 1, attack: 0.34 });
    k.texture('ice', { dur: 0.36, gain: 0.3, attack: 0.33, rate: 0.5, reverse: true });
    k.boom({ at: 0.34, dur: 0.9 + big * 0.5, f: [92, 27], gain: 0.7 });
    k.boom({ at: 0.72, dur: 0.7, f: [74, 27], gain: 0.6 });
    k.choir({ at: 0.12, dur: d, notes: [55, 82.4, 87.3, 110, 116.5], vowel: 'oo', gain: 1.2, attack: 0.3, fall: 0.88 });
    k.growl({ at: 0.3, dur: d * 0.7, f: [58, 41], gain: 0.5, attack: 0.1 });
    k.many(5, (i) => k.noise({ at: 0.3 + i * 0.17, dur: 0.4, f: [rnd(1000, 1900), rnd(2200, 3200), rnd(800, 1400)], q: 7, gain: 1.7, attack: 0.14, pan: rnd(-1, 1) }));
    k.noise({ color: 'brown', at: 0.34, dur: 1.5, f: [90, 60], q: 4, gain: 1.6, attack: 0.02 });
  } },
  radiant: { level: 0.95, air: 0.85, breath: 2600,
    beam(k, d) { k.choir({ dur: d * 1.3, notes: [392, 587.3, 784, 1174.7], vowel: 'ah', gain: 0.8, attack: 0.02 }); k.noise({ dur: d, type: 'highpass', f: [5000, 7000], gain: 0.16, attack: 0.02, hold: d * 0.6 }); for (const [f, p] of [[196, -0.5], [293.7, 0.5]]) k.tone({ dur: d, type: 'triangle', f: [f, f], gain: 0.2, attack: 0.02, hold: d * 0.6, pan: p }); }, make(k, big) { // the heavens open: a great bell, brass, the full choir
    const d = 1.9 + big * 1.2;
    k.noise({ color: 'pink', dur: 0.2, f: [600, 5000], q: 1, gain: 0.5, attack: 0.18 });
    k.boom({ at: 0.03, dur: 1.2, f: [98, 49], gain: 0.25 });
    k.brass({ at: 0.03, dur: d * 0.8, notes: [98, 146.8, 196], gain: 0.3 + big * 0.1, attack: 0.05 });
    k.noise({ dur: 0.7, type: 'highpass', f: [3000, 8000], gain: 0.16, attack: 0.03 });
    k.strike({ at: 0.03, f: 196, modes: BELL, gain: 0.34 });
    k.strike({ at: 0.045, f: 392, modes: BELL, gain: 0.2, pan: 0.4 });
    k.choir({ at: 0.03, dur: d, notes: [196, 293.7, 392, 493.9, 587.3, 784], vowel: 'ah', gain: 1.9, attack: 0.08 });
    k.many(9 + big * 8, (i) => k.strike({ at: 0.15 + i * rnd(0.05, 0.09), f: [1568, 1975.5, 2349.3, 3136][Math.floor(rnd(0, 4))], modes: GLASS, gain: 0.03, pan: rnd(-0.9, 0.9) }));
    k.slam({ at: 0.03, snap: 4200, slap: 1100, drop: 98, gain: 0.45 });
  } },
  force: { level: 0.27, air: 0.5, drive: 1.9, breath: 900,
    beam(k, d) { k.many(6, (i) => k.boom({ at: 0.05 + i * 0.13, dur: 0.24, f: [150, 40], gain: 0.55 - i * 0.05 })); for (const [f, p] of [[55, -0.6], [55.7, 0.6], [110.4, 0]]) k.tone({ dur: d, type: 'sawtooth', f: [f * 1.6, f, f], gain: 0.3, attack: 0.02, hold: d * 0.5, low: 900, wobble: [7.7, f * 0.12], pan: p }); }, make(k, big) { // raw power striking like a hammer and ringing through stone
    k.weight(big, [36.7, 55], 1);
    k.noise({ dur: 0.05, f: [2600, 700], q: 0.7, gain: 1.4, attack: 0.0005 });
    k.boom({ dur: 0.8 + big * 0.7, f: [200, 30], gain: 0.75 });
    k.boom({ at: 0.17, dur: 0.6, f: [120, 32], gain: 0.45 });
    k.tone({ dur: 0.45, type: 'sawtooth', f: [1500, 170, 60], gain: 0.4, attack: 0.002, low: 2400 });
    k.brass({ at: 0.03, dur: 1.1 + big * 0.7, notes: [73.4, 110, 146.8], gain: 0.5, attack: 0.03 });
    k.strike({ at: 0.01, f: 147, modes: BELL, gain: 0.3 });
    k.choir({ at: 0.06, dur: 1.2, notes: [146.8, 220], vowel: 'ah', gain: 0.4, attack: 0.08 });
    k.texture('debris', { at: 0.14, dur: 1.2 + big * 0.6, gain: 0.3 + 0.5 * big });
    k.slam({ snap: 900, slap: 300, drop: 175, gain: 0.8 });
  } },
  psychic: { level: 0.77, air: 0.8, breath: 1100,
    beam(k, d) { for (const [f, p] of [[622, -0.9], [659, 0.9], [466, 0]]) k.tone({ dur: d, f: [f * 1.4, f, f * 0.6], gain: 0.14, attack: 0.02, hold: d * 0.4, wobble: [rnd(14, 23), f * 0.12], pan: p }); k.choir({ dur: d, notes: [116.5, 123.5], vowel: 'ee', gain: 0.5, attack: 0.05, fall: 1.12 }); }, make(k, big) { // the mind buckles: a scream far away, a pulse, whispers all round
    const d = 1.6 + big * 0.9;
    k.weight(big, [58.3, 61.7]);
    k.noise({ color: 'pink', dur: 0.26, f: [400, 4600], q: 1.6, gain: 0.9, attack: 0.24 });
    k.boom({ at: 0.24, dur: 0.8, f: [130, 34], gain: 0.4 });
    k.boom({ at: 0.5, dur: 0.6, f: [100, 34], gain: 0.2 });
    k.choir({ at: 0.22, dur: d, notes: [233, 246.9, 349.2, 370], vowel: 'ee', gain: 1.1, attack: 0.04, fall: 0.72 });
    k.choir({ at: 0.22, dur: d, notes: [58.3, 61.7], vowel: 'oo', gain: 0.7, attack: 0.1 });
    [[155.6, -0.8], [164.8, 0.8], [233, -0.4], [246.5, 0.4]].forEach(([f, p]) => k.tone({ at: 0.2, dur: d, f: [f * 1.7, f, f * 0.7], gain: 0.17, attack: 0.02, wobble: [rnd(6, 11), f * 0.08], pan: p }));
    k.many(7, (i) => k.noise({ at: 0.28 + i * 0.12, dur: 0.24, f: [rnd(2000, 3800), rnd(1600, 3000)], q: 7, gain: 0.8, attack: 0.08, pan: i % 2 ? 0.95 : -0.95 }));
  } },
  thunder: { level: 0.27, air: 0.7, drive: 2.6, breath: 300,
    beam(k, d) { k.many(5, (i) => { k.boom({ at: i * 0.15, dur: 0.4, f: [130, 32], gain: 0.8 }); k.noise({ color: 'pink', at: i * 0.15, dur: 0.16, type: 'lowpass', f: [2600, 300], gain: 1, attack: 0.002, pan: i % 2 ? 0.5 : -0.5 }); }); }, make(k, big) { // the clap, wave after wave of pressure, the hills giving it back
    const d = 2.2 + big * 1.8;
    k.weight(1, [32.7, 49]);
    k.noise({ dur: 0.08, type: 'highpass', f: [350], gain: 2, attack: 0.0005 });
    k.noise({ color: 'pink', at: 0.005, dur: 0.45, type: 'lowpass', f: [6500, 800], gain: 1.7, attack: 0.002 });
    k.many(4, (i) => { // one for each ring that is seen
      k.boom({ at: i * 0.17, dur: 0.9 - i * 0.12 + big * 0.5, f: [125 - i * 14, 25], gain: 1.3 * 0.72 ** i });
      if (i) k.noise({ color: 'pink', at: i * 0.17, dur: 0.3, type: 'lowpass', f: [2600 - i * 500, 300], gain: 1.1 * 0.7 ** i, attack: 0.012, pan: i % 2 ? 0.6 : -0.6 });
    });
    k.noise({ color: 'brown', at: 0.05, dur: d, type: 'lowpass', f: [900, 320, 130, 60], gain: 1.7, attack: 0.03, hold: d * 0.25, flutter: [4, 0.5] });
    k.many(4 + big * 5, (i) => k.noise({ color: 'brown', at: 0.6 + i * rnd(0.16, 0.3), dur: rnd(0.4, 0.9), type: 'lowpass', f: [rnd(260, 700), 80], gain: rnd(0.6, 1.3), attack: rnd(0.02, 0.12), pan: rnd(-0.9, 0.9) }));
    k.texture('debris', { at: 0.25, dur: 1.5, gain: 0.5 });
    k.slam({ snap: 700, slap: 900, drop: 160, gain: 1.1 });
  } },
  slashing: { level: 2.46, air: 0.32, breath: 1500,
    beam(k, d) { k.many(6, (i) => k.noise({ color: 'pink', at: i * 0.1, dur: 0.17, f: [900, 4200, 1500], q: 2.5, gain: 1.2, attack: 0.07, pan: i % 2 ? 0.7 : -0.7 })); }, make(k, big) { // the air, the edge, the bite
    if (big > 0.1) k.many(3 + big * 4, (i) => k.noise({ color: 'pink', at: 0.08 + i * 0.09, dur: 0.22, f: [600, 3400, 1000], q: 2, gain: 1.2, attack: 0.08, pan: rnd(-0.9, 0.9) }));
    k.boom({ at: 0.095, dur: 0.4, f: [110, 40], gain: 0.4 });
    k.noise({ color: 'pink', dur: 0.24, f: [500, 3000, 1100], q: 1.8, gain: 1.6, attack: 0.09, pan: -0.25 });
    k.strike({ at: 0.09, f: rnd(1500, 1900), modes: BLADE, gain: 0.1, pan: 0.15 });
    k.noise({ at: 0.09, dur: 0.05, type: 'highpass', f: [3500], gain: 0.7, attack: 0.001 });
    k.noise({ color: 'pink', at: 0.1, dur: 0.1, f: [1400, 500], q: 0.9, gain: 1.4, attack: 0.002 });
    k.boom({ at: 0.095, dur: 0.16, f: [190, 75], gain: 0.55 + big * 0.4 });
    k.tone({ at: 0.1, dur: 0.5, f: [rnd(3100, 3500), 3050], gain: 0.03, attack: 0.004, wobble: [27, 40], pan: 0.3 }); // the steel still singing
  } },
  piercing: { level: 2.81, air: 0.26, breath: 2600,
    beam(k, d) { k.noise({ dur: d * 0.7, f: [1800, 5200, 2600], q: 6, gain: 1, attack: 0.05, hold: d * 0.2 }); }, make(k, big) { // a thin whistle into a thud
    if (big > 0.1) k.many(4 + big * 6, (i) => { k.noise({ at: 0.05 + i * 0.05, dur: 0.12, f: [2400, 5600], q: 4, gain: 0.9, attack: 0.08, pan: rnd(-0.9, 0.9) }); k.strike({ at: 0.16 + i * 0.05, f: rnd(200, 330), modes: WOOD, gain: 0.5, pan: rnd(-0.9, 0.9) }); });
    k.boom({ at: 0.09, dur: 0.4, f: [100, 38], gain: 0.45 });
    k.noise({ dur: 0.1, f: [2600, 6200], q: 4, gain: 1.1, attack: 0.07 });
    k.strike({ at: 0.09, f: 260, modes: WOOD, gain: 0.9 });
    k.boom({ at: 0.09, dur: 0.16, f: [170, 62], gain: 0.9 });
    k.noise({ color: 'pink', at: 0.09, dur: 0.07, type: 'lowpass', f: [3200, 700], gain: 1.2, attack: 0.001 });
    k.tone({ at: 0.1, dur: 0.3, type: 'triangle', f: [118, 112], gain: 0.25, attack: 0.002, wobble: [31, 16] }); // the shaft quivers
  } },
  bludgeoning: { level: 0.54, air: 0.4, drive: 2, breath: 220,
    beam(k, d) { k.many(7, (i) => k.boom({ at: i * rnd(0.08, 0.11), dur: 0.3, f: [rnd(110, 160), 42], gain: 0.5, pan: rnd(-0.5, 0.5) })); k.texture('debris', { dur: d, gain: 0.9, rate: 0.7 }); }, make(k, big) { // dead weight, a crunch, rubble
    k.weight(big, [32.7, 36.7]);
    k.noise({ color: 'brown', at: 0.03, dur: 0.7 + big, type: 'lowpass', f: [420, 80], gain: 1, attack: 0.02 });
    k.boom({ dur: 0.4 + big * 0.5, f: [170 - big * 40, 40], gain: 0.8 });
    k.noise({ color: 'pink', dur: 0.12, type: 'lowpass', f: [3000, 400], gain: 1.6, attack: 0.001 });
    k.many(5 + big * 4, (i) => k.noise({ at: 0.012 + i * rnd(0.01, 0.02), dur: rnd(0.012, 0.03), f: [rnd(700, 2600)], q: 2.5, gain: rnd(0.4, 0.9), attack: 0.0005, pan: rnd(-0.4, 0.4) }));
    k.strike({ at: 0.004, f: 150, modes: WOOD, gain: 0.7 });
    k.texture('debris', { at: 0.1, dur: 0.6 + big * 0.9, gain: 0.45 + big * 0.5 });
    k.slam({ snap: 1100, slap: 260, drop: 135, gain: 0.8 });
  } },
  healing: { level: 1.59, air: 0.85, breath: 1800,
    beam(k, d) { k.choir({ dur: d * 1.4, notes: [293.7, 392, 493.9], vowel: 'ah', gain: 0.6, attack: 0.15 }); k.noise({ color: 'pink', dur: d, f: [1200, 2400, 1600], q: 1.4, gain: 0.35, attack: 0.15, hold: d * 0.4 }); }, make(k, big) { // a harp rising out of a warm breath of voices
    const d = 2 + big * 0.9;
    k.boom({ dur: 0.9, f: [98, 49], gain: 0.22 });
    k.brass({ dur: d * 0.8, notes: [98, 146.8, 196], gain: 0.15, attack: 0.35 });
    k.choir({ dur: d, notes: [196, 246.9, 293.7, 392], vowel: 'oo', gain: 0.7, attack: 0.3 });
    [392, 493.9, 587.3, 784, 987.8, 1174.7, 1568].forEach((f, i) => k.strike({ at: i * 0.075 + rnd(0, 0.01), f, modes: HARP, gain: 0.12 - i * 0.008, pan: -0.6 + i * 0.2 }));
    k.many(8 + big * 6, (i) => k.strike({ at: 0.35 + i * rnd(0.05, 0.09), f: [2349.3, 3136, 3951][i % 3], modes: GLASS, gain: 0.022, pan: rnd(-0.9, 0.9) }));
    k.noise({ color: 'pink', dur: d * 0.8, f: [900, 3000, 1800], q: 0.8, gain: 0.14, attack: 0.4 });
    k.choir({ at: 0.35, dur: d, notes: [98, 146.8, 587.3], vowel: 'ah', gain: 0.55, attack: 0.5 });
  } },

  // ---- schools of magic ----
  Abjuration: { level: 0.93, air: 0.45, make(k, big) { // a ward locking shut around you
    const d = 0.9 + big * 0.4;
    k.boom({ at: 0.12, dur: 0.4, f: [130, 65], gain: 0.7 });
    k.strike({ at: 0.12, f: 293.7, modes: BELL, gain: 0.22 });
    [[73.4, 0], [146.8, -0.6], [147.7, 0.6], [220.6, 0.2]].forEach(([f, p]) => k.tone({ dur: d, type: 'sawtooth', f: [f * 0.9, f, f], gain: 0.2, attack: 0.12, hold: d * 0.3, low: 1100, pan: p }));
    k.noise({ color: 'pink', dur: 0.2, f: [700, 3200], q: 1.5, gain: 0.5, attack: 0.13 });
  } },
  Conjuration: { level: 0.56, air: 0.4, make(k, big) { // the air tears, something is suddenly there
    const d = 0.4 + big * 0.2;
    k.noise({ color: 'pink', dur: d + 0.05, f: [180, 700, 4200], q: 1.4, gain: 1.5, attack: d, pan: -0.3 });
    k.tone({ dur: d, type: 'sawtooth', f: [55, 220], gain: 0.35, attack: d * 0.9, low: 1400 });
    k.boom({ at: d, dur: 0.45, f: [260, 52], gain: 1 });
    k.noise({ at: d, dur: 0.05, type: 'highpass', f: [1800], gain: 0.7, attack: 0.001 });
    k.strike({ at: d, f: 110, modes: BELL, gain: 0.3 });
    k.noise({ color: 'brown', at: d, dur: 0.7, type: 'lowpass', f: [900, 120], gain: 1, attack: 0.004 });
  } },
  Divination: { level: 1.7, air: 0.9, make(k) { // a singing bowl, answered from far off
    k.strike({ f: 440, modes: BELL, gain: 0.3, pan: -0.3 });
    k.strike({ at: 0.22, f: 659.3, modes: BELL, gain: 0.2, pan: 0.4 });
    k.choir({ at: 0.05, dur: 1.4, notes: [220, 329.6], vowel: 'oo', gain: 0.3, attack: 0.4 });
    for (const [f, p] of [[1318.5, -0.7], [1323, 0.7]]) k.tone({ dur: 1.5, f: [f], gain: 0.05, attack: 0.3, pan: p });
  } },
  Enchantment: { level: 1.16, air: 0.65, make(k, big) { // a music box slowing down, close to the ear
    [293.7, 349.2, 370].forEach((f, i) => k.tone({ at: i * 0.1, dur: 1.2, type: 'triangle', f: [f * 1.06, f, f * 0.94], gain: 0.14, attack: 0.25, wobble: [4.5, f * 0.02], pan: i * 0.7 - 0.7 }));
    k.many(6, (i) => k.noise({ at: 0.1 + i * 0.13, dur: 0.26, f: [rnd(1900, 3200), rnd(1500, 2500)], q: 7, gain: 0.35, attack: 0.1, pan: i % 2 ? 0.9 : -0.9 })); // a voice at each ear
    k.choir({ at: 0.1, dur: 1.1 + big * 0.3, notes: [293.7, 370, 440], vowel: 'oo', gain: 0.45, attack: 0.25 });
    k.noise({ dur: 0.7, type: 'highpass', f: [7000, 5000], gain: 0.05, attack: 0.3 });
  } },
  Evocation: { level: 0.31, air: 0.5, drive: 1.6, make(k, big) { // power drawn up and let go
    k.choir({ dur: 0.9, notes: [98, 146.8, 196], vowel: 'ah', gain: 0.5, attack: 0.36 });
    const d = 0.38 + big * 0.2;
    for (const [f, p] of [[65.4, -0.5], [66.1, 0.5], [98.5, 0]]) k.tone({ dur: d + 0.04, type: 'sawtooth', f: [f, f * 3.2], gain: 0.34, attack: d, low: 2400, pan: p });
    k.noise({ color: 'pink', dur: d + 0.04, f: [300, 2600], q: 1, gain: 0.9, attack: d });
    k.boom({ at: d, dur: 0.45, f: [240, 45], gain: 1.1 });
    k.noise({ color: 'pink', at: d, dur: 0.35, type: 'lowpass', f: [4500, 500], gain: 0.9, attack: 0.002 });
  } },
  Illusion: { level: 1.7, air: 0.9, make(k, big) { // glass played backwards, sliding between the ears
    const d = 0.85 + big * 0.3;
    [1046.5, 1061, 1396.9, 1415, 1975.5].forEach((f, i) => k.tone({ dur: d, f: [f, f * 1.04], gain: 0.1, attack: d * 0.8, wobble: [rnd(5, 8), 14], pan: i % 2 ? 0.8 : -0.8 }));
    k.texture('ice', { dur: d, gain: 0.35, attack: d * 0.8, rate: 0.7, reverse: true });
    k.choir({ at: d * 0.4, dur: 0.9, notes: [349.2, 466.2, 523.3], vowel: 'ee', gain: 0.22, attack: 0.3 });
  } },
  Necromancy: { level: 2.86, air: 0.8, make(k, big) { // a tomb opened: stone, a cold breath, low chant
    const d = 1.2 + big * 0.4;
    k.choir({ dur: d, notes: [73.4, 110, 116.5], vowel: 'oo', gain: 1, attack: 0.3, fall: 0.94 });
    k.noise({ color: 'brown', dur: 0.7, f: [220, 340, 180], q: 3, gain: 2, attack: 0.2, flutter: [19, 0.8] });
    k.noise({ color: 'pink', at: 0.15, dur: d, f: [520, 1100, 430], q: 9, gain: 1.4, attack: 0.4, pan: 0.4 });
    k.boom({ at: 0.05, dur: 0.6, f: [80, 36], gain: 0.4 });
  } },
  Transmutation: { level: 2.23, air: 0.4, make(k, big) { // metal bent like clay
    const d = 0.8 + big * 0.2;
    [[1, -0.5], [1.51, 0.5], [2.27, 0]].forEach(([m, p]) => k.tone({ dur: d, type: 'triangle', f: [196 * m, 420 * m, 150 * m, 294 * m], gain: 0.3 / m, attack: 0.03, wobble: [38, 40 * m], pan: p }));
    k.many(6, (i) => k.strike({ at: 0.05 + i * 0.09, f: 620 * 1.19 ** i, modes: BLADE, gain: 0.05, pan: i % 2 ? 0.6 : -0.6 }));
    k.boom({ at: d * 0.75, dur: 0.35, f: [150, 60], gain: 0.7 });
    k.groan({ dur: d, f: 98, gain: 0.35 });
    k.boom({ dur: 0.6, f: [98, 36], gain: 0.4 });
  } },

  // ---- others ----
  magic: { level: 1.01, air: 0.75, breath: 1300,
    beam(k, d) { k.noise({ color: 'pink', dur: d, f: [700, 2600, 1100], q: 4, gain: 1, attack: 0.05, hold: d * 0.5, flutter: [17, 0.6] }); for (const [f, p] of [[146.8, -0.6], [220.9, 0.6]]) k.tone({ dur: d, type: 'triangle', f: [f * 1.5, f, f], gain: 0.3, attack: 0.02, hold: d * 0.5, wobble: [9, f * 0.03], pan: p }); }, make(k, big) { // magic of no known school
    k.weight(big, [73.4, 110], 0.6);
    k.brass({ at: 0.2, dur: 1 + big * 0.6, notes: [73.4, 146.8], gain: 0.3, attack: 0.06 });
    const d = 0.9 + big * 0.5;
    k.noise({ color: 'pink', dur: 0.35, f: [400, 3400], q: 1.3, gain: 0.8, attack: 0.25 });
    k.boom({ at: 0.24, dur: 0.4, f: [160, 55], gain: 0.45 });
    [587.3, 880, 1174.7, 1760].forEach((f, i) => k.strike({ at: 0.2 + i * 0.045, f, modes: HARP, gain: 0.15, pan: i * 0.4 - 0.6 }));
    k.choir({ at: 0.18, dur: d, notes: [146.8, 220, 293.7], vowel: 'ah', gain: 0.5, attack: 0.15 });
  } },
  shot: { level: 3, air: 0.12, make(k) { // the string, the limb of the bow, the arrow leaving
    k.strike({ f: 190, modes: WOOD, gain: 0.7 });
    k.tone({ dur: 0.2, type: 'sawtooth', f: [150, 128], gain: 0.4, attack: 0.001, low: 1500, wobble: [44, 18] });
    k.noise({ color: 'pink', dur: 0.32, f: [3800, 1300], q: 3, gain: 1.4, attack: 0.03, pan: 0.2 });
  } }
};

// ---------------------------------------------------------------------------
// Raw material: a few seconds of each, made once per page from single small events
// ---------------------------------------------------------------------------

// Adds a ringing grain to d: f in hertz, decay in seconds, bend = how much the note rises on the way.
function grain(d, rate, at, f, decay, gain, bend = 0, noisy = 0) {
  const from = Math.floor(at * rate);
  const n = Math.min(d.length - from, Math.floor(decay * 6 * rate));
  const fall = Math.exp(-1 / (decay * rate));
  let a = gain;
  let ph = Math.random() * 6.28;
  for (let i = 0; i < n; i++) {
    ph += (6.2832 * f * (1 + (bend * i) / n)) / rate;
    d[from + i] += a * Math.sin(ph) * (noisy ? 1 - noisy + noisy * rnd(-1, 1) : 1) * Math.min(1, i / 8);
    a *= fall;
  }
}

const TEXTURES = {
  white: [3, (d) => { for (let i = 0; i < d.length; i++) d[i] = rnd(-1, 1); }],
  pink: [4, (d) => { // equal weight in every octave, like wind and fire
    let a = 0; let b = 0; let c = 0;
    for (let i = 0; i < d.length; i++) {
      const w = rnd(-1, 1);
      a = 0.99765 * a + w * 0.099046; b = 0.963 * b + w * 0.2965164; c = 0.57 * c + w * 1.0526913;
      d[i] = (a + b + c + w * 0.1848) * 0.22;
    }
  }],
  brown: [4, (d) => { let a = 0; for (let i = 0; i < d.length; i++) { a = a * 0.985 + rnd(-1, 1) * 0.12; d[i] = a; } }],
  crackle: [3, (d, rate) => { // wood snapping in a fire: many small, a few loud
    for (let t = 0; t < 2.95; t += -Math.log(Math.random() || 0.5) / 42) {
      const g = Math.random() ** 5 * 0.95 + 0.05;
      grain(d, rate, t, rnd(700, 5200), rnd(0.0008, 0.004) * (1 + g * 2), g, 0, 0.8);
      if (g > 0.4) grain(d, rate, t, rnd(180, 420), 0.012, g * 0.7);
    }
  }],
  ice: [1.5, (d, rate) => { // everything breaks at once, then pieces tinkle down
    for (let i = 0; i < 230; i++) {
      const t = Math.random() ** 3.2 * 1.2;
      const f = rnd(1400, 7800);
      const g = rnd(0.05, 0.3) * (1 - t * 0.6);
      grain(d, rate, t, f, rnd(0.006, 0.07), g);
      grain(d, rate, t, f * 2.3, rnd(0.004, 0.03), g * 0.5);
    }
  }],
  arc: [2, (d, rate) => { // current jumping: uneven bursts, on and off
    let gate = 1; let next = 0;
    for (let i = 0; i < d.length;) {
      if (i > next) { gate = Math.random() < 0.72 ? rnd(0.5, 1) : 0.05; next = i + rnd(0.015, 0.09) * rate; }
      const gap = Math.floor(rnd(0.0025, 0.011) * rate);
      let a = gate * rnd(0.4, 1);
      for (let j = 0; j < gap && i + j < d.length; j++) { d[i + j] += a * rnd(-1, 1); a *= 0.985; }
      i += gap;
    }
  }],
  debris: [2, (d, rate) => { // stones landing and settling
    for (let i = 0; i < 90; i++) {
      const t = Math.random() ** 1.9 * 1.7;
      const heavy = Math.random();
      const g = rnd(0.1, 0.5) * (1 - t * 0.45);
      grain(d, rate, t, 160 + heavy * 900, rnd(0.006, 0.022), g, 0, 0.4);
      grain(d, rate, t, 900 + heavy * 2600, rnd(0.002, 0.008), g * 0.6, 0, 0.8);
    }
  }],
  sizzle: [3, (d, rate) => { // hot metal quenched: countless tiny spits, coming and going
    let swell = 1; let aim = 1;
    for (let t = 0; t < 2.95; t += 0.0011 + Math.random() * 0.0016) {
      if (Math.random() < 0.01) aim = rnd(0.35, 1.25);
      swell += (aim - swell) * 0.02;
      const g = Math.random() ** 3;
      grain(d, rate, t, rnd(2600, 9500), rnd(0.0004, 0.0016), g * 0.32 * swell, 0, 0.9);
      if (g > 0.94) grain(d, rate, t, rnd(420, 1100), rnd(0.004, 0.012), 0.35 * swell, -0.5, 0.75);
    }
  }],
  rattle: [2, (d, rate) => { // dry scales shaken, never quite even
    for (let t = 0; t < 1.95; t += rnd(0.017, 0.026)) {
      const g = 0.6 + 0.4 * Math.sin(t * 7);
      for (let i = 0; i < 7; i++) grain(d, rate, t + rnd(0, 0.007), rnd(2300, 7200), rnd(0.0008, 0.003), g * rnd(0.05, 0.28), 0, 0.85);
      grain(d, rate, t, rnd(600, 900), 0.003, g * 0.22, 0, 0.5);
    }
  }]
};

const made = new WeakMap(); // audio context -> { name: buffer }
function material(ctx, name) {
  if (!made.has(ctx)) made.set(ctx, {});
  const all = made.get(ctx);
  if (!all[name]) {
    const [plain, reverse] = name.split('/');
    const [seconds, fill] = TEXTURES[plain];
    const b = ctx.createBuffer(2, Math.round(ctx.sampleRate * seconds), ctx.sampleRate); // both sides differ, so it is wide
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      fill(d, ctx.sampleRate);
      if (reverse) d.reverse();
    }
    all[name] = b;
  }
  return all[name];
}

// A stone hall: a few clear reflections, then a tail that grows darker as it fades.
function hall(ctx) {
  const rate = ctx.sampleRate;
  const b = ctx.createBuffer(2, Math.round(rate * 3.6), rate);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    for (let i = 0; i < 9; i++) d[Math.floor((0.011 + i * 0.013 + rnd(0, 0.009)) * rate)] += (i % 2 ? -1 : 1) * 0.55 * 0.8 ** i;
    let low = 0;
    for (let i = Math.floor(0.03 * rate); i < d.length; i++) {
      const t = i / rate;
      low += (rnd(-1, 1) - low) * (0.72 * Math.exp(-t * 1.5) + 0.05);
      d[i] += low * Math.min(1, (t - 0.03) / 0.05) * Math.exp(-t * 1.9) * (1 - t / 3.6) * 0.62;
    }
  }
  return b;
}

// Bends loud peaks over instead of cutting them: weight and grit.
const curves = {};
function curve(drive) {
  return curves[drive] ||= Float32Array.from({ length: 1025 }, (_, i) => Math.tanh((i / 512 - 1) * drive * 2) / Math.tanh(drive * 2));
}

// ---------------------------------------------------------------------------
// The kit
// ---------------------------------------------------------------------------

const VOWELS = { ah: [[730, 1], [1150, 0.6], [2700, 0.28]], oo: [[340, 1], [820, 0.35], [2300, 0.06]], ee: [[300, 1], [2250, 0.4], [3000, 0.25]] };

function kit(ctx, out, t0) {
  const glide = (param, points, at, dur) => {
    param.setValueAtTime(points[0], at);
    points.slice(1).forEach((f, i) => param.exponentialRampToValueAtTime(f, at + (dur * (i + 1)) / (points.length - 1)));
  };
  // Rises over attack, stays for hold, then dies away; placed left or right.
  const shape = (gain, attack, at, dur, hold = 0, pan = 0) => {
    const g = ctx.createGain();
    const up = Math.min(attack || 0.001, dur * 0.92);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.linearRampToValueAtTime(gain, at + up);
    if (hold) g.gain.setValueAtTime(gain, at + Math.min(up + hold, dur * 0.95));
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    if (pan) { const p = ctx.createStereoPanner(); p.pan.value = clamp(pan, -1, 1); g.connect(p).connect(out); } else g.connect(out);
    return g;
  };
  const pass = (type, f, q, t, dur) => {
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.Q.value = q;
    try { filter.frequency.automationRate = 'k-rate'; } catch { /* only costs more */ } // many run at once: far lighter on a phone
    glide(filter.frequency, f, t, dur);
    return filter;
  };
  const wave = (type, t, dur) => { const o = ctx.createOscillator(); o.type = type; o.start(t); o.stop(t + dur); return o; };
  const player = (name, t, dur, rate, anywhere) => {
    const src = ctx.createBufferSource();
    src.buffer = material(ctx, name);
    src.loop = anywhere;
    src.playbackRate.value = rate;
    src.start(t, anywhere ? rnd(0, src.buffer.duration * 0.9) : 0);
    src.stop(t + dur);
    return src;
  };

  const k = {
    // Rushing air. flutter: [times a second, how deep].
    noise({ at = 0, dur, color = 'white', type = 'bandpass', f, q = 1, gain, attack, hold, flutter, pan }) {
      const t = t0 + at;
      let last = player(color, t, dur, rnd(0.94, 1.06), true).connect(pass(type, f, q, t, dur));
      if (flutter) {
        const g = ctx.createGain();
        const depth = ctx.createGain();
        const slow = wave('sine', t, dur);
        slow.frequency.value = flutter[0] * rnd(0.85, 1.15);
        depth.gain.value = flutter[1] / 2;
        g.gain.value = 1 - flutter[1] / 2;
        slow.connect(depth).connect(g.gain);
        last = last.connect(g);
      }
      last.connect(shape(gain, attack, t, dur, hold, pan));
    },
    // A stretch of one of the raw materials.
    texture(name, { at = 0, dur, gain, attack = 0.002, hold, rate = 1, type, f, q = 0.7, pan, reverse }) {
      const t = t0 + at;
      let src = player(reverse ? `${name}/reverse` : name, t, dur, rate * rnd(0.92, 1.08), !['ice', 'debris'].includes(name));
      if (type) src = src.connect(pass(type, f, q, t, dur));
      src.connect(shape(gain, attack, t, dur, hold, pan));
    },
    tone({ at = 0, dur, type = 'sine', f, gain, attack, hold, low, wobble, pan }) {
      const t = t0 + at;
      const osc = wave(type, t, dur);
      glide(osc.frequency, f, t, dur);
      if (wobble) {
        const depth = ctx.createGain();
        const slow = wave('sine', t, dur);
        slow.frequency.value = wobble[0];
        depth.gain.value = wobble[1];
        slow.connect(depth).connect(osc.frequency);
      }
      (low ? osc.connect(pass('lowpass', [low], 0.7, t, dur)) : osc).connect(shape(gain, attack, t, dur, hold, pan));
    },
    // The weight of a blow: a note that drops fast, with a little of its octave so small speakers have it too.
    boom({ at = 0, dur, f, gain, pan }) {
      const t = t0 + at;
      for (const [m, g] of [[1, 1], [2, 0.35], [3.02, 0.12]]) {
        const osc = wave('sine', t, dur);
        osc.frequency.setValueAtTime(f[0] * m * 1.6, t);
        osc.frequency.exponentialRampToValueAtTime(f[0] * m * 0.8, t + 0.03);
        osc.frequency.exponentialRampToValueAtTime(f[1] * m, t + dur * 0.7);
        osc.connect(shape(gain * g, 0.002, t, dur / Math.sqrt(m), dur * 0.08, pan));
      }
    },
    // Something hit that rings with its own set of notes.
    strike({ at = 0, f, modes, gain, pan }) {
      for (const [m, g, s] of modes) {
        const osc = wave('sine', t0 + at, s);
        osc.frequency.value = f * m * rnd(0.997, 1.003);
        osc.connect(shape(gain * g, 0.0015, t0 + at, s, 0, pan));
      }
    },
    // Voices: three slightly different singers a note, through the shape of a mouth.
    choir({ at = 0, dur, notes, vowel, gain, attack, fall = 1 }) {
      const t = t0 + at;
      const mouth = ctx.createGain();
      const end = shape(gain, attack, t, dur, dur * 0.3);
      for (const [f, g] of VOWELS[vowel]) {
        const level = ctx.createGain();
        level.gain.value = g;
        mouth.connect(pass('bandpass', [f], 6, t, dur)).connect(level).connect(end);
      }
      for (const n of notes) {
        for (const side of [-1, 0, 1]) {
          const osc = wave('sawtooth', t, dur);
          glide(osc.frequency, [n * (1 + side * 0.006), n * fall * (1 + side * 0.006)], t, dur);
          const depth = ctx.createGain();
          const slow = wave('sine', t, dur);
          slow.frequency.value = rnd(4.4, 6);
          depth.gain.value = n * 0.006;
          slow.connect(depth).connect(osc.frequency);
          const p = ctx.createStereoPanner();
          p.pan.value = side * 0.7;
          const g = ctx.createGain();
          g.gain.value = 0.55 / notes.length;
          osc.connect(g).connect(p).connect(mouth);
        }
      }
    },
    // Low brass: opens up as it swells, closes as it dies.
    brass({ at = 0, dur, notes, gain, attack = 0.04 }) {
      const t = t0 + at;
      const low = pass('lowpass', [260, 2300, 900, 240], 1.1, t, dur);
      low.connect(shape(gain, attack, t, dur, dur * 0.25));
      for (const n of notes) for (const side of [-1, 1]) {
        const osc = wave('sawtooth', t, dur);
        glide(osc.frequency, [n * 0.985, n * (1 + side * 0.004), n * (1 + side * 0.004)], t, dur);
        const g = ctx.createGain();
        g.gain.value = 0.7 / notes.length;
        osc.connect(g).connect(low);
      }
    },
    // The throat of something huge: a low rasp that flutters.
    growl({ at = 0, dur, f, gain, attack = 0.1 }) {
      const t = t0 + at;
      const g = ctx.createGain();
      g.gain.value = 0.55;
      const depth = ctx.createGain();
      depth.gain.value = 0.45;
      const flap = wave('triangle', t, dur);
      glide(flap.frequency, [31, 24, 17], t, dur);
      flap.connect(depth).connect(g.gain);
      for (const m of [1, 1.013, 2.02]) { const osc = wave('sawtooth', t, dur); glide(osc.frequency, f.map((v) => v * m), t, dur); osc.connect(g); }
      player('pink', t, dur, 0.7, true).connect(pass('bandpass', [320], 1, t, dur)).connect(g);
      const mouth = shape(gain, attack, t, dur, dur * 0.25);
      for (const [c, q] of [[[240, 420, 210], 3], [[760, 1050, 600], 4]]) g.connect(pass('bandpass', c, q, t, dur)).connect(mouth);
    },
    // Metal or old timber under strain, slipping in jerks.
    groan({ at = 0, dur, f, gain }) {
      const t = t0 + at;
      const out2 = shape(gain, dur * 0.2, t, dur, dur * 0.3);
      const src = ctx.createGain();
      for (const m of [1, 1.006]) { const osc = wave('sawtooth', t, dur); const bend = [1, 1.12, 0.9, 1.05, 0.72].map((v) => f * m * v * rnd(0.96, 1.04)); glide(osc.frequency, bend, t, dur); osc.connect(src); }
      for (const [m, g] of [[2.76, 0.9], [5.4, 0.8], [8.93, 0.5]]) { const v = ctx.createGain(); v.gain.value = g; src.connect(pass('bandpass', [f * m, f * m * 1.05, f * m * 0.92], 16, t, dur)).connect(v).connect(out2); }
    },
    // What a great spell has that a small one does not: the floor drops away under it. Horns only where asked for.
    weight(big, notes, horns = 0) {
      if (big < 0.08) return;
      k.boom({ dur: 1.1 + big * 0.9, f: [notes[0] * 2, notes[0] * 0.75], gain: 0.12 + big * 0.12 });
      k.noise({ color: 'brown', at: 0.1, dur: 1.4 + big * 1.4, type: 'lowpass', f: [notes[0] * 9, notes[0] * 3.6, 65], gain: 0.25 + big * 0.2, attack: 0.1 });
      if (horns) k.brass({ at: 0.02, dur: 1.2 + big * 1.2, notes: [notes[0], notes[1], notes[0] * 2, notes[0] * 3], gain: (0.25 + big * 0.45) * horns });
    },
    // The moment it lands: a snap, a slap and a drop, so close together they are one blow.
    slam({ at = 0, snap = 3000, slap = 700, drop = 150, gain = 1 }) {
      k.noise({ at, dur: 0.018, type: 'highpass', f: [snap], gain: gain * 1.1, attack: 0.0004 });
      k.noise({ color: 'pink', at: at + 0.002, dur: 0.09, f: [slap, slap * 0.45], q: 0.7, gain: gain * 1.5, attack: 0.001 });
      k.boom({ at: at + 0.004, dur: 0.32, f: [drop, 38], gain: gain * 0.7 });
    },
    many(n, fn) { const count = Math.round(n); for (let i = 0; i < count; i++) fn(i, count); }
  };
  return k;
}

// What the shape adds: a cone is breathed out, a beam is each type's own (beam in the recipes), a wall climbs.
// breath: the pitch of its rush; stuff: a raw material carried along.
const FORMS = {
  cone(k, { breath, stuff }, big) {
    const d = 1.4 + big * 0.5;
    if (breath) for (const p of [-0.7, 0.7]) k.noise({ color: 'pink', dur: d, f: [breath * 0.6, breath * rnd(1.2, 1.5), breath * 0.5], q: 0.9, gain: 0.75, attack: 0.16, hold: 0.45, flutter: [rnd(8, 14), 0.4], pan: p });
    if (stuff) k.texture(stuff, { dur: d, gain: 0.7, attack: 0.1, hold: 0.5 });
  },
  line(k, { beam }, big) { beam?.(k, 1.25 + big * 0.4); },
  wall(k, { breath = 600 }) { k.noise({ color: 'pink', dur: 1.5, f: [breath * 0.4, breath * 1.6, breath * 0.6], q: 0.8, gain: 0.9, attack: 0.6, hold: 0.3 }); k.boom({ dur: 1, f: [70, 30], gain: 0.35 }); }
};

// Plays a recipe into any audio context. Returns nothing; everything cleans itself up at the end.
function perform(ctx, dest, name, { big = 0, pan = 0, gain = 1, form = '', walled = false, at = ctx.currentTime } = {}) {
  const recipe = RECIPES[name];
  if (!recipe) return;
  let bus = ctx.createGain();
  const into = bus;
  if (recipe.drive) {
    bus.gain.value = 0.5;
    const bend = ctx.createWaveShaper();
    bend.curve = curve(recipe.drive);
    bend.oversample = '2x';
    bus = bus.connect(bend);
  }
  const level = ctx.createGain();
  level.gain.value = recipe.level * gain * (0.85 + big * 0.35);
  const side = ctx.createStereoPanner();
  side.pan.value = clamp(pan, -1, 1);
  bus.connect(level).connect(side).connect(dest.dry);
  const send = ctx.createGain();
  send.gain.value = recipe.air * (0.8 + big * 0.5);
  level.connect(send).connect(dest.echo);
  const k = kit(ctx, into, at);
  recipe.make(k, big);
  if (FORMS[form]) FORMS[form](k, recipe, big);
  if (walled) { // it slams into stone, and the stone answers
    k.boom({ at: 0.22, dur: 0.6, f: [84, 31], gain: 0.25 });
    k.noise({ color: 'brown', at: 0.22, dur: 0.8, type: 'lowpass', f: [520, 90], gain: 0.5, attack: 0.01 });
    k.texture('debris', { at: 0.27, dur: 1.3, gain: 0.4 });
  }
}

// Where recipes play into: straight through, plus the hall, held together by a compressor.
function mixer(ctx, volume = 1) {
  const master = ctx.createGain();
  master.gain.value = volume;
  const limit = ctx.createDynamicsCompressor();
  limit.threshold.value = -14;
  limit.knee.value = 8;
  limit.ratio.value = 6;
  limit.attack.value = 0.004; // lets the first crack through
  limit.release.value = 0.18;
  const echo = ctx.createConvolver();
  echo.buffer = hall(ctx);
  const dry = ctx.createGain();
  dry.connect(limit);
  echo.connect(limit);
  // What still sticks out is bent over softly rather than clipped.
  const soft = ctx.createWaveShaper();
  soft.curve = Float32Array.from({ length: 2049 }, (_, i) => { const x = i / 1024 - 1; const a = Math.abs(x); return Math.sign(x) * (a < 0.6 ? a : 0.6 + 0.35 * Math.tanh((a - 0.6) / 0.35)); });
  limit.connect(soft).connect(master).connect(ctx.destination);
  return { dry, echo, master };
}

const KEY = 'oracle.effectVolume';

class EffectSounds {
  constructor() {
    this.allowed = () => false; // whether sound is on in this browser (the speaker button in the top bar)
    this.recent = [];
    let saved = null;
    try { saved = localStorage.getItem(KEY); } catch { /* storage blocked */ }
    this.volume = saved === null ? 0.7 : clamp(Number(saved) || 0, 0, 1);
    // Browsers keep sound off until the page has been touched.
    const wake = () => { if (this.allowed() && this.volume) this.ready(); };
    for (const type of ['pointerup', 'keydown']) window.addEventListener(type, wake, { passive: true });
  }

  ready() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!this.ctx) {
      this.ctx = new Ctx();
      this.out = mixer(this.ctx, this.volume);
      // The raw material is made between other work, so the first spell does not stutter.
      Object.keys(TEXTURES).forEach((name, i) => setTimeout(() => material(this.ctx, name), 80 + i * 60));
    }
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  setVolume(v) {
    this.volume = clamp(v, 0, 1);
    if (this.out) this.out.master.gain.value = this.volume;
    try { localStorage.setItem(KEY, String(this.volume)); } catch { /* storage blocked */ }
  }

  play(name, options) {
    if (!this.allowed() || !this.volume) return;
    const ctx = this.ready();
    if (!ctx) return;
    if (ctx.state !== 'running') {
      // Still waking up: play it if that is quick, but never save up old sounds.
      const asked = performance.now();
      ctx.resume().then(() => { if (performance.now() - asked < 400) this.play(name, options); }).catch(() => {});
      return;
    }
    // Many effects in the same moment would only turn into noise.
    const now = ctx.currentTime;
    this.recent = this.recent.filter((t) => now - t < 0.5);
    if (this.recent.length >= 6) return;
    this.recent.push(now);
    perform(ctx, this.out, name, options);
  }

  // One moment of an effect: 'start' as it leaves the caster, 'hit' where it happens.
  cue(phase, e, { flying, big, pan, form, walled }) {
    const cast = e.school || (e.look === 'magic' ? 'magic' : '');
    if (phase === 'start') {
      if (e.look === 'magic' && !flying) return; // heard once, where it happens
      if (cast) this.play(cast, { pan, gain: e.look === 'magic' ? 0.5 : 0.6 });
      else if (e.shape === 'bolt') this.play('shot', { pan });
    } else this.play(e.look === 'magic' ? cast : e.look, { pan, big, form, walled });
  }
}

// One player for the whole page, so a rebuilt battle board never opens a second one.
export const effectSounds = new EffectSounds();
