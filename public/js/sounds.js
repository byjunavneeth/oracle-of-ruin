// Table sounds: the DM's ambience and soundboard. SoundPlayer plays them in every browser at the
// table; renderSoundsTab is the DM's panel. The lists are kept by the server (server/sounds.js).
import { icon } from './icons.js';
import { SECTIONS, momentsOf } from './ambience.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const curve = (v) => clamp(v, 0, 1) ** 2; // slider to loudness: even steps to the ear
const FADE = 0.8; // seconds, when ambience is switched on or off
const OVERLAP = 3; // seconds an ambience sound overlaps its own next round, so the loop has no gap
const POOL = 14;
const KEY = 'oracle.tableVolume';
const SILENCE = 'data:audio/wav;base64,UklGRiwAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQgAAACAgICAgICAgA==';

export class SoundPlayer {
  constructor() {
    this.allowed = () => false; // whether sound is on in this browser (the speaker button)
    this.onChange = () => {}; // a soundboard sound started or ended
    this.onProblem = () => {}; // (id) this browser cannot play a sound
    this.active = false; // sitting at the table
    this.master = 0.8;
    this.wanted = new Map(); // ambience that should be playing: id -> { id, url, volume }
    this.loops = new Map(); // id -> { voice, item }
    this.shots = new Map(); // id -> voice
    this.pool = [];
    let saved = null;
    try { saved = localStorage.getItem(KEY); } catch { /* storage blocked */ }
    this.volume = saved === null ? 0.8 : clamp(Number(saved) || 0, 0, 1);
    // Browsers keep sound off until the page has been touched. iPhones also want every player to be
    // started by a touch once, so a few are made ready then.
    for (const type of ['pointerup', 'keydown']) window.addEventListener(type, () => { if (this.allowed()) this.ready(); }, { passive: true, capture: true });
  }

