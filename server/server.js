// Oracle of Ruin — table server.
//
// One process serves everything the group needs:
//   /             the table web app (public/)
//   /shared/*     dice parser shared by browser and server
//   /api/*        players, campaigns, sessions, lore/NPC/notes/prep entries, roll history
//   /cs/*         the character-sheet service (Flask, spawned as a child process and proxied)
//   /ws           realtime: dice manifests, roll results, presence and change notices
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile, stat, readdir, lstat } from 'node:fs/promises';
import { existsSync, createReadStream, createWriteStream } from 'node:fs';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { pipeline } from 'node:stream/promises';
import { WebSocketServer } from 'ws';
import { Store, httpError, newId } from './store.js';
import { createCombat } from './combat.js';
import { changeTabletop } from './tabletop.js';
import { changeSounds, viewSounds } from './sounds.js';
import { handouts, viewHandouts } from './handouts.js';
import { startTunnel, openBrowser } from './launch.js';
import { createDmPassword } from './dmpassword.js';
import { runBackups } from './backup.js';
import { writeFile, mkdir, unlink } from 'node:fs/promises';
import {
  expandDiceTerms,
  parseExpression,
  formatTerms,
  parseRollRequest
} from '../shared/dice.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const SHARED = path.join(ROOT, 'shared');
const DATA_DIR = process.env.ORACLE_DATA_DIR || path.join(ROOT, 'data');
const PORT = Number(process.env.PORT || 3000);
const SHEETS_PORT = Number(process.env.ORACLE_SHEETS_PORT || 5057);
// New with every start: the character-sheet service answers nobody who does not know it.
const SHEETS_KEY = crypto.randomBytes(24).toString('hex');
const COOKIE = 'oor_sid';
const DM_CHARACTER_NAME = 'The Dungeon Master';
const SHARED_KINDS = new Set(['lore', 'npc']); // the DM can hide these from players
const DM_KINDS = new Set(['prep', 'encounter']);
const ALL_KINDS = new Set(['lore', 'npc', 'session', 'note', 'prep', 'encounter']);
const SKINS = new Set(['red', 'white', 'yellow', 'silver', 'tiedye', 'custom']);

// A player's own dice design (made in the dice designer; drawn in each browser from these settings).
const DICE_FINISHES = ['plastic', 'matte', 'satin', 'metal', 'chrome', 'pearl', 'glass', 'frosted', 'gem', 'glow'];
const DICE_PATTERNS = ['solid', 'marble', 'speckle', 'swirl', 'galaxy', 'bands', 'wood', 'scales', 'smoke', 'lava', 'crackle', 'image'];
const DICE_FADES = ['dust', 'burn', 'shatter', 'sparkle', 'melt', 'ascend', 'fade'];
const DICE_FONTS = ['cinzel', 'decorative', 'garamond', 'sans', 'mono'];
function cleanDiceDesign(d) {
  if (!d || typeof d !== 'object') return null;
  const hex = (v, fallback) => (/^#[0-9a-f]{6}$/i.test(v || '') ? String(v).toLowerCase() : fallback);
  return {
    finish: DICE_FINISHES.includes(d.finish) ? d.finish : 'plastic',
    pattern: DICE_PATTERNS.includes(d.pattern) ? d.pattern : 'solid',
    body: hex(d.body, '#2b1a4a'),
    accent: hex(d.accent, '#e3bd62'),
    numbers: hex(d.numbers, '#f6e7b0'),
    font: DICE_FONTS.includes(d.font) ? d.font : 'decorative',
    outline: Boolean(d.outline),
    outlineColor: hex(d.outlineColor, '#120a1a'),
    engraved: Boolean(d.engraved),
    image: /^\/uploads\/dice_[a-f0-9]{16}\.(png|jpg|webp|gif)$/.test(d.image || '') ? d.image : null,
    numberSize: range(d.numberSize, 0.6, 1.5, 1),
    patternScale: range(d.patternScale, 0.4, 2.5, 1),
    seed: Math.round(range(d.seed, 0, 999999, 0)),
    fadeStyle: DICE_FADES.includes(d.fadeStyle) ? d.fadeStyle : 'dust',
    fadeColor: /^#[0-9a-f]{6}$/i.test(d.fadeColor || '') ? String(d.fadeColor).toLowerCase() : ''
  };
}
function range(v, lo, hi, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n * 100) / 100)) : fallback;
}

// Before anything opens the data, so a problem while loading it can never reach the backup.
const backupProblems = existsSync(DATA_DIR) ? runBackups(ROOT, DATA_DIR) : [];
const store = new Store(path.join(DATA_DIR, 'vtt.json'));
store.notices.push(...backupProblems);
const dmPassword = createDmPassword(ROOT);
const UPLOADS = path.join(DATA_DIR, 'uploads');
const IMAGE_TYPES = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' };
// Tabletop backgrounds may also be a video (played silently on a loop behind the table).
const VIDEO_TYPES = { 'video/mp4': '.mp4', 'video/webm': '.webm' };
// Sounds the DM adds. Browsers name the same kind of file differently.
const SOUND_TYPES = {
  'audio/mpeg': '.mp3', 'audio/mp3': '.mp3', 'audio/ogg': '.ogg', 'audio/opus': '.ogg', 'application/ogg': '.ogg',
  'audio/wav': '.wav', 'audio/x-wav': '.wav', 'audio/wave': '.wav', 'audio/vnd.wave': '.wav',
  'audio/mp4': '.m4a', 'audio/x-m4a': '.m4a', 'audio/m4a': '.m4a', 'audio/aac': '.aac', 'audio/flac': '.flac', 'audio/x-flac': '.flac', 'audio/webm': '.webm'
};
// Handouts: pictures, or a document.
const HANDOUT_TYPES = {
  ...IMAGE_TYPES, 'application/pdf': '.pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx'
};
// Only the types listed: without this, "constructor" would count as one.
for (const types of [IMAGE_TYPES, VIDEO_TYPES, SOUND_TYPES, HANDOUT_TYPES]) Object.setPrototypeOf(types, null);
const VIDEO_LIMIT_MB = 95; // the public link (Cloudflare) takes at most 100 MB per upload

// ---------------------------------------------------------------------------
// Character-sheet service (Flask) child process
// ---------------------------------------------------------------------------

let sheetsProcess = null;

function findPython() {
  if (process.env.ORACLE_PYTHON) return process.env.ORACLE_PYTHON;
  const candidates = process.platform === 'win32'
    ? [path.join(ROOT, '.venv', 'Scripts', 'python.exe')]
    : [path.join(ROOT, '.venv', 'bin', 'python3'), path.join(ROOT, '.venv', 'bin', 'python')];
  return candidates.find((p) => existsSync(p)) || (process.platform === 'win32' ? 'python' : 'python3');
}

// Flask's start-up lines and answered requests would push the link to share out of the window. Its warning is about
// serving the internet directly; here it only answers this program, on this computer. Errors are still shown.
const SHEETS_NOISE = /" [1-4]\d\d -|Serving Flask app|Debug mode: off|development server|Running on http|Press CTRL\+C/;
function startSheets() {
  const python = findPython();
  sheetsProcess = spawn(python, [path.join(ROOT, 'sheets', 'app.py')], {
    cwd: path.join(ROOT, 'sheets'),
    env: {
      ...process.env,
      ORACLE_SHEETS_PORT: String(SHEETS_PORT),
      ORACLE_SHEETS_KEY: SHEETS_KEY,
      ORACLE_DATA_DIR: DATA_DIR,
      PYTHONUNBUFFERED: '1',
      ORACLE_WATCH_PARENT: '1'
    },
    stdio: ['pipe', 'pipe', 'pipe']
  });
  const log = (chunk) => {
    for (const line of chunk.toString().split(/\r?\n/)) {
      if (line.trim() && !SHEETS_NOISE.test(line)) console.log(`[sheets] ${line}`);
    }
  };
  sheetsProcess.stdout.on('data', log);
  sheetsProcess.stderr.on('data', log);
  sheetsProcess.on('exit', (code) => {
    console.error(`[sheets] character-sheet service exited (code ${code}). Restarting in 3s…`);
    sheetsProcess = null;
    if (!shuttingDown) setTimeout(startSheets, 3000);
  });
  sheetsProcess.on('error', (error) => {
    console.error(`[sheets] Could not start Python (${python}): ${error.message}`);
  });
}

let shuttingDown = false;
let tunnelProcess = null;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  try { store.flushNow(); } catch (error) { console.error(error); }
  if (sheetsProcess) sheetsProcess.kill();
  if (tunnelProcess) tunnelProcess.kill();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('SIGHUP', shutdown); // the console window was closed
process.on('SIGBREAK', shutdown);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Sent with every page: what it may load and from where, and that no other site may show it in a frame.
const CDN = 'https://cdn.jsdelivr.net/npm/three@0.180.0/ https://cdn.jsdelivr.net/npm/@dimforge/ https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/';
const SAFETY = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': [
    "default-src 'self'", `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob: ${CDN}`, "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:", "media-src 'self' data: blob:", "font-src 'self' data: blob:", `connect-src 'self' ws: wss: data: blob: ${CDN}`,
    "worker-src 'self' blob:", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'self'"
  ].join('; ')
};

// Did a page of another website send this? Browsers say where a change or a live connection comes from.
function fromElsewhere(req) {
  const { origin } = req.headers;
  if (!origin) return req.headers['sec-fetch-site'] === 'cross-site';
  try {
    const { host } = new URL(origin);
    return host !== req.headers.host && host !== req.headers['x-forwarded-host'];
  } catch { return true; }
}

// At most `most` calls in `ms` for each key. Keys are forgotten once they are quiet.
function limiter(most, ms) {
  const times = new Map();
  setInterval(() => { for (const [k, list] of times) if (Date.now() - list.at(-1) > ms) times.delete(k); }, ms).unref();
  return (key) => {
    const now = Date.now();
    const list = (times.get(key) || []).filter((t) => now - t < ms);
    if (list.length >= most) return false;
    list.push(now);
    times.set(key, list);
    return true;
  };
}
const mayUpload = limiter(40, 10 * 60 * 1000); // pictures from one player
const mayRoll = limiter(40, 10 * 1000);
const mayJoin = limiter(60, 60 * 1000); // new players and sign-ins from one address

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf'
};

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const value = part.slice(index + 1).trim();
    try { out[part.slice(0, index).trim()] = decodeURIComponent(value); } catch { /* not one of ours */ }
  }
  return out;
}

