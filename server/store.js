// Small JSON-file store. The whole table's data fits comfortably in memory for a home group.
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync, readdirSync, copyFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const EMPTY = () => ({
  version: 1,
  players: [],
  campaigns: [],
  entries: [],
  rolls: [],
  chat: [], // { id, campaignId, at, from: { playerId, playerName, characterName, isDM }, text, edited? }
  handouts: {}, // campaign id -> pictures, PDFs, Word files and texts for the players (see handouts.js)
  sounds: {}, // campaign id -> the DM's ambience and soundboard (see sounds.js)
  sessions: {},
  combat: {},
  tokenImages: {},
  savedRolls: {},
  compendiumNotes: {}, // "<campaign>:<category>:<id>" -> { text, shared, updatedAt }
  monsterTokens: {} // "<campaign>:<monster id>" -> default token look for that compendium monster
});

const MAX_ROLLS_PER_CAMPAIGN = 500;
const MAX_CHAT_PER_CAMPAIGN = 500;
// Limits no group reaches. They stop a script with the link from filling the memory and the disk.
const MAX_PLAYERS = 200;
const MAX_CAMPAIGNS = 200;
const MAX_ENTRIES = 20_000;
const MAX_SESSIONS = 2_000;

// Lore, NPCs and session notes are kept out of vtt.json, in data/shared/<campaign>.json,
// so the folder can be backed up or handed to another table on its own.
// Private notes and DM prep never go there.
const SHARED_FILE_KINDS = ['session', 'lore', 'npc'];
const SHARED_GROUP = { session: 'sessions', lore: 'lore', npc: 'npcs' };

function slug(name) {
  return String(name || 'campaign').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'campaign';
}

export function newId(prefix = '') {
  return prefix + crypto.randomBytes(6).toString('hex');
}

export class Store {
  constructor(file) {
    this.file = file;
    this.notices = []; // problems found while loading, shown when signing in and to the DM
    mkdirSync(path.dirname(file), { recursive: true });
    this.data = EMPTY();
    if (existsSync(file)) {
      try {
        this.data = { ...EMPTY(), ...JSON.parse(readFileSync(file, 'utf8')) };
      } catch (error) {
        const backup = `${file}.corrupt-${Date.now()}`;
        renameSync(file, backup);
        this.notices.push(`The table's data file was damaged and could not be read. It was set aside as data/${path.basename(backup)}, and the table started empty. Close the app and restore a copy of data/vtt.json before adding anything new.`);
        console.error(`[store] Could not read ${file}; moved it to ${backup}.`, error.message);
      }
    }
    this.timer = null;
    this.dirtySince = 0; // when the oldest change not yet written was made
    this.failures = 0; // saves in a row that could not be written
    this.sharedDir = path.join(path.dirname(file), 'shared');
    this.sharedFiles = new Map(); // campaignId -> file name
    this.sharedWritten = new Map(); // file name -> last text written
    this.loadShared();
  }

  // Reads every data/shared/*.json. Entries still inside vtt.json (from before the shared
  // folder existed) are moved out on the next save, after a one-time backup of vtt.json.
  loadShared() {
    mkdirSync(this.sharedDir, { recursive: true });
    const inMain = this.data.entries.some((e) => SHARED_FILE_KINDS.includes(e.kind));
    if (inMain && existsSync(this.file)) {
      const backup = `${this.file}.bak-before-shared-folder`;
      if (!existsSync(backup)) copyFileSync(this.file, backup);
    }
    const known = new Set(this.data.entries.map((e) => e.id));
    for (const name of readdirSync(this.sharedDir).filter((n) => n.endsWith('.json')).sort()) {
      let doc;
      try {
        doc = JSON.parse(readFileSync(path.join(this.sharedDir, name), 'utf8'));
      } catch (error) {
        // Set aside under another name, so the next save cannot write over it.
        const aside = `${name}.damaged-${Date.now()}`;
        try { renameSync(path.join(this.sharedDir, name), path.join(this.sharedDir, aside)); } catch { /* still reported below */ }
        console.error(`[store] Could not read data/shared/${name}; kept as ${aside}. ${error.message}`);
        this.notices.push(`The lore, NPC and session file ${name} was damaged and could not be read. It was kept as data/shared/${aside}; its pages are missing until it is repaired.`);
        continue;
      }
      const id = String(doc?.campaign?.id || '');
      if (!/^[A-Za-z0-9][\w-]{0,63}$/.test(id)) continue;
      // A file copied in from another table brings its campaign with it.
      if (!this.getCampaign(id)) {
        let cname = String(doc.campaign.name || 'Shared campaign').slice(0, 80);
        if (this.data.campaigns.some((c) => c.name.toLowerCase() === cname.toLowerCase())) cname = `${cname} (shared)`.slice(0, 80);
        this.data.campaigns.push({ id, name: cname, createdAt: Date.now(), createdBy: null });
        console.log(`[store] Added campaign "${cname}" from data/shared/${name}.`);
        this.save();
      }
      if (!this.sharedFiles.has(id)) this.sharedFiles.set(id, name);
      for (const kind of SHARED_FILE_KINDS) {
        for (const e of Array.isArray(doc[SHARED_GROUP[kind]]) ? doc[SHARED_GROUP[kind]] : []) {
          if (!e?.id || known.has(e.id)) continue;
          known.add(e.id);
          this.data.entries.push({ ...e, kind, campaignId: id, ownerKey: null });
        }
      }
    }
    if (inMain) this.save();
  }