  ready() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!this.ctx) {
      this.ctx = new Ctx();
      this.table = this.ctx.createGain();
      this.own = this.ctx.createGain();
      const limit = this.ctx.createDynamicsCompressor(); // many sounds at once do not crackle
      limit.threshold.value = -8;
      limit.ratio.value = 12;
      this.table.gain.value = curve(this.master);
      this.own.gain.value = curve(this.volume);
      this.table.connect(limit).connect(this.own).connect(this.ctx.destination);
      while (this.pool.length < POOL) {
        const v = this.make();
        v.el.src = SILENCE;
        v.el.play().catch(() => {});
      }
    }
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    this.sync();
    for (const { voice } of this.loops.values()) if (voice.el.paused) this.play(voice);
  }

  make() {
    const el = new Audio();
    el.preload = 'auto';
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    this.ctx.createMediaElementSource(el).connect(gain).connect(this.table);
    const voice = { el, gain, busy: 0 };
    this.pool.push(voice);
    return voice;
  }

  // busy counts up with every use, so a late timer never stops a player that is in use again.
  take(url, level, fade) {
    const voice = this.pool.find((v) => !v.used) || this.make();
    voice.used = true;
    voice.busy++;
    voice.el.loop = false;
    voice.el.src = url;
    this.ramp(voice, curve(level), fade, 0);
    return voice;
  }

  ramp(voice, to, seconds, from = voice.gain.gain.value) {
    const g = voice.gain.gain;
    const now = this.ctx.currentTime;
    g.cancelScheduledValues(now);
    if (!seconds) { g.setValueAtTime(to, now); return; }
    // Along a quarter of a circle: while one round fades out and the next in, the loudness stays the same.
    for (let i = 1; i <= 12; i++) {
      const a = (i / 12) * (Math.PI / 2);
      g.linearRampToValueAtTime(to > from ? from + (to - from) * Math.sin(a) : to + (from - to) * Math.cos(a), now + (seconds * i) / 12);
    }
  }

  play(voice) {
    const use = voice.busy;
    voice.el.play().catch((e) => {
      if (voice.busy === use && e.name === 'NotSupportedError') this.onProblem(voice.id);
    }); // not allowed yet: the next touch starts it (ready)
  }

  release(voice, fade) {
    if (!voice?.used) return;
    this.ramp(voice, 0, fade);
    const use = voice.busy;
    voice.el.onended = voice.el.ontimeupdate = voice.el.onerror = null;
    setTimeout(() => {
      if (voice.busy !== use) return;
      voice.el.pause();
      voice.el.removeAttribute('src');
      voice.el.load();
      voice.used = false;
      voice.id = null;
    }, fade * 1000 + 60);
  }

  // ---- ambience ----
  set(sounds) {
    this.master = sounds.master;
    if (this.ctx) this.table.gain.setTargetAtTime(curve(this.master), this.ctx.currentTime, 0.05);
    this.wanted = new Map([...sounds.ambience, ...(sounds.built || [])].filter((a) => a.on).map((a) => [a.id, { id: a.id, url: a.url, volume: a.volume }]));
    this.sync();
  }

  sync() {
    if (!this.ctx) return; // nothing was touched yet
    const on = this.active && this.allowed();
    for (const [id, loop] of this.loops) {
      if (!on || !this.wanted.has(id)) { this.loops.delete(id); this.release(loop.voice, FADE); this.hush(loop); }
    }
    if (!on) return;
    for (const item of this.wanted.values()) {
      const loop = this.loops.get(item.id);
      if (loop) { loop.item = item; this.ramp(loop.voice, curve(item.volume), 0.05); this.momentLevel(loop); } else {
        const fresh = { item };
        this.round(fresh, FADE);
        this.moments(fresh);
      }
    }
  }

  // Starts one round of an ambience sound; near its end the next round fades in over it.
  round(loop, fade) {
    const { item } = loop;
    const voice = loop.voice = this.take(item.url, item.volume, fade);
    voice.id = item.id;
    this.loops.set(item.id, loop);
    const current = () => this.loops.get(item.id) === loop && loop.voice === voice;
    const next = () => { if (!current()) return; this.round(loop, OVERLAP); this.release(voice, OVERLAP); };
    voice.el.ontimeupdate = () => {
      const { duration, currentTime } = voice.el;
      if (!duration) return;
      if (!Number.isFinite(duration) || duration < OVERLAP * 4) voice.el.loop = true; // too short to overlap
      else if (duration - currentTime < OVERLAP + 0.3) next();
    };
    voice.el.onended = next;
    voice.el.onerror = () => { if (current()) this.onProblem(item.id); };
    this.play(voice);
  }

  // The howls, creaks and drips that go with a sound: one now and then, each time a little different.
  async moments(loop) {
    const set = momentsOf(loop.item.url);
    if (!set) return;
    loop.out = this.ctx.createGain();
    this.momentLevel(loop);
    loop.out.connect(this.table);
    let recent = [];
    const files = (this.files ||= new Map()); // address -> the sound, kept once it was heard
    const next = (wait) => { loop.timer = setTimeout(one, wait * 1000); };
    const one = async () => {
      const from = set.urls.filter((u) => !recent.includes(u));
      const url = from[Math.floor(Math.random() * from.length)];
      recent = [...recent, url].slice(-Math.min(3, set.urls.length - 1));
      let length = 2;
      try {
        if (!files.has(url)) {
          const res = await fetch(url);
          if (!res.ok) throw new Error('missing');
          files.set(url, await this.ctx.decodeAudioData(await res.arrayBuffer()));
        }
        if (loop.over) return;
        const src = this.ctx.createBufferSource();
        src.buffer = files.get(url);
        src.playbackRate.value = 0.93 + Math.random() * 0.14;
        const gain = this.ctx.createGain();
        gain.gain.value = 0.45 + Math.random() * 0.55;
        let last = gain;
        if (this.ctx.createStereoPanner) { last = this.ctx.createStereoPanner(); last.pan.value = Math.random() * 1.4 - 0.7; gain.connect(last); }
        src.connect(gain);
        last.connect(loop.out);
        src.onended = () => last.disconnect();
        if (this.ctx.state === 'running') src.start();
        length = src.buffer.duration;
      } catch { /* offline for a moment: the next one may come through */ }
      if (!loop.over) next(length + set.gap[0] + Math.random() ** 1.3 * (set.gap[1] - set.gap[0]));
    };
    next(2 + Math.random() * set.gap[0]);
  }

  momentLevel(loop) { loop.out?.gain.setTargetAtTime(curve(loop.item.volume), this.ctx.currentTime, 0.05); }

  hush(loop) {
    loop.over = true;
    clearTimeout(loop.timer);
    if (!loop.out) return;
    for (const u of momentsOf(loop.item.url)?.urls || []) this.files?.delete(u); // they take up memory
    loop.out.gain.cancelScheduledValues(this.ctx.currentTime);
    loop.out.gain.setTargetAtTime(0, this.ctx.currentTime, FADE / 3);
    setTimeout(() => loop.out.disconnect(), FADE * 1000 + 400);
  }

  // ---- soundboard ----
  shoot({ id, url, volume }) {
    if (!this.active || !this.allowed() || !this.ctx) return;
    this.stop(id);
    const voice = this.take(url, volume, 0);
    voice.id = id;
    this.shots.set(id, voice);
    const over = () => { if (this.shots.get(id) === voice) this.stop(id); };
    voice.el.onended = over;
    voice.el.onerror = () => { over(); this.onProblem(id); };
    this.play(voice);
    this.onChange();
  }

  stop(id) {
    for (const [key, voice] of this.shots) {
      if (id && key !== id) continue;
      this.shots.delete(key);
      this.release(voice, voice.el.ended ? 0 : 0.12);
    }
    this.onChange();
  }

  // ---- volumes ----
  level(id, volume) {
    if (id === null) {
      this.master = volume;
      if (this.ctx) this.table.gain.setTargetAtTime(curve(volume), this.ctx.currentTime, 0.05);
      return;
    }
    const item = this.wanted.get(id);
    if (item) item.volume = volume;
    const voice = this.loops.get(id)?.voice || this.shots.get(id);
    if (voice) this.ramp(voice, curve(volume), 0.05);
    if (this.loops.has(id)) this.momentLevel(this.loops.get(id));
  }

  setVolume(v) { // this browser only
    this.volume = clamp(v, 0, 1);
    if (this.ctx) this.own.gain.setTargetAtTime(curve(this.volume), this.ctx.currentTime, 0.02);
    try { localStorage.setItem(KEY, String(this.volume)); } catch { /* storage blocked */ }
  }

  // The speaker button was switched.
  switched() {
    if (this.allowed()) return this.ready();
    this.stop(null);
    return this.sync();
  }

  enter() {
    this.active = true;
    if (this.ctx && this.allowed()) this.ready();
  }

  leave() {
    this.active = false;
    this.wanted.clear();
    this.stop(null);
    this.sync();
  }
}

