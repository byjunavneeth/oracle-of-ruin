// Campaign background image and the colour theme derived from it.
//
// The DM's browser reads the image's colours once and saves a theme with the background, so every
// player gets exactly the same palette. Gold accents never change; the purple/magenta family
// (surfaces, buttons, highlights, text tints) follows the image.

const DEFAULT_URL = '/assets/clouds.webp';
const DEFAULT_BG = `url('${DEFAULT_URL}')`;
const MAX_SIDE = 2560;

// ---------------------------------------------------------------------------
// Colour helpers
// ---------------------------------------------------------------------------

function hslToHex(h, s, l) {
  h = ((h % 360) + 360) % 360;
  s = Math.max(0, Math.min(100, s)) / 100;
  l = Math.max(0, Math.min(100, l)) / 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return `#${[f(0), f(8), f(4)].map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('')}`;
}

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

const hexToRgb = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
};

const hueDist = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

// ---------------------------------------------------------------------------
// Palette from an image
// ---------------------------------------------------------------------------

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('That image could not be read.'));
    img.src = src;
  });
}

// Picks two hues: the vivid "accent" (highlights, buttons) and the "base" that tints dark surfaces.
export async function extractTheme(src) {
  const img = await loadImage(src);
  const size = 96;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, size, size);
  const { data } = g.getImageData(0, 0, size, size);

  const BINS = 72;
  const vivid = new Float64Array(BINS);
  const base = new Float64Array(BINS);
  let colourful = 0;
  for (let i = 0; i < data.length; i += 4) {
    const [h, s, l] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
    if (s < 0.18 || l < 0.06 || l > 0.94) continue;
    const bin = Math.floor(h / (360 / BINS)) % BINS;
    const mid = 1 - Math.abs(l - 0.5) * 2;
    vivid[bin] += s * s * mid;
    base[bin] += s * (l < 0.5 ? 1 : 0.35);
    colourful++;
  }

  const smooth = (arr) => arr.map((_, i) => arr[(i + BINS - 1) % BINS] * 0.5 + arr[i] + arr[(i + 1) % BINS] * 0.5);
  const peak = (arr) => {
    let best = 0;
    for (let i = 1; i < BINS; i++) if (arr[i] > arr[best]) best = i;
    return (best + 0.5) * (360 / BINS);
  };

  // Mostly grey or black-and-white image: keep a near-neutral theme.
  if (colourful < data.length / 4 * 0.04) return buildTheme(275, 275, 0.18);

  const v = smooth(vivid);
  const b = smooth(base);
  const accent = peak(v);
  let tint = peak(b);
  // Too close to the accent: lean the surfaces a little off it so the theme has some depth.
  if (hueDist(accent, tint) < 18) tint = accent - 40;
  return buildTheme(accent, tint, 1);
}

// Same recipe as the built-in purple/magenta palette, re-centred on new hues.
// opts: dark (surfaces darker, below 1), baseSat (surfaces greyer, below 1), accentL (accent lightness).
export const CLASSIC_TRIM = '#e3bd62';
// opts.trim: the colour of borders, lines and small headings (gold in the original look);
// left out, it is a pale tint of the highlight colour.
export function buildTheme(h1, h2, sat = 1, { dark = 1, baseSat = 1, accentL = 59, trim = null } = {}) {
  const S = (x) => x * sat;
  const B = (x) => x * sat * baseSat; // saturation of the dark surfaces
  const D = (x) => Math.max(1, x * dark); // lightness of the dark surfaces
  return {
    accent: hslToHex(h1, S(70), accentL),
    accentHot: hslToHex(h1, S(100), 68),
    accentDeep: hslToHex(h1, S(68), 33),
    accentLight: hslToHex(h1, S(82), 66),
    accentMid: hslToHex(h1, S(62), 44),
    accentPale: hslToHex(h1, S(100), 88),
    accentPale2: hslToHex(h1, S(100), 91),
    violet: hslToHex(h2, S(52), 51),
    violetDeep: hslToHex(h2, S(58), 25),
    violetSoft: hslToHex(h2, S(42), 61),
    bg0: hslToHex(h2, B(56), D(4)),
    bg1: hslToHex(h2, B(56), D(8)),
    bg2: hslToHex(h2, B(50), D(12)),
    bg3: hslToHex(h2, B(49), D(17)),
    panelSolid: hslToHex(h2, B(55), D(10)),
    surface0: hslToHex(h2, B(56), D(5)),
    surface1: hslToHex(h2, B(56), D(9)),
    surface2: hslToHex(h2, B(50), D(12)),
    surface3: hslToHex(h2, B(49), D(17)),
    btnTop: hslToHex(h2, B(48), D(23)),
    btnBottom: hslToHex(h2, B(53), D(13)),
    crestTop: hslToHex(h2, B(49), D(27)),
    crestBottom: hslToHex(h2, B(55), D(9)),
    barTop: hslToHex(h2, B(54), D(15)),
    barBottom: hslToHex(h2, B(56), D(8)),
    text: hslToHex(h2, S(55) * Math.max(0.35, baseSat), 92),
    muted: hslToHex(h2, S(25), 66),
    faint: hslToHex(h2, S(19), 60),
    sheetBg: hslToHex(h2, B(42), D(11)),
    sheetPanel: hslToHex(h2, B(41), D(14)),
    sheetBorder: hslToHex(h2, B(36), D(27)),
    ...trimSet(trim || hslToHex(h1, S(48), 70))
  };
}