  sharedText(campaign) {
    const pick = (kind) => this.data.entries
      .filter((e) => e.campaignId === campaign.id && e.kind === kind)
      .map(({ campaignId, ownerKey, kind: k, ...rest }) => rest);
    const sessions = pick('session').sort((a, b) => (Number(a.fields?.number) || 0) - (Number(b.fields?.number) || 0));
    return JSON.stringify({
      app: 'Oracle of Ruin',
      format: 1,
      campaign: { id: campaign.id, name: campaign.name },
      sessions,
      lore: pick('lore'),
      npcs: pick('npc')
    }, null, 2);
  }

  flushShared() {
    mkdirSync(this.sharedDir, { recursive: true });
    for (const campaign of this.data.campaigns) {
      const has = this.data.entries.some((e) => e.campaignId === campaign.id && SHARED_FILE_KINDS.includes(e.kind));
      let name = this.sharedFiles.get(campaign.id);
      if (!has && !name) continue;
      if (!name) {
        name = `${slug(campaign.name)}-${campaign.id}.json`;
        this.sharedFiles.set(campaign.id, name);
      }
      const text = this.sharedText(campaign);
      if (this.sharedWritten.get(name) === text) continue;
      const target = path.join(this.sharedDir, name);
      writeFileSync(`${target}.tmp`, text);
      renameSync(`${target}.tmp`, target);
      this.sharedWritten.set(name, text);
    }
  }

