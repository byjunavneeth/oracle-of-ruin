// Puts a backup back: run restore-backup.bat (or: node server/restore.js) with the table closed.
// The data in use now is never deleted; it is moved aside first.
import { existsSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { listBackups, backupFolders, unpackBackup } from './backup.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = process.env.ORACLE_DATA_DIR || path.join(ROOT, 'data');

function inUse(port) {
  return new Promise((resolve) => {
    const s = net.connect({ port, host: '127.0.0.1' });
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('error', () => resolve(false));
  });
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
try {
  if (await inUse(Number(process.env.PORT || 3000)) || await inUse(Number(process.env.ORACLE_SHEETS_PORT || 5057))) {
    throw new Error('The table is running. Close its window first, then try again.');
  }
  const { main, second } = backupFolders(ROOT);
  const list = [main, second].filter(Boolean).flatMap((dir) => listBackups(dir).map((b) => ({ ...b, dir })));
  if (!list.length) throw new Error(`No backups found in ${main}`);

  console.log('\n  Backups, newest first:\n');
  list.forEach((b, i) => console.log(`  ${String(i + 1).padStart(3)}  ${b.name}${b.dir === main ? '' : '   (second folder)'}`));
  const pick = list[Number((await rl.question('\n  Number of the backup to put back (Enter to cancel): ')).trim()) - 1];
  if (!pick) throw new Error('Cancelled. Nothing was changed.');
  const sure = (await rl.question(`  Put the table back to ${pick.name}? What you have now is kept in another folder. Type yes: `)).trim().toLowerCase();
  if (sure !== 'yes') throw new Error('Cancelled. Nothing was changed.');

  // Copy first and swap last, so a problem half way leaves the current data where it is.
  const time = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const incoming = path.join(path.dirname(DATA), `data-before-restore-${time}-incoming`);
  const aside = path.join(path.dirname(DATA), `data-before-restore-${time}`);
  try {
    unpackBackup(pick.dir, pick, incoming);
  } catch (error) {
    rmSync(incoming, { recursive: true, force: true });
    throw new Error(`That backup could not be read, so nothing was changed. ${error.message}`, { cause: error });
  }
  const had = existsSync(DATA);
  if (had) renameSync(DATA, aside);
  try {
    renameSync(incoming, DATA);
  } catch (error) {
    if (had) renameSync(aside, DATA);
    throw error;
  }
  console.log(`\n  Done. The table is back to ${pick.name}.`);
  if (had) console.log(`  What you had before is in ${aside}`);
} catch (error) {
  console.log(`\n  ${error.message}`);
  process.exitCode = 1;
} finally {
  rl.close();
}