// The three trim colours from one: the colour itself, a brighter one and a deeper one.
function trimSet(hex) {
  const [h, s, l] = hexHsl(hex);
  return {
    gold: hex,
    goldBright: hslToHex(h, s * 100, Math.min(92, l * 100 + 17)),
    goldDeep: hslToHex(h, s * 100 * 0.95, Math.max(18, l * 100 - 22))
  };
}
function hexHsl(hex) {
  const n = parseInt(hex.slice(1), 16);
  return rgbToHsl((n >> 16) & 255, (n >> 8) & 255, n & 255);
}

// Ready-made colour themes the DM can pick instead of the colours taken from the tabletop picture.
export const THEME_PRESETS = [
  { key: 'arcane', name: 'Arcane', note: 'Violet and magenta with gold (the original colours)', make: () => buildTheme(321, 270, 1, { trim: CLASSIC_TRIM }) },
  { key: 'blood', name: 'Blood', note: 'Dark red on black', make: () => buildTheme(356, 358, 1, { dark: 0.7, baseSat: 0.55, accentL: 47, trim: '#b8474b' }) },
  { key: 'ember', name: 'Ember', note: 'Fire orange and brass on charcoal', make: () => buildTheme(22, 14, 1, { dark: 0.85, baseSat: 0.45, accentL: 55, trim: '#d9a05b' }) },
  { key: 'frost', name: 'Frost', note: 'Ice blue and silver on deep navy', make: () => buildTheme(196, 218, 1, { accentL: 62, trim: '#b4cde0' }) },
  { key: 'verdant', name: 'Verdant', note: 'Moss green and bronze on forest dark', make: () => buildTheme(132, 158, 0.9, { dark: 0.9, trim: '#c4b36e' }) },
  { key: 'abyss', name: 'Abyss', note: 'Sea teal on black water', make: () => buildTheme(174, 205, 1, { dark: 0.8, baseSat: 0.8, trim: '#86cbbf' }) },
  { key: 'royal', name: 'Royal', note: 'Gold on royal purple', make: () => buildTheme(43, 262, 1, { accentL: 56, trim: '#e8c66a' }) },
  { key: 'ash', name: 'Ash', note: 'Bone and grey stone', make: () => buildTheme(38, 30, 0.22, { accentL: 66, trim: '#c9c0ae' }) },
];

// Parts of the look the DM can recolour one by one in a custom theme. Each picks one colour;
// the other shades in the group follow it, keeping their lightness steps.
export const THEME_GROUPS = [
  { key: 'accent', label: 'Highlights', keys: ['accent', 'accentHot', 'accentDeep', 'accentLight', 'accentMid', 'accentPale', 'accentPale2'] },
  { key: 'gold', label: 'Borders and trim', keys: ['gold', 'goldBright', 'goldDeep'] },
  { key: 'violet', label: 'Glow', keys: ['violet', 'violetDeep', 'violetSoft'] },
  { key: 'bg2', label: 'Page background', keys: ['bg0', 'bg1', 'bg2', 'bg3'] },
  { key: 'surface2', label: 'Panels', keys: ['surface0', 'surface1', 'surface2', 'surface3', 'panelSolid'] },
  { key: 'btnTop', label: 'Buttons', keys: ['btnTop', 'btnBottom', 'crestTop', 'crestBottom'] },
  { key: 'barTop', label: 'Top bar', keys: ['barTop', 'barBottom'] },
  { key: 'text', label: 'Text', keys: ['text'] },
  { key: 'muted', label: 'Quiet text', keys: ['muted', 'faint'] },
  { key: 'sheetPanel', label: 'Character sheet', keys: ['sheetBg', 'sheetPanel', 'sheetBorder'] },
];