// ---------------------------------------------------------------------------
// The DM's panel
// ---------------------------------------------------------------------------

const ROWS = ['12345', '67890', 'QWERT', 'YUIOP'];
const MORE = ['ASDFG', 'HJKL', 'ZXCVB', 'NM'];
const TYPES = { mp3: 'audio/mpeg', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', webm: 'audio/webm' };
const ACCEPT = `audio/*,${Object.keys(TYPES).map((t) => `.${t}`).join(',')}`;
const LIMIT_MB = 95;
const percent = (v) => `${Math.round(v * 100)}%`;
const keyOf = (e) => (/^Digit\d$/.test(e.code) ? e.code[5] : e.key.length === 1 ? e.key.toUpperCase() : '');

// A file this browser can play, or an error to show.
function checkSound(file) {
  const type = TYPES[file.name.split('.').pop().toLowerCase()];
  if (!type) throw new Error(`${file.name}: please choose an MP3, OGG, WAV, M4A, AAC or FLAC sound.`);
  if (file.size > LIMIT_MB * 1048576) throw new Error(`${file.name} is too large (limit ${LIMIT_MB} MB).`);
  return new Promise((resolve, reject) => {
    const a = new Audio();
    const src = URL.createObjectURL(file);
    const done = (fn, v) => { clearTimeout(timer); a.onloadedmetadata = a.onerror = null; a.removeAttribute('src'); URL.revokeObjectURL(src); fn(v); };
    const timer = setTimeout(() => done(resolve, file.slice(0, file.size, type)), 5000); // a phone that will not look at it yet
    a.preload = 'metadata';
    a.onloadedmetadata = () => done(resolve, file.slice(0, file.size, type));
    a.onerror = () => done(reject, new Error(`${file.name} could not be read as a sound.`));
    a.src = src;
  });
}

// ctx: { esc, toast, panelHead, player, send, upload(blob, onProgress), openModal, confirm, store, data(), soundOn() }
export function renderSoundsTab(body, ctx) {
  const { esc, player } = ctx;
  let view = ctx.store.get('soundView', 'ambience');
  let editing = false;
  let more = false;
  let picking = null; // where the chosen files go
  let busy = '';
  const ambient = () => [...(ctx.data().built || []), ...ctx.data().ambience];
  const all = () => [...ambient(), ...ctx.data().board];
  const isBuilt = (s) => Boolean(ctx.data().built?.includes(s));
  let query = '';
  const closed = new Set(ctx.store.get('soundClosed', []));
  // The app's sections with the DM's own parts in them, then the DM's own sections.
  const sections = () => {
    const { sections: own = [], parts = [] } = ctx.data();
    return [...SECTIONS, ...own.map((s) => ({ ...s, own: true, parts: [] }))]
      .map((s) => ({ ...s, parts: [...s.parts, ...parts.filter((p) => p.section === s.id).map((p) => ({ ...p, own: true }))] }));
  };
  const placeOf = (s) => {
    for (const sec of sections()) {
      if (sec.id === s.at) return { sec };
      const part = sec.parts.find((p) => p.id === s.at);
      if (part) return { sec, part };
    }
    return { sec: SECTIONS.find((x) => x.id === 'ambience') };
  };
  const placeName = ({ sec, part }) => (part ? `${sec.name}, ${part.name}` : sec.name);
  const placeOptions = (at) => sections().map((s) => `<optgroup label="${esc(s.name)}"><option value="${s.id}" ${s.id === at ? 'selected' : ''}>${esc(s.name)}</option>${s.parts.map((p) => `<option value="${p.id}" ${p.id === at ? 'selected' : ''}>${esc(s.name)}, ${esc(p.name)}</option>`).join('')}</optgroup>`).join('');
  const find = (id) => all().find((s) => s.id === id);
  const send = (op, extra = {}) => ctx.send({ type: 'sound', op, ...extra });

  const slider = (id, value, label) => `<input type="range" min="0" max="100" value="${Math.round(value * 100)}" data-level="${id}" aria-label="${esc(label)}"><output>${percent(value)}</output>`;
  const row = (s) => `<li class="snd-row ${s.on ? 'on' : ''}" data-id="${s.id}">
      <button type="button" class="icon-btn snd-play" data-act="toggle" aria-pressed="${s.on}" title="${s.on ? 'Stop' : 'Play'}" aria-label="${s.on ? 'Stop' : 'Play'} ${esc(s.name)}">${icon(s.on ? 'stop' : 'play')}</button>
      <div class="snd-main">
        <div class="snd-name"><b title="${esc(s.name)}">${esc(s.name)}</b>
          <button type="button" class="icon-btn sm ghost" data-act="edit" title="Rename, move or delete" aria-label="Rename, move or delete ${esc(s.name)}">${icon('pen')}</button></div>
        <div class="snd-level">${slider(s.id, s.volume, `Volume of ${s.name}`)}</div>
      </div></li>`;
  const list = (sounds) => (sounds.length ? `<ul class="snd-list">${sounds.map(row).join('')}</ul>` : '');
  const head = (x, sounds, level) => {
    const open = !closed.has(x.id);
    const on = sounds.filter((s) => s.on).length;
    const what = level === 2 ? 'section' : 'subsection';
    return `<div class="snd-head l${level}" data-place="${x.id}">
      <h${level + 1}><button type="button" data-act="fold" data-key="${x.id}" aria-expanded="${open}">${icon('next')}<span>${esc(x.name)}</span>${on ? `<i>${on} playing</i>` : `<small>${sounds.length}</small>`}</button></h${level + 1}>
      ${x.own ? `<button type="button" class="icon-btn sm ghost" data-act="editPlace" data-key="${x.id}" title="Rename or delete ${what}" aria-label="Rename or delete ${esc(x.name)}">${icon('pen')}</button>` : ''}
      <button type="button" class="icon-btn sm ghost" data-act="${level === 2 ? 'grow' : 'addTo'}" data-key="${x.id}" title="${level === 2 ? 'Add sounds or a subsection' : 'Add sounds here'}" aria-label="Add to ${esc(x.name)}">${icon('plus')}</button></div>`;
  };
  const ambience = () => {
    const at = new Map();
    for (const s of ambient()) { const { sec, part } = placeOf(s); const id = part?.id || sec.id; at.set(id, [...(at.get(id) || []), s]); }
    const under = (id) => at.get(id) || [];
    const { gone } = ctx.data();
    return sections().map((sec) => {
      const inside = [...under(sec.id), ...sec.parts.flatMap((p) => under(p.id))];
      const parts = sec.parts.filter((p) => p.own || under(p.id).length); // one of the app's that was emptied is not shown
      return `<section class="snd-section ${sec.id === 'ambience' ? 'apart' : ''}">${head(sec, inside, 2)}
        ${closed.has(sec.id) ? '' : `${list(under(sec.id))}${parts.map((p) => `${head(p, under(p.id), 3)}${closed.has(p.id) ? '' : list(under(p.id)) || '<p class="snd-none">No sounds yet.</p>'}`).join('')}
          ${inside.length || parts.length ? '' : '<p class="snd-none">No sounds yet.</p>'}`}</section>`;
    }).join('') + (gone ? `<button type="button" class="btn sm ghost snd-more" data-act="restore">${icon('undo')} Restore ${gone} deleted ${gone === 1 ? 'sound' : 'sounds'}</button>` : '');
  };

  // Search: the names that match, and a click goes to the sound in the list.
  const matches = () => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const score = (s) => { const n = s.name.toLowerCase(); return n.startsWith(words[0]) ? 0 : n.includes(words[0]) ? 1 : 2; };
    return ambient().map((s) => ({ s, where: placeName(placeOf(s)) }))
      .filter(({ s, where }) => words.every((w) => `${s.name} ${where}`.toLowerCase().includes(w)))
      .sort((a, b) => score(a.s) - score(b.s) || a.s.name.localeCompare(b.s.name)).slice(0, 30);
  };
  const showMatches = () => {
    const box = body.querySelector('.snd-found');
    if (!box) return;
    const found = matches();
    box.classList.toggle('hidden', !query.trim());
    box.innerHTML = found.map(({ s, where }) => `<button type="button" data-act="jump" data-key="${s.id}"><b>${esc(s.name)}</b><small>${esc(where)}${s.on ? ', playing' : ''}</small></button>`).join('') || '<p>No sounds match.</p>';
  };
  const jump = (id) => {
    const s = find(id);
    if (!s) return;
    const { sec, part } = placeOf(s);
    closed.delete(sec.id);
    if (part) closed.delete(part.id);
    ctx.store.set('soundClosed', [...closed]);
    query = '';
    draw();
    const el = body.querySelector(`.snd-row[data-id="${id}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'center' });
    el.classList.add('found');
    setTimeout(() => el.classList.remove('found'), 2200);
    el.querySelector('.snd-play').focus({ preventScroll: true });
  };
  const pad = (key) => {
    const s = ctx.data().board.find((x) => x.key === key);
    if (!s) return `<div class="snd-pad empty-pad"><button type="button" data-act="fill" data-key="${key}" title="Add a sound to ${key}" aria-label="Add a sound to ${key}"><kbd>${key}</kbd>${icon('plus')}</button></div>`;
    return `<div class="snd-pad" data-id="${s.id}"><button type="button" data-act="${editing ? 'edit' : 'shoot'}" title="${esc(s.name)}" aria-label="${editing ? 'Edit' : 'Play'} ${esc(s.name)}, key ${key}"><kbd>${key}</kbd><span>${esc(s.name)}</span></button>
      <button type="button" class="snd-stop" data-act="stop" title="Stop" aria-label="Stop ${esc(s.name)}">${icon('stop')}</button></div>`;
  };

  const draw = () => {
    const data = ctx.data();
    const scroll = body.querySelector('.panel-scroll')?.scrollTop || 0;
    const was = document.activeElement?.closest?.('[data-act], [data-level]');
    const typing = document.activeElement?.matches?.('.snd-find input') && body.contains(document.activeElement) ? document.activeElement.selectionStart : null;
    const focus = body.contains(was) ? { act: was.dataset.act, level: was.dataset.level, id: was.closest('[data-id]')?.dataset.id, key: was.dataset.key } : null;
    const keys = ctx.store.get('soundKeys', true);
    const rows = [...ROWS, ...(more || data.board.some((s) => MORE.join('').includes(s.key)) ? MORE : [])];
    body.innerHTML = `${ctx.panelHead('Sound', 'mixer')}
      <div class="snd-master">
        <span>Volume for everyone</span>${slider('master', data.master, 'Volume of all table sounds')}
        <button type="button" class="btn sm" data-act="stopAll">${icon('stop')} Stop all</button>
      </div>
      ${ctx.soundOn() ? '' : '<p class="snd-note">Sound is off in this browser. Players still hear what you play.</p>'}
      <div class="subtabs" role="tablist">
        ${[['ambience', 'Ambience'], ['board', 'Soundboard']].map(([id, label]) => `<button type="button" role="tab" class="subtab ${view === id ? 'on' : ''}" aria-selected="${view === id}" data-act="view" data-key="${id}">${label}</button>`).join('')}
      </div>
      <div class="panel-tools snd-tools">${view === 'ambience'
        ? `<div class="search-wrap snd-find">${icon('search')}<input class="input" type="search" placeholder="Search sounds" aria-label="Search sounds" autocomplete="off" value="${esc(query)}"><div class="snd-found hidden"></div></div>
           <button type="button" class="btn sm primary" data-act="add">${icon('plus')} Add</button>`
        : `<button type="button" class="btn sm snd-keys ${keys ? 'primary' : ''}" data-act="keys" aria-pressed="${keys}" title="Play sounds with the keys of your keyboard">Keyboard ${keys ? 'on' : 'off'}</button>
           <button type="button" class="btn sm ${editing ? 'primary' : ''}" data-act="editing" aria-pressed="${editing}">${icon(editing ? 'check' : 'pen')} ${editing ? 'Done' : 'Edit'}</button>`}
        <span class="snd-busy" role="status">${esc(busy)}</span></div>
      <div class="panel-scroll">${view === 'ambience'
        ? ambience()
        : `<div class="snd-board">${rows.map((r) => [...r].map(pad).join('')).join('')}</div>
           ${rows.length > ROWS.length ? '' : `<button type="button" class="btn sm snd-more" data-act="more">${icon('plus')} More keys</button>`}`}</div>
      <input type="file" class="hidden" accept="${ACCEPT}" multiple>`;
    body.querySelector('.panel-scroll').scrollTop = scroll;
    if (focus) {
      const again = [...body.querySelectorAll('[data-act], [data-level]')].find((el) => el.dataset.act === focus.act && el.dataset.level === focus.level
        && el.dataset.key === focus.key && el.closest('[data-id]')?.dataset.id === focus.id);
      again?.focus({ preventScroll: true });
    }
    if (typing !== null) { const f = body.querySelector('.snd-find input'); f?.focus({ preventScroll: true }); f?.setSelectionRange(typing, typing); }
    showMatches();
    playing();
  };

  const playing = () => {
    for (const p of body.querySelectorAll('.snd-pad[data-id]')) p.classList.toggle('on', player.shots.has(p.dataset.id));
  };
  const say = (text) => { busy = text; const el = body.querySelector('.snd-busy'); if (el) el.textContent = text; };

  // to: { list: 'ambience' }, or { list: 'board', key } (more files go to the next free keys)
  const add = async (files, to) => {
    const free = [...ROWS, ...MORE].join('');
    let key = to.key;
    let n = 0;
    for (const file of files) {
      n++;
      if (n > 1 && to.list === 'board') {
        key = [...free].find((k) => !ctx.data().board.some((s) => s.key === k) && free.indexOf(k) > free.indexOf(key));
        if (!key) { ctx.toast('No free keys are left after that one.', 'error'); break; }
      }
      const of = files.length > 1 ? `${n} of ${files.length} ` : '';
      try {
        say(`Uploading ${of}…`);
        const { url } = await ctx.upload(await checkSound(file), (pct) => say(`Uploading ${of}… ${pct}%`));
        const name = file.name.replace(/\.[^.]+$/, '').replace(/[_\s]+/g, ' ').trim();
        if (!send('add', { list: to.list, at: to.at, key, url, name: to.name || name })) break;
      } catch (e) { ctx.toast(e.message, 'error'); }
    }
    say('');
  };
  const pick = (to, many) => { picking = to; const f = body.querySelector('input[type=file]'); f.multiple = many; f.click(); };

  const edit = (s) => {
    const onBoard = ctx.data().board.includes(s);
    const names = new Map(ctx.data().board.map((x) => [x.key, x.name]));
    const app = isBuilt(s);
    const { sec, part } = placeOf(s);
    const m = ctx.openModal(`<h2>Edit Sound</h2>
      <label class="field"><span>Name</span><input class="input" maxlength="100" value="${esc(s.name)}" data-name></label>
      ${onBoard ? '' : `<label class="field"><span>Section</span><select class="input" data-at>${placeOptions(part?.id || sec.id)}</select></label>`}
      ${onBoard ? `<label class="field"><span>Key</span><select class="input" data-key-pick>${[...[...ROWS, ...MORE].join('')].map((k) => `<option ${k === s.key ? 'selected' : ''} value="${k}">${k}${names.has(k) && k !== s.key ? ` (swap with ${esc(names.get(k))})` : ''}</option>`).join('')}</select></label>
      <div class="field"><span>Volume</span><div class="snd-level">${slider(s.id, s.volume, 'Volume')}</div></div>
      <button type="button" class="btn sm snd-replace" data-replace>${icon('upload')} Replace the sound</button>` : ''}
      <div class="footer"><button class="btn danger" data-remove>${icon('trash')} Delete</button><button class="btn ghost" data-close>Close</button><button class="btn primary" data-ok>Save</button></div>`);
    const q = (sel) => m.el.querySelector(sel);
    const save = () => { if (send('edit', { id: s.id, name: q('[data-name]').value, key: q('[data-key-pick]')?.value, at: q('[data-at]')?.value })) m.close(); };
    q('[data-ok]').onclick = save;
    q('[data-name]').onkeydown = (e) => { if (e.key === 'Enter') save(); };
    q('[data-remove]').onclick = async () => {
      if (await ctx.confirm('Delete Sound', app ? `Delete ${s.name} from this campaign? You can bring it back with the restore button at the end of the list.` : `Delete ${s.name}? The file on your device is not touched.`, { confirmText: 'Delete', danger: true }) && send('remove', { id: s.id })) m.close();
    };
    if (onBoard) q('[data-replace]').onclick = () => { m.close(); pick({ list: 'board', key: s.key, name: s.name }, false); };
    m.el.addEventListener('input', slide);
  };

  // section: the id of the section a new subsection goes in, or nothing for a new section.
  const newPlace = (section) => {
    const m = ctx.openModal(`<h2>${section ? 'New Subsection' : 'New Section'}</h2>
      <label class="field"><span>Name</span><input class="input" maxlength="100" data-name></label>
      <div class="footer"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" data-ok>Add</button></div>`);
    const name = m.el.querySelector('[data-name]');
    const save = () => {
      if (!name.value.trim()) { name.focus(); return; }
      if (send('addSection', { section, name: name.value })) { if (section) unfold(section); m.close(); }
    };
    m.el.querySelector('[data-ok]').onclick = save;
    name.onkeydown = (e) => { if (e.key === 'Enter') save(); };
    name.focus();
  };
  const editPlace = (id) => {
    const x = sections().flatMap((s) => [s, ...s.parts.map((p) => ({ ...p, of: s }))]).find((p) => p.id === id);
    if (!x) return;
    const what = x.of ? 'Subsection' : 'Section';
    const m = ctx.openModal(`<h2>Edit ${what}</h2>
      <label class="field"><span>Name</span><input class="input" maxlength="100" value="${esc(x.name)}" data-name></label>
      <div class="footer"><button class="btn danger" data-remove>${icon('trash')} Delete</button><button class="btn ghost" data-close>Close</button><button class="btn primary" data-ok>Save</button></div>`);
    const name = m.el.querySelector('[data-name]');
    const save = () => { if (send('editSection', { id, name: name.value })) m.close(); };
    m.el.querySelector('[data-ok]').onclick = save;
    name.onkeydown = (e) => { if (e.key === 'Enter') save(); };
    m.el.querySelector('[data-remove]').onclick = async () => {
      if (await ctx.confirm(`Delete ${what}`, `Delete ${x.name}? Its sounds are kept and move to ${x.of ? x.of.name : 'Ambience'}.`, { confirmText: 'Delete', danger: true }) && send('removeSection', { id })) m.close();
    };
  };
  // What to add. at: where it goes; without it the DM chooses, and can make a whole section.
  const addMenu = (at) => {
    const sec = sections().find((s) => s.id === at);
    const m = ctx.openModal(`<h2>${sec ? `Add to ${esc(sec.name)}` : 'Add'}</h2>
      ${sec ? '' : `<label class="field"><span>Put sounds in</span><select class="input" data-at>${placeOptions('ambience')}</select></label>`}
      <div class="snd-add"><button type="button" class="btn primary" data-do="files">${icon('upload')} Choose sound files</button>
      <button type="button" class="btn" data-do="place">${icon('plus')} ${sec ? 'New subsection' : 'New section'}</button></div>
      <div class="footer"><button class="btn ghost" data-close>Close</button></div>`);
    m.el.querySelector('[data-do=files]').onclick = () => { const to = at || m.el.querySelector('[data-at]').value; m.close(); pick({ list: 'ambience', at: to }, true); };
    m.el.querySelector('[data-do=place]').onclick = () => { m.close(); newPlace(at); };
  };
  const unfold = (id) => { closed.delete(id); ctx.store.set('soundClosed', [...closed]); };

  // Everyone hears a slider while it moves; the server is told a few times a second.
  const waiting = new Map();
  const slide = (e) => {
    const id = e.target.dataset?.level;
    if (!id) return;
    const volume = e.target.value / 100;
    e.target.nextElementSibling.textContent = percent(volume);
    if (id === 'master') ctx.data().master = volume; else if (find(id)) find(id).volume = volume;
    player.level(id === 'master' ? null : id, volume);
    if (!waiting.has(id)) setTimeout(() => { const v = waiting.get(id); waiting.delete(id); send(id === 'master' ? 'master' : 'volume', { id, volume: v }); }, 120);
    waiting.set(id, volume);
  };

  const acts = {
    view: (id, b) => { view = b.dataset.key; ctx.store.set('soundView', view); editing = false; draw(); },
    toggle: (id) => send('toggle', { id, on: !find(id)?.on }),
    edit: (id) => { const s = find(id); if (s) edit(s); },
    add: () => addMenu(),
    grow: (id, b) => addMenu(b.dataset.key),
    addTo: (id, b) => pick({ list: 'ambience', at: b.dataset.key }, true),
    editPlace: (id, b) => editPlace(b.dataset.key),
    fold: (id, b) => { const k = b.dataset.key; if (closed.has(k)) closed.delete(k); else closed.add(k); ctx.store.set('soundClosed', [...closed]); draw(); },
    restore: () => send('restore'),
    jump: (id, b) => jump(b.dataset.key),
    fill: (id, b) => pick({ list: 'board', key: b.dataset.key }, true),
    shoot: (id) => send('play', { id }),
    stop: (id) => send('stop', { id }),
    stopAll: () => send('stopAll'),
    more: () => { more = true; draw(); },
    editing: () => { editing = !editing; draw(); },
    keys: () => { ctx.store.set('soundKeys', !ctx.store.get('soundKeys', true)); draw(); }
  };
  body.onclick = (e) => { const b = e.target.closest('[data-act]'); if (b) acts[b.dataset.act](b.closest('[data-id]')?.dataset.id, b); };
  body.oncontextmenu = (e) => { const p = e.target.closest('.snd-pad[data-id]'); if (p) { e.preventDefault(); acts.edit(p.dataset.id); } };
  body.addEventListener('input', slide);
  body.addEventListener('input', (e) => { if (e.target.matches('.snd-find input')) { query = e.target.value; showMatches(); } });
  body.addEventListener('keydown', (e) => {
    const find = e.target.closest?.('.snd-find');
    if (!find) return;
    const found = [...find.querySelectorAll('[data-act=jump]')];
    const i = found.indexOf(e.target);
    if (e.key === 'Enter' && i < 0 && found[0]) { e.preventDefault(); jump(found[0].dataset.key); }
    else if (e.key === 'Escape' && query) { e.stopPropagation(); query = ''; const f = find.querySelector('input'); f.value = ''; f.focus(); showMatches(); }
    else if (e.key === 'ArrowDown' && found.length) { e.preventDefault(); found[Math.min(i + 1, found.length - 1)].focus(); }
    else if (e.key === 'ArrowUp' && i >= 0) { e.preventDefault(); (found[i - 1] || find.querySelector('input')).focus(); }
  });
  body.addEventListener('change', (e) => {
    if (!e.target.matches('input[type=file]')) return;
    const files = [...e.target.files];
    e.target.value = '';
    if (files.length && picking) add(files, picking);
  });
  draw();
  return {
    draw,
    playing,
    level: (id, volume) => { // changed in another window of the DM's
      const input = body.querySelector(`[data-level="${id ?? 'master'}"]`);
      if (!input || waiting.has(id ?? 'master') || input.matches(':active')) return;
      input.value = Math.round(volume * 100);
      input.nextElementSibling.textContent = percent(volume);
    }
  };
}

// The soundboard's keys work from any panel, except while something is being typed.
export function soundForKey(e, data) {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return null;
  if (e.target.closest?.('input:not([type=range]):not([type=checkbox]), textarea, select, [contenteditable]')) return null;
  if (document.querySelector('.modal-back')) return null;
  const key = keyOf(e);
  return key ? data.board.find((s) => s.key === key) || null : null;
}