function sessionFrom(req) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  return checkedSession(token);
}

// A stored session. A Dungeon Master whose password was changed (or set) since they signed in
// goes back to choosing a character.
function checkedSession(token) {
  const session = store.getSession(token);
  if (!session) return null;
  if (session.role === 'dm' && !dmPassword.valid(token, session)) {
    store.updateSession(token, { role: null, characterId: null, characterName: null, dmKey: null });
  }
  return { token, ...store.getSession(token) };
}

// Who is asking, for counting wrong passwords. Through the public link every request comes from
// this computer, and Cloudflare says who sent it.
function clientAddress(req) {
  const from = req.socket.remoteAddress || '';
  const local = from === '::1' || from.endsWith('127.0.0.1');
  return (local && req.headers['cf-connecting-ip']) || from;
}

// Text is sent compressed: a third of the size or less. Pictures, sound and video already are.
const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);
const PACKED = new Set(['.html', '.js', '.css', '.json', '.svg', '.ttf', '.otf']);
const packed = new Map(); // file and encoding -> { tag, data }: each file is compressed once, until it changes
const accepts = (req, encoding) => new RegExp(`\\b${encoding}\\b(?!\\s*;\\s*q=0(\\.0*)?\\s*(,|$))`).test(String(req?.headers?.['accept-encoding'] || ''));

async function packedFile(req, file, ext, info, tag) {
  if (!PACKED.has(ext) || info.size < 1024) return null;
  const encoding = accepts(req, 'br') ? 'br' : accepts(req, 'gzip') ? 'gzip' : null;
  if (!encoding) return null;
  const key = `${encoding} ${file}`;
  let hit = packed.get(key);
  if (hit?.tag !== tag) {
    const raw = await readFile(file);
    const data = encoding === 'br'
      ? await brotli(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length } })
      : await gzip(raw, { level: 8 });
    hit = { tag, data };
    packed.set(key, hit);
  }
  return { encoding, data: hit.data };
}

function sendJson(res, status, body, headers = {}) {
  let text = JSON.stringify(body);
  if (text.length > 2048 && accepts(res.req, 'gzip')) {
    text = zlib.gzipSync(text, { level: 5 });
    headers = { ...headers, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' };
  }
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers
  });
  res.end(text);
}

async function readJson(req, limit = 1_000_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw httpError(413, 'Request too large.');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('not an object');
    return body;
  } catch {
    throw httpError(400, 'Invalid JSON.');
  }
}

function safeJoin(base, rel) {
  const full = path.resolve(base, '.' + path.sep + rel);
  if (full !== base && !full.startsWith(base + path.sep)) return null;
  return full;
}

// Sends a large file piece by piece. pipeline() also closes it when the browser leaves halfway, which
// a video player does all the time; with pipe() every one of those would stay open.
const sendFile = (res, file, part) => pipeline(createReadStream(file, part), res).catch(() => { res.destroy(); });

async function serveStatic(res, base, rel, req = null) {
  let file = safeJoin(base, rel || 'index.html');
  if (!file) return sendJson(res, 400, { error: 'Bad path' });
  try {
    let info = await stat(file);
    if (info.isDirectory()) {
      file = path.join(file, 'index.html');
      info = await stat(file);
    }
    const ext = path.extname(file).toLowerCase();
    const cacheable = ['.jpg', '.png', '.webp', '.gif', '.mp4', '.webm', '.mp3', '.ogg', '.wav', '.m4a', '.aac', '.flac', '.pdf', '.docx', '.woff2', '.woff', '.otf', '.ttf'].includes(ext);
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': cacheable ? 'public, max-age=86400' : 'no-cache',
      'Accept-Ranges': 'bytes'
    };
    // A browser that still has this very file is told so, instead of getting it again.
    const tag = `W/"${info.size.toString(36)}-${Math.round(info.mtimeMs).toString(36)}"`;
    headers.ETag = tag;
    if (ext === '.pdf') res.setHeader('Content-Security-Policy', "frame-ancestors 'self'"); // the browser's own PDF viewer needs the rest
    if (PACKED.has(ext)) headers.Vary = 'Accept-Encoding';
    if (String(req?.headers?.['if-none-match'] || '').split(',').some((t) => t.trim() === tag)) {
      res.writeHead(304, headers);
      return res.end();
    }
    // Part of a file ("Range: bytes=start-end"): video players ask for the file piece by piece.
    const range = /^bytes=(\d*)-(\d*)$/.exec(String(req?.headers?.range || '').trim());
    if (range && (range[1] || range[2])) {
      let start = range[1] ? Number(range[1]) : Math.max(0, info.size - Number(range[2]));
      let end = range[1] && range[2] ? Number(range[2]) : info.size - 1;
      end = Math.min(end, info.size - 1);
      if (!(start <= end) || start >= info.size) {
        res.writeHead(416, { 'Content-Range': `bytes */${info.size}` });
        return res.end();
      }
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${info.size}`, 'Content-Length': end - start + 1 });
      if (req?.method === 'HEAD') return res.end();
      return await sendFile(res, file, { start, end });
    }
    const small = await packedFile(req, file, ext, info, tag);
    if (small) {
      res.writeHead(200, { ...headers, 'Content-Encoding': small.encoding, 'Content-Length': small.data.length });
      return res.end(req.method === 'HEAD' ? undefined : small.data);
    }
    res.writeHead(200, { ...headers, 'Content-Length': info.size });
    if (req?.method === 'HEAD') return res.end();
    if (info.size > 4 * 1024 * 1024) return await sendFile(res, file);
    return res.end(await readFile(file));
  } catch {
    if (res.headersSent) return res.destroy();
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  }
}

function isDM(session) {
  return session?.role === 'dm';
}

function ownerKey(session) {
  return `${isDM(session) ? 'dm' : 'p'}:${session.playerId}`;
}

function requireSession(req, { campaign = true, character = false } = {}) {
  const session = sessionFrom(req);
  if (!session || !store.getPlayer(session.playerId)) throw httpError(401, 'Please sign in again.');
  if (campaign && (!session.campaignId || !store.getCampaign(session.campaignId))) {
    throw httpError(401, 'Choose a campaign first.');
  }
  if (character && !session.role) throw httpError(401, 'Choose a character first.');
  return session;
}

const THEME_KEYS = [
  'accent', 'accentHot', 'accentDeep', 'accentLight', 'accentMid', 'accentPale', 'accentPale2',
  'violet', 'violetDeep', 'violetSoft', 'bg0', 'bg1', 'bg2', 'bg3', 'panelSolid',
  'surface0', 'surface1', 'surface2', 'surface3', 'btnTop', 'btnBottom', 'crestTop', 'crestBottom',
  'barTop', 'barBottom', 'text', 'muted', 'faint', 'sheetBg', 'sheetPanel', 'sheetBorder'
];

// The fonts a campaign can use (public/js/fonts.js), and the files a DM can add.
const FONT_KEYS = new Set(['decorative', 'cinzel', 'garamond', 'serif', 'plain', 'typewriter']);
const FONT_USUAL = { title: 'decorative', head: 'cinzel', body: 'garamond' };
const FONT_TYPES = { 'font/woff2': '.woff2', 'font/woff': '.woff', 'font/ttf': '.ttf', 'font/otf': '.otf' };
Object.setPrototypeOf(FONT_TYPES, null);
const FONT_LIMIT_MB = 5;
const isFont = (b) => b.length > 100 && (['wOF2', 'wOFF', 'OTTO', 'true'].includes(b.toString('latin1', 0, 4)) || b.readUInt32BE(0) === 0x00010000);
function cleanFonts(body) {
  const own = [];
  for (const f of Array.isArray(body.own) ? body.own.slice(0, 12) : []) {
    const id = /^\/uploads\/font_([a-f0-9]{16})\.(woff2|woff|ttf|otf)$/.exec(String(f?.url || ''))?.[1];
    const name = String(f?.name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (id && name && !own.some((x) => x.id === id)) own.push({ id, name, url: String(f.url) });
  }
  const out = {};
  for (const [part, usual] of Object.entries(FONT_USUAL)) {
    const key = String(body[part] || '');
    out[part] = FONT_KEYS.has(key) || own.some((f) => f.id === key) ? key : usual;
  }
  return !own.length && Object.entries(FONT_USUAL).every(([p, k]) => out[p] === k) ? null : { ...out, own };
}
const campaignStyleOf = (c) => ({ type: 'campaignStyle', background: c.background || null, look: c.look || null, fonts: c.fonts || null });

const THEME_TRIM_KEYS = ['gold', 'goldBright', 'goldDeep']; // optional: older themes have none
function cleanTheme(theme) {
  if (!theme || typeof theme !== 'object') return null;
  const out = {};
  for (const key of THEME_KEYS) {
    const v = String(theme[key] || '');
    if (!/^#[0-9a-f]{6}$/i.test(v)) return null;
    out[key] = v.toLowerCase();
  }
  if (THEME_TRIM_KEYS.every((key) => /^#[0-9a-f]{6}$/i.test(String(theme[key] || '')))) {
    for (const key of THEME_TRIM_KEYS) out[key] = String(theme[key]).toLowerCase();
  }
  return out;
}

function publicSession(session) {
  if (!session) return null;
  const player = store.getPlayer(session.playerId);
  const campaign = session.campaignId ? store.getCampaign(session.campaignId) : null;
  return {
    player: player ? { id: player.id, name: player.name } : null,
    campaign: campaign ? { id: campaign.id, name: campaign.name, background: campaign.background || null, look: campaign.look || null, fonts: campaign.fonts || null, tabletop: campaign.tabletop || [] } : null,
    role: session.role || null,
    dmPassword: dmPassword.required(), // the Dungeon Master needs a password (DMPASSWORD.txt)
    characterId: session.characterId ?? null,
    characterName: session.characterName || null
  };
}

// Through the public link (https) the browser is told never to send it unencrypted.
function setSessionCookie(req, res, token) {
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? 60 * 60 * 24 * 60 : 0}${secure}`);
}