// A full theme (older saved ones have no trim colours: those get them from their highlight).
export function completeTheme(t) {
  if (!t) return t;
  if (t.gold && t.goldBright && t.goldDeep) return t;
  const [h] = hexHsl(t.accent);
  return { ...t, ...trimSet(hslToHex(h * 1, 48, 70)) };
}

// Recolour one group: every shade in it takes the picked colour's hue and saturation, and moves
// its lightness by the same amount the group's main colour moves.
export function retint(theme, groupKey, hex) {
  const g = THEME_GROUPS.find((x) => x.key === groupKey);
  const t = completeTheme(theme);
  if (!g || !/^#[0-9a-f]{6}$/i.test(hex || '')) return t;
  const [h, s, l] = hexHsl(hex);
  const [, s0, l0] = hexHsl(t[g.key]);
  const out = { ...t };
  for (const k of g.keys) {
    if (k === g.key) { out[k] = hex.toLowerCase(); continue; }
    const [, sk, lk] = hexHsl(t[k]);
    const sat = s0 > 0.02 ? Math.min(1, s * (sk / s0)) : s;
    out[k] = hslToHex(h, sat * 100, Math.max(1, Math.min(97, (l + (lk - l0)) * 100)));
  }
  return out;
}

// What a campaign looks like: its tabletop picture (or video), with the colours the DM chose:
// taken from the picture (automatic), a ready-made theme, or two picked colours.
export function campaignStyle(campaign) {
  const bg = campaign?.background || null;
  const look = campaign?.look || null;
  const theme = completeTheme(look && look.mode !== 'auto' && look.theme ? look.theme : (bg?.theme || null));
  return { ...(bg || { url: null }), theme };
}

// ---------------------------------------------------------------------------
// Applying a theme
// ---------------------------------------------------------------------------

// Small grey text, lightened until it stands out from the panels (4.5 to 1). Themes saved
// before this rule, and colours the DM picks, go through it too.
function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function readable(hex, back) {
  const [h, s, l] = hexHsl(hex);
  const under = luminance(back) + 0.05;
  let out = hex;
  for (let light = l * 100; light < 96 && (luminance(out) + 0.05) / under < 4.5; light += 2) out = hslToHex(h, s * 100, light + 2);
  return out;
}

// The flat colour of the main buttons, darkened until white text on it is easy to read.
function underWhite(hex) {
  const [h, s, l] = hexHsl(hex);
  let out = hex;
  for (let light = l * 100; light > 10 && 1.05 / (luminance(out) + 0.05) < 4.5; light -= 1) out = hslToHex(h, s * 100, light - 1);
  return out;
}

function themeVars(t) {
  return {
    '--magenta': t.accent,
    '--magenta-hot': t.accentHot,
    '--magenta-deep': t.accentDeep,
    '--violet': t.violet,
    '--violet-deep': t.violetDeep,
    '--bg-0': t.bg0,
    '--bg-1': t.bg1,
    '--bg-2': t.bg2,
    '--bg-3': t.bg3,
    '--panel-solid': t.panelSolid,
    '--text': t.text,
    '--muted': t.muted,
    '--faint': readable(t.faint, t.bg3),
    '--accent-rgb': hexToRgb(t.accent),
    '--accent-hot-rgb': hexToRgb(t.accentHot),
    '--violet-rgb': hexToRgb(t.violet),
    '--violet-deep-rgb': hexToRgb(t.violetDeep),
    '--violet-soft-rgb': hexToRgb(t.violetSoft),
    '--surface-0-rgb': hexToRgb(t.surface0),
    '--surface-1-rgb': hexToRgb(t.surface1),
    '--surface-2-rgb': hexToRgb(t.surface2),
    '--surface-3-rgb': hexToRgb(t.surface3),
    '--accent-light': t.accentLight,
    '--accent-mid': underWhite(t.accentMid),
    '--accent-pale': t.accentPale,
    '--accent-pale-2': t.accentPale2,
    '--btn-top': t.btnTop,
    '--btn-bottom': t.btnBottom,
    '--crest-top': t.crestTop,
    '--crest-bottom': t.crestBottom,
    '--bar-top': t.barTop,
    '--bar-bottom': t.barBottom,
    ...trimVars(t)
  };
}

function trimVars(t) {
  const c = completeTheme(t);
  return {
    '--gold': c.gold,
    '--gold-bright': c.goldBright,
    '--gold-deep': c.goldDeep,
    '--gold-rgb': hexToRgb(c.gold),
    '--gold-soft': `rgba(${hexToRgb(c.gold)}, .35)`,
    '--line': `rgba(${hexToRgb(c.gold)}, .26)`,
    '--line-strong': `rgba(${hexToRgb(c.gold)}, .6)`
  };
}

// The character sheet (an embedded page) uses its own variable names.
function sheetVars(t) {
  return {
    '--magenta': t.accent,
    '--magenta-deep': t.accentDeep,
    '--violet': t.violet,
    '--red': t.accent,
    '--ink': t.text,
    '--parchment': t.sheetBg,
    '--panel': t.sheetPanel,
    '--border': t.sheetBorder,
    '--accent-rgb': hexToRgb(t.accent),
    '--violet-rgb': hexToRgb(t.violet),
    '--violet-soft-rgb': hexToRgb(t.violetSoft),
    '--surface-0-rgb': hexToRgb(t.surface0),
    '--surface-2-rgb': hexToRgb(t.surface2),
    '--surface-3-rgb': hexToRgb(t.crestTop),
    '--btn-top': t.btnTop,
    '--btn-bottom': t.btnBottom,
    '--accent-light': t.accentLight,
    '--accent-mid': underWhite(t.accentMid),
    '--crest-top': t.crestTop,
    '--crest-bottom': t.crestBottom,
    ...trimVars(t)
  };
}

let current = null; // the theme in effect, or null for the built-in palette

function setVars(el, vars, on) {
  for (const [k, v] of Object.entries(vars)) {
    if (on) el.style.setProperty(k, v);
    else el.style.removeProperty(k);
  }
}

export function applyTheme(theme) {
  const root = document.documentElement;
  if (current) setVars(root, themeVars(current), false);
  current = theme || null;
  if (current) setVars(root, themeVars(current), true);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = current ? current.bg0 : '#09040e';
  document.querySelectorAll('iframe').forEach(themeIframe);
}

function themeIframe(frame) {
  try {
    const doc = frame.contentDocument;
    if (!doc?.documentElement || !doc.location.pathname.startsWith('/cs/')) return;
    const all = sheetVars(current || buildTheme(321, 270, 1, { trim: CLASSIC_TRIM }));
    setVars(doc.documentElement, all, false);
    if (current) setVars(doc.documentElement, sheetVars(current), true);
  } catch { /* not same-origin or not loaded yet */ }
}

// Watches for embedded sheets and themes each one as it loads.
export function watchIframes() {
  document.addEventListener('load', (e) => {
    if (e.target.tagName === 'IFRAME') themeIframe(e.target);
  }, true);
}

// Swap the theme with a cross-fade instead of a sudden change. Uses the browser's View Transitions
// where available; elsewhere colours ease over briefly. Skipped for people who prefer less motion.
const FADE_MS = 900;
let fadeTimer = null;
let firstApply = true;
function fadeTo(change) {
  const root = document.documentElement;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.visibilityState !== 'visible' || firstApply;
  firstApply = false;
  if (still) { change(); return; }
  if (document.startViewTransition) {
    root.classList.add('theme-vt');
    try {
      const t = document.startViewTransition(change);
      t.finished.finally(() => root.classList.remove('theme-vt'));
      return;
    } catch { root.classList.remove('theme-vt'); }
  }
  root.classList.add('theme-fading');
  clearTimeout(fadeTimer);
  fadeTimer = setTimeout(() => root.classList.remove('theme-fading'), FADE_MS + 100);
  change();
}

// ---------------------------------------------------------------------------
// Fitting the tabletop picture
// ---------------------------------------------------------------------------
// The picture covers the stage (the space between the side panels), centred on it, rather than
// the whole window, so less of it is cut off. The picture element itself stays window-wide and
// centred on the stage (see .stage-bg), so opening, closing or resizing a panel never resizes the
// element: only the picture's size is worked out again, in the same frame, and it always covers
// the stage. Without the picture's size (not loaded yet) the stylesheet's plain "cover" applies.
let bgDims = null; // natural size of the picture on screen
let stageWatch = null;
function fitStageBg() {
  const bg = document.getElementById('stageBg');
  const wrap = bg?.parentElement;
  if (!bg || !wrap) return;
  if (!bgDims) { bg.style.backgroundSize = ''; return; }
  const w = wrap.clientWidth;
  const h = wrap.clientHeight;
  if (!w || !h) return; // the table is not showing yet; the watcher runs again when it is
  const k = Math.max(w / bgDims.w, h / bgDims.h);
  // One extra pixel each way so rounding never leaves a hairline at the stage's edge.
  const bw = Math.ceil(bgDims.w * k) + 2;
  const bh = Math.ceil(bgDims.h * k) + 2;
  bg.style.backgroundSize = `${bw}px ${bh}px`;
  if (stageVideo) {
    stageVideo.style.width = `${bw}px`;
    stageVideo.style.height = `${bh}px`;
  }
}
function watchStage() {
  if (stageWatch || typeof ResizeObserver === 'undefined') return;
  const wrap = document.getElementById('stageBg')?.parentElement;
  if (!wrap) return;
  stageWatch = new ResizeObserver(() => fitStageBg());
  stageWatch.observe(wrap);
}
const dimsOf = (img) => (img?.naturalWidth && img?.naturalHeight ? { w: img.naturalWidth, h: img.naturalHeight }
  : img?.videoWidth && img?.videoHeight ? { w: img.videoWidth, h: img.videoHeight } : null);

// ---------------------------------------------------------------------------
// Tabletop videos
// ---------------------------------------------------------------------------
// A video background plays silently on a loop behind the table. Whatever is on screen stays there
// until the new video has downloaded enough to play straight through; then it fades in. Where it
// cannot play (unsupported file, a phone in low-power mode, data saver, reduced motion), the still
// picture saved with it is shown instead, like any tabletop image.
let stageVideo = null; // the <video> on screen, or null

function videoAllowed() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  return !navigator.connection?.saveData;
}

