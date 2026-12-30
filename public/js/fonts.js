// The campaign's fonts: one for titles, one for headings and buttons, one for text. The DM picks them in
// the Campaign tab. The three that come with the app are free to use, also commercially (SIL Open Font
// License); "own" fonts are files the DM added, kept in data/uploads like pictures.

const SERIF = "Georgia, 'Times New Roman', serif";
export const FONTS = [
  { key: 'decorative', name: 'Cinzel Decorative', group: 'Included', css: `'Cinzel Decorative', 'Cinzel', ${SERIF}` },
  { key: 'cinzel', name: 'Cinzel', group: 'Included', css: `'Cinzel', ${SERIF}` },
  { key: 'garamond', name: 'EB Garamond', group: 'Included', css: `'EB Garamond', ${SERIF}` },
  { key: 'serif', name: 'Book', group: "From each person's device", css: SERIF },
  { key: 'plain', name: 'Plain', group: "From each person's device", css: "system-ui, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" },
  { key: 'typewriter', name: 'Typewriter', group: "From each person's device", css: "'Courier New', Courier, monospace" }
];
export const FONT_PARTS = [
  { key: 'title', name: 'Title and large numbers', usual: 'decorative', vars: ['--font-title', '--font-numeral'], sample: 'Oracle of Ruin 1234' },
  { key: 'head', name: 'Headings and buttons', usual: 'cinzel', vars: ['--font-head'], sample: 'Spells, Monsters, Items' },
  { key: 'body', name: 'Text', usual: 'garamond', vars: ['--font-body'], sample: 'The bells ring at midnight, though the tower is empty.' }
];

let current = null; // { title, head, body, own } or null for the usual ones

const family = (own) => `own-${own.id}`;
export function fontCss(key, fonts = current) {
  const own = fonts?.own?.find((f) => f.id === key);
  return own ? `'${family(own)}', ${SERIF}` : (FONTS.find((f) => f.key === key) || FONTS[1]).css;
}
// For text drawn on the battle map.
export const headFont = () => fontCss(current?.head || 'cinzel');

function dress(doc) {
  const root = doc.documentElement;
  for (const part of FONT_PARTS) {
    const key = current?.[part.key];
    for (const v of part.vars) {
      if (key && key !== part.usual) root.style.setProperty(v, fontCss(key));
      else root.style.removeProperty(v);
    }
  }
  let style = doc.getElementById('ownFonts');
  if (!style && !current?.own?.length) return;
  if (!style) { style = doc.createElement('style'); style.id = 'ownFonts'; doc.head.append(style); }
  style.textContent = (current?.own || []).map((f) => `@font-face { font-family: '${family(f)}'; src: url('${f.url}'); font-display: swap; }`).join('\n');
}

// The character sheet is a page of its own inside the table.
function dressSheet(frame) {
  try {
    const doc = frame.contentDocument;
    if (doc?.head && doc.location.pathname.startsWith('/cs/')) dress(doc);
  } catch { /* not loaded yet */ }
}

export async function applyFonts(fonts) {
  current = fonts || null;
  dress(document);
  document.querySelectorAll('iframe').forEach(dressSheet);
  try { await document.fonts.load(`700 16px ${headFont()}`, 'Aa1'); } catch { /* the fallback shows */ }
  window.dispatchEvent(new Event('fontschanged'));
}

export function watchSheets() {
  document.addEventListener('load', (e) => { if (e.target.tagName === 'IFRAME') dressSheet(e.target); }, true);
}

const EXT = { woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf' };
export const FONT_ACCEPT = Object.keys(EXT).map((e) => `.${e}`).join(',');
const FONT_MAX_MB = 5;

// Uploads a font file and returns { name, url }.
export async function uploadFont(file) {
  const type = EXT[file.name.split('.').pop().toLowerCase()];
  if (!type) throw new Error('Please choose a font file: WOFF2, WOFF, TTF or OTF.');
  if (file.size > FONT_MAX_MB * 1048576) throw new Error(`That font is too large (limit ${FONT_MAX_MB} MB).`);
  const test = new FontFace('own-test', await file.arrayBuffer());
  try { await test.load(); } catch { throw new Error('This browser cannot read that font. Try another file.'); }
  const r = await fetch('/api/upload?kind=font', { method: 'POST', headers: { 'Content-Type': type }, body: file });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Upload failed.');
  return { name: file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim().slice(0, 60) || 'My font', url: d.url };
}