// Internal call to the character-sheet service with the caller's identity.
function sheetsRequest(session, method, urlPath, { role, internal = false } = {}) {
  return new Promise((resolve, reject) => {
    const player = store.getPlayer(session.playerId);
    const req = http.request({
      host: '127.0.0.1',
      port: SHEETS_PORT,
      method,
      path: urlPath,
      headers: {
        'X-Oracle-User': encodeURIComponent(player?.name || ''), // a header holds plain letters only
        'X-Oracle-Key': SHEETS_KEY,
        'X-Oracle-Role': role || (isDM(session) ? 'dm' : 'user'),
        'X-Oracle-Campaign': session.campaignId || '',
        'X-Forwarded-Prefix': '/cs',
        ...(internal ? { 'X-Oracle-Internal': '1' } : {}),
        Accept: 'application/json'
      }
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let body;
        try { body = JSON.parse(text); } catch { body = text; }
        resolve({ status: res.statusCode, body });
      });
    });
    req.on('error', () => reject(httpError(503, 'The character-sheet service is not running yet. Try again in a moment.')));
    req.setTimeout(30_000, () => req.destroy(new Error('no answer')));
    req.end();
  });
}

// ---------------------------------------------------------------------------
// Entries (lore, NPCs, private notes, DM prep, encounters)
// ---------------------------------------------------------------------------

function canSeeEntry(session, entry) {
  if (entry.campaignId !== session.campaignId) return false;
  if (entry.kind === 'note') return entry.ownerKey === ownerKey(session);
  if (DM_KINDS.has(entry.kind)) return isDM(session);
  if (entry.secret) return isDM(session);
  return true;
}

function canDeleteEntry(session, entry) {
  if (!canSeeEntry(session, entry)) return false;
  if (entry.kind === 'note') return true;
  if (isDM(session)) return true;
  return entry.createdBy?.playerId === session.playerId && !entry.createdBy?.isDM;
}

// Session notes are a shared record: anyone at the table can edit them.
function canEditEntry(session, entry) {
  if (entry.kind === 'session') return canSeeEntry(session, entry);
  return canDeleteEntry(session, entry);
}

function canCreateKind(session, kind) {
  if (!ALL_KINDS.has(kind)) return false;
  if (DM_KINDS.has(kind)) return isDM(session);
  return true;
}

function cleanText(value, max) {
  return String(value ?? '').slice(0, max);
}

const CR_VALUES = new Set(['0', '1/8', '1/4', '1/2', ...Array.from({ length: 30 }, (_, i) => String(i + 1))]);

// How a creature's tokens look when the encounter is put on the battle map.
const HEX_RE = /^#[0-9a-f]{6}$/i;
function cleanCreatureToken(t) {
  if (!t || typeof t !== 'object') return null;
  const size = Number(t.size);
  const out = {
    image: /^\/uploads\/tok_[a-f0-9]+\.(png|jpg|webp|gif)$/.test(t.image || '') ? t.image : null,
    color: HEX_RE.test(t.color || '') ? t.color : null,
    size: [0.5, 1, 2, 3, 4].includes(size) ? size : null,
    border: typeof t.border === 'boolean' ? t.border : null,
    borderColor: HEX_RE.test(t.borderColor || '') ? t.borderColor : null
  };
  return Object.values(out).some((v) => v !== null) ? out : null;
}

function cleanFields(kind, fields = {}) {
  const out = {};
  const text = (key, max = 200) => { if (fields[key] != null) out[key] = cleanText(fields[key], max).trim(); };
  if (kind === 'npc') { text('role'); text('location'); text('attitude', 40); text('appearance', 2000); }
  if (kind === 'lore') { text('category', 60); }
  if (kind === 'session') {
    const n = parseInt(fields.number, 10);
    out.number = Number.isFinite(n) ? Math.max(0, Math.min(9999, n)) : null;
  }
  if (kind === 'prep') { text('session', 80); out.pinned = Boolean(fields.pinned); out.done = Boolean(fields.done); }
  if (kind === 'encounter') {
    text('location'); text('difficulty', 40);
    // Party the encounter is built for (XP budget): number of characters and their level.
    const int = (v, lo, hi) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : null; };
    out.partySize = int(fields.partySize, 1, 20);
    out.partyLevel = int(fields.partyLevel, 1, 20);
    out.creatures = Array.isArray(fields.creatures)
      ? fields.creatures.slice(0, 40).map((c) => ({
        name: cleanText(c?.name, 120).trim(),
        count: Math.max(1, Math.min(99, parseInt(c?.count, 10) || 1)),
        ac: cleanText(c?.ac, 20).trim(),
        hp: cleanText(c?.hp, 30).trim(),
        cr: CR_VALUES.has(String(c?.cr ?? '').trim()) ? String(c.cr).trim() : '',
        token: cleanCreatureToken(c?.token),
        ref: c?.ref && typeof c.ref === 'object'
          ? { cat: cleanText(c.ref.cat, 20), id: parseInt(c.ref.id, 10) || 0 }
          : null,
        notes: cleanText(c?.notes, 300).trim()
      })).filter((c) => c.name)
      : [];
  }
  return out;
}

function presentEntry(session, entry) {
  return { ...entry, ownerKey: undefined, canEdit: canEditEntry(session, entry), canDelete: canDeleteEntry(session, entry) };
}