function dropVideo(v) {
  if (!v) return;
  try { v.pause(); } catch { /* ignore */ }
  v.removeAttribute('src');
  try { v.load(); } catch { /* frees the download */ }
  v.remove();
}

// Starts loading (hidden) and playing; resolves the <video> once it can play through, or null.
function loadVideo(src, token) {
  return new Promise((resolve) => {
    const host = document.getElementById('stageBg') || document.body;
    const v = document.createElement('video');
    v.className = 'stage-video loading';
    v.muted = true;
    v.defaultMuted = true;
    v.loop = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.disablePictureInPicture = true;
    for (const a of ['muted', 'playsinline', 'loop', 'disablepictureinpicture']) v.setAttribute(a, '');
    v.setAttribute('aria-hidden', 'true');
    v.tabIndex = -1;
    let canPlay = false;
    let playing = false;
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      clearInterval(watch);
      if (!ok || token !== bgToken) { dropVideo(v); resolve(null); return; }
      resolve(v);
    };
    // A newer background replaced this one while it was loading: stop downloading it.
    const watch = setInterval(() => { if (token !== bgToken) finish(false); }, 500);
    const check = () => { if (canPlay && playing) finish(true); };
    v.addEventListener('canplaythrough', () => { canPlay = true; check(); });
    v.addEventListener('playing', () => { playing = true; check(); });
    v.addEventListener('error', () => finish(false));
    host.appendChild(v);
    v.src = src;
    const started = v.play();
    if (started?.catch) started.catch(() => finish(false)); // autoplay refused (low-power mode...)
  });
}

