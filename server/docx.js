// Reads a Word file (.docx) into plain blocks the page can draw: headings, paragraphs, lists, tables and
// pictures. Only text, a few styles and pictures are taken over, so nothing in the file can run.
import zlib from 'node:zlib';

const MAX_PART = 40 * 1024 * 1024; // one unpacked part: stops a small file from unpacking to something huge
const PICTURES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' };

// ---- the zip around it ----
function unzip(buf) {
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error('not a zip');
  const files = new Map();
  let at = buf.readUInt32LE(end + 16);
  for (let n = buf.readUInt16LE(end + 10); n > 0; n--) {
    if (buf.readUInt32LE(at) !== 0x02014b50) break;
    const nameLen = buf.readUInt16LE(at + 28);
    files.set(buf.toString('utf8', at + 46, at + 46 + nameLen), {
      method: buf.readUInt16LE(at + 10), size: buf.readUInt32LE(at + 20), at: buf.readUInt32LE(at + 42)
    });
    at += 46 + nameLen + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return (name) => {
    const f = files.get(name);
    if (!f) return null;
    const start = f.at + 30 + buf.readUInt16LE(f.at + 26) + buf.readUInt16LE(f.at + 28);
    const raw = buf.subarray(start, start + f.size);
    if (f.method === 0) return raw;
    if (f.method === 8) return zlib.inflateRawSync(raw, { maxOutputLength: MAX_PART });
    throw new Error('unknown packing');
  };
}

// ---- XML ----
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const plain = (s) => s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, e) => {
  if (e[0] !== '#') return ENTITIES[e] ?? all;
  const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
});

function xml(buf) {
  const root = { name: '', attrs: {}, kids: [] };
  if (!buf) return root;
  const text = buf.toString('utf8');
  const stack = [root];
  let at = 0;
  while (at < text.length) {
    const open = text.indexOf('<', at);
    if (open < 0) break;
    if (open > at) stack.at(-1).kids.push(plain(text.slice(at, open)));
    if (text.startsWith('<!--', open)) { at = text.indexOf('-->', open) + 3; if (at < 3) break; continue; }
    const close = text.indexOf('>', open);
    if (close < 0) break;
    at = close + 1;
    const tag = text.slice(open + 1, close);
    if (tag[0] === '?' || tag[0] === '!') continue;
    if (tag[0] === '/') { if (stack.length > 1) stack.pop(); continue; }
    const alone = tag.endsWith('/');
    const node = { name: tag.match(/^[^\s/]+/)?.[0] || '', attrs: {}, kids: [] };
    for (const m of tag.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) node.attrs[m[1]] = plain(m[2] ?? m[3]);
    stack.at(-1).kids.push(node);
    if (!alone) { if (stack.length > 400) throw new Error('too deep'); stack.push(node); }
  }
  return root;
}
const kids = (n, name) => (n?.kids || []).filter((k) => k.name === name);
const kid = (n, name) => n?.kids.find((k) => k.name === name);
const val = (n, name) => kid(n, name)?.attrs['w:val'];
function find(n, name) {
  for (const k of n?.kids || []) {
    if (typeof k === 'string') continue;
    if (k.name === name) return k;
    const deep = find(k, name);
    if (deep) return deep;
  }
  return null;
}
const on = (props, name) => { const n = kid(props, name); return Boolean(n) && !['0', 'false', 'none', 'off'].includes(n.attrs['w:val'] ?? ''); };