async function handleEntries(req, res, session, segments) {
  const [, id] = segments;
  if (req.method === 'GET' && !id) {
    const url = new URL(req.url, 'http://x');
    const kind = url.searchParams.get('kind');
    const list = store.entriesFor(session.campaignId)
      .filter((e) => (!kind || e.kind === kind) && canSeeEntry(session, e))
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .map((e) => presentEntry(session, e));
    return sendJson(res, 200, { entries: list });
  }

  if (req.method === 'POST' && !id) {
    const body = await readJson(req);
    const kind = String(body.kind || '');
    if (!canCreateKind(session, kind)) throw httpError(403, 'You cannot add that kind of entry.');
    const player = store.getPlayer(session.playerId);
    const entry = {
      id: newId('e_'),
      campaignId: session.campaignId,
      kind,
      title: cleanText(body.title, 160).trim() || 'Untitled',
      body: cleanText(body.body, 50_000),
      tags: cleanTags(body.tags),
      fields: cleanFields(kind, body.fields),
      secret: isDM(session) && SHARED_KINDS.has(kind) ? Boolean(body.secret) : false,
      ownerKey: kind === 'note' ? ownerKey(session) : null,
      createdBy: { playerId: session.playerId, name: player?.name || '', isDM: isDM(session) },
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    store.addEntry(entry);
    notifyEntries(session, entry.kind);
    return sendJson(res, 201, { entry: presentEntry(session, entry) });
  }

  const entry = id ? store.getEntry(id) : null;
  if (!entry || !canSeeEntry(session, entry)) throw httpError(404, 'Entry not found.');

  if (req.method === 'GET') return sendJson(res, 200, { entry: presentEntry(session, entry) });

  if (!canEditEntry(session, entry)) throw httpError(403, 'Only the author or the DM can change this entry.');

  if (req.method === 'PUT') {
    const body = await readJson(req);
    // Someone else saved it since this person opened it: they get the newer text to combine with theirs.
    if (body.baseUpdatedAt && body.baseUpdatedAt !== entry.updatedAt) {
      return sendJson(res, 409, { error: 'Someone else changed this in the meantime.', entry: presentEntry(session, entry) });
    }
    if (body.title != null) entry.title = cleanText(body.title, 160).trim() || 'Untitled';
    if (body.body != null) entry.body = cleanText(body.body, 50_000);
    if (body.tags != null) entry.tags = cleanTags(body.tags);
    if (body.fields != null) entry.fields = cleanFields(entry.kind, body.fields);
    if (body.secret != null && isDM(session) && SHARED_KINDS.has(entry.kind)) entry.secret = Boolean(body.secret);
    entry.updatedAt = Math.max(Date.now(), (entry.updatedAt || 0) + 1);
    entry.editedBy = { name: isDM(session) ? DM_CHARACTER_NAME : store.getPlayer(session.playerId)?.name || '', isDM: isDM(session) };
    store.save();
    notifyEntries(session, entry.kind);
    return sendJson(res, 200, { entry: presentEntry(session, entry) });
  }

  if (req.method === 'DELETE') {
    if (!canDeleteEntry(session, entry)) throw httpError(403, 'Only the author or the DM can delete this entry.');
    store.removeEntry(entry.id);
    notifyEntries(session, entry.kind);
    return sendJson(res, 200, { ok: true });
  }

  throw httpError(405, 'Method not allowed.');
}

function cleanTags(tags) {
  const list = Array.isArray(tags) ? tags : String(tags ?? '').split(',');
  return [...new Set(list.map((t) => cleanText(t, 40).trim()).filter(Boolean))].slice(0, 20);
}

function importableFrom(session, sourceCampaignId) {
  return store.entriesFor(sourceCampaignId).filter((e) => {
    if (e.kind === 'note') return e.ownerKey === ownerKey(session);
    return true;
  });
}

// ---------------------------------------------------------------------------
// HTTP routing
// ---------------------------------------------------------------------------

async function handleApi(req, res, pathname) {
  const segments = pathname.replace(/^\/api\//, '').split('/').filter(Boolean);
  const [resource, sub] = segments;

  // ---- players ----
  if (resource === 'players') {
    if (req.method === 'GET') return sendJson(res, 200, { players: store.listPlayers(), notices: store.notices, dmPassword: dmPassword.required() });
    if (req.method === 'POST') {
      if (!mayJoin(clientAddress(req))) throw httpError(429, 'Too many tries at once. Wait a minute.');
      const body = await readJson(req);
      return sendJson(res, 201, { player: store.createPlayer(body.name) });
    }
  }

  if (resource === 'players' && sub && req.method === 'DELETE') {
    const player = store.getPlayer(sub);
    if (!player) throw httpError(404, 'Unknown player.');
    // Whoever has the link reaches this screen, so with a DM password only the DM can remove someone.
    if (!isDM(sessionFrom(req))) {
      const problem = dmPassword.check((await readJson(req)).password, clientAddress(req));
      if (problem) throw httpError(403, problem);
    }
    const deleteCharacters = new URL(req.url, 'http://x').searchParams.get('characters') === 'delete';
    // Clear the sheet service first, so a failure there leaves the player intact to retry.
    const result = await sheetsRequest({ playerId: player.id, campaignId: '' }, 'DELETE',
      `/api/internal/users?username=${encodeURIComponent(player.name)}&characters=${deleteCharacters ? 'delete' : 'keep'}`,
      { role: 'dm', internal: true });
    if (result.status !== 200) throw httpError(502, 'The character-sheet service could not remove that player. Nothing was changed.');
    const removed = store.removePlayer(player.id, result.body.deleted_characters || []);
    const campaigns = new Set();
    for (const ws of wss.clients) {
      if (!removed.some((r) => r.token === ws.token)) continue;
      campaigns.add(removed.find((r) => r.token === ws.token).campaignId);
      send(ws, { type: 'removed' });
      ws.close();
    }
    for (const id of campaigns) if (id) { broadcastPresence(id); notifyCampaign(id, { type: 'characters' }); }
    return sendJson(res, 200, {
      ok: true,
      deletedCharacters: (result.body.deleted_characters || []).length,
      keptCharacters: result.body.kept_characters || 0
    });
  }

  // ---- deleting a campaign (its DM, typing its name to confirm) ----
  if (resource === 'campaigns' && sub && req.method === 'DELETE') {
    const session = requireSession(req, { character: true });
    if (!isDM(session) || session.campaignId !== sub) throw httpError(403, 'Only the Dungeon Master of a campaign can delete it, from inside it.');
    const campaign = store.getCampaign(sub);
    if (!campaign) throw httpError(404, 'Unknown campaign.');
    const body = await readJson(req);
    if (String(body.name || '').trim().toLowerCase() !== campaign.name.trim().toLowerCase()) {
      throw httpError(400, 'Type the campaign\'s name exactly to delete it.');
    }
    const moveTo = String(body.moveTo || '');
    if (moveTo && (moveTo === sub || !store.getCampaign(moveTo))) throw httpError(400, 'Choose another campaign for the characters.');
    // Characters first (the sheet service), so a failure there leaves the campaign untouched.
    const result = await sheetsRequest(session, 'DELETE',
      `/api/internal/campaign?campaign_id=${encodeURIComponent(sub)}&move_to=${encodeURIComponent(moveTo)}`,
      { role: 'dm', internal: true });
    if (result.status !== 200) throw httpError(502, 'The character-sheet service could not handle the characters. Nothing was deleted.');
    const characters = Array.isArray(result.body.characters) ? result.body.characters : [];
    const removed = store.removeCampaign(sub, { characters, movedTo: moveTo });
    for (const ws of wss.clients) {
      if (!removed.tokens.includes(ws.token)) continue;
      send(ws, { type: 'campaignDeleted', name: campaign.name });
      ws.close();
    }
    return sendJson(res, 200, { ok: true, backup: removed.backup, characters: characters.length, moved: Boolean(moveTo) });
  }

  // ---- campaigns ----
  if (resource === 'campaigns') {
    if (req.method === 'GET') return sendJson(res, 200, { campaigns: store.listCampaigns() });
    if (req.method === 'POST') {
      const session = requireSession(req, { campaign: false });
      const body = await readJson(req);
      return sendJson(res, 201, { campaign: store.createCampaign(body.name, session.playerId) });
    }
  }

  // ---- session ----
  if (resource === 'session' && !sub) {
    if (req.method === 'GET') return sendJson(res, 200, { session: publicSession(sessionFrom(req)) });
    if (req.method === 'POST') {
      const body = await readJson(req);
      const player = store.getPlayer(String(body.playerId || ''));
      if (!player) throw httpError(404, 'Unknown player.');
      const existing = sessionFrom(req);
      const values = { playerId: player.id, campaignId: null, role: null, characterId: null, characterName: null };
      let token = existing?.token;
      if (token) store.updateSession(token, values);
      else {
        if (!mayJoin(clientAddress(req))) throw httpError(429, 'Too many tries at once. Wait a minute.');
        token = store.createSession(values);
      }
      setSessionCookie(req, res, token);
      return sendJson(res, 200, { session: publicSession(store.getSession(token)) });
    }
    if (req.method === 'DELETE') {
      const existing = sessionFrom(req);
      if (existing) store.deleteSession(existing.token);
      setSessionCookie(req, res, '');
      return sendJson(res, 200, { ok: true });
    }
  }

  if (resource === 'session' && sub === 'campaign' && req.method === 'POST') {
    const session = requireSession(req, { campaign: false });
    const body = await readJson(req);
    const campaign = store.getCampaign(String(body.campaignId || ''));
    if (!campaign) throw httpError(404, 'Unknown campaign.');
    store.updateSession(session.token, { campaignId: campaign.id, role: null, characterId: null, characterName: null });
    return sendJson(res, 200, { session: publicSession(store.getSession(session.token)) });
  }

  if (resource === 'session' && sub === 'character' && req.method === 'POST') {
    const session = requireSession(req);
    const body = await readJson(req);
    if (body.dm) {
      const problem = dmPassword.check(body.password, clientAddress(req));
      if (problem) throw httpError(403, problem);
      store.updateSession(session.token, {
        role: 'dm', characterId: null, characterName: DM_CHARACTER_NAME, dmKey: dmPassword.keyFor(session.token)
      });
    } else {
      const id = parseInt(body.characterId, 10);
      if (!id) throw httpError(400, 'Choose a character.');
      const result = await sheetsRequest(session, 'GET', `/api/characters/${id}`, { role: 'user' });
      if (result.status !== 200) throw httpError(403, 'That character is not yours in this campaign.');
      store.updateSession(session.token, {
        role: 'player',
        characterId: id,
        characterName: result.body.character?.name || 'Adventurer'
      });
    }
    broadcastPresence(session.campaignId);
    return sendJson(res, 200, { session: publicSession(store.getSession(session.token)) });
  }

  // ---- characters (player's own, during character selection) ----
  if (resource === 'characters' && req.method === 'GET') {
    const session = requireSession(req);
    const url = new URL(req.url, 'http://x');
    const all = url.searchParams.get('all') === '1' && isDM(session);
    const result = await sheetsRequest(session, 'GET', `/api/characters${all ? '' : '?mine=1'}`, {
      role: all ? 'dm' : 'user'
    });
    if (result.status !== 200) throw httpError(result.status, 'Could not load characters.');
    return sendJson(res, 200, result.body);
  }

  if (resource === 'characters' && sub && req.method === 'DELETE') {
    const session = requireSession(req);
    const id = parseInt(sub, 10);
    const result = await sheetsRequest(session, 'DELETE', `/api/characters/${id}`, {
      role: isDM(session) ? 'dm' : 'user'
    });
    if (result.status !== 200) throw httpError(result.status === 404 ? 404 : 403, 'Could not delete that character.');
    store.forgetCharacter(id);
    notifyCampaign(session.campaignId, { type: 'characters' });
    return sendJson(res, 200, { ok: true });
  }

  // ---- entries ----
  if (resource === 'entries') {
    const session = requireSession(req, { character: true });
    return handleEntries(req, res, session, segments);
  }

  // ---- import from another campaign (DM) ----
  if (resource === 'import') {
    const session = requireSession(req, { character: true });
    if (!isDM(session)) throw httpError(403, 'Only the Dungeon Master can import campaign data.');
    if (req.method === 'GET' && sub) {
      if (!store.getCampaign(sub)) throw httpError(404, 'Unknown campaign.');
      const entries = importableFrom(session, sub).map((e) => ({
        id: e.id, kind: e.kind, title: e.title, secret: e.secret, updatedAt: e.updatedAt
      }));
      return sendJson(res, 200, { entries });
    }
    if (req.method === 'POST') {
      const body = await readJson(req);
      const source = String(body.sourceCampaignId || '');
      if (!store.getCampaign(source) || source === session.campaignId) throw httpError(400, 'Choose a different campaign to import from.');
      const wanted = new Set(Array.isArray(body.entryIds) ? body.entryIds : []);
      const player = store.getPlayer(session.playerId);
      let count = 0;
      const kinds = new Set();
      for (const e of importableFrom(session, source)) {
        if (!wanted.has(e.id)) continue;
        store.addEntry({
          ...structuredClone(e),
          id: newId('e_'),
          campaignId: session.campaignId,
          ownerKey: e.kind === 'note' ? ownerKey(session) : null,
          createdBy: { playerId: session.playerId, name: player?.name || '', isDM: true },
          importedFrom: source,
          updatedAt: Date.now()
        });
        kinds.add(e.kind);
        count++;
      }
      for (const kind of kinds) notifyEntries(session, kind);
      return sendJson(res, 200, { imported: count });
    }
  }

  // ---- roll history ----
  if (resource === 'rolls') {
    const session = requireSession(req, { character: true });
    if (req.method === 'GET') {
      // Hidden rolls: only the DM and whoever rolled see them.
      const rolls = store.rollsFor(session.campaignId)
        .filter((r) => !r.hidden || isDM(session) || r.roller?.playerId === session.playerId).slice(-200);
      return sendJson(res, 200, { rolls });
    }
    if (req.method === 'DELETE') {
      if (!isDM(session)) throw httpError(403, 'Only the Dungeon Master can clear the roll history.');
      store.clearRolls(session.campaignId);
      notifyCampaign(session.campaignId, { type: 'rollsCleared' });
      return sendJson(res, 200, { ok: true });
    }
  }

  // ---- chat ----
  if (resource === 'chat') {
    const session = requireSession(req, { character: true });
    if (req.method === 'GET') return sendJson(res, 200, { messages: store.chatFor(session.campaignId).slice(-200).map(publicChat) });
    const message = sub ? store.chatFor(session.campaignId).find((m) => m.id === sub) : null;
    if (sub && !message) throw httpError(404, 'That message is already gone.');
    const mine = message?.from.playerId === session.playerId && message.from.isDM === isDM(session);
    if (req.method === 'PUT' && sub) {
      if (!mine) throw httpError(403, 'Only its writer can edit a message.');
      const text = chatText((await readJson(req)).text);
      if (!text) throw httpError(400, 'A message cannot be empty. Delete it instead.');
      if (!store.data.chat.includes(message)) throw httpError(404, 'That message is already gone.'); // deleted meanwhile
      if (text !== message.text) {
        Object.assign(message, { text, edited: true });
        store.save();
        notifyCampaign(session.campaignId, { type: 'chatEdited', id: message.id, text });
      }
      return sendJson(res, 200, { message: publicChat(message) });
    }
    if (req.method === 'DELETE') {
      if (sub) {
        if (!mine && !isDM(session)) throw httpError(403, 'Only its writer or the Dungeon Master can delete a message.');
      } else if (!isDM(session)) throw httpError(403, 'Only the Dungeon Master can clear the chat.');
      store.removeChat(session.campaignId, sub || null);
      notifyCampaign(session.campaignId, { type: 'chatRemoved', id: sub || null });
      return sendJson(res, 200, { ok: true });
    }
  }

  // ---- handouts ----
  if (resource === 'handouts') {
    const session = requireSession(req, { character: true });
    const { campaignId } = session;
    const [, , part, n] = segments;
    const out = await handouts(store, {
      campaignId, dm: isDM(session), uploads: UPLOADS,
      share: () => { for (const c of clientsIn(campaignId)) send(c.ws, { type: 'handouts', handouts: viewHandouts(store, campaignId, isDM(c.session)) }); },
      show: (m) => { for (const c of clientsIn(campaignId)) if (!isDM(c.session)) send(c.ws, { type: 'handoutShow', ...m }); }
    }, { method: req.method, id: sub, part, n, input: () => readJson(req) });
    if (!out.raw) return sendJson(res, 200, out);
    res.writeHead(200, { 'Content-Type': out.type, 'Content-Length': out.raw.length, 'Cache-Control': 'private, max-age=3600' });
    return res.end(out.raw);
  }

  // ---- image uploads (maps, token art) ----
  if (resource === 'upload' && req.method === 'POST') {
    const session = requireSession(req, { character: true });
    const url = new URL(req.url, 'http://x');
    const kind = url.searchParams.get('kind');
    if ((kind === 'map' || kind === 'background' || kind === 'sound' || kind === 'handout' || kind === 'font') && !isDM(session)) throw httpError(403, 'Only the Dungeon Master can upload that.');
    if (kind === 'token' && !session.characterId && !isDM(session)) throw httpError(400, 'Choose a character first.');
    if (!isDM(session) && !mayUpload(session.playerId)) throw httpError(429, 'That is a lot of pictures at once. Wait a few minutes.');
    // The character whose picture this is: the player's own, or the one the DM is changing.
    const wanted = url.searchParams.get('character');
    const tokenOf = kind !== 'token' ? null : !isDM(session) ? session.characterId : wanted ? (await resolveCharacter(session, wanted)).id : null;
    const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (!['map', 'token', 'element', 'background', 'dice', 'sound', 'handout', 'font'].includes(kind)) throw httpError(400, 'Unknown upload kind.');
    if (kind === 'font' && !FONT_TYPES[type]) throw httpError(415, 'Please choose a font file: WOFF2, WOFF, TTF or OTF.');
    if (kind === 'sound' && !SOUND_TYPES[type]) throw httpError(415, 'Please choose an MP3, OGG, WAV, M4A, AAC or FLAC sound.');
    if (kind === 'handout' && !HANDOUT_TYPES[type]) throw httpError(415, 'Please choose a picture (PNG, JPEG, WebP, GIF), a PDF or a Word file (.docx).');
    if (kind === 'sound' || kind === 'handout' || ((kind === 'background' || kind === 'map') && VIDEO_TYPES[type])) {
      const what = kind === 'sound' ? 'sound' : kind === 'handout' ? 'file' : 'video';
      const types = { sound: SOUND_TYPES, handout: HANDOUT_TYPES }[kind] || VIDEO_TYPES;
      const limit = VIDEO_LIMIT_MB * 1024 * 1024;
      if (Number(req.headers['content-length']) > limit) throw httpError(413, `That ${what} is too large (limit ${VIDEO_LIMIT_MB} MB).`);
      await mkdir(UPLOADS, { recursive: true });
      const name = `${{ map: 'mapv', background: 'bgv', sound: 'snd', handout: 'hnd' }[kind]}_${crypto.randomBytes(8).toString('hex')}${types[type]}`;
      const full = path.join(UPLOADS, name);
      let size = 0;
      try {
        await pipeline(req, async function* measured(source) {
          for await (const chunk of source) {
            size += chunk.length;
            if (size > limit) throw httpError(413, `That ${what} is too large (limit ${VIDEO_LIMIT_MB} MB).`);
            yield chunk;
          }
        }, createWriteStream(full));
      } catch (error) {
        await unlink(full).catch(() => {});
        throw error;
      }
      if (!size) { await unlink(full).catch(() => {}); throw httpError(400, 'Empty upload.'); }
      return sendJson(res, 201, { url: `/uploads/${name}` });
    }
    const ext = kind === 'font' ? FONT_TYPES[type] : IMAGE_TYPES[type];
    if (!ext) throw httpError(415, kind === 'background' || kind === 'map' ? 'Please choose a PNG, JPEG, WebP or GIF image, or an MP4 or WebM video.' : 'Please choose a PNG, JPEG, WebP or GIF image.');
    const limit = (kind === 'map' || kind === 'background' ? 40 : kind === 'element' ? 20 : kind === 'font' ? FONT_LIMIT_MB : 8) * 1024 * 1024;
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) throw httpError(413, `That ${kind === 'font' ? 'font' : 'image'} is too large (limit ${Math.round(limit / 1048576)} MB).`);
      chunks.push(chunk);
    }
    if (!size) throw httpError(400, 'Empty upload.');
    if (kind === 'font' && !isFont(Buffer.concat(chunks))) throw httpError(415, 'That file is not a font.');
    await mkdir(UPLOADS, { recursive: true });
    const name = `${{ map: 'map', token: 'tok', element: 'img', background: 'bg', dice: 'dice', font: 'font' }[kind]}_${crypto.randomBytes(8).toString('hex')}${ext}`;
    await writeFile(path.join(UPLOADS, name), Buffer.concat(chunks));
    const fileUrl = `/uploads/${name}`;
    if (kind === 'token' && tokenOf) {
      // Kept in the character's saved images and used straight away.
      const gallery = (store.data.tokenGallery[tokenOf] ||= []);
      gallery.unshift({ url: fileUrl, at: Date.now() });
      if (gallery.length > 24) gallery.length = 24;
      combat.onTokenImage(session.campaignId, tokenOf, fileUrl);
    }
    return sendJson(res, 201, { url: fileUrl });
  }

  // ---- campaign background image and colour theme (DM) ----
  if (resource === 'campaign' && sub === 'background' && (req.method === 'PUT' || req.method === 'DELETE')) {
    const session = requireSession(req, { character: true });
    if (!isDM(session)) throw httpError(403, 'Only the Dungeon Master can change the background.');
    const campaign = store.getCampaign(session.campaignId);
    if (req.method === 'DELETE') {
      campaign.background = null;
    } else {
      const body = await readJson(req);
      const url = String(body.url || '');
      if (!/^\/uploads\/bg_[a-f0-9]+\.(png|jpg|webp|gif)$/.test(url)) throw httpError(400, 'Upload the image first.');
      // A video background keeps a still picture from it too: shown until the video can play,
      // where videos cannot play, and on the sign-in screens.
      const video = body.video == null ? null : String(body.video);
      if (video && !/^\/uploads\/bgv_[a-f0-9]+\.(mp4|webm)$/.test(video)) throw httpError(400, 'Upload the video first.');
      campaign.background = { url, ...(video ? { video } : {}), theme: cleanTheme(body.theme), at: Date.now() };
    }
    store.save();
    notifyCampaign(campaign.id, campaignStyleOf(campaign));
    return sendJson(res, 200, { background: campaign.background || null });
  }

  // ---- campaign colours: from the tabletop picture, a ready-made theme, or two picked colours (DM) ----
  if (resource === 'campaign' && sub === 'look' && req.method === 'PUT') {
    const session = requireSession(req, { character: true });
    if (!isDM(session)) throw httpError(403, 'Only the Dungeon Master can change the colours.');
    const campaign = store.getCampaign(session.campaignId);
    const body = await readJson(req);
    const mode = ['auto', 'preset', 'custom'].includes(body.mode) ? body.mode : 'auto';
    if (mode === 'auto') {
      campaign.look = null;
    } else {
      const theme = cleanTheme(body.theme);
      if (!theme) throw httpError(400, 'That colour theme is not complete.');
      const colors = {};
      if (mode === 'custom' && body.colors && typeof body.colors === 'object') {
        for (const [k, v] of Object.entries(body.colors).slice(0, 20)) {
          if (/^[a-zA-Z0-9]{1,20}$/.test(k) && /^#[0-9a-f]{6}$/i.test(String(v || ''))) colors[k] = String(v).toLowerCase();
        }
      }
      campaign.look = {
        mode,
        preset: String(body.preset || '').replace(/[^a-z]/g, '').slice(0, 20) || null,
        colors: mode === 'custom' ? colors : null,
        theme
      };
    }
    store.save();
    notifyCampaign(campaign.id, campaignStyleOf(campaign));
    return sendJson(res, 200, { look: campaign.look || null });
  }

  // ---- campaign fonts (DM) ----
  if (resource === 'campaign' && sub === 'fonts' && req.method === 'PUT') {
    const session = requireSession(req, { character: true });
    if (!isDM(session)) throw httpError(403, 'Only the Dungeon Master can change the fonts.');
    const campaign = store.getCampaign(session.campaignId);
    campaign.fonts = cleanFonts(await readJson(req));
    store.save();
    notifyCampaign(campaign.id, campaignStyleOf(campaign));
    return sendJson(res, 200, { fonts: campaign.fonts });
  }

  // ---- a character's saved token pictures ----
  if (resource === 'token-images') {
    const session = requireSession(req, { character: true });
    const wanted = new URL(req.url, 'http://x').searchParams.get('character');
    const cid = !isDM(session) ? session.characterId : wanted ? (await resolveCharacter(session, wanted)).id : null;
    if (!cid) throw httpError(400, 'Choose a character first.');
    const gallery = (store.data.tokenGallery[cid] ||= []);
    // Older single pictures join the saved list the first time it is opened.
    const current = store.data.tokenImages[cid] || null;
    if (current && !gallery.some((g) => g.url === current)) gallery.push({ url: current, at: Date.now() });
    const reply = () => sendJson(res, 200, { active: store.data.tokenImages[cid] || null, images: gallery });
    if (req.method === 'GET') return reply();
    const body = await readJson(req);
    const url = body.url == null ? null : String(body.url);
    if (url !== null && !gallery.some((g) => g.url === url)) throw httpError(404, 'That picture is not in your saved images.');
    if (req.method === 'PUT') {
      combat.onTokenImage(session.campaignId, cid, url);
      store.save();
      return reply();
    }
    if (req.method === 'DELETE' && url) {
      store.data.tokenGallery[cid] = gallery.filter((g) => g.url !== url);
      if (store.data.tokenImages[cid] === url) combat.onTokenImage(session.campaignId, cid, null);
      store.save();
      return sendJson(res, 200, { active: store.data.tokenImages[cid] || null, images: store.data.tokenGallery[cid] });
    }
  }

  // ---- saved dice rolls, kept per character (the DM keeps one list per campaign) ----
  // ---- a player's own dice design ----
  if (resource === 'dice-design') {
    const session = requireSession(req, { campaign: false });
    store.data.diceDesigns ||= {};
    if (req.method === 'GET') return sendJson(res, 200, { design: store.data.diceDesigns[session.playerId] || null });
    if (req.method === 'PUT') {
      const body = await readJson(req);
      const design = cleanDiceDesign(body.design);
      if (!design) throw httpError(400, 'Expected a dice design.');
      store.data.diceDesigns[session.playerId] = design;
      store.save();
      return sendJson(res, 200, { design });
    }
  }

  if (resource === 'saved-rolls') {
    const session = requireSession(req, { character: true });
    const key = session.characterId ? `c:${session.characterId}` : `dm:${session.campaignId}:${session.playerId}`;
    store.data.savedRolls ||= {};
    if (req.method === 'GET') return sendJson(res, 200, { rolls: store.data.savedRolls[key] || [] });
    if (req.method === 'PUT') {
      const body = await readJson(req);
      if (!Array.isArray(body.rolls)) throw httpError(400, 'Expected a list of saved rolls.');
      if (body.rolls.length > 60) throw httpError(400, 'Keep it to 60 saved rolls or fewer.');
      const rolls = body.rolls.map((r) => {
        const name = String(r?.name || '').trim().slice(0, 60);
        const expr = String(r?.expr || '').replace(/\s+/g, '').slice(0, 120);
        if (!name) throw httpError(400, 'Every saved roll needs a name.');
        try {
          const parsed = parseRollRequest(expr);
          expandDiceTerms(parseExpression(parsed.expression), 'check', 1);
        } catch (e) {
          throw httpError(400, `${name}: ${e.message}`);
        }
        return { id: /^[a-z0-9]{4,20}$/i.test(r?.id || '') ? r.id : newId(), name, expr };
      });
      store.data.savedRolls[key] = rolls;
      store.save();
      return sendJson(res, 200, { rolls });
    }
  }

  // ---- default token look of a compendium monster (DM): used whenever that monster is added to the board ----
  if (resource === 'monster-tokens') {
    const session = requireSession(req, { character: true });
    if (!isDM(session)) throw httpError(403, 'Only the Dungeon Master can do that.');
    store.data.monsterTokens ||= {};
    const prefix = `${session.campaignId}:`;
    if (req.method === 'GET' && !sub) {
      const url = new URL(req.url, 'http://x');
      const ids = String(url.searchParams.get('ids') || '').split(',').map((x) => parseInt(x, 10)).filter((x) => x > 0).slice(0, 200);
      const tokens = {};
      for (const id of ids) if (store.data.monsterTokens[prefix + id]) tokens[id] = store.data.monsterTokens[prefix + id];
      return sendJson(res, 200, { tokens });
    }
    const id = parseInt(sub, 10);
    if (!(id > 0)) throw httpError(404, 'Not found.');
    if (req.method === 'PUT') {
      const body = await readJson(req);
      const token = cleanCreatureToken(body.token);
      if (token) store.data.monsterTokens[prefix + id] = token;
      else delete store.data.monsterTokens[prefix + id];
      store.save();
      return sendJson(res, 200, { token });
    }
  }

  // ---- notes the DM adds to the end of a compendium entry (a monster's stat block, a spell, ...) ----
  if (resource === 'compendium-notes') {
    const session = requireSession(req, { character: true });
    const cat = segments[1];
    const id = parseInt(segments[2], 10);
    if (!['spells', 'monsters', 'items', 'feats', 'rules', 'species', 'backgrounds'].includes(cat) || !(id > 0)) throw httpError(404, 'Not found.');
    store.data.compendiumNotes ||= {};
    const key = `${session.campaignId}:${cat}:${id}`;
    if (req.method === 'GET') {
      const note = store.data.compendiumNotes[key] || null;
      return sendJson(res, 200, { note: note && (isDM(session) || note.shared) ? note : null });
    }
    if (req.method === 'PUT') {
      if (!isDM(session)) throw httpError(403, 'Only the Dungeon Master can write these notes.');
      const body = await readJson(req);
      const text = String(body.text ?? '').replace(/\r\n/g, '\n').slice(0, 20000).trim();
      if (!text) delete store.data.compendiumNotes[key];
      else store.data.compendiumNotes[key] = { text, shared: Boolean(body.shared), updatedAt: Date.now() };
      store.save();
      notifyCampaign(session.campaignId, { type: 'compendiumNote', cat, id });
      return sendJson(res, 200, { note: store.data.compendiumNotes[key] || null });
    }
  }

  // ---- combat state ----
  if (resource === 'combat' && req.method === 'GET') {
    const session = requireSession(req, { character: true });
    return sendJson(res, 200, { combat: combat.view(session.campaignId, session) });
  }

  // ---- presence ----
  if (resource === 'presence' && req.method === 'GET') {
    const session = requireSession(req);
    return sendJson(res, 200, { users: presenceFor(session.campaignId) });
  }

  throw httpError(404, 'Not found.');
}

const SHEETS_LIMIT = 8 * 1024 * 1024; // the same as MAX_CONTENT_LENGTH in sheets/app.py

// Proxy /cs/* to the character-sheet service with trusted identity headers.
function proxySheets(req, res, pathname) {
  const session = sessionFrom(req);
  if (!session || !store.getPlayer(session.playerId) || !session.campaignId) {
    res.writeHead(401, { 'Content-Type': 'text/plain' });
    res.end('Sign in to view character sheets.');
    return;
  }
  if (Number(req.headers['content-length']) > SHEETS_LIMIT) {
    res.writeHead(413, { 'Content-Type': 'text/plain', Connection: 'close' });
    return res.end('That is too much text to save at once.');
  }
  const player = store.getPlayer(session.playerId);
  // Forward the address still encoded: a decoded one ("Death Knight") is refused by Node.
  const raw = new URL(req.url, 'http://x');
  const target = raw.pathname.slice('/cs'.length) || '/';
  const search = raw.search;
  const headers = { ...req.headers };
  for (const key of Object.keys(headers)) {
    // Also spelled with underscores: Python reads x_oracle_role as the same name.
    if (/^x[-_](oracle|forwarded)[-_]/.test(key)) delete headers[key];
  }
  Object.assign(headers, {
    'x-oracle-user': encodeURIComponent(player.name),
    'x-oracle-key': SHEETS_KEY,
    'x-oracle-role': isDM(session) ? 'dm' : 'user',
    'x-oracle-campaign': session.campaignId,
    'x-forwarded-prefix': '/cs',
    'x-forwarded-host': req.headers.host || `localhost:${PORT}`,
    'x-forwarded-proto': 'http',
    'x-forwarded-for': req.socket.remoteAddress || ''
  });
  delete headers.cookie;

  const upstream = http.request({
    host: '127.0.0.1',
    port: SHEETS_PORT,
    method: req.method,
    path: target + search,
    headers
  }, (up) => {
    // These are about the line between the two services; the browser keeps its own open for the next page.
    for (const key of ['connection', 'keep-alive', 'transfer-encoding', 'server', 'date']) delete up.headers[key];
    const pack = up.statusCode === 200 && req.method !== 'HEAD' && !up.headers['content-encoding'] && accepts(req, 'gzip')
      && /^(text\/|application\/(json|javascript))/.test(up.headers['content-type'] || '') && !(Number(up.headers['content-length']) < 1024);
    if (pack) {
      const { 'content-length': _, ...headers } = up.headers;
      if (headers.etag && !headers.etag.startsWith('W/')) headers.etag = `W/${headers.etag}`;
      headers.vary = [headers.vary, 'Accept-Encoding'].filter(Boolean).join(', ');
      res.writeHead(200, { ...headers, 'content-encoding': 'gzip' });
      pipeline(up, zlib.createGzip({ level: 5 }), res).catch(() => res.destroy());
    } else {
      res.writeHead(up.statusCode || 502, up.headers);
      pipeline(up, res).catch(() => res.destroy());
    }
    up.on('end', () => {
      // Let other people at the table know a sheet changed so their open view refreshes.
      if (req.method !== 'GET' && (up.statusCode || 500) < 400) {
        const match = target.match(/^\/(?:character|api\/characters)\/(\d+)/);
        // HP edits (from the sheet or a battle token) update open sheets in place, including the sender's.
        const vitals = target.match(/^\/character\/(\d+)\/(?:hp|vitals|rest)$/);
        const gone = req.method === 'DELETE' ? target.match(/^\/api\/characters\/(\d+)$/) : target.match(/^\/character\/(\d+)\/delete$/);
        if (gone) store.forgetCharacter(Number(gone[1]));
        if (vitals) return notifyCampaign(session.campaignId, { type: 'vitals', characterId: Number(vitals[1]) });
        notifyCampaign(session.campaignId, {
          type: 'characters',
          characterId: match ? Number(match[1]) : null
        }, session.token);
      }
    });
  });
  upstream.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<p style="font-family:serif;color:#e3bd62;background:#1b1026;padding:2rem">The character-sheet service is starting. Refresh in a moment.</p>');
    } else {
      res.end();
    }
  });
  req.pipe(upstream);
  res.on('close', () => { if (!res.writableFinished && req.method === 'GET') upstream.destroy(); }); // nobody is waiting for the page any more
}

