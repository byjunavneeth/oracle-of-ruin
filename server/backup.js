// Automatic backups of the data folder: when the table starts, and every hour while it runs.
//
// Each backup is a complete, ordinary copy of data/ in its own dated folder. Uploaded pictures, maps
// and sounds never change once saved, so a new backup shares them with the one before (hard links):
// they take up space once, and deleting an old backup never harms a newer one.
//
// The second place may be a cloud folder, where hard links do not work and every copy is uploaded
// again. There the uploads go once into one folder (POOL) and each backup lists the ones it needs.
//
// Nothing here may stop the game: every problem is reported, never thrown.
import {
  readFileSync, writeFileSync, renameSync, existsSync, mkdirSync, readdirSync, copyFileSync, cpSync, linkSync, rmSync, statSync
} from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const NAME = /^(\d{4}-\d{2}-\d{2}) \d{2}\.\d{2}\.\d{2}( \(damaged\))?$/;
const INFO = 'backup.json'; // written last inside each backup
const PARTIAL = '.unfinished-';
const POOL = 'pictures and sounds';

const KEEP_NEWEST = 10;
const KEEP_DAYS = 14; // the last backup of each of the latest 14 days played
const KEEP_MONTHS = 12; // and of each of the latest 12 months

const { DatabaseSync } = await import('node:sqlite').catch(() => ({})); // Node 22.5 and later

