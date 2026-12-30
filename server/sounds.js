// The DM's sounds: ambience (loops until switched off) and a soundboard (one-shots on keys).
// Kept per campaign in store.data.sounds. Players are only ever told what is playing: an address
// and a volume, never the names or the rest of the list.
import { existsSync } from 'node:fs';
import { newId } from './store.js';
import { AMBIENCE as LISTED, SECTIONS } from '../public/js/ambience.js';

// The recordings are not part of the code download, so only those that are in the folder are offered.
const AMBIENCE = LISTED.filter((a) => existsSync(new URL(`../public${a.url}`, import.meta.url)));

const URL_RE = /^\/uploads\/snd_[a-f0-9]{16}\.(mp3|ogg|wav|m4a|aac|flac|webm)$/;
const KEYS = new Set('1234567890QWERTYUIOPASDFGHJKLZXCVBNM');
const MAX_AMBIENCE = 300;
const MAX_SECTIONS = 40;
const MAX_PARTS = 120;
const BUILT = new Map(AMBIENCE.map((a) => [a.id, a]));
const MAX_PLAYING = 8; // ambience at once: phones cannot keep up with more

const level = (v, fallback) => {
  const n = Number(v);
  return v != null && Number.isFinite(n) ? Math.min(1, Math.max(0, Math.round(n * 100) / 100)) : fallback;
};
const title = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);

const EMPTY = { master: 0.8, ambience: [], board: [] };

// A sound that comes with the app, as this campaign has it. Only what was changed is saved.
const builtIn = (s, { id, url, name, at }) => ({ id, url, name, at, on: false, volume: 0.85, ...s.built?.[id] });

// Where sounds can be put: the app's sections and parts, and the DM's own.
// s.sections: [{ id, name }], s.parts: [{ id, section, name }].
const isSection = (s, id) => SECTIONS.some((x) => x.id === id) || Boolean(s.sections?.some((x) => x.id === id));
const isPlace = (s, id) => isSection(s, id) || SECTIONS.some((x) => x.parts.some((p) => p.id === id)) || Boolean(s.parts?.some((p) => p.id === id));

export function viewSounds(store, campaignId, dm) {
  const s = store.data.sounds?.[campaignId] || EMPTY;
  const built = AMBIENCE.filter((a) => !s.built?.[a.id]?.gone).map((a) => builtIn(s, a));
  if (dm) return { ...s, built, gone: AMBIENCE.length - built.length };
  return { master: s.master, ambience: [...s.ambience, ...built].filter((a) => a.on).map(({ id, url, volume }) => ({ id, url, volume, on: true })) };
}

