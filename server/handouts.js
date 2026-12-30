// Handouts: pictures, PDFs, Word files and plain text the DM gives the players. Kept per campaign in
// store.data.handouts. Players only ever hear of the ones that are shared with them.
import { open, readFile } from 'node:fs/promises';
import path from 'node:path';
import { newId } from './store.js';
import { readDocx } from './docx.js';

const FILE_RE = /^\/uploads\/(hnd_[a-f0-9]{16}\.(png|jpg|webp|gif|pdf|docx))$/;
const KIND = { pdf: 'pdf', docx: 'doc' };
const MAX = 300;
const MAX_TEXT = 200_000;

const title = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
const body = (v) => String(v ?? '').replace(/\r\n?/g, '\n').slice(0, MAX_TEXT);
const fail = (status, message) => Object.assign(new Error(message), { status });

export function viewHandouts(store, campaignId, dm) {
  return (store.data.handouts?.[campaignId] || []).filter((h) => dm || h.shared).map(({ text, ...h }) => h);
}

// The last few Word files read, so turning a page or loading its pictures does not read the file again.
// They can be large, so they are let go of after a few quiet minutes.
const KEEP_MS = Number(process.env.ORACLE_DOC_KEEP_MS) || 5 * 60 * 1000;
const read = new Map();
const quiet = new Map(); // name -> timer
function keepAWhile(name) {
  clearTimeout(quiet.get(name));
  quiet.set(name, setTimeout(() => { read.delete(name); quiet.delete(name); }, KEEP_MS).unref());
}
async function wordFile(uploads, url) {
  const name = FILE_RE.exec(url)[1];
  if (!read.has(name)) {
    const doc = readFile(path.join(uploads, name)).then(readDocx);
    read.set(name, doc);
    doc.catch(() => read.delete(name));
    if (read.size > 4) read.delete(read.keys().next().value);
  }
  keepAWhile(name);
  return read.get(name);
}

async function check(uploads, file, ext) {
  if (ext === 'docx') {
    try { await wordFile(uploads, file); } catch { throw fail(415, 'That Word file could not be read. Save it again as .docx in Word and try once more.'); }
  }
  if (ext === 'pdf') {
    let start = '';
    try {
      const f = await open(path.join(uploads, FILE_RE.exec(file)[1]));
      try { start = (await f.read(Buffer.alloc(1024), 0, 1024, 0)).buffer.toString('latin1'); } finally { await f.close(); }
    } catch { /* told below */ }
    if (!start.includes('%PDF-')) throw fail(415, 'That file is not a readable PDF.');
  }
}

// Answers /api/handouts. what: { method, id, part, n, body() }. Returns the reply, or { raw, type } for a picture.
export async function handouts(store, { campaignId, dm, uploads, share, show }, { method, id, part, n, input }) {
  const all = () => ((store.data.handouts ||= {})[campaignId] ||= []);
  if (method === 'GET' && !id) return { handouts: viewHandouts(store, campaignId, dm) };
  const item = id ? all().find((h) => h.id === id && (dm || h.shared)) : null;
  if (id && !item) throw fail(404, 'That handout is no longer shared.');
  if (method === 'GET') {
    if (item.kind !== 'doc') return { handout: item };
    const doc = await wordFile(uploads, item.url);
    if (part !== 'picture') return { handout: { ...item, blocks: doc.blocks } };
    const pic = doc.picture(Number(n));
    if (!pic?.data) throw fail(404, 'That picture is not in the file.');
    return { raw: pic.data, type: pic.type };
  }
  if (!dm) throw fail(403, 'Only the Dungeon Master can change handouts.');
  const saved = () => { store.save(); share(); };

  if (method === 'POST' && !id) {
    const p = await input();
    if (all().length >= MAX) throw fail(400, `A campaign holds up to ${MAX} handouts.`);
    const h = { id: newId('h_'), title: title(p.title) || 'Handout', kind: 'text', shared: p.shared !== false, at: Date.now() };
    if (p.url) {
      const m = FILE_RE.exec(String(p.url));
      if (!m) throw fail(400, 'Upload the file first.');
      await check(uploads, p.url, m[2]);
      Object.assign(h, { kind: KIND[m[2]] || 'image', url: m[0] });
    } else {
      h.text = body(p.text);
      if (!h.text.trim()) throw fail(400, 'Write some text first.');
    }
    all().unshift(h);
    saved();
    return { handout: h };
  }
  if (method === 'PUT' && id) {
    const p = await input();
    if (p.title !== undefined) item.title = title(p.title) || item.title;
    if (p.shared !== undefined) item.shared = Boolean(p.shared);
    if (p.text !== undefined && item.kind === 'text') {
      const text = body(p.text);
      if (!text.trim()) throw fail(400, 'The text cannot be empty. Delete the handout instead.');
      item.text = text;
      item.edited = Date.now();
    }
    saved();
    return { handout: item };
  }
  if (method === 'POST' && part === 'show') { // opens it on every player's screen
    if (!item.shared) { item.shared = true; saved(); }
    show({ id: item.id });
    return { ok: true };
  }
  if (method === 'DELETE' && id) {
    store.data.handouts[campaignId] = all().filter((h) => h !== item);
    saved();
    return { ok: true };
  }
  throw fail(405, 'Unknown handout change.');
}