const server = http.createServer(async (req, res) => {
  try {
    let pathname;
    try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch { throw httpError(400, 'Bad address.'); }
    for (const [name, value] of Object.entries(SAFETY)) res.setHeader(name, value);
    if (req.method !== 'GET' && req.method !== 'HEAD' && fromElsewhere(req)) throw httpError(403, 'That came from another website.');
    if (pathname === '/cs' || pathname.startsWith('/cs/')) return proxySheets(req, res, pathname);
    if (pathname.startsWith('/api/')) return await handleApi(req, res, pathname);
    if (req.method !== 'GET' && req.method !== 'HEAD') throw httpError(405, 'Method not allowed.');
    if (pathname.startsWith('/shared/')) return await serveStatic(res, SHARED, pathname.slice('/shared/'.length), req);
    if (pathname.startsWith('/uploads/')) {
      if (!sessionFrom(req)) throw httpError(401, 'Sign in first.');
      return await serveStatic(res, UPLOADS, pathname.slice('/uploads/'.length), req);
    }
    return await serveStatic(res, PUBLIC, pathname.slice(1), req);
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error(error);
    // What went wrong inside is for the window of the person who runs the table, not for the browser.
    if (!res.headersSent) sendJson(res, status, { error: error.status ? error.message : 'Something went wrong on the server. Try again.' });
    else res.destroy();
  }
});
server.on('clientError', (error, socket) => {
  if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
  else socket.destroy();
});