// A still picture from a video file (about a second in), for the colours, the sign-in screens and
// wherever the video cannot play. Resolves a JPEG File.
export async function videoPoster(file, maxSide = MAX_SIDE) {
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  try {
    await new Promise((resolve, reject) => {
      v.onloadeddata = resolve;
      v.onerror = () => reject(new Error('This video cannot be played in this browser. Try an MP4 (H.264) or WebM file.'));
      v.src = url;
    });
    if (!v.videoWidth || !v.videoHeight) throw new Error('That file has no picture.');
    const at = Number.isFinite(v.duration) ? Math.min(1, v.duration * 0.1) : 0;
    if (at > 0) {
      await new Promise((resolve) => {
        const t = setTimeout(resolve, 3000);
        v.onseeked = () => { clearTimeout(t); resolve(); };
        v.currentTime = at;
      });
    }
    const k = Math.min(1, maxSide / Math.max(v.videoWidth, v.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(v.videoWidth * k);
    canvas.height = Math.round(v.videoHeight * k);
    canvas.getContext('2d').drawImage(v, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88));
    if (!blob) throw new Error('Could not take a picture from the video.');
    return new File([blob], 'background.jpg', { type: 'image/jpeg' });
  } finally {
    v.removeAttribute('src');
    v.load();
    URL.revokeObjectURL(url);
  }
}

let bgToken = 0;
let shownBg = null; // what is on screen now (url + theme), so re-applying the same one does nothing
// Applies a campaign background ({ url, video?, theme }) or the default placeholder when null.
// The picture (or video) is loaded first so the screen never flashes empty, whatever its size.
export async function applyBackground(background) {
  const root = document.documentElement;
  const key = JSON.stringify([background?.url || null, background?.url ? background.video || null : null,
    background?.theme || null]);
  if (key === shownBg) return; // already showing (or loading) this one
  shownBg = key;
  const token = ++bgToken;
  watchStage();
  const showDefault = async () => {
    const img = await loadImage(DEFAULT_URL).catch(() => null);
    if (token !== bgToken) return;
    fadeTo(() => {
      root.style.setProperty('--bg-image', DEFAULT_BG);
      dropVideo(stageVideo);
      stageVideo = null;
      bgDims = dimsOf(img);
      fitStageBg();
      applyTheme(background?.theme || null);
    });
  };
  if (!background?.url) return showDefault();
  let img;
  try {
    img = await loadImage(background.url);
    if (img.decode) await img.decode().catch(() => {});
  } catch {
    shownBg = null;
    if (token === bgToken) showDefault();
    return undefined;
  }
  if (token !== bgToken) return undefined;
  // The current tabletop stays until the video can play through; failing that, its still picture.
  const video = background.video && videoAllowed() ? await loadVideo(background.video, token) : null;
  if (token !== bgToken) { dropVideo(video); return undefined; }
  fadeTo(() => {
    root.style.setProperty('--bg-image', `url("${background.url}")`);
    if (stageVideo !== video) dropVideo(stageVideo);
    stageVideo = video;
    video?.classList.remove('loading');
    bgDims = dimsOf(video) || dimsOf(img);
    fitStageBg();
    applyTheme(background.theme || null);
  });
  return undefined;
}

// Very large photos are scaled down before upload so every phone can show them smoothly.
// keepAlpha: keep see-through parts (PNG, WebP, GIF) by saving a scaled copy as PNG instead of JPEG.
export async function prepareBackground(file, maxSide = MAX_SIDE, { keepAlpha = false } = {}) {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new Error('Please choose a PNG, JPEG, WebP or GIF image.');
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const { naturalWidth: w, naturalHeight: h } = img;
    if (!w || !h) throw new Error('That image could not be read.');
    const k = Math.min(1, maxSide / Math.max(w, h));
    if (k === 1 && file.size < 6 * 1024 * 1024) return file;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * k);
    canvas.height = Math.round(h * k);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const alpha = keepAlpha && file.type !== 'image/jpeg';
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, alpha ? 'image/png' : 'image/jpeg', 0.9));
    if (!blob) return file;
    return alpha ? new File([blob], 'picture.png', { type: 'image/png' }) : new File([blob], 'background.jpg', { type: 'image/jpeg' });
  } finally {
    URL.revokeObjectURL(url);
  }
}