// { blocks, picture(n) -> { type, data } }
// blocks: { t: 'p'|'h1'..'h4'|'li', runs, align, level, ordered, n } | { t: 'table', rows: [[blocks]] } | { t: 'break' }
// runs: { s, b, i, u, x, sup, sub, size, color, href } | { img: n, w }
export function readDocx(buf) {
  const part = unzip(buf);
  const doc = kid(xml(part('word/document.xml')), 'w:document');
  const body = kid(doc, 'w:body');
  if (!body) throw new Error('not a Word file');
  const rels = new Map(kids(kid(xml(part('word/_rels/document.xml.rels')), 'Relationships'), 'Relationship').map((r) => [r.attrs.Id, r.attrs]));

  const heads = new Map(); // style id -> heading level
  for (const s of kids(kid(xml(part('word/styles.xml')), 'w:styles'), 'w:style')) {
    const name = String(val(s, 'w:name') || '').toLowerCase();
    const level = name === 'title' ? 1 : /^heading (\d)$/.exec(name)?.[1];
    if (level) heads.set(s.attrs['w:styleId'], Math.min(4, Number(level)));
  }
  const numbering = kid(xml(part('word/numbering.xml')), 'w:numbering');
  const shapes = new Map(kids(numbering, 'w:abstractNum').map((a) => [a.attrs['w:abstractNumId'],
    kids(a, 'w:lvl').map((l) => ({ ordered: !['bullet', 'none'].includes(val(l, 'w:numFmt')), format: val(l, 'w:numFmt') }))]));
  const lists = new Map(kids(numbering, 'w:num').map((n) => [n.attrs['w:numId'], shapes.get(val(n, 'w:abstractNumId')) || []]));
  const counts = new Map(); // running numbers per list and level

  const pictures = [];
  function picture(node) {
    const id = find(node, 'a:blip')?.attrs['r:embed'] || find(node, 'v:imagedata')?.attrs['r:id'];
    const target = rels.get(id)?.Target;
    const type = PICTURES[String(target).split('.').pop().toLowerCase()];
    if (!target || !type) return null;
    const name = target.startsWith('/') ? target.slice(1) : `word/${target.replace(/^\.\//, '')}`;
    pictures.push({ name, type });
    const cx = Number(find(node, 'wp:extent')?.attrs.cx);
    return { img: pictures.length - 1, ...(cx > 0 ? { w: Math.round(cx / 9525) } : {}) };
  }

  function runsOf(node, out, after, href) {
    for (const k of node.kids) {
      if (typeof k === 'string') continue;
      if (k.name === 'w:hyperlink') {
        const to = String(rels.get(k.attrs['r:id'])?.Target || '');
        runsOf(k, out, after, /^(https?:|mailto:)/i.test(to) ? to : undefined);
      } else if (['w:ins', 'w:smartTag', 'w:sdt', 'w:sdtContent', 'w:fldSimple'].includes(k.name)) runsOf(k, out, after, href);
      else if (k.name === 'w:r') {
        const p = kid(k, 'w:rPr');
        if (on(p, 'w:vanish')) continue;
        const size = Number(val(p, 'w:sz')) / 2;
        const color = val(p, 'w:color');
        const look = {
          ...(on(p, 'w:b') && { b: 1 }), ...(on(p, 'w:i') && { i: 1 }), ...(on(p, 'w:u') && { u: 1 }), ...(on(p, 'w:strike') && { x: 1 }),
          ...(val(p, 'w:vertAlign') === 'superscript' && { sup: 1 }), ...(val(p, 'w:vertAlign') === 'subscript' && { sub: 1 }),
          ...(size > 0 && { size }), ...(/^[\da-f]{6}$/i.test(color || '') && { color: `#${color}` }), ...(href && { href })
        };
        const add = (s) => { const last = out.at(-1); if (last?.look === look) last.s += s; else out.push({ s, ...look, look }); };
        const content = (from) => {
          for (const c of from.kids) {
            if (typeof c === 'string') continue;
            if (c.name === 'w:t') add(c.kids.filter((x) => typeof x === 'string').join(''));
            else if (c.name === 'w:tab') add('\t');
            else if (c.name === 'w:br' || c.name === 'w:cr') { if (c.attrs['w:type'] === 'page') out.push({ page: 1 }); else add('\n'); }
            else if (c.name === 'w:noBreakHyphen') add('\u2011');
            else if (c.name === 'mc:AlternateContent') content(kid(c, 'mc:Choice') || kid(c, 'mc:Fallback') || { kids: [] });
            else if (c.name === 'w:drawing' || c.name === 'w:pict' || c.name === 'w:object') {
              const pic = picture(c);
              if (pic) out.push(pic);
              const box = find(c, 'w:txbxContent');
              if (box) after.push(...blocksOf(box));
            }
          }
        };
        content(k);
      }
    }
    return out;
  }

  function blocksOf(node) {
    const out = [];
    for (const k of node.kids) {
      if (typeof k === 'string') continue;
      if (k.name === 'w:sdt') out.push(...blocksOf(kid(k, 'w:sdtContent') || { kids: [] }));
      else if (k.name === 'w:tbl') {
        out.push({ t: 'table', rows: kids(k, 'w:tr').map((tr) => kids(tr, 'w:tc').map((tc) => ({ span: Number(val(kid(tc, 'w:tcPr'), 'w:gridSpan')) || 1, blocks: blocksOf(tc) }))) });
      } else if (k.name === 'w:p') {
        const p = kid(k, 'w:pPr');
        const head = heads.get(val(p, 'w:pStyle'));
        const num = kid(p, 'w:numPr');
        const align = { center: 'center', right: 'right', end: 'right', both: 'justify' }[val(p, 'w:jc')];
        const after = [];
        const runs = runsOf(k, [], after).map(({ look, ...r }) => r);
        const block = { t: head ? `h${head}` : 'p', runs: runs.filter((r) => !r.page), ...(align && { align }) };
        const list = lists.get(val(num, 'w:numId'));
        if (num && list && !head) {
          const level = Math.min(8, Number(val(num, 'w:ilvl')) || 0);
          const shape = list[level] || {};
          const key = val(num, 'w:numId');
          const seen = counts.get(key) || [];
          seen.length = level + 1;
          seen[level] = (seen[level] || 0) + 1;
          counts.set(key, seen);
          Object.assign(block, { t: 'li', level, ordered: Boolean(shape.ordered), format: shape.format, n: seen[level] });
        }
        if (runs.some((r) => r.page)) out.push({ t: 'break' });
        out.push(block, ...after);
      }
    }
    return out;
  }

  const blocks = blocksOf(body);
  return { blocks, picture: (n) => (pictures[n] ? { type: pictures[n].type, data: part(pictures[n].name) } : null) };
}