// ---------------------------------------------------------------------------
// Realtime
// ---------------------------------------------------------------------------

const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });
const pendingRolls = new Map();
let nextRoll = 1;

// A big tabletop video over a slow connection can take a while to upload (Node's default is 5 minutes).
server.requestTimeout = 30 * 60 * 1000;

server.on('upgrade', (req, socket, head) => {
  socket.on('error', () => socket.destroy());
  if (String(req.url).split('?')[0] !== '/ws') return socket.destroy();
  if (fromElsewhere(req)) {
    socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
    return socket.destroy();
  }
  const session = sessionFrom(req);
  if (!session || !session.campaignId || !session.role) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    return socket.destroy();
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    ws.token = session.token;
    wss.emit('connection', ws, req);
  });
});

// A character of the DM's campaign, with the player it belongs to (null when that player is gone).
async function resolveCharacter(session, id) {
  const result = await sheetsRequest(session, 'GET', '/api/characters', { role: 'dm' });
  if (result.status !== 200) throw httpError(502, 'Could not load characters.');
  const c = result.body.characters.find((x) => x.id === Number(id));
  if (!c) throw httpError(404, 'That character is not in this campaign.');
  const owner = String(c.owner || '').toLowerCase();
  return { id: c.id, name: c.name, ownerPlayerId: store.data.players.find((p) => p.name.toLowerCase() === owner)?.id || null };
}