  // Writes shortly after a change. Steady changes (a token being dragged) may not put it off for
  // longer than two seconds.
  save() {
    const now = Date.now();
    this.dirtySince ||= now;
    if (this.failures && this.timer) return; // already due to be tried again
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), Math.max(0, Math.min(150, this.dirtySince + 2000 - now)));
  }

  // A file another program is holding (antivirus, a backup) is tried again until it can be written.
  // Returns whether everything is on disk.
  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    try {
      // Shared files first, so entries are never missing from both places.
      this.flushShared();
      const main = { ...this.data, entries: this.data.entries.filter((e) => !SHARED_FILE_KINDS.includes(e.kind)) };
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(main));
      renameSync(tmp, this.file);
    } catch (error) {
      if (!this.failures++) console.error(`[store] Could not save (${error.message}). Trying again every second.`);
      this.timer = setTimeout(() => this.flush(), 1000);
      return false;
    }
    if (this.failures) console.log('[store] Saved again.');
    this.failures = 0;
    this.dirtySince = 0;
    return true;
  }

  // When the app is closing: keeps trying for a moment.
  flushNow() {
    for (let i = 0; i < 15; i++) {
      if (this.flush()) return true;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
    }
    return false;
  }

  // ---- players ----
  listPlayers() {
    return [...this.data.players].sort((a, b) => a.name.localeCompare(b.name));
  }

  getPlayer(id) {
    return this.data.players.find((p) => p.id === id) || null;
  }

  createPlayer(name) {
    const clean = cleanName(name);
    if (this.data.players.some((p) => p.name.toLowerCase() === clean.toLowerCase())) {
      throw httpError(409, 'A player with that name already exists.');
    }
    if (this.data.players.length >= MAX_PLAYERS) throw httpError(400, `A table holds up to ${MAX_PLAYERS} players. Remove some first.`);
    const player = { id: newId('p_'), name: clean, createdAt: Date.now() };
    this.data.players.push(player);
    this.save();
    return player;
  }

  // Removes a player and everything that only they could reach: their sessions,
  // private notes, and saved rolls (their DM lists, plus those of deleted characters).
  // Shared entries and roll history stay, labelled with the name they had.
  removePlayer(id, deletedCharacterIds = []) {
    const before = this.data.players.length;
    this.data.players = this.data.players.filter((p) => p.id !== id);
    if (this.data.players.length === before) return false;
    const tokens = [];
    for (const [token, session] of Object.entries(this.data.sessions)) {
      if (session.playerId === id) { tokens.push({ token, campaignId: session.campaignId }); delete this.data.sessions[token]; }
    }
    this.data.entries = this.data.entries.filter((e) => !(e.kind === 'note' && (e.ownerKey === `p:${id}` || e.ownerKey === `dm:${id}`)));
    const charKeys = new Set(deletedCharacterIds.map((c) => `c:${c}`));
    for (const c of deletedCharacterIds) this.forgetCharacter(c);
    for (const key of Object.keys(this.data.savedRolls)) {
      if (charKeys.has(key) || (key.startsWith('dm:') && key.endsWith(`:${id}`))) delete this.data.savedRolls[key];
    }
    this.save();
    return tokens;
  }

  // What the table keeps about a character that was deleted: its saved rolls and token pictures.
  forgetCharacter(id) {
    delete this.data.savedRolls?.[`c:${id}`];
    delete this.data.tokenImages?.[id];
    delete this.data.tokenGallery?.[id];
    this.save();
  }

  // ---- campaigns ----
  listCampaigns() {
    return [...this.data.campaigns].sort((a, b) => b.createdAt - a.createdAt);
  }

  getCampaign(id) {
    return this.data.campaigns.find((c) => c.id === id) || null;
  }

  // Deletes a campaign and everything that belongs only to it: its lore, NPCs, sessions, prep,
  // encounters and everyone's notes, its roll history, battle board, compendium notes and monster
  // token styles, and the sessions of people in it (they go back to choosing a campaign).
  // A backup of all of it (and of its characters, passed in) is written first to data/backups.
  // Saved battles are shared between campaigns and stay. Returns { backup, tokens }.
  removeCampaign(id, { characters = [], movedTo = '' } = {}) {
    const campaign = this.getCampaign(id);
    if (!campaign) return null;
    const prefix = `${id}:`;
    const pickKeys = (obj) => Object.fromEntries(Object.entries(obj || {}).filter(([k]) => k.startsWith(prefix)));
    const backup = {
      app: 'Oracle of Ruin',
      format: 1,
      kind: 'campaign-backup',
      deletedAt: new Date().toISOString(),
      campaign,
      entries: this.data.entries.filter((e) => e.campaignId === id),
      rolls: this.data.rolls.filter((r) => r.campaignId === id),
      chat: this.data.chat.filter((m) => m.campaignId === id),
      sounds: this.data.sounds[id] || null,
      handouts: this.data.handouts[id] || [],
      combat: this.data.combat[id] || null,
      compendiumNotes: pickKeys(this.data.compendiumNotes),
      monsterTokens: pickKeys(this.data.monsterTokens),
      characters,
      charactersMovedTo: movedTo || null
    };
    const dir = path.join(path.dirname(this.file), 'backups');
    mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
    const name = `campaign-${slug(campaign.name)}-${stamp}.json`;
    writeFileSync(path.join(dir, name), JSON.stringify(backup, null, 2));

    this.data.campaigns = this.data.campaigns.filter((c) => c.id !== id);
    this.data.entries = this.data.entries.filter((e) => e.campaignId !== id);
    this.data.rolls = this.data.rolls.filter((r) => r.campaignId !== id);
    this.data.chat = this.data.chat.filter((m) => m.campaignId !== id);
    delete this.data.sounds[id];
    delete this.data.handouts[id];
    delete this.data.combat[id];
    for (const key of Object.keys(this.data.compendiumNotes || {})) if (key.startsWith(prefix)) delete this.data.compendiumNotes[key];
    for (const key of Object.keys(this.data.monsterTokens || {})) if (key.startsWith(prefix)) delete this.data.monsterTokens[key];
    // The DM's saved rolls for this campaign, and those of characters that were deleted.
    const gone = new Set(movedTo ? [] : characters.map((c) => `c:${c.id}`));
    for (const key of Object.keys(this.data.savedRolls || {})) {
      if (gone.has(key) || (key.startsWith('dm:') && key.startsWith(`dm:${id}:`))) delete this.data.savedRolls[key];
    }
    if (!movedTo) for (const c of characters) this.forgetCharacter(c.id);
    const tokens = [];
    for (const [token, session] of Object.entries(this.data.sessions)) {
      // still signed in as their player, back to choosing a campaign
      if (session.campaignId === id) {
        tokens.push(token);
        Object.assign(session, { campaignId: null, role: null, characterId: null, characterName: null });
      }
    }
    // Its shared file (lore, NPCs, sessions) goes too; the backup holds the same content.
    const file = this.sharedFiles.get(id);
    if (file) {
      try { unlinkSync(path.join(this.sharedDir, file)); } catch { /* already gone */ }
      this.sharedFiles.delete(id);
      this.sharedWritten.delete(file);
    }
    this.save();
    return { backup: name, tokens };
  }

  createCampaign(name, playerId) {
    const clean = cleanName(name, 80);
    if (this.data.campaigns.some((c) => c.name.toLowerCase() === clean.toLowerCase())) {
      throw httpError(409, 'A campaign with that name already exists.');
    }
    if (this.data.campaigns.length >= MAX_CAMPAIGNS) throw httpError(400, `A table holds up to ${MAX_CAMPAIGNS} campaigns. Delete some first.`);
    const campaign = { id: newId('c_'), name: clean, createdAt: Date.now(), createdBy: playerId || null };
    this.data.campaigns.push(campaign);
    this.save();
    return campaign;
  }

  // ---- sessions ----
  createSession(values) {
    const token = crypto.randomBytes(24).toString('hex');
    this.data.sessions[token] = { ...values, createdAt: Date.now(), seenAt: Date.now() };
    this.pruneSessions();
    this.save();
    return token;
  }

  // Only ever a token this server gave out: names such as "__proto__" are not sessions.
  getSession(token) {
    return token && Object.hasOwn(this.data.sessions, token) ? this.data.sessions[token] : null;
  }

  updateSession(token, values) {
    const session = this.getSession(token);
    if (!session) return null;
    Object.assign(session, values, { seenAt: Date.now() });
    this.save();
    return session;
  }

  deleteSession(token) {
    delete this.data.sessions[token];
    this.save();
  }

  pruneSessions() {
    const cutoff = Date.now() - 1000 * 60 * 60 * 24 * 60;
    for (const [token, session] of Object.entries(this.data.sessions)) {
      if ((session.seenAt || 0) < cutoff) delete this.data.sessions[token];
    }
    // Far more than any group has: the longest unused make room, so the list cannot grow without end.
    const extra = Object.keys(this.data.sessions).length - MAX_SESSIONS;
    if (extra <= 0) return;
    const oldest = Object.entries(this.data.sessions).sort((a, b) => Number(Boolean(a[1].role)) - Number(Boolean(b[1].role)) || (a[1].seenAt || 0) - (b[1].seenAt || 0));
    for (const [token] of oldest.slice(0, extra)) delete this.data.sessions[token];
  }

  // ---- entries (lore, npc, note, prep, encounter) ----
  entriesFor(campaignId) {
    return this.data.entries.filter((e) => e.campaignId === campaignId);
  }

  getEntry(id) {
    return this.data.entries.find((e) => e.id === id) || null;
  }

  addEntry(entry) {
    if (this.data.entries.length >= MAX_ENTRIES) throw httpError(400, 'The table is full of notes. Delete some first.');
    this.data.entries.push(entry);
    this.save();
    return entry;
  }

  removeEntry(id) {
    const index = this.data.entries.findIndex((e) => e.id === id);
    if (index >= 0) this.data.entries.splice(index, 1);
    this.save();
  }

  // ---- roll history ----
  rollsFor(campaignId) {
    return this.data.rolls.filter((r) => r.campaignId === campaignId);
  }

  addRoll(roll) {
    this.data.rolls.push(roll);
    const mine = this.data.rolls.filter((r) => r.campaignId === roll.campaignId);
    if (mine.length > MAX_ROLLS_PER_CAMPAIGN) {
      const drop = new Set(mine.slice(0, mine.length - MAX_ROLLS_PER_CAMPAIGN).map((r) => r.id));
      this.data.rolls = this.data.rolls.filter((r) => !drop.has(r.id));
    }
    this.save();
    return roll;
  }

  clearRolls(campaignId) {
    this.data.rolls = this.data.rolls.filter((r) => r.campaignId !== campaignId);
    this.save();
  }

  // ---- chat ----
  chatFor(campaignId) {
    return this.data.chat.filter((m) => m.campaignId === campaignId);
  }

  addChat(message) {
    this.data.chat.push(message);
    const extra = this.chatFor(message.campaignId).length - MAX_CHAT_PER_CAMPAIGN;
    if (extra > 0) {
      const drop = new Set(this.chatFor(message.campaignId).slice(0, extra));
      this.data.chat = this.data.chat.filter((m) => !drop.has(m));
    }
    this.save();
  }

  // One message, or all of a campaign's.
  removeChat(campaignId, id = null) {
    this.data.chat = this.data.chat.filter((m) => m.campaignId !== campaignId || (id && m.id !== id));
    this.save();
  }
}

export function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function cleanName(value, max = 40) {
  const name = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!name) throw httpError(400, 'A name is required.');
  if (name.length > max) throw httpError(400, `Names can be at most ${max} characters.`);
  return name;
}
