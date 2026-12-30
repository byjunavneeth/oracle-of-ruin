// The Dungeon Master password, typed by the owner into DMPASSWORD.txt next to start.bat.
// The first line that is not empty and does not start with # is the password. No such line (or no
// file) means no password: anyone may choose The Dungeon Master, as before. The file is read again
// when it changes, so a new password works at once and signs out every Dungeon Master.
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const CHECK_EVERY_MS = 1000;
const MAX_WRONG = 5;
const LOCK_MS = 5 * 60 * 1000;

function parse(buffer) {
  // Notepad can save as UTF-16; most editors use UTF-8, some with a byte-order mark.
  const utf16 = buffer[0] === 0xff && buffer[1] === 0xfe;
  const text = buffer.toString(utf16 ? 'utf16le' : 'utf8').replace(/^\uFEFF/, '');
  return text.split(/\r?\n/).map((l) => l.trim()).find((l) => l && !l.startsWith('#')) || '';
}

const digest = (text) => crypto.createHash('sha256').update(text).digest();

// The first half of an IPv6 address, which is what one home gets; any other address as it is.
function block(address) {
  if (!address.includes(':') || address.startsWith('::ffff:')) return address;
  const [front, back] = address.split('::');
  const groups = front.split(':').filter(Boolean);
  if (back !== undefined) while (groups.length < 8 - back.split(':').filter(Boolean).length) groups.push('0');
  return groups.slice(0, 4).join(':');
}

export function createDmPassword(root) {
  const files = process.env.ORACLE_DM_PASSWORD_FILE
    ? [process.env.ORACLE_DM_PASSWORD_FILE]
    : [path.join(root, 'DMPASSWORD.txt'), path.join(root, 'DMPASSWORD')];
  let state = { password: '', broken: false };
  let checkedAt = 0;
  let stamp = null;
  const wrong = new Map(); // who -> { count, until }

  function read() {
    if (Date.now() - checkedAt < CHECK_EVERY_MS) return state;
    checkedAt = Date.now();
    for (const file of files) {
      try {
        const info = statSync(file);
        const now = `${file}:${info.mtimeMs}:${info.size}`;
        if (now !== stamp || state.broken) {
          state = { password: parse(readFileSync(file)), broken: false };
          stamp = now;
        }
        return state;
      } catch (error) {
        if (error.code === 'ENOENT') continue;
        // The file is there but cannot be read: keep the last password, or refuse until it can be.
        if (!state.password) state = { password: '', broken: true };
        return state;
      }
    }
    stamp = null;
    state = { password: '', broken: false };
    return state;
  }

  // Ties a Dungeon Master session to the password it was opened with.
  const keyFor = (token) => (read().password ? digest(`${token}:${read().password}`).toString('hex') : null);

  return {
    required() { const s = read(); return Boolean(s.password) || s.broken; },
    // Is this stored Dungeon Master session still good?
    valid(token, session) {
      const s = read();
      if (s.broken) return false;
      return !s.password || session.dmKey === keyFor(token);
    },
    keyFor,
    // Checks a typed password. Returns null when it is right, else the message to show.
    check(typed, from) {
      // An IPv6 connection has countless addresses to try from, so its whole block counts as one.
      const who = block(String(from));
      const s = read();
      if (s.broken) return 'DMPASSWORD.txt cannot be read. Close other programs using it and try again.';
      if (!s.password) return null;
      const now = Date.now();
      const tries = wrong.get(who);
      if (tries?.until > now) {
        const min = Math.ceil((tries.until - now) / 60000);
        return `Too many wrong passwords. Try again in ${min} minute${min === 1 ? '' : 's'}.`;
      }
      if (!String(typed || '')) return 'Type the Dungeon Master password.';
      if (crypto.timingSafeEqual(digest(String(typed).trim()), digest(s.password))) {
        wrong.delete(who);
        return null;
      }
      const recent = tries && !tries.until && now - tries.at < LOCK_MS ? tries.count : 0;
      const count = recent + 1;
      wrong.set(who, { count, at: now, until: count >= MAX_WRONG ? now + LOCK_MS : 0 });
      if (wrong.size > 5000) wrong.delete(wrong.keys().next().value);
      return 'That is not the Dungeon Master password.';
    }
  };
}