// The DM puts a player's token on the board (or back on it).
async function placePlayerToken(ws, session, message) {
  try {
    const character = await resolveCharacter(session, message.token.characterId);
    const now = liveSession(ws);
    if (!now || !isDM(now) || now.campaignId !== session.campaignId) return;
    combat.handle({ ...now, ws }, { ...message, character }, store.getPlayer(now.playerId));
  } catch (error) {
    send(ws, { type: 'error', message: error.message, context: 'combat' });
  }
}

const combat = createCombat({ store, clientsIn, send, isDM });

function liveSession(ws) {
  return checkedSession(ws.token);
}

function clientsIn(campaignId) {
  const out = [];
  for (const ws of wss.clients) {
    if (ws.readyState !== 1) continue;
    const session = liveSession(ws);
    if (session && session.campaignId === campaignId && session.role) out.push({ ws, session });
  }
  return out;
}

function send(ws, message) {
  if (ws.readyState !== 1) return;
  // A connection that takes nothing in would pile up here: it is dropped, and gets everything afresh when it is back.
  if (ws.bufferedAmount > 32 * 1024 * 1024) return ws.terminate();
  ws.send(JSON.stringify(message));
}

function notifyCampaign(campaignId, message, exceptToken = null, filter = null) {
  for (const { ws, session } of clientsIn(campaignId)) {
    if (exceptToken && session.token === exceptToken) continue;
    if (filter && !filter(session)) continue;
    send(ws, message);
  }
}

function notifyEntries(session, kind) {
  notifyCampaign(session.campaignId, { type: 'entries', kind });
}

function presenceFor(campaignId) {
  const seen = new Map();
  for (const { session } of clientsIn(campaignId)) {
    const player = store.getPlayer(session.playerId);
    const key = `${session.playerId}:${session.role}:${session.characterId}`;
    if (!seen.has(key)) {
      seen.set(key, {
        playerName: player?.name || '?',
        characterName: session.characterName || '',
        isDM: session.role === 'dm'
      });
    }
  }
  return [...seen.values()].sort((a, b) => (b.isDM - a.isDM) || a.playerName.localeCompare(b.playerName));
}

function broadcastPresence(campaignId) {
  notifyCampaign(campaignId, { type: 'presence', users: presenceFor(campaignId) });
}

function handleRoll(ws, session, request) {
  if (!mayRoll(session.token)) throw new Error('Too many rolls at once. Wait a moment.');
  const player = store.getPlayer(session.playerId);
  const { expression: inner, hidden } = parseRollRequest(request.expression);
  const terms = parseExpression(inner);
  const rollId = `roll-${Date.now().toString(36)}-${String(nextRoll++).padStart(4, '0')}`;
  const rollSeed = crypto.randomBytes(4).readUInt32LE(0) >>> 0;
  const expanded = expandDiceTerms(terms, rollId, rollSeed);
  let skin = SKINS.has(String(request.skin)) ? String(request.skin) : 'red';
  // Custom dice: everyone draws them from the roller's saved design. The way the dice fade away
  // (style and colour) is the roller's choice too, whichever dice they roll.
  const saved = cleanDiceDesign(store.data.diceDesigns?.[session.playerId]);
  const design = skin === 'custom' ? saved : null;
  if (skin === 'custom' && !design) skin = 'red';
  const fade = saved ? { style: saved.fadeStyle, color: saved.fadeColor } : null;
  const manifest = {
    type: 'roll',
    rollId,
    expression: formatTerms(terms),
    hidden,
    label: cleanText(request.label, 80).trim(),
    roller: {
      playerId: session.playerId,
      playerName: player?.name || '?',
      characterName: session.characterName || '',
      isDM: isDM(session)
    },
    terms,
    skin,
    ...(design ? { design } : {}),
    ...(fade ? { fade } : {}),
    constantTotal: expanded.constantTotal,
    rollSeed,
    dice: expanded.dice,
    at: Date.now()
  };

  const recipients = (s) => !hidden || s.role === 'dm' || s.token === session.token;
  const pending = { manifest, campaignId: session.campaignId, recipients, token: session.token, spare: null };
  pendingRolls.set(rollId, pending);
  // No browser finished the throw (the tab was hidden, or closed): the server rolls it.
  pending.timer = setTimeout(() => recordRoll(pending, pending.spare || settleDice(manifest, null)), ROLL_WAIT_MS);
  notifyCampaign(session.campaignId, manifest, null, recipients);
  if (!process.env.ORACLE_TUNNEL) console.log(`[roll] ${manifest.roller.playerName}${hidden ? ' (hidden)' : ''}: ${manifest.expression}`);
}

// color: which of the chat colours the writer has, the same in every browser. Everyone at the table
// has their own (they repeat only past ten profiles); the Dungeon Master is always gold.
function publicChat({ campaignId, ...message }) {
  const slot = store.data.players.findIndex((p) => p.id === message.from.playerId);
  return { ...message, from: { ...message.from, color: message.from.isDM || slot < 0 ? null : slot % 10 } };
}

function chatText(value) {
  return String(value ?? '').replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 2000);
}

function handleChat(ws, session, request) {
  const text = chatText(request.text);
  if (!text) return;
  // Nobody types this fast: keeps one browser from flooding the table.
  const now = Date.now();
  ws.chatTimes = (ws.chatTimes || []).filter((t) => now - t < 10_000);
  if (ws.chatTimes.length >= 15) throw new Error('Too many messages at once. Wait a moment.');
  ws.chatTimes.push(now);
  const message = {
    id: newId('m_'),
    campaignId: session.campaignId,
    at: now,
    from: {
      playerId: session.playerId,
      playerName: store.getPlayer(session.playerId)?.name || '?',
      characterName: session.characterName || '',
      isDM: isDM(session)
    },
    text
  };
  store.addChat(message);
  notifyCampaign(session.campaignId, { type: 'chat', message: publicChat(message) });
}

const ROLL_WAIT_MS = 20_000; // for any browser to report how the dice fell
const ROLLER_WAIT_MS = 4_000; // for the roller's own browser, once someone else's has reported

// Works out a roll from what each die shows, the same way the table does. The total is never taken
// from a browser. values: what the dice show, in order, or null to roll them here.
// Returns null if the values do not fit the dice that were thrown.
function settleDice(manifest, values) {
  const groups = new Map();
  for (const d of manifest.dice) {
    if (!groups.has(d.termIndex)) groups.set(d.termIndex, { ...d, count: 0 });
    if (d.role !== 'ones') groups.get(d.termIndex).count++; // a d100 is two dice and one value
  }
  const dice = [];
  const lines = [];
  let total = Number(manifest.constantTotal || 0);
  let at = 0;
  for (const g of groups.values()) {
    const sides = g.termSides === 100 ? 100 : g.sides;
    const sign = g.sign === -1 ? -1 : 1;
    const keep = Math.min(g.keepCount ?? g.count, g.count);
    const results = [];
    for (let i = 0; i < g.count; i++) {
      const v = values ? values[at++] : crypto.randomInt(1, sides + 1);
      if (!Number.isInteger(v) || v < 1 || v > sides) return null;
      results.push(v);
    }
    const ranked = results.map((_, i) => i).sort((a, b) => (g.keepMode === 'lowest' ? results[a] - results[b] : results[b] - results[a]));
    const kept = new Set(g.keepMode === 'all' ? ranked : ranked.slice(0, keep));
    results.forEach((result, i) => {
      dice.push({ dieType: `d${sides}`, result, kept: kept.has(i), sign });
      if (kept.has(i)) total += sign * result;
    });
    const keepText = keep < g.count ? ` keep ${g.keepMode === 'lowest' ? 'lowest' : 'highest'} ${keep}` : '';
    lines.push(`${sign < 0 ? '-' : ''}${g.count}d${sides}${keepText}: [${results.map((v, i) => (kept.has(i) ? String(v) : `${v}×`)).join(', ')}]`);
  }
  if (values && at !== values.length) return null;
  const constants = manifest.terms.filter((t) => t.type === 'constant');
  if (constants.length) lines.push(`Modifier: ${constants.map((t) => `${t.sign < 0 ? '-' : '+'}${t.value}`).join(' ')}`);
  return { total, breakdown: lines.join('\n'), dice };
}