const pad = (n) => String(n).padStart(2, '0');
function stamp(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}.${pad(d.getSeconds())}`;
}

// Every file under dir, as paths relative to it with forward slashes.
function filesIn(dir, base = '') {
  const out = [];
  for (const f of readdirSync(path.join(dir, base), { withFileTypes: true })) {
    const rel = base ? `${base}/${f.name}` : f.name;
    if (f.isDirectory()) out.push(...filesIn(dir, rel));
    else if (f.isFile() && !f.name.endsWith('.tmp')) out.push(rel);
  }
  return out.sort();
}

const isUpload = (rel) => rel.startsWith('uploads/');
const isDatabase = (rel) => rel.endsWith('.sqlite');

// Changes whenever anything in the folder does.
function fingerprint(dir, files) {
  const hash = crypto.createHash('sha256');
  for (const rel of files) {
    const file = path.join(dir, rel);
    hash.update(`${rel}\0${isUpload(rel) ? statSync(file).size : crypto.createHash('sha256').update(readFileSync(file)).digest('hex')}\0`);
  }
  return hash.digest('hex');
}

// A database may be in use, so SQLite makes the copy itself. Returns false if it is damaged.
function copyDatabase(from, to) {
  if (!DatabaseSync) { copyFileSync(from, to); return true; }
  let db;
  try {
    db = new DatabaseSync(from, { readOnly: true });
    db.exec('PRAGMA busy_timeout = 3000');
    db.prepare('VACUUM INTO ?').run(to);
    return true;
  } catch {
    rmSync(to, { force: true });
    copyFileSync(from, to); // keep it as it is: it may still be repairable
    return false;
  } finally {
    try { db?.close(); } catch { /* nothing to close */ }
  }
}

export function listBackups(dir) {
  let names;
  try { names = readdirSync(dir, { withFileTypes: true }).filter((f) => f.isDirectory() && NAME.test(f.name)).map((f) => f.name); } catch { return []; }
  const list = [];
  for (const name of names.sort().reverse()) { // newest first
    try { list.push({ name, damaged: name.endsWith('(damaged)'), ...JSON.parse(readFileSync(path.join(dir, name, INFO), 'utf8')) }); } catch { /* not a finished backup: left alone */ }
  }
  return list;
}

// Which backups to keep. A damaged one never pushes out a good one.
function toKeep(names) {
  const keep = new Set();
  for (const group of [names.filter((n) => !n.endsWith('(damaged)')), names.filter((n) => n.endsWith('(damaged)')).slice(0, 5)]) {
    const newest = [...group].sort().reverse();
    newest.slice(0, KEEP_NEWEST).forEach((n) => keep.add(n));
    for (const [length, count] of [[10, KEEP_DAYS], [7, KEEP_MONTHS]]) {
      const seen = new Set();
      for (const n of newest) {
        const period = n.slice(0, length);
        if (seen.has(period)) continue;
        if (seen.size === count) break;
        seen.add(period);
        keep.add(n);
      }
    }
  }
  return keep;
}

// Backs dataDir up into dir. Returns { name, damaged } or { unchanged: name }.
function backUp(dataDir, dir, now = new Date(), { pool = false } = {}) {
  const files = filesIn(dataDir);
  if (!files.length) return { unchanged: null };
  mkdirSync(dir, { recursive: true });
  for (const f of readdirSync(dir)) if (f.startsWith(PARTIAL)) rmSync(path.join(dir, f), { recursive: true, force: true }); // from a start that was cut short

  const print = fingerprint(dataDir, files);
  const last = listBackups(dir)[0];
  if (last?.fingerprint === print) return { unchanged: last.name };

  const work = path.join(dir, PARTIAL + stamp(now));
  const damaged = [];
  mkdirSync(work, { recursive: true });
  for (const rel of files) {
    const from = path.join(dataDir, rel);
    if (pool && isUpload(rel)) {
      const to = path.join(dir, POOL, rel.slice('uploads/'.length));
      if (existsSync(to) && statSync(to).size === statSync(from).size) continue;
      mkdirSync(path.dirname(to), { recursive: true });
      copyFileSync(from, `${to}.tmp`);
      renameSync(`${to}.tmp`, to);
      continue;
    }
    const to = path.join(work, rel);
    mkdirSync(path.dirname(to), { recursive: true });
    if (isUpload(rel)) {
      const before = last && path.join(dir, last.name, rel);
      if (before && existsSync(before) && statSync(before).size === statSync(from).size) {
        try { linkSync(before, to); continue; } catch { /* a drive without hard links: copy */ }
      }
      copyFileSync(from, to);
    } else if (isDatabase(rel)) {
      if (!copyDatabase(from, to)) damaged.push(rel);
    } else {
      copyFileSync(from, to);
      if (rel === 'vtt.json' || /^shared\/.*\.json$/.test(rel)) {
        try { JSON.parse(readFileSync(to, 'utf8')); } catch { damaged.push(rel); }
      }
    }
  }
  writeFileSync(path.join(work, INFO), JSON.stringify({ app: 'Oracle of Ruin', at: now.toISOString(), files: files.length, fingerprint: print, damagedFiles: damaged, ...(pool ? { pooled: files.filter(isUpload) } : {}) }, null, 2));
  const name = stamp(now) + (damaged.length ? ' (damaged)' : '');
  renameSync(work, path.join(dir, name)); // only a finished backup gets a proper name

  const all = listBackups(dir).map((b) => b.name);
  const keep = toKeep(all);
  for (const old of all) if (!keep.has(old) && old !== name) rmSync(path.join(dir, old), { recursive: true, force: true });
  if (pool) sweepPool(dir);
  return { name, damaged };
}

// Removes pooled files that no backup lists any more. If any backup cannot be read, nothing is removed.
function sweepPool(dir) {
  const at = path.join(dir, POOL);
  if (!existsSync(at)) return;
  const list = listBackups(dir);
  const folders = readdirSync(dir, { withFileTypes: true }).filter((f) => f.isDirectory() && NAME.test(f.name)).length;
  if (list.length !== folders || list.some((b) => !Array.isArray(b.pooled))) return;
  const used = new Set(list.flatMap((b) => b.pooled));
  for (const rel of filesIn(at)) if (!used.has(`uploads/${rel}`)) rmSync(path.join(at, rel), { force: true });
}

// Copies a backup, with its uploads, to a new folder. Stops if anything in it is missing.
export function unpackBackup(dir, backup, to) {
  cpSync(path.join(dir, backup.name), to, { recursive: true });
  rmSync(path.join(to, INFO), { force: true });
  for (const rel of backup.pooled || []) {
    mkdirSync(path.dirname(path.join(to, rel)), { recursive: true });
    copyFileSync(path.join(dir, POOL, rel.slice('uploads/'.length)), path.join(to, rel));
  }
}

// Where backups go: next to the app, so deleting or replacing its folder leaves them alone. A second
// place (another drive, or a folder that syncs to the cloud) can be typed in BACKUPFOLDER.txt.
export function backupFolders(root) {
  const main = process.env.ORACLE_BACKUP_DIR || path.join(path.dirname(root), `${path.basename(root)} backups`);
  let second = '';
  try { second = readFileSync(path.join(root, 'BACKUPFOLDER.txt'), 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/)[0].replace(/^"|"$/g, ''); } catch { /* not used */ }
  return { main, second };
}

// Returns a list of problems, worded for the DM.
export function runBackups(root, dataDir, { quiet = false } = {}) {
  const problems = [];
  const { main, second } = backupFolders(root);
  for (const dir of [main, second].filter(Boolean)) {
    const which = dir === main ? 'backup' : 'second backup';
    try {
      const inside = path.relative(path.resolve(dataDir), path.resolve(dir));
      if (!inside.startsWith('..') && !path.isAbsolute(inside)) throw new Error('the backup folder cannot be inside data');
      if (dir === second && !existsSync(path.dirname(path.resolve(dir)))) throw new Error('the folder in BACKUPFOLDER.txt was not found; is the drive plugged in?');
      const result = backUp(dataDir, dir, new Date(), { pool: dir === second });
      if (result.damaged?.length) problems.push(`Part of the table's data could not be read while backing it up (${result.damaged.join(', ')}). Older backups were kept.`);
      if (!quiet && result.name) console.log(`[backup] Saved ${path.join(dir, result.name)}`);
      if (!quiet && result.unchanged) console.log(`[backup] Nothing has changed since ${path.join(dir, result.unchanged)}`);
    } catch (error) {
      problems.push(`The automatic ${which} did not work: ${error.message}`);
    }
  }
  problems.forEach((p) => console.error(`[backup] ${p}`));
  return problems;
}