// tell(message): to everyone in the campaign. share(): sends everyone their own view of the list.
export function changeSounds(store, campaignId, msg, { tell, share }) {
  const s = ((store.data.sounds ||= {})[campaignId] ||= structuredClone(EMPTY));
  const find = (id) => {
    const own = s.ambience.find((x) => x.id === id) || s.board.find((x) => x.id === id);
    if (own) return own;
    return BUILT.has(id) && !s.built?.[id]?.gone ? ((s.built ||= {})[id] ||= { on: false, volume: 0.85 }) : undefined;
  };
  const playing = () => [...s.ambience, ...Object.values(s.built || {})].filter((a) => a.on).length;
  const saved = () => { store.save(); share(); };

  if (msg.op === 'add') {
    const url = String(msg.url || '');
    if (!URL_RE.test(url)) throw new Error('Upload the sound first.');
    const sound = { id: newId('s_'), name: title(msg.name) || 'Sound', url, volume: 0.7 };
    if (msg.list === 'board') {
      const key = String(msg.key || '').toUpperCase();
      if (!KEYS.has(key)) throw new Error('Choose a key for that sound.');
      // The key's old sound is replaced.
      s.board = s.board.filter((x) => x.key !== key);
      s.board.push({ ...sound, key });
    } else {
      if (s.ambience.length >= MAX_AMBIENCE) throw new Error(`Ambience holds up to ${MAX_AMBIENCE} sounds.`);
      s.ambience.push({ ...sound, on: false, at: isPlace(s, msg.at) ? msg.at : 'ambience' });
    }
    return saved();
  }
  if (msg.op === 'master' || msg.op === 'volume') {
    const target = msg.op === 'master' ? s : find(msg.id);
    if (!target) return undefined;
    const field = msg.op === 'master' ? 'master' : 'volume';
    target[field] = level(msg.volume, target[field]);
    store.save();
    return tell({ type: 'soundVolume', id: msg.op === 'master' ? null : msg.id, volume: target[field] });
  }
  if (msg.op === 'stopAll') {
    for (const a of [...s.ambience, ...Object.values(s.built || {})]) a.on = false;
    tell({ type: 'soundStop', id: null });
    return saved();
  }
  if (msg.op === 'restore') { // every deleted sound of the app comes back
    for (const b of Object.values(s.built || {})) delete b.gone;
    return saved();
  }
  if (msg.op === 'addSection') {
    const name = title(msg.name);
    if (!name) throw new Error('Give it a name.');
    if (msg.section) {
      if (!isSection(s, msg.section)) return undefined;
      if ((s.parts ||= []).length >= MAX_PARTS) throw new Error(`Up to ${MAX_PARTS} subsections can be added.`);
      s.parts.push({ id: newId('sp_'), section: msg.section, name });
    } else {
      if ((s.sections ||= []).length >= MAX_SECTIONS) throw new Error(`Up to ${MAX_SECTIONS} sections can be added.`);
      s.sections.push({ id: newId('ss_'), name });
    }
    return saved();
  }
  if (msg.op === 'editSection' || msg.op === 'removeSection') { // only the DM's own
    const section = s.sections?.find((x) => x.id === msg.id);
    const part = s.parts?.find((x) => x.id === msg.id);
    if (!section && !part) return undefined;
    if (msg.op === 'editSection') (section || part).name = title(msg.name) || (section || part).name;
    else {
      // The sounds are kept: those of a part move up to its section, those of a section to Ambience.
      const ids = new Set([msg.id, ...(section ? s.parts || [] : []).filter((p) => p.section === msg.id).map((p) => p.id)]);
      for (const x of [...s.ambience, ...Object.values(s.built || {})]) if (ids.has(x.at)) x.at = part ? part.section : 'ambience';
      s.sections = (s.sections || []).filter((x) => x !== section);
      s.parts = (s.parts || []).filter((p) => !ids.has(p.id));
    }
    return saved();
  }

  const sound = find(msg.id);
  if (!sound) return undefined;
  const onBoard = s.board.includes(sound);
  if (msg.op === 'toggle' && !onBoard) {
    if (msg.on && !sound.on && playing() >= MAX_PLAYING) {
      throw new Error(`Up to ${MAX_PLAYING} ambience sounds can play at once.`);
    }
    sound.on = Boolean(msg.on);
    return saved();
  }
  if (msg.op === 'play' && onBoard) return tell({ type: 'soundPlay', id: sound.id, url: sound.url, volume: sound.volume });
  if (msg.op === 'stop' && onBoard) return tell({ type: 'soundStop', id: sound.id });
  if (msg.op === 'edit') {
    sound.name = title(msg.name) || sound.name;
    if (!onBoard && isPlace(s, msg.at)) sound.at = msg.at;
    const key = String(msg.key || '').toUpperCase();
    if (onBoard && KEYS.has(key) && key !== sound.key) {
      const there = s.board.find((x) => x.key === key);
      if (there) there.key = sound.key; // the two change places
      sound.key = key;
    }
    return saved();
  }
  if (msg.op === 'remove') {
    if (onBoard) { s.board = s.board.filter((x) => x !== sound); tell({ type: 'soundStop', id: sound.id }); }
    else if (BUILT.has(msg.id)) Object.assign(sound, { on: false, gone: true }); // the file stays, so it can come back
    else s.ambience = s.ambience.filter((x) => x !== sound);
    return saved();
  }
  return undefined;
}