// The roller's own browser decides how their dice fell. Anyone else's report is only kept in case
// the roller's does not come.
function handleRollResult(session, message) {
  const pending = pendingRolls.get(String(message.rollId || ''));
  if (!pending || pending.campaignId !== session.campaignId || !pending.recipients(session)) return;
  const result = settleDice(pending.manifest, Array.isArray(message.dice) ? message.dice.map((d) => d?.result) : []);
  if (!result) return;
  if (session.token === pending.token) return recordRoll(pending, result);
  if (pending.spare) return;
  pending.spare = result;
  clearTimeout(pending.timer);
  pending.timer = setTimeout(() => recordRoll(pending, result), ROLLER_WAIT_MS);
}

function recordRoll(pending, result) {
  const { manifest } = pending;
  if (!pendingRolls.delete(manifest.rollId)) return; // already recorded
  clearTimeout(pending.timer);
  if (!store.getCampaign(pending.campaignId)) return;
  const entry = {
    id: newId('r_'),
    rollId: manifest.rollId,
    campaignId: pending.campaignId,
    at: Date.now(),
    hidden: manifest.hidden,
    label: manifest.label,
    expression: manifest.expression,
    roller: manifest.roller,
    total: result.total,
    breakdown: result.breakdown,
    dice: result.dice
  };
  store.addRoll(entry);
  combat.onRoll(pending.campaignId, entry);
  notifyCampaign(pending.campaignId, { type: 'rollRecorded', roll: entry }, null, pending.recipients);
}

wss.on('connection', (ws) => {
  ws.on('error', () => ws.terminate()); // a broken message or a dropped line ends that connection only
  const session = liveSession(ws);
  if (!session) return ws.close();
  send(ws, { type: 'hello', session: publicSession(session), combat: combat.view(session.campaignId, session), sounds: viewSounds(store, session.campaignId, isDM(session)), handouts: viewHandouts(store, session.campaignId, isDM(session)), ...(isDM(session) && store.notices.length ? { notices: store.notices } : {}) });
  broadcastPresence(session.campaignId);

  ws.on('pong', () => { ws.unanswered = 0; });
  ws.on('message', (raw) => {
    ws.unanswered = 0;
    const current = liveSession(ws);
    if (!current?.role) return ws.close();
    let message;
    try {
      message = JSON.parse(raw.toString());
    } catch {
      return send(ws, { type: 'error', message: 'Invalid message.' });
    }
    if (!message || typeof message !== 'object') return send(ws, { type: 'error', message: 'Invalid message.' });
    try {
      if (message.type === 'roll') handleRoll(ws, current, message);
      else if (message.type === 'rollResult') handleRollResult(current, message);
      else if (message.type === 'combat') {
        delete message.character; // only ever set here
        if (isDM(current) && ['tokenAdd', 'tokenRestore'].includes(message.action) && message.token?.kind === 'player') {
          return placePlayerToken(ws, current, message);
        }
        combat.handle({ ...current, ws }, message, store.getPlayer(current.playerId));
      }
      else if (message.type === 'prop') {
        const campaign = store.getCampaign(current.campaignId);
        if (!isDM(current) || !campaign) return undefined;
        changeTabletop(campaign, message, {
          save: () => store.save(),
          tell: (m, others) => { for (const c of clientsIn(campaign.id)) if (!(others && c.ws === ws)) send(c.ws, m); }
        });
      }
      else if (message.type === 'chat') handleChat(ws, current, message);
      else if (message.type === 'sound') {
        const { campaignId } = current;
        if (!isDM(current) || !store.getCampaign(campaignId)) return undefined;
        changeSounds(store, campaignId, message, {
          tell: (m) => notifyCampaign(campaignId, m),
          share: () => { for (const c of clientsIn(campaignId)) send(c.ws, { type: 'sounds', sounds: viewSounds(store, campaignId, isDM(c.session)) }); }
        });
      }
      else if (message.type === 'ping') send(ws, { type: 'pong' });
    } catch (error) {
      send(ws, { type: 'error', message: error.message, context: message.type });
    }
  });

  ws.on('close', () => {
    const current = liveSession(ws);
    if (current) broadcastPresence(current.campaignId);
  });
});

// Keeps connections alive through proxies and tunnels, and lets go of those that no longer answer (a phone
// that lost its signal never says goodbye).
setInterval(() => {
  for (const ws of wss.clients) {
    if ((ws.unanswered = (ws.unanswered || 0) + 1) > 3) ws.terminate();
    else if (ws.readyState === 1) ws.ping();
  }
}, Number(process.env.ORACLE_PING_MS) || 30_000);

// ---------------------------------------------------------------------------

// Last resort: one bad request or message must never end the game for everyone.
process.on('uncaughtException', (error) => console.error('[server] Kept running after an error:', error));
process.on('unhandledRejection', (error) => console.error('[server] Kept running after an error:', error));

startSheets();
server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`
  Port ${PORT} is already in use. Is Oracle of Ruin already running in another window?
`);
    process.exit(1);
  }
  console.error(error);
  if (!server.listening) process.exit(1);
});

// ---------------------------------------------------------------------------
// Clearing out unused uploads
// ---------------------------------------------------------------------------
// Maps, tabletop pictures and videos, token and board pictures that nothing refers to any more
// (replaced, removed, pushed out of a token gallery) are deleted from this app's own uploads folder
// (data/uploads) and nowhere else: only files the app itself named there (bg_..., map_..., tok_...),
// never anything outside that folder, and never the originals on anyone's device. A file must stay
// unused for a whole day first, so undo keeps working and an upload still in progress is safe.
const UPLOAD_NAME_RE = /^(bg|bgv|map|mapv|tok|img|dice|snd|hnd|font)_[a-f0-9]{16}\.(woff2|woff|ttf|otf|png|jpg|webp|gif|mp4|webm|mp3|ogg|wav|m4a|aac|flac|pdf|docx)$/;
// (The waits can be shortened for testing; normally a day, and a check every 6 hours.)
const UNUSED_GRACE_MS = Number(process.env.ORACLE_UPLOAD_GRACE_MS) || 24 * 60 * 60 * 1000;
const SWEEP_EVERY_MS = Number(process.env.ORACLE_SWEEP_EVERY_MS) || 6 * 60 * 60 * 1000;

async function referencedUploads() {
  const names = new Set();
  const scan = (text) => { for (const m of String(text).matchAll(/\/uploads\/([A-Za-z0-9_.-]+)/g)) names.add(m[1]); };
  scan(JSON.stringify(store.data)); // everything the table holds, all campaigns
  // and whatever is saved on disk, in case something is not loaded
  for (const dir of [DATA_DIR, path.join(DATA_DIR, 'shared')]) {
    let list;
    try { list = await readdir(dir, { withFileTypes: true }); } catch { continue; }
    for (const f of list) {
      if (f.isFile() && /\.json(\.(corrupt|damaged)-\d+)?$/.test(f.name)) scan(await readFile(path.join(dir, f.name), 'utf8').catch(() => ''));
    }
  }
  return names;
}

async function sweepUploads() {
  const base = path.resolve(UPLOADS);
  let list;
  try { list = await readdir(base, { withFileTypes: true }); } catch { return; }
  const used = await referencedUploads();
  const unused = (store.data.unusedUploads ||= {}); // file name -> when it was first seen unused
  const now = Date.now();
  let removed = 0;
  let freed = 0;
  const present = new Set();
  for (const f of list) {
    if (!f.isFile() || !UPLOAD_NAME_RE.test(f.name)) continue; // only our own plain files
    present.add(f.name);
    if (used.has(f.name)) { delete unused[f.name]; continue; }
    unused[f.name] ||= now;
    if (now - unused[f.name] < UNUSED_GRACE_MS) continue;
    const full = path.join(base, f.name);
    if (path.dirname(full) !== base) continue;
    try {
      const info = await lstat(full);
      if (!info.isFile() || now - info.mtimeMs < UNUSED_GRACE_MS) continue;
      if ((await referencedUploads()).has(f.name)) { delete unused[f.name]; continue; } // used again meanwhile
      await unlink(full);
      removed++;
      freed += info.size;
      delete unused[f.name];
    } catch { /* gone already, or in use: try again next time */ }
  }
  for (const name of Object.keys(unused)) if (!present.has(name)) delete unused[name];
  store.save();
  if (removed) console.log(`[uploads] removed ${removed} unused file${removed === 1 ? '' : 's'} (${Math.round(freed / 1048576)} MB)`);
}

setTimeout(() => sweepUploads().catch(() => {}), Number(process.env.ORACLE_SWEEP_DELAY_MS) || 60 * 1000).unref?.();
setInterval(() => sweepUploads().catch(() => {}), SWEEP_EVERY_MS).unref?.();

// Another backup every hour of play, if anything changed.
setInterval(() => {
  if (store.flush()) runBackups(ROOT, DATA_DIR, { quiet: true });
}, Number(process.env.ORACLE_BACKUP_EVERY_MS) || 60 * 60 * 1000).unref?.();

server.listen(PORT, () => {
  const local = `http://localhost:${PORT}`;
  console.log('');
  console.log('  ORACLE OF RUIN');
  console.log(`  On this computer:  ${local}`);
  console.log(`  On your network:   http://<this computer's LAN address>:${PORT}`);
  console.log(`  DM password:       ${dmPassword.required() ? 'on (DMPASSWORD.txt)' : 'not set: anyone can be the DM. Type one in DMPASSWORD.txt'}`);
  console.log('');
  if (process.env.ORACLE_OPEN && process.env.ORACLE_OPEN !== '0') openBrowser(local);
  if (process.env.ORACLE_TUNNEL === '1') tunnelProcess = startTunnel({ root: ROOT, port: PORT, onExit: () => { tunnelProcess = null; } });
});

