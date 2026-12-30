import { icon } from './icons.js';
import { expandDiceTerms, parseExpression, parseRollRequest } from '/shared/dice.js';
import { CombatBoard } from './combat.js';
import { cropImage } from './crop.js';
import { Tabletop } from './tabletop.js';
import { Chat } from './chat.js';
import { Handouts } from './handouts.js';
import { EntryForm, KINDS as HB_KINDS } from './homebrew.js';
import { renderSoundsTab, SoundPlayer, soundForKey } from './sounds.js';
import { applyFonts, FONT_ACCEPT, FONT_PARTS, FONTS, fontCss, uploadFont, watchSheets } from './fonts.js';
import { applyBackground, applyTheme, buildTheme, campaignStyle, CLASSIC_TRIM, completeTheme, extractTheme, prepareBackground, retint, THEME_GROUPS, THEME_PRESETS, videoPoster, watchIframes } from './theme.js';

// ===========================================================================
// Utilities
// ===========================================================================

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const DM_NAME = 'The Dungeon Master';

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin'
  });
  let data = null;
  try { data = await res.json(); } catch { /* not json */ }
  if (!res.ok) {
    const error = new Error(data?.error || `Request failed (${res.status})`);
    error.status = res.status;
    error.data = data;
    throw error;
  }
  return data;
}

const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem(`oor.${key}`); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(`oor.${key}`, JSON.stringify(value)); } catch { /* private mode */ }
  }
};

function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

function timeAgo(ts) {
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

const DICE_RE = /\b(\d{0,3}d(?:4|6|8|10|12|20)(?:[ad]\d{1,2})?(?:\s*[+-]\s*(?:\d{0,3}d(?:4|6|8|10|12|20)(?:[ad]\d{1,2})?|\d{1,3}))*)\b/gi;

function linkDice(html) {
  // Only touch text between tags.
  return html.replace(/(^|>)([^<]+)/g, (m, open, text) =>
    open + text.replace(DICE_RE, (expr) => `<span class="roll-link" data-roll="${expr.replace(/\s+/g, '')}">${expr}</span>`));
}

// Small, safe markdown: escape first, then add a few constructs.
function rich(text) {
  const lines = esc(text || '').split(/\r?\n/);
  const out = [];
  let para = [];
  let list = null;
  const flushPara = () => { if (para.length) { out.push(`<p>${para.join('<br>')}</p>`); para = []; } };
  const flushList = () => { if (list) { out.push(`<ul>${list.map((li) => `<li>${li}</li>`).join('')}</ul>`); list = null; } };
  let table = null; // "| a | b |" lines: the first row is the header
  const flushTable = () => {
    if (!table) return;
    const cells = (row) => row.replace(/^\|\s?|\s?\|$/g, '').split(' | ');
    const [head, ...rows] = table;
    out.push(`<div class="rich-table"><table><thead><tr>${cells(head).map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${
      rows.map((r) => `<tr>${cells(r).map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
    table = null;
  };
  const inline = (s) => s
    .replace(/\[\[([^[\]\n]{1,120})\]\]/g, (m, inner) => `<a class="wl" href="#" tabindex="0" data-wl="${inner}">${esc(wikiParse(unesc(inner)).label)}</a>`)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g, '$1<em>$2</em>');
  for (const raw of lines) {
    const line = raw.trimEnd();
    let m;
    if (/^\|.*\|$/.test(line.trim())) { flushPara(); flushList(); (table ||= []).push(line.trim()); continue; }
    flushTable();
    if (!line.trim()) { flushPara(); flushList(); continue; }
    if ((m = line.match(/^(#{1,3})\s+(.*)$/))) {
      flushPara(); flushList();
      out.push(m[1].length === 1 ? `<h3>${inline(m[2])}</h3>` : `<h4>${inline(m[2])}</h4>`);
      continue;
    }
    if ((m = line.match(/^\s*[-*•]\s+(.*)$/))) { flushPara(); (list ||= []).push(inline(m[1])); continue; }
    if ((m = line.match(/^&gt;\s?(.*)$/))) { flushPara(); flushList(); out.push(`<blockquote>${inline(m[1])}</blockquote>`); continue; }
    flushList();
    para.push(inline(line));
  }
  flushPara(); flushList(); flushTable();
  return linkDice(out.join(''));
}

// ===========================================================================
// [[Links]]: notes can point at the compendium, lore, NPCs, sessions, notes and characters.
// [[Lich]] links to whatever is called Lich (the campaign's own pages first, then the
// compendium); [[monster:Lich]] picks the kind, [[Lich|the old king]] changes the shown text.
// A name that matches nothing is just highlighted.
// ===========================================================================

const WL_COMP = { spell: 'spells', monster: 'monsters', item: 'items', feat: 'feats', rule: 'rules', species: 'species', background: 'backgrounds',
  option: 'options', deity: 'deities', language: 'languages', hazard: 'hazards', vehicle: 'vehicles', object: 'objects', reward: 'rewards', facility: 'facilities' };
const WL_LOCAL = ['lore', 'npc', 'session', 'note', 'prep', 'encounter', 'character'];
const WL_PREFIX = { spells: 'spell', monsters: 'monster', items: 'item', feats: 'feat', rules: 'rule', species: 'species', backgrounds: 'background',
  options: 'option', deities: 'deity', languages: 'language', hazards: 'hazard', vehicles: 'vehicle', objects: 'object', rewards: 'reward', facilities: 'facility',
  lore: 'lore', npc: 'npc', session: 'session', note: 'note', prep: 'prep', encounter: 'encounter', character: 'character' };
const WL_LABEL = { spells: 'Spell', monsters: 'Monster', items: 'Item', feats: 'Feat', rules: 'Rule', species: 'Species', backgrounds: 'Background',
  options: 'Class option', deities: 'Deity', languages: 'Language', hazards: 'Trap or hazard', vehicles: 'Vehicle', objects: 'Object', rewards: 'Reward', facilities: 'Bastion facility',
  lore: 'Lore', npc: 'NPC', session: 'Session', note: 'My note', prep: 'Prep', encounter: 'Encounter', character: 'Character' };
const WL_ICON = { spells: 'sparkle', monsters: 'flame', items: 'gem', feats: 'crown', rules: 'compendium', species: 'user', backgrounds: 'scroll',
  options: 'rune', deities: 'temple', languages: 'speech', hazards: 'spikes', vehicles: 'wheel', objects: 'crate', rewards: 'medal', facilities: 'tower',
  lore: 'tome', npc: 'hood', session: 'calendar', note: 'quill', prep: 'scroll', encounter: 'swords', character: 'shield' };
const unesc = (s) => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

// "monster:Lich|the old king" -> { kind: 'monsters', name: 'Lich', label: 'the old king' }
function wikiParse(raw) {
  const [target, ...rest] = String(raw).split('|');
  const label = rest.join('|').trim();
  const m = target.match(/^\s*([a-z]+)\s*:\s*(.+)$/i);
  const pre = m && m[1].toLowerCase();
  const kind = pre && (WL_COMP[pre] || (WL_LOCAL.includes(pre) ? pre : null));
  const name = (kind ? m[2] : target).trim();
  return { kind, name, label: label || name };
}

// The campaign's own pages this person can see, and the party's characters (kept for a short while).
let wlIndex = null;
async function wikiIndex() {
  if (wlIndex && Date.now() - wlIndex.at < 20000) return wlIndex.items;
  const kinds = isDM() ? ['lore', 'npc', 'session', 'note', 'prep', 'encounter'] : ['lore', 'npc', 'session', 'note'];
  const lists = await Promise.all(kinds.map((k) => api(`/api/entries?kind=${k}`)
    .then((r) => r.entries.map((e) => ({ kind: k, id: e.id, name: e.title })))
    .catch(() => [])));
  const chars = await api(isDM() ? '/api/characters?all=1' : '/api/characters')
    .then((r) => r.characters.map((c) => ({ kind: 'character', id: c.id, name: c.name })))
    .catch(() => []);
  const items = [...lists.flat(), ...chars].filter((x) => x.name);
  wlIndex = { at: Date.now(), items };
  return items;
}

const wlComp = new Map(); // "cat|query" -> compendium search results
function wikiCompSearch(q, cat, limit = 12) {
  const key = `${cat || ''}|${q.toLowerCase()}|${limit}`;
  if (!wlComp.has(key)) {
    if (wlComp.size > 300) wlComp.delete(wlComp.keys().next().value);
    wlComp.set(key, api(`/cs/api/compendium/search?q=${encodeURIComponent(q)}&limit=${limit}${cat ? `&cat=${cat}` : ''}`)
      .then((r) => r.results.map((x) => ({ kind: x.cat, id: x.id, name: x.name, sub: x.subtitle })))
      .catch(() => { wlComp.delete(key); return []; }));
  }
  return wlComp.get(key);
}

// What a bare name links to: the campaign's own pages first, then the compendium.
function wikiWinner(name, local, comp) {
  const key = name.toLowerCase();
  return local.find((x) => x.name.toLowerCase() === key) || comp.find((x) => x.name.toLowerCase() === key) || null;
}

const wlResolved = new Map();
function wikiResolve(raw) {
  const { kind, name } = wikiParse(raw);
  const key = `${kind || ''}:${name.toLowerCase()}`;
  if (!wlResolved.has(key)) {
    wlResolved.set(key, (async () => {
      if (!name) return null;
      const comp = !kind || WL_PREFIX[kind] && Object.values(WL_COMP).includes(kind);
      const local = (!kind || WL_LOCAL.includes(kind)) ? (await wikiIndex()).filter((x) => !kind || x.kind === kind) : [];
      const hits = comp ? await wikiCompSearch(name, Object.values(WL_COMP).includes(kind) ? kind : '') : [];
      return wikiWinner(name, local, hits);
    })());
    setTimeout(() => wlResolved.delete(key), 30000);
  }
  return wlResolved.get(key);
}

// Mark every link that is on screen: found ones become clickable, the rest stay highlighted.
const wlPending = new WeakSet();
function wikiScan(doc = document) {
  if (wlPending.has(doc)) return;
  wlPending.add(doc);
  requestAnimationFrame(() => {
    wlPending.delete(doc);
    for (const a of $$('a.wl:not([data-state])', doc)) {
      a.dataset.state = 'wait';
      wikiResolve(unesc(a.dataset.wl)).then((t) => {
        if (!a.isConnected) return;
        if (!t) { a.dataset.state = 'missing'; a.title = 'Nothing by this name yet'; a.removeAttribute('tabindex'); return; }
        a.dataset.state = 'ok';
        a.dataset.kind = t.kind;
        a.dataset.id = t.id;
        a.title = `${WL_LABEL[t.kind] || ''}: ${t.name}`;
      });
    }
  });
}

function openWikiTarget(kind, id) {
  if (Object.values(WL_COMP).includes(kind)) return openCompendium(kind, id);
  const open = (tab) => {
    if ($('#table').classList.contains('side-collapsed')) togglePanel('side', true);
    selectTab(tab);
  };
  if (kind === 'character') {
    if (isDM()) {
      const party = paneOf('party');
      if (party) { open('party'); return party.openCharacter(id); }
      state.pendingCharacter = Number(id);
      return open('party');
    }
    if (Number(id) === Number(state.session?.characterId)) return open('sheet');
    return toast('Only the owner and the DM can open that character sheet.', 'error');
  }
  const tab = kind === 'prep' || kind === 'encounter' ? 'prep' : kind;
  const pane = paneOf(tab);
  if (pane?.entryKind === kind) { open(tab); return pane.openEntry(id); }
  if (pane?.isEditing?.()) { open(tab); return toast('Save or cancel what you are editing in Prep first.', 'error'); }
  state.pendingEntry = { kind, id };
  if (tab === 'prep') state.prepSub = kind;
  if (pane) { open(tab); return renderPrepTab(pane); }
  return open(tab);
}

// Typing "[[" in any notes box offers matching pages; pick one or finish with "]]".
// doc: this page, or a character sheet's frame (same site), whose boxes get the same help.
function wireWikiSuggest(doc = document) {
  const win = doc.defaultView || window;
  const menu = doc.createElement('div');
  menu.className = 'wl-menu hidden';
  menu.setAttribute('role', 'listbox');
  doc.body.appendChild(menu);
  let ta = null;
  let start = 0;
  let items = [];
  let sel = 0;
  let seq = 0;
  const close = () => { menu.classList.add('hidden'); ta = null; items = []; };
  const draw = () => {
    if (!ta) return;
    menu.innerHTML = items.length ? items.map((it, i) => `<button type="button" role="option" class="wl-opt ${i === sel ? 'on' : ''}" data-i="${i}">
        <span class="wl-ic">${icon(WL_ICON[it.kind] || 'sparkle')}</span><span class="wl-name">${esc(it.name)}</span><small>${esc(WL_LABEL[it.kind] || '')}</small></button>`).join('')
      : '<div class="wl-none">No matches. Keep typing, or close with ]]</div>';
    const p = caretPoint(ta, ta.selectionStart);
    const w = Math.min(320, win.innerWidth - 16);
    menu.style.width = `${w}px`;
    menu.style.left = `${Math.max(8, Math.min(p.x, win.innerWidth - w - 8))}px`;
    menu.classList.remove('hidden');
    const h = menu.offsetHeight;
    const below = p.y + p.line + 4;
    menu.style.top = `${below + h > win.innerHeight - 8 ? Math.max(8, p.y - h - 4) : below}px`;
  };
  const update = async (t) => {
    const before = t.value.slice(0, t.selectionStart);
    const m = before.match(/\[\[([^[\]\n|]{0,60})$/);
    if (!m) return close();
    ta = t;
    start = before.length - m[1].length;
    const q = m[1].trim();
    const my = ++seq;
    const pre = wikiParse(q);
    const local = (await wikiIndex()).filter((x) => (!pre.kind || x.kind === pre.kind) && (!pre.name || x.name.toLowerCase().includes(pre.name.toLowerCase())));
    local.sort((a, b) => (b.name.toLowerCase().startsWith(pre.name.toLowerCase()) - a.name.toLowerCase().startsWith(pre.name.toLowerCase())) || a.name.localeCompare(b.name));
    if (my !== seq || ta !== t) return undefined;
    items = local.slice(0, 6);
    sel = 0;
    draw();
    if (pre.name.length < 2 || (pre.kind && !Object.values(WL_COMP).includes(pre.kind))) return undefined;
    const comp = await wikiCompSearch(pre.name, Object.values(WL_COMP).includes(pre.kind) ? pre.kind : '', 10);
    if (my !== seq || ta !== t) return undefined;
    items = [...local.slice(0, 5), ...comp.slice(0, 9 - Math.min(5, local.length))];
    draw();
    return undefined;
  };
  const pick = (i) => {
    const it = items[i];
    if (!it || !ta) return;
    const t = ta;
    // A bare name links to the campaign's own page first; spell out the kind when this is not that one.
    const all = items;
    const winner = wikiWinner(it.name, all.filter((x) => WL_LOCAL.includes(x.kind)), all.filter((x) => !WL_LOCAL.includes(x.kind)));
    const text = `${winner && (winner.kind !== it.kind || winner.id !== it.id) ? `${WL_PREFIX[it.kind]}:` : ''}${it.name}]]`;
    const end = t.selectionStart;
    const after = t.value.slice(end).startsWith(']]') ? end + 2 : end;
    t.value = t.value.slice(0, start) + text + t.value.slice(after);
    const caret = start + text.length;
    t.setSelectionRange(caret, caret);
    t.dispatchEvent(new Event('input', { bubbles: true }));
    close();
    t.focus();
  };
  doc.addEventListener('input', (e) => {
    const t = e.target;
    if (t?.tagName === 'TEXTAREA' && !t.closest('[data-no-links]')) update(t);
  });
  doc.addEventListener('keydown', (e) => {
    if (!ta || e.target !== ta || menu.classList.contains('hidden')) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!items.length) return;
      e.preventDefault();
      sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      draw();
    } else if ((e.key === 'Enter' || e.key === 'Tab') && items.length) {
      e.preventDefault();
      pick(sel);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  }, true);
  doc.addEventListener('click', (e) => {
    if (e.target.closest?.('textarea') && e.target === ta) update(ta);
  });
  menu.addEventListener('pointerdown', (e) => {
    e.preventDefault(); // keep the text box focused
    const b = e.target.closest('[data-i]');
    if (b) pick(Number(b.dataset.i));
  });
  doc.addEventListener('focusout', (e) => { if (e.target === ta) setTimeout(() => { if (doc.activeElement !== ta) close(); }, 120); });
  win.addEventListener('resize', () => ta && draw());

  // Following a link, and marking links as they appear.
  doc.addEventListener('click', (e) => {
    const a = e.target.closest?.('a.wl');
    if (!a) return;
    e.preventDefault();
    if (a.dataset.state === 'ok') openWikiTarget(a.dataset.kind, a.dataset.id);
  });
  doc.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches?.('a.wl[data-state="ok"]')) openWikiTarget(e.target.dataset.kind, e.target.dataset.id);
  });
  new MutationObserver(() => { if (doc.querySelector('a.wl:not([data-state])')) wikiScan(doc); })
    .observe(doc.body, { childList: true, subtree: true });
  if (doc.querySelector('a.wl:not([data-state])')) wikiScan(doc);
}

// A character sheet (backstory, inventory, item and feat descriptions...) runs in a frame of its
// own. It asks for this once it has loaded: [[links]] in its text become links, every text box
// gets the "[[" suggestions, and a box that holds links lists them underneath, ready to click.
const WL_TEXT_RE = /(\[\[[^[\]\n]{1,120}\]\])/;
function attachWikiDoc(doc) {
  if (!doc?.body || doc.body.dataset.wlAttached) return;
  doc.body.dataset.wlAttached = '1';
  wireWikiSuggest(doc);
  const anchor = (inner) => {
    const a = doc.createElement('a');
    a.className = 'wl';
    a.href = '#';
    a.tabIndex = 0;
    a.dataset.wl = esc(inner);
    a.textContent = wikiParse(inner).label;
    return a;
  };
  const SKIP = new Set(['TEXTAREA', 'INPUT', 'SCRIPT', 'STYLE', 'SELECT', 'OPTION', 'A', 'BUTTON']);
  const linkify = (root) => {
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => {
        if (!n.nodeValue.includes('[[')) return NodeFilter.FILTER_REJECT;
        for (let p = n.parentElement; p; p = p.parentElement) {
          if (SKIP.has(p.tagName) || p.classList.contains('wl-menu') || p.isContentEditable) return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const n of nodes) {
      const parts = n.nodeValue.split(WL_TEXT_RE);
      if (parts.length < 2) continue;
      const frag = doc.createDocumentFragment();
      parts.forEach((part, i) => {
        if (i % 2) frag.appendChild(anchor(part.slice(2, -2)));
        else if (part) frag.appendChild(doc.createTextNode(part));
      });
      n.replaceWith(frag);
    }
  };
  // Links written in a text box, listed under it (a text box itself cannot hold clickable links).
  const chips = (t) => {
    if (t.closest('[data-no-links]')) return;
    let box = t.nextElementSibling?.classList.contains('wl-chips') ? t.nextElementSibling : null;
    const found = [...new Set([...t.value.matchAll(/\[\[([^[\]\n]{1,120})\]\]/g)].map((m) => m[1]))].slice(0, 30);
    if (!found.length) { box?.remove(); return; }
    if (!box) {
      box = doc.createElement('div');
      box.className = 'wl-chips';
      t.after(box);
    }
    const key = found.join('\n');
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    box.textContent = '';
    box.appendChild(Object.assign(doc.createElement('span'), { className: 'wl-chips-label', textContent: 'Links:' }));
    found.forEach((inner) => box.appendChild(anchor(inner)));
  };
  linkify(doc.body);
  doc.querySelectorAll('textarea').forEach(chips);
  const later = debounce((t) => chips(t), 350);
  doc.addEventListener('input', (e) => { if (e.target?.tagName === 'TEXTAREA') later(e.target); });
  doc.addEventListener('change', (e) => { if (e.target?.tagName === 'TEXTAREA') chips(e.target); });
  new MutationObserver((muts) => {
    for (const m of muts) {
      for (const n of m.addedNodes) {
        if (n.nodeType === 3 && n.nodeValue.includes('[[') && n.parentElement) linkify(n.parentElement);
        else if (n.nodeType === 1 && !n.classList.contains('wl-chips') && !n.classList.contains('wl-menu')) {
          if (n.textContent.includes('[[')) linkify(n);
          (n.tagName === 'TEXTAREA' ? [n] : [...n.querySelectorAll('textarea')]).forEach(chips);
        }
      }
    }
  }).observe(doc.body, { childList: true, subtree: true });
}
window.oracleLinks = { attach: attachWikiDoc };

// Screen position of the text caret in a textarea (via a hidden copy of its text).
function caretPoint(ta, pos) {
  const doc = ta.ownerDocument;
  const cs = (doc.defaultView || window).getComputedStyle(ta);
  const div = doc.createElement('div');
  for (const p of ['boxSizing', 'width', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'paddingTop', 'paddingRight',
    'paddingBottom', 'paddingLeft', 'fontStyle', 'fontVariant', 'fontWeight', 'fontSize', 'lineHeight', 'fontFamily', 'letterSpacing', 'wordSpacing', 'tabSize', 'textIndent']) {
    div.style[p] = cs[p];
  }
  Object.assign(div.style, { position: 'fixed', visibility: 'hidden', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', top: '0', left: '-9999px', height: 'auto' });
  div.textContent = ta.value.slice(0, pos);
  const span = doc.createElement('span');
  span.textContent = '​';
  div.appendChild(span);
  doc.body.appendChild(div);
  const r = ta.getBoundingClientRect();
  const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.35;
  const x = r.left + span.offsetLeft - ta.scrollLeft;
  const y = r.top + span.offsetTop - ta.scrollTop;
  div.remove();
  return { x: Math.min(Math.max(x, r.left), r.right - 20), y: Math.min(Math.max(y, r.top), r.bottom - lh), line: lh };
}

// ---- Notes at the end of a compendium entry (DM; shown to players only when shared) ----

async function compendiumNotes(box, cat, id) {
  let note = null;
  try { note = (await api(`/api/compendium-notes/${cat}/${id}`)).note; } catch { return; }
  if (!box.isConnected) return;
  const view = () => {
    if (!note && !isDM()) { box.innerHTML = ''; return; }
    box.innerHTML = note ? `
      <div class="section-kind comp-notes-head"><span>Notes</span>${isDM() ? `<span class="pill dim">${note.shared ? `${icon('eye')} Players can see` : `${icon('eyeOff')} Only you`}</span>
        <button class="icon-btn sm ghost" data-cn="edit" title="Edit notes">${icon('pen')}</button>` : ''}</div>
      <div class="rich">${rich(note.text)}</div>`
      : `<button class="btn sm comp-notes-add" data-cn="edit">${icon('plus')} Add notes</button>`;
  };
  const edit = () => {
    box.innerHTML = `<div class="section-kind">Notes</div>
      <textarea class="input comp-notes-text" rows="6" placeholder="Anything to remember: tactics, loot, spells. Type [[ to link a spell, monster, NPC, lore page...">${esc(note?.text || '')}</textarea>
      <label class="check"><input type="checkbox" data-cn-shared ${note?.shared ? 'checked' : ''} /> Players can see these notes</label>
      <div class="actions">
        <button class="btn sm primary" data-cn="save">${icon('check')} Save</button>
        <button class="btn sm ghost" data-cn="cancel">Cancel</button>
        ${note ? `<button class="btn sm danger" data-cn="delete">${icon('trash')} Delete</button>` : ''}
      </div>`;
    $('textarea', box).focus();
  };
  const save = async (text) => {
    try {
      note = (await api(`/api/compendium-notes/${cat}/${id}`, { method: 'PUT', body: { text, shared: $('[data-cn-shared]', box)?.checked || false } })).note;
      view();
    } catch (e) { toast(e.message, 'error'); }
  };
  box.onclick = async (e) => {
    const b = e.target.closest('[data-cn]');
    if (!b) return;
    if (b.dataset.cn === 'edit') edit();
    if (b.dataset.cn === 'cancel') view();
    if (b.dataset.cn === 'save') save($('textarea', box).value);
    if (b.dataset.cn === 'delete' && await confirmModal('Delete Notes', 'Delete these notes? This cannot be undone.', { confirmText: 'Delete', danger: true })) save('');
  };
  view();
}

function toast(message, type = '') {
  const box = $('#toasts');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  box.appendChild(el);
  setTimeout(() => { el.style.transition = 'opacity .4s'; el.style.opacity = '0'; }, 3800);
  setTimeout(() => el.remove(), 4300);
}

// ===========================================================================
// Modal
// ===========================================================================

// mayClose: asked when the person closes it (Esc, outside, a close button); false keeps it open.
function openModal(html, { wide = false, onClose, mayClose } = {}) {
  const root = $('#modalRoot');
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="frame modal ${wide ? 'wide' : ''}">
    ${wide ? '' : '<i class="corner tl"></i><i class="corner tr"></i><i class="corner bl"></i><i class="corner br"></i>'}
    ${html}</div>`;
  root.appendChild(back);
  const close = () => {
    back.remove();
    window.removeEventListener('keydown', onKey);
    onClose?.();
  };
  const ask = async () => { if (!mayClose || await mayClose()) close(); };
  const onKey = (e) => { if (e.key === 'Escape' && root.lastElementChild === back) ask(); };
  window.addEventListener('keydown', onKey);
  back.addEventListener('mousedown', (e) => { if (e.target === back && !wide) ask(); });
  $$('[data-close]', back).forEach((b) => b.addEventListener('click', ask));
  return { el: back, close };
}

function confirmModal(title, message, { confirmText = 'Confirm', danger = false } = {}) {
  return new Promise((resolve) => {
    let answered = false;
    const m = openModal(`
      <h2>${esc(title)}</h2>
      <p>${esc(message)}</p>
      <div class="footer">
        <button class="btn ghost" data-close>Cancel</button>
        <button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(confirmText)}</button>
      </div>`, { onClose: () => { if (!answered) resolve(false); } });
    $('[data-ok]', m.el).addEventListener('click', () => { answered = true; m.close(); resolve(true); });
    $('[data-ok]', m.el).focus();
  });
}

function removePlayerModal(player, askPassword) {
  return new Promise((resolve) => {
    let answered = false;
    const m = openModal(`
      <h2>Remove Player</h2>
      <p>Remove <strong>${esc(player.name)}</strong>? They are signed out everywhere, and their private notes and saved rolls are deleted. Lore, NPCs and roll history they added stay. This cannot be undone.</p>
      <label class="check-field"><input type="checkbox" data-del-chars />
        <span>Also delete their characters. If left unticked, their characters are kept and only the DM can see them, until the DM gives them a new owner in the character editor.</span></label>
      ${askPassword ? `<label class="field"><span>DM password</span>
        <input class="input" type="password" autocomplete="current-password" maxlength="200" data-dm-pass></label>` : ''}
      <div class="footer">
        <button class="btn ghost" data-close>Cancel</button>
        <button class="btn danger" data-ok>Remove</button>
      </div>`, { onClose: () => { if (!answered) resolve(null); } });
    $('[data-ok]', m.el).addEventListener('click', () => {
      answered = true;
      const deleteCharacters = $('[data-del-chars]', m.el).checked;
      const password = $('[data-dm-pass]', m.el)?.value;
      m.close();
      resolve({ deleteCharacters, password });
    });
  });
}

function promptModal(title, label, { placeholder = '', confirmText = 'Create', maxLength = 40 } = {}) {
  return new Promise((resolve) => {
    let answered = false;
    const m = openModal(`
      <h2>${esc(title)}</h2>
      <label class="field"><span>${esc(label)}</span>
        <input class="input" maxlength="${maxLength}" placeholder="${esc(placeholder)}" data-input /></label>
      <div class="error-text" data-error></div>
      <div class="footer">
        <button class="btn ghost" data-close>Cancel</button>
        <button class="btn primary" data-ok>${esc(confirmText)}</button>
      </div>`, { onClose: () => { if (!answered) resolve(null); } });
    const input = $('[data-input]', m.el);
    const submit = async () => {
      const value = input.value.trim();
      if (!value) { $('[data-error]', m.el).textContent = 'Please enter a name.'; return; }
      answered = true;
      m.close();
      resolve(value);
    };
    $('[data-ok]', m.el).addEventListener('click', submit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
    input.focus();
  });
}

// Before a character sheet's frame goes to another page or away: text still being saved is sent first,
// and an editor with unsaved changes asks. Resolves false to stay.
async function mayLeaveSheet(frame) {
  let w;
  try { w = frame?.contentWindow; void w?.document; } catch { return true; }
  if (w?.sheetUnsaved) {
    if (!await confirmModal('Unsaved Changes', 'The character editor has changes that are not saved. Leave without saving them?', { confirmText: 'Leave without saving', danger: true })) return false;
    w.sheetUnsaved = false;
  }
  await w?.sheetFlush?.();
  return true;
}

async function goSheet(frame, src) {
  if (await mayLeaveSheet(frame)) frame.src = src;
}

// Someone else changed the sheet: show it again, without losing what is being typed.
async function refreshSheet(frame, id) {
  try {
    if (frame.contentWindow.location.pathname !== `/cs/character/${id}`) return;
    await frame.contentWindow.sheetFlush?.();
    frame.contentWindow.location.reload();
  } catch { /* cross-origin never happens here */ }
}

function openSheetEditor(url, title) {
  return new Promise((resolve) => {
    let savedId = null;
    const m = openModal(`
      <div class="wide-head">
        <span class="icon-title" style="color:var(--magenta)">${icon('shield')}</span>
        <h2>${esc(title)}</h2>
        <button class="icon-btn" data-close title="Close">${icon('close')}</button>
      </div>
      <iframe src="${esc(url)}" title="${esc(title)}"></iframe>`, {
      wide: true,
      mayClose: () => mayLeaveSheet($('iframe', m.el)),
      onClose: () => { window.removeEventListener('message', onMsg); resolve(savedId); }
    });
    const startPath = new URL(url, location.href).pathname;
    const onMsg = (event) => {
      if (event.origin !== location.origin || event.data?.type !== 'oracle-sheet-page') return;
      const path = event.data.path;
      const match = path.match(/^\/cs\/character\/(\d+)$/);
      if (match && path !== startPath) {
        savedId = Number(match[1]);
        m.close();
      }
    };
    window.addEventListener('message', onMsg);
  });
}

// ===========================================================================
// State
// ===========================================================================

const state = {
  session: null,
  players: [],
  campaigns: [],
  characters: [],
  ws: null,
  dice: null,
  tab: null,
  hiddenMode: false,
  skin: store.get('skin', 'red'),
  rolls: [],
  banner: { rollId: null, timer: null },
  sound: store.get('sound', true),
  sounds: { master: 0.8, ambience: [], board: [] }, // the DM's lists; for a player, only what is playing
  combat: null,
  board: null,
  panels: {}
};

const isDM = () => state.session?.role === 'dm';

// ===========================================================================
// Loading & gate
// ===========================================================================

async function boot() {
  wireWikiSuggest();
  let session = null;
  try {
    session = (await api('/api/session')).session;
  } catch { /* offline */ }
  state.session = session;
  watchIframes();
  watchSheets();
  applyBackground(campaignStyle(session?.campaign));
  applyFonts(session?.campaign?.fonts);
  // A refresh comes back to the table; opening the page anew starts at choosing a player.
  if (session?.campaign && session.role && seat.taken()) enterTable();
  else await showGate('player');
  $('#loading').classList.add('done');
}

// Remembers, for this browser tab only, that someone is sitting at the table.
const seat = {
  taken() { try { return sessionStorage.getItem('oor.seat') === '1'; } catch { return false; } },
  set(on) { try { if (on) sessionStorage.setItem('oor.seat', '1'); else sessionStorage.removeItem('oor.seat'); } catch { /* private mode */ } }
};

function showScreen(id) {
  for (const s of ['gate', 'table']) $(`#${s}`).classList.toggle('hidden', s !== id);
}

function stepDots(n) {
  return `<div class="steps">${[1, 2, 3].map((i) => `<i class="${i <= n ? 'on' : ''}"></i>`).join('')}</div>`;
}

function divider() {
  return '<span class="divider" aria-hidden="true"></span>';
}

async function showGate(step) {
  disconnectTable();
  tableSound.leave();
  $('#soundPop').classList.add('hidden');
  setOffline(false);
  seat.set(false);
  showScreen('gate');
  const body = $('#gateBody');
  // Keep the current card until the next one is ready; only a slow load shows the spinner.
  const slow = setTimeout(() => { body.innerHTML = '<div class="spinner"></div>'; }, 400);
  try {
    if (step === 'player') await gatePlayer(body);
    else if (step === 'campaign') await gateCampaign(body);
    else await gateCharacter(body);
    clearTimeout(slow);
  } catch (error) {
    clearTimeout(slow);
    body.innerHTML = `<h2>Connection problem</h2>${divider()}<p class="error-text">${esc(error.message)}</p>
      <div class="gate-actions"><button class="btn primary" id="retry">Try again</button></div>`;
    $('#retry').onclick = () => showGate(step);
  }
}

async function gatePlayer(body, preselect) {
  const found = await api('/api/players');
  state.players = found.players;
  const last = preselect || state.session?.player?.id || store.get('player');
  body.innerHTML = `
    ${stepDots(1)}
    <h2>Select Player</h2>
    ${divider()}
    ${(found.notices || []).map((n) => `<p class="data-notice">${icon('info')}<span>${esc(n)}</span></p>`).join('')}
    <label class="field"><span>Player</span>
      <select class="input" id="playerSelect">
        ${state.players.length ? '' : '<option value="">No players yet</option>'}
        ${state.players.map((p) => `<option value="${p.id}" ${p.id === last ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
      </select>
    </label>
    <div class="error-text" id="gateError"></div>
    <div class="gate-actions">
      <button class="btn primary" id="playerGo" ${state.players.length ? '' : 'disabled'}>Continue ${icon('next')}</button>
      <button class="btn" id="playerNew">${icon('plus')} New Player</button>
      <button class="btn remove-btn" id="playerRemove" ${state.players.length ? '' : 'disabled'}>${icon('trash')} Remove Player</button>
    </div>`;
  $('#playerRemove').onclick = async () => {
    const player = state.players.find((p) => p.id === $('#playerSelect').value);
    if (!player) return;
    const choice = await removePlayerModal(player, found.dmPassword && state.session?.role !== 'dm');
    if (!choice) return;
    try {
      const out = await api(`/api/players/${encodeURIComponent(player.id)}?characters=${choice.deleteCharacters ? 'delete' : 'keep'}`, { method: 'DELETE', body: { password: choice.password } });
      if (store.get('player') === player.id) store.set('player', '');
      if (state.session?.player?.id === player.id) state.session = null;
      const chars = out.deletedCharacters ? `, ${out.deletedCharacters} character${out.deletedCharacters === 1 ? '' : 's'} deleted`
        : out.keptCharacters ? `, ${out.keptCharacters} character${out.keptCharacters === 1 ? '' : 's'} kept for the DM` : '';
      toast(`Removed ${player.name}${chars}.`);
      await gatePlayer(body);
    } catch (error) {
      $('#gateError').textContent = error.message;
    }
  };
  $('#playerNew').onclick = async () => {
    const name = await promptModal('New Player', 'Player name', { placeholder: 'Your name' });
    if (!name) return;
    try {
      const { player } = await api('/api/players', { method: 'POST', body: { name } });
      store.set('player', player.id);
      await gatePlayer(body, player.id);
    } catch (error) {
      $('#gateError').textContent = error.message;
    }
  };
  $('#playerGo').onclick = async () => {
    const playerId = $('#playerSelect').value;
    if (!playerId) return;
    try {
      state.session = (await api('/api/session', { method: 'POST', body: { playerId } })).session;
      store.set('player', playerId);
      showGate('campaign');
    } catch (error) {
      $('#gateError').textContent = error.message;
    }
  };
}

async function gateCampaign(body, preselect) {
  state.campaigns = (await api('/api/campaigns')).campaigns;
  const last = preselect || store.get('campaign');
  body.innerHTML = `
    ${stepDots(2)}
    <h2>Select Campaign</h2>
    ${divider()}
    <div class="breadcrumb">Player <b>${esc(state.session.player.name)}</b></div>
    <label class="field"><span>Campaign</span>
      <select class="input" id="campaignSelect">
        ${state.campaigns.length ? '' : '<option value="">No campaigns yet</option>'}
        ${state.campaigns.map((c) => `<option value="${c.id}" ${c.id === last ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
      </select>
    </label>
    <div class="error-text" id="gateError"></div>
    <div class="gate-actions">
      <button class="btn primary" id="campaignGo" ${state.campaigns.length ? '' : 'disabled'}>Continue ${icon('next')}</button>
      <button class="btn" id="campaignBack">${icon('back')} Back</button>
      <button class="btn" id="campaignNew">${icon('plus')} New Campaign</button>
    </div>`;
  $('#campaignBack').onclick = () => showGate('player');
  $('#campaignNew').onclick = async () => {
    const name = await promptModal('New Campaign', 'Campaign name', { maxLength: 80 });
    if (!name) return;
    try {
      const { campaign } = await api('/api/campaigns', { method: 'POST', body: { name } });
      store.set('campaign', campaign.id);
      await gateCampaign(body, campaign.id);
    } catch (error) {
      $('#gateError').textContent = error.message;
    }
  };
  $('#campaignGo').onclick = async () => {
    const campaignId = $('#campaignSelect').value;
    if (!campaignId) return;
    try {
      state.session = (await api('/api/session/campaign', { method: 'POST', body: { campaignId } })).session;
      applyBackground(campaignStyle(state.session.campaign));
      applyFonts(state.session.campaign.fonts);
      store.set('campaign', campaignId);
      showGate('character');
    } catch (error) {
      if (error.status === 401) return showGate('player');
      $('#gateError').textContent = error.message;
    }
  };
}

async function gateCharacter(body, preselect) {
  let error = '';
  try {
    state.characters = (await api('/api/characters')).characters;
  } catch (e) {
    if (e.status === 401) return showGate('player');
    state.characters = [];
    error = e.message;
  }
  const lastKey = `character.${state.session.campaign.id}`;
  const last = preselect != null ? String(preselect) : String(store.get(lastKey, 'dm'));
  body.innerHTML = `
    ${stepDots(3)}
    <h2>Select Character</h2>
    ${divider()}
    <div class="breadcrumb"><b>${esc(state.session.player.name)}</b>, <b>${esc(state.session.campaign.name)}</b></div>
    <label class="field"><span>Character</span>
      <select class="input" id="charSelect">
        <option value="dm" ${last === 'dm' ? 'selected' : ''}>${DM_NAME}</option>
        ${state.characters.length ? `<optgroup label="Your characters">${state.characters.map((c) => `
          <option value="${c.id}" ${String(c.id) === last ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</optgroup>` : ''}
      </select>
    </label>
    <div id="charPreview"></div>
    <label class="field hidden" id="dmPassField"><span>DM password</span>
      <input class="input" id="dmPass" type="password" autocomplete="current-password" maxlength="200"></label>
    <div class="error-text" id="gateError">${esc(error)}</div>
    <div class="gate-actions">
      <button class="btn primary" id="charGo">Enter ${icon('next')}</button>
      <button class="btn" id="charNew">${icon('plus')} New</button>
      <button class="btn" id="charEdit">${icon('pen')} Edit</button>
      <button class="btn danger" id="charDelete">${icon('trash')} Delete</button>
    </div>
    <div class="gate-actions" style="margin-top:.7rem">
      <button class="btn ghost" id="charBack">${icon('back')} Back</button>
    </div>`;

  const select = $('#charSelect');
  const refresh = () => {
    const value = select.value;
    const dm = value === 'dm';
    $('#charEdit').disabled = dm;
    $('#charDelete').disabled = dm;
    $('#dmPassField').classList.toggle('hidden', !(dm && state.session.dmPassword));
    const c = state.characters.find((x) => String(x.id) === value);
    $('#charPreview').innerHTML = dm ? `
      <div class="char-preview">
        <div class="crest">${icon('crown')}</div>
        <div><div class="name">${DM_NAME}</div><div class="meta">Sees every sheet and every hidden roll</div></div>
      </div>` : c ? `
      <div class="char-preview">
        <div class="crest">${icon('shield')}</div>
        <div><div class="name">${esc(c.name)}</div>
          <div class="meta">Level ${c.level} ${esc(c.species_name)} ${esc(c.class_label || (c.class_name + (c.subclass_name ? ` (${c.subclass_name})` : '')))}</div></div>
        <div class="stats">
          <span class="pill">AC ${c.armor_class ?? '–'}</span>
          <span class="pill magenta">HP ${c.hp_current ?? '?'}/${c.hp_max ?? '?'}</span>
        </div>
      </div>` : '';
  };
  select.onchange = refresh;
  refresh();

  $('#charBack').onclick = () => showGate('campaign');
  $('#charNew').onclick = async () => {
    const id = await openSheetEditor('/cs/create', 'New Character');
    await gateCharacter(body, id ?? select.value);
  };
  $('#charEdit').onclick = async () => {
    const id = select.value;
    const c = state.characters.find((x) => String(x.id) === id);
    if (!c) return;
    await openSheetEditor(`/cs/character/${id}/edit`, `Edit ${c.name}`);
    await gateCharacter(body, id);
  };
  $('#charDelete').onclick = async () => {
    const c = state.characters.find((x) => String(x.id) === select.value);
    if (!c) return;
    const ok = await confirmModal('Delete Character', `Delete ${c.name} permanently? This cannot be undone.`, { confirmText: 'Delete', danger: true });
    if (!ok) return;
    try {
      await api(`/api/characters/${c.id}`, { method: 'DELETE' });
      await gateCharacter(body, 'dm');
    } catch (e) {
      $('#gateError').textContent = e.message;
    }
  };
  $('#dmPass').onkeydown = (e) => { if (e.key === 'Enter') $('#charGo').click(); };
  $('#charGo').onclick = async () => {
    const value = select.value;
    try {
      const payload = value === 'dm' ? { dm: true, password: $('#dmPass').value } : { characterId: Number(value) };
      state.session = (await api('/api/session/character', { method: 'POST', body: payload })).session;
      store.set(lastKey, value);
      enterTable();
    } catch (e) {
      if (e.status === 401) return showGate('player');
      if (value === 'dm' && e.status === 403) { $('#dmPassField').classList.remove('hidden'); $('#dmPass').select(); }
      $('#gateError').textContent = e.message;
    }
  };
}

// ===========================================================================
// Table
// ===========================================================================

const TABS_PLAYER = [
  { id: 'sheet', label: 'Character', icon: 'shield' },
  { id: 'compendium', label: 'Compendium', icon: 'compendium' },
  { sep: true },
  { id: 'session', label: 'Sessions', icon: 'calendar' },
  { id: 'lore', label: 'Lore', icon: 'tome' },
  { id: 'npc', label: 'NPCs', icon: 'hood' },
  { id: 'handouts', label: 'Handouts', icon: 'handout' },
  { id: 'note', label: 'My Notes', icon: 'quill' },
  { sep: true },
  { id: 'names', label: 'Names', icon: 'nameTag' }
];
const TABS_DM = [
  { id: 'party', label: 'Party Sheets', icon: 'party' },
  { id: 'prep', label: 'Prep', icon: 'scroll' },
  { id: 'compendium', label: 'Compendium', icon: 'compendium' },
  { sep: true },
  { id: 'session', label: 'Sessions', icon: 'calendar' },
  { id: 'lore', label: 'Lore', icon: 'tome' },
  { id: 'npc', label: 'NPCs', icon: 'hood' },
  { id: 'handouts', label: 'Handouts', icon: 'handout' },
  { id: 'note', label: 'My Notes', icon: 'quill' },
  { sep: true },
  { id: 'names', label: 'Names', icon: 'nameTag' },
  { id: 'sounds', label: 'Sound', icon: 'mixer' },
  { id: 'campaign', label: 'Campaign', icon: 'map' }
];

let tableWired = false;

function enterTable() {
  seat.set(true);
  setAdvantage('');
  showScreen('table');
  const table = $('#table');
  table.classList.toggle('is-dm', isDM());
  $$('.dm-only').forEach((el) => el.classList.toggle('hidden', !isDM()));
  $('#campaignName').textContent = state.session.campaign.name;
  $('#whoami').innerHTML = `<b>${esc(state.session.characterName)}</b><small>${esc(state.session.player.name)}</small>`;
  applyPanelState();
  const sbw = store.get('sidebarWidth', null);
  if (sbw) table.style.setProperty('--sb-user', `${sbw}px`);
  setupBoard();
  setupTabletop();
  state.sounds = { master: 0.8, ambience: [], board: [] };
  tableSound.enter();

  if (!tableWired) wireTable();
  paintLeft();
  state.chat.start();
  state.paintChatMute();
  state.hiddenMode = false;
  $('#hiddenToggle').classList.remove('on');
  state.savedRolls = null;
  $('#savedPop').classList.add('hidden');
  renderTabs();
  $('#tabBody').replaceChildren(); // a new seat at the table starts with fresh tabs
  selectTab(store.get(`tab.${isDM() ? 'dm' : 'p'}`, isDM() ? 'party' : 'sheet'));
  loadHistory();
  loadDiceDesign();
  connectSocket();
  initDice();
}

function disconnectTable() {
  if (state.ws) {
    state.ws.onclose = null;
    state.ws.close();
    state.ws = null;
  }
}

function wireTable() {
  tableWired = true;
  $('#leaveBtn').innerHTML = icon('door');
  // Asks first, so a stray tap (easy on a phone) does not drop anyone out of the game.
  $('#leaveBtn').onclick = async () => {
    if (!await confirmModal('Leave the Table?', 'Go back to choosing a character? You can come back to the table at any time.', { confirmText: 'Leave' })) return;
    for (const f of $$('iframe.sheet-frame')) if (!await mayLeaveSheet(f)) return;
    showGate('character');
  };
  // The left panel shows the chat or the roll history; the open one's button puts the panel away.
  const chatMuteKey = () => `chatMuted.${state.session?.player?.id}`;
  state.chat = new Chat($('#chat'), $('#chatPops'), {
    muted: () => store.get(chatMuteKey(), false),
    onOpen: () => openChat(),
    esc, linkDice, api, toast, store,
    send: wsSend,
    confirm: confirmModal,
    me: () => ({ id: state.session?.player?.id, dm: isDM() }),
    seenKey: () => `chatSeen.${state.session?.campaign?.id}.${state.session?.player?.id}.${isDM() ? 'dm' : 'p'}`,
    nameOf: rollerName,
    onUnread: (n) => {
      for (const b of [$('#chatToggle'), $('#mChatBtn')]) {
        b.dataset.unread = n ? (n > 99 ? '99+' : n) : '';
        b.setAttribute('aria-label', n ? `Chat, ${n} new` : 'Chat');
      }
    }
  });
  $('#chatToggle').innerHTML = icon('speech');
  $('#chatToggle').onclick = () => toggleLeft('chat');
  $('#historyToggle').innerHTML = icon('hourglass');
  $('#historyToggle').onclick = () => toggleLeft('rolls');
  state.handouts = new Handouts(Object.assign(document.createElement('section'), { className: 'handouts' }), $('#chatPops'), {
    esc, api, toast, icon, openModal, store, isDM,
    confirm: confirmModal,
    upload: (blob, onProgress) => uploadVideo(blob, 'handout', onProgress),
    maxMb: VIDEO_MAX_MB,
    seenKey: () => `handoutsSeen.${state.session?.campaign?.id}.${state.session?.player?.id}`,
    onUnread: paintUnreadHandouts
  });
  $('#mChatBtn').innerHTML = icon('speech');
  $('#mChatBtn').onclick = () => toggleLeft('chat');
  const paintMute = () => {
    const muted = store.get(chatMuteKey(), false);
    $('#chatMute').innerHTML = icon(muted ? 'bellOff' : 'bell');
    $('#chatMute').title = muted ? 'Chat notifications: off' : 'Chat notifications: on';
    $('#chatMute').setAttribute('aria-pressed', muted);
    $('#chatMute').classList.toggle('muted', muted);
  };
  state.paintChatMute = paintMute;
  $('#chatMute').onclick = () => {
    const muted = !store.get(chatMuteKey(), false);
    store.set(chatMuteKey(), muted);
    paintMute();
    if (muted) state.chat.closePops();
    toast(muted ? 'Chat notifications off for you.' : 'Chat notifications on.');
  };
  $('#chatClear').innerHTML = icon('trash');
  $('#chatClear').onclick = () => state.chat.clear();
  $('#sideToggle').innerHTML = icon('panel');
  $('#sideToggle').onclick = () => togglePanel('side');
  $('#mHistBtn').innerHTML = icon('hourglass');
  $('#mHistBtn').onclick = () => toggleLeft('rolls');
  $('#mSideBtn').innerHTML = icon('panel');
  $('#mSideBtn').onclick = () => togglePanel('side');
  $('#scrim').onclick = () => { closeDrawers(); };
  mobileQuery.addEventListener('change', applyPanelState);
  wireSound();
  $('#combatBtn').onclick = () => (state.combat?.active ? endCombat() : startCombatDialog());
  $('#admitBtn').onclick = async () => {
    const on = !state.combat?.admitted;
    if (!on && !await confirmModal('Close to Players', 'Send players back to the waiting screen? The board stays as it is.', { confirmText: 'Close' })) return;
    wsSend({ type: 'combat', action: 'admit', on });
  };
  $('#initToggle').onclick = () => {
    const on = !state.combat?.initiative?.collecting;
    wsSend({ type: 'combat', action: 'init', op: 'collect', on });
  };
  $('#historyClear').innerHTML = icon('trash');
  $('#historyClear').onclick = async () => {
    if (!await confirmModal('Clear Roll History', 'Remove every roll in this campaign\'s history for everyone?', { confirmText: 'Clear', danger: true })) return;
    try { await api('/api/rolls', { method: 'DELETE' }); } catch (e) { toast(e.message, 'error'); }
  };

  // Dice bar
  // One button for the dice: it shows the dice in use and opens the dice designer.
  paintDiceButton();
  $('#skins').onclick = () => openDiceDesigner();
  $('#rollBtn').innerHTML = `${icon('d20')} Roll`;
  $('#rollBtn').onclick = () => rollFromInput();
  $('#exprInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') rollFromInput(); });
  $('#infoBtn').innerHTML = icon('info');
  $('#infoBtn').onclick = (e) => { e.stopPropagation(); $('#savedPop').classList.add('hidden'); toggleInfo(); };
  $('#savedBtn').innerHTML = icon('bookmark');
  $('#savedBtn').onclick = (e) => { e.stopPropagation(); $('#infoPop').classList.add('hidden'); toggleSavedRolls(); };
  // The dice area and the result strip sit above the dice bar, however tall it gets.
  const bar = $('.dice-bar');
  new ResizeObserver(() => {
    if (bar.offsetHeight) for (const el of [bar.parentElement, $('#chatPops')]) el.style.setProperty('--bar-h', `${bar.offsetHeight}px`);
  }).observe(bar);
  $('#advPair').onclick = (e) => {
    const b = e.target.closest('[data-adv]');
    if (b) setAdvantage(state.advantage === b.dataset.adv ? '' : b.dataset.adv);
  };
  $('#hiddenToggle').innerHTML = icon('eyeOff');
  $('#hiddenToggle').onclick = () => {
    state.hiddenMode = !state.hiddenMode;
    $('#hiddenToggle').classList.toggle('on', state.hiddenMode);
    $('#hiddenToggle').title = state.hiddenMode ? 'Hidden rolls: on' : 'Hidden rolls: off';
    toast(state.hiddenMode ? (isDM() ? 'Hidden rolls on: only you see the results.' : 'Hidden rolls on: only you and the DM see the results.') : 'Hidden rolls off.');
  };
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#soundPop, #soundBtn')) $('#soundPop').classList.add('hidden');
    if (!$('#infoPop').classList.contains('hidden') && !e.target.closest('#infoPop')) $('#infoPop').classList.add('hidden');
    if (!$('#savedPop').classList.contains('hidden') && document.contains(e.target) && !e.target.closest('#savedPop, #savedBtn, #modalRoot')) $('#savedPop').classList.add('hidden');
    const link = e.target.closest('.roll-link');
    if (link) rollFromMenu(link.dataset.roll, link.dataset.label || '');
  });

  // Sheets inside iframes can request rolls.
  window.addEventListener('message', (event) => {
    if (event.origin !== location.origin) return;
    if (event.data?.type === 'oracle-roll' && !$('#table').classList.contains('hidden')) {
      rollFromMenu(event.data.expression, event.data.label);
    }
    if (event.data?.type === 'oracle-advantage') setAdvantage(event.data.value);
    if (event.data?.type === 'oracle-sheet-page') tellSheets();
  });

  // Sidebar resize
  const handle = $('#resizeHandle');
  handle.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    handle.classList.add('dragging');
    handle.setPointerCapture(e.pointerId);
    const table = $('#table');
    table.classList.remove('side-wide');
    $$('iframe', table).forEach((f) => { f.style.pointerEvents = 'none'; });
    const move = (ev) => {
      const w = Math.max(340, Math.min(window.innerWidth - 520, window.innerWidth - ev.clientX));
      table.style.setProperty('--sb-user', `${w}px`);
    };
    const up = (ev) => {
      handle.classList.remove('dragging');
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      $$('iframe', table).forEach((f) => { f.style.pointerEvents = ''; });
      store.set('sidebarWidth', parseInt(table.style.getPropertyValue('--sb-user'), 10) || null);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
  });
}

function toggleWide() {
  $('#table').classList.toggle('side-wide');
}

// ---- Saved rolls (per character; the DM keeps one list per campaign) ----

async function loadSavedRolls() {
  if (state.savedRolls) return state.savedRolls;
  const { rolls } = await api('/api/saved-rolls');
  state.savedRolls = rolls;
  return rolls;
}

async function storeSavedRolls(rolls) {
  const { rolls: saved } = await api('/api/saved-rolls', { method: 'PUT', body: { rolls } });
  state.savedRolls = saved;
  return saved;
}

function checkRollExpression(expr) {
  const parsed = parseRollRequest(expr);
  expandDiceTerms(parseExpression(parsed.expression), 'check', 1);
}

async function toggleSavedRolls() {
  const pop = $('#savedPop');
  if (!pop.classList.contains('hidden')) return pop.classList.add('hidden');
  pop.classList.remove('hidden');
  pop.innerHTML = '<div class="spinner"></div>';
  try {
    await loadSavedRolls();
  } catch (e) {
    pop.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
    return;
  }
  renderSavedRolls();
}

function renderSavedRolls(editingId = null) {
  const pop = $('#savedPop');
  const rolls = state.savedRolls || [];
  const current = $('#exprInput').value.trim();
  pop.innerHTML = `
    <div class="saved-head">
      <h3>Saved Rolls</h3>
      <span class="pill dim">${esc(state.session.characterName || '')}</span>
      <button class="icon-btn sm ghost" data-close title="Close">${icon('close')}</button>
    </div>
    <div class="saved-list">
      ${rolls.length ? rolls.map((r) => r.id === editingId ? `
        <form class="saved-row editing" data-edit-form="${r.id}">
          <input class="input" name="name" value="${esc(r.name)}" maxlength="60" placeholder="Name" />
          <input class="input mono" name="expr" value="${esc(r.expr)}" maxlength="120" placeholder="1d20+5" spellcheck="false" autocomplete="off" />
          <button class="icon-btn sm" type="submit" title="Save">${icon('check')}</button>
          <button class="icon-btn sm ghost" type="button" data-cancel title="Cancel">${icon('close')}</button>
        </form>` : `
        <div class="saved-row">
          <button class="saved-roll" data-roll-id="${r.id}" title="Roll ${esc(r.expr)}">
            ${icon('d20')}<span class="saved-name">${esc(r.name)}</span><code>${esc(r.expr)}</code>
          </button>
          <button class="icon-btn sm ghost" data-load="${r.id}" title="Put in the roll box">${icon('import')}</button>
          <button class="icon-btn sm ghost" data-edit="${r.id}" title="Edit">${icon('pen')}</button>
          <button class="icon-btn sm ghost danger" data-del="${r.id}" title="Delete">${icon('trash')}</button>
        </div>`).join('') : '<p class="empty">No saved rolls yet. Name a roll below to keep it for this character.</p>'}
    </div>
    <form class="saved-new" data-new-form>
      <input class="input" name="name" maxlength="60" placeholder="Name, e.g. Longsword attack" />
      <input class="input mono" name="expr" maxlength="120" placeholder="1d20+5" value="${esc(current)}" spellcheck="false" autocomplete="off" />
      <button class="btn sm" type="submit">${icon('plus')} Save</button>
    </form>
    <p class="err" data-err></p>`;
  const err = $('[data-err]', pop);
  const fail = (e) => { err.textContent = e.message; };
  const save = async (list) => { err.textContent = ''; try { await storeSavedRolls(list); renderSavedRolls(); } catch (e) { fail(e); } };
  const valid = (name, expr) => {
    if (!name) throw new Error('Give the roll a name.');
    if (!expr) throw new Error('Enter the dice to roll, e.g. 1d20+5.');
    checkRollExpression(expr);
  };

  $('[data-close]', pop).onclick = () => pop.classList.add('hidden');
  $('[data-new-form]', pop).onsubmit = (e) => {
    e.preventDefault();
    const name = e.target.name.value.trim();
    const expr = e.target.expr.value.replace(/\s+/g, '');
    try { valid(name, expr); } catch (x) { return fail(x); }
    return save([...rolls, { id: '', name, expr }]);
  };
  const editForm = $('[data-edit-form]', pop);
  if (editForm) {
    editForm.name.focus();
    editForm.onsubmit = (e) => {
      e.preventDefault();
      const name = editForm.name.value.trim();
      const expr = editForm.expr.value.replace(/\s+/g, '');
      try { valid(name, expr); } catch (x) { return fail(x); }
      return save(rolls.map((r) => (r.id === editingId ? { ...r, name, expr } : r)));
    };
    $('[data-cancel]', editForm).onclick = () => renderSavedRolls();
  }
  $('.saved-list', pop).onclick = async (e) => {
    const byId = (attr) => rolls.find((r) => r.id === e.target.closest(`[${attr}]`)?.getAttribute(attr));
    const roll = byId('data-roll-id');
    if (roll) {
      if (sendRoll(withAdvantage(roll.expr), roll.name) && mobileQuery.matches) pop.classList.add('hidden');
      return;
    }
    const load = byId('data-load');
    if (load) {
      $('#exprInput').value = load.expr;
      pop.classList.add('hidden');
      $('#exprInput').focus();
      return;
    }
    const edit = byId('data-edit');
    if (edit) return renderSavedRolls(edit.id);
    const del = byId('data-del');
    if (del && await confirmModal('Delete Saved Roll', `Delete "${del.name}" (${del.expr})?`, { confirmText: 'Delete', danger: true })) {
      pop.classList.remove('hidden');
      save(rolls.filter((r) => r.id !== del.id));
    }
    return undefined;
  };
}

// ---------------------------------------------------------------------------
// Dice: the ready-made colours, or a player's own design (drawn in every browser from it)
// ---------------------------------------------------------------------------
const SKIN_NAMES = { red: 'Red', white: 'White', yellow: 'Yellow', silver: 'Silver', tiedye: 'Tie-dye' };
const DICE_TYPES = ['d4', 'd6', 'd8', 'd10', 'd12', 'd20', 'd100'];

function diceSwatch(skin, design) {
  if (skin === 'custom' && design) {
    return `<span class="skin custom" style="background: radial-gradient(circle at 35% 30%, ${design.accent}, ${design.body} 62%, #000 130%)"></span>`;
  }
  return `<span class="skin ${skin}"></span>`;
}

function paintDiceButton() {
  // (A custom choice stays chosen while the saved design loads; the server draws from it anyway.)
  const name = state.skin === 'custom' ? 'your own design' : `${SKIN_NAMES[state.skin] || 'Red'} dice`;
  $('#skins').innerHTML = `<button type="button" class="dice-style-btn" title="Dice: ${name}. Choose or design your dice" aria-label="Dice: ${name}. Choose or design your dice">
    ${diceSwatch(state.skin, state.diceDesign)}</button>`;
}

async function loadDiceDesign() {
  try {
    state.diceDesign = (await api('/api/dice-design')).design;
  } catch { /* keep what we have */ }
  paintDiceButton();
}

async function openDiceDesigner() {
  let lib;
  try {
    lib = await import('./dicestyle.js');
  } catch (e) {
    return toast(`The dice designer could not load: ${e.message}`, 'error');
  }
  const { DicePreview, FINISHES, PATTERNS, DICE_FONTS, FADE_STYLES, DEFAULT_DESIGN, cleanDesign } = lib;
  let skin = state.skin;
  let design = cleanDesign(state.diceDesign || DEFAULT_DESIGN);
  let die = 'd20';
  let preview = null;
  const seg = (key, list) => `<div class="cb-seg dd-seg" role="radiogroup" data-dd-seg="${key}">${list.map(([k, l]) =>
    `<button type="button" role="radio" data-dd-val="${k}">${esc(l)}</button>`).join('')}</div>`;
  const m = openModal(`
    <h2>Your Dice</h2>
    <div class="dd">
      <div class="dd-stage">
        <canvas class="dd-canvas" aria-label="Preview of your dice"></canvas>
        <div class="dd-dice" role="group" aria-label="Which die to look at">${DICE_TYPES.map((d) =>
          `<button type="button" class="chip" data-dd-die="${d}">${d}</button>`).join('')}</div>
      </div>
      <div class="dd-controls">
        <div class="dd-label">Ready-made</div>
        <div class="dd-presets">${Object.keys(SKIN_NAMES).map((s) =>
          `<button type="button" class="skin ${s}" data-dd-skin="${s}" title="${SKIN_NAMES[s]} dice" aria-label="${SKIN_NAMES[s]} dice"></button>`).join('')}
          <button type="button" class="btn sm" data-dd-skin="custom">${icon('pen')} My design</button></div>
        <div class="dd-mine">
          <div class="dd-label">Finish</div>${seg('finish', FINISHES)}
          <div class="dd-label">Pattern</div>${seg('pattern', PATTERNS)}
          <div class="dd-row dd-slider">
            <span>Pattern size</span>
            <input type="range" min="0.4" max="2.5" step="0.05" data-dd="patternScale" aria-label="Pattern size">
            <b data-dd-out="patternScale"></b>
            <button type="button" class="btn sm" data-dd-seed title="A new arrangement of the pattern">${icon('d20')} Randomise</button>
          </div>
          <div class="dd-row dd-picture hidden">
            <button type="button" class="btn sm" data-dd-upload>${icon('image')} Choose a picture</button>
            <small data-dd-picture-note></small>
            <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" class="hidden" data-dd-file />
          </div>
          <div class="dd-colors">
            <label>Body <input type="color" data-dd="body"></label>
            <label>Pattern <input type="color" data-dd="accent"></label>
            <label>Numbers <input type="color" data-dd="numbers"></label>
          </div>
          <label class="dd-row">Number font <select class="input" data-dd="font">${DICE_FONTS.map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></label>
          <div class="dd-row dd-slider">
            <span>Number size</span>
            <input type="range" min="0.6" max="1.5" step="0.05" data-dd="numberSize" aria-label="Number size">
            <b data-dd-out="numberSize"></b>
          </div>
          <div class="dd-row dd-checks">
            <label><input type="checkbox" data-dd="outline"> Outline <input type="color" data-dd="outlineColor" aria-label="Outline colour"></label>
            <label><input type="checkbox" data-dd="engraved"> Engraved numbers</label>
          </div>
        </div>
        <div class="dd-fade">
          <div class="dd-label">Fade away <small>after each roll, for any dice you use</small></div>
          ${seg('fadeStyle', FADE_STYLES)}
          <div class="dd-row dd-checks">
            <label><input type="checkbox" data-dd-fade-own> In the dice's own colour</label>
            <label>or <input type="color" data-dd-fade-color aria-label="Fade colour"></label>
            <button type="button" class="btn sm" data-dd-fade-try>${icon('sparkle')} Preview</button>
          </div>
        </div>
      </div>
    </div>
    <div class="footer"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" data-dd-use>${icon('check')} Use these dice</button></div>`,
  { onClose: () => preview?.dispose() });
  m.el.querySelector('.modal').classList.add('dd-modal');
  const el = m.el;
  const sync = () => {
    $$('[data-dd-skin]', el).forEach((b) => b.classList.toggle('on', b.dataset.ddSkin === skin));
    $$('[data-dd-die]', el).forEach((b) => b.classList.toggle('on', b.dataset.ddDie === die));
    $$('[data-dd-seg]', el).forEach((g) => $$('[data-dd-val]', g).forEach((b) => {
      const on = design[g.dataset.ddSeg] === b.dataset.ddVal;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    }));
    $$('[data-dd]', el).forEach((i) => {
      if (i.type === 'checkbox') i.checked = Boolean(design[i.dataset.dd]);
      else if (document.activeElement !== i) i.value = design[i.dataset.dd] ?? '';
    });
    $$('[data-dd-out]', el).forEach((o) => { o.textContent = `${Math.round(design[o.dataset.ddOut] * 100)}%`; });
    $('[data-dd-fade-own]', el).checked = !design.fadeColor;
    const fc = $('[data-dd-fade-color]', el);
    if (document.activeElement !== fc) fc.value = design.fadeColor || design.body;
    $('.dd-picture', el).classList.toggle('hidden', design.pattern !== 'image');
    $('[data-dd-picture-note]', el).textContent = design.image ? 'Picture chosen.' : 'No picture yet: until you choose one, the dice are plain.';
    $('.dd-mine', el).classList.toggle('dim', skin !== 'custom');
  };
  const refresh = debounce(() => preview?.show(die, skin, design).catch((e) => console.error(e)), 120);
  const change = (patch) => {
    design = cleanDesign({ ...design, ...patch });
    skin = 'custom';
    sync();
    refresh();
  };
  // The fade belongs to the player, not to one set of dice: changing it keeps the dice chosen.
  const changeFade = (patch) => {
    design = cleanDesign({ ...design, ...patch });
    sync();
  };
  try {
    preview = new DicePreview($('.dd-canvas', el));
  } catch (e) {
    $('.dd-canvas', el).replaceWith(Object.assign(document.createElement('p'), { className: 'cb-note', textContent: 'This device cannot show the 3D preview.' }));
  }
  el.addEventListener('click', (e) => {
    const sk = e.target.closest('[data-dd-skin]');
    if (sk) { skin = sk.dataset.ddSkin; sync(); refresh(); return; }
    const d = e.target.closest('[data-dd-die]');
    if (d) { die = d.dataset.ddDie; sync(); refresh(); return; }
    const v = e.target.closest('[data-dd-val]');
    if (v) {
      const key = v.closest('[data-dd-seg]').dataset.ddSeg;
      if (key === 'fadeStyle') { changeFade({ fadeStyle: v.dataset.ddVal }); preview?.playFade(design.fadeStyle, design.fadeColor, refresh); } else change({ [key]: v.dataset.ddVal });
      return;
    }
    if (e.target.closest('[data-dd-seed]')) { change({ seed: Math.floor(Math.random() * 999999) + 1 }); return; }
    if (e.target.closest('[data-dd-fade-try]')) { preview?.playFade(design.fadeStyle, design.fadeColor, refresh); return; }
    if (e.target.closest('[data-dd-upload]')) $('[data-dd-file]', el).click();
  });
  el.addEventListener('input', (e) => {
    if (e.target.matches('[data-dd-fade-own]')) return changeFade({ fadeColor: e.target.checked ? '' : $('[data-dd-fade-color]', el).value });
    if (e.target.matches('[data-dd-fade-color]')) return changeFade({ fadeColor: e.target.value });
    const i = e.target.closest('[data-dd]');
    if (i) change({ [i.dataset.dd]: i.type === 'checkbox' ? i.checked : i.value });
    return undefined;
  });
  $('[data-dd-file]', el).addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      toast('Uploading the picture…');
      const small = await prepareBackground(file, 1024);
      const { url } = await uploadImage(small, 'dice');
      change({ image: url, pattern: 'image' });
    } catch (err) { toast(err.message, 'error'); }
  });
  $('[data-dd-use]', el).addEventListener('click', async () => {
    try {
      // saved always: the fade style and colour count for the ready-made dice too
      state.diceDesign = (await api('/api/dice-design', { method: 'PUT', body: { design } })).design;
      // A table started before an update keeps its old list of patterns and finishes and would
      // quietly save something else: say so instead of pretending it worked.
      const lost = ['finish', 'pattern', 'fadeStyle', 'numberSize', 'patternScale'].filter((k) => String(state.diceDesign?.[k]) !== String(design[k]));
      if (lost.length) {
        toast('The table is running an older version and could not save all of your dice settings. Close start.bat and start it again, then save your dice once more.', 'error');
        return;
      }
      state.skin = skin;
      store.set('skin', skin);
      paintDiceButton();
      m.close();
      toast(skin === 'custom' ? 'Your dice are ready. Everyone sees them when you roll.' : `${SKIN_NAMES[skin]} dice.`);
    } catch (err) { toast(err.message, 'error'); }
  });
  sync();
  refresh();
}

function toggleInfo() {
  const pop = $('#infoPop');
  if (!pop.classList.contains('hidden')) return pop.classList.add('hidden');
  const rows = [
    ['d20', 'One twenty-sided die'],
    ['3d6', 'Three six-sided dice, added together'],
    ['1d20+5', 'A die plus a modifier'],
    ['1d8-1', 'A die minus a modifier'],
    ['2d6+1d4+3', 'Mix any dice and modifiers'],
    ['2d20a1', 'Advantage: roll two, keep the highest one'],
    ['2d20d1', 'Disadvantage: roll two, keep the lowest one'],
    ['4d6a3', 'Roll four, keep the highest three'],
    ['1d20+5-1d4', 'Subtract a die'],
    ['1d100', 'Percentile: a tens die (00-90) and a ones die (0-9) together; 00 and 0 is 100']
  ];
  pop.innerHTML = `
    <h3>Dice Syntax</h3>
    <table class="syntax">
      ${rows.map(([c, d]) => `<tr><td><code data-try="${c}">${c}</code></td><td>${d}</td></tr>`).join('')}
      <tr><td><code data-try="h(1d20+5)">h(1d20+5)</code></td><td>${isDM() ? 'Hidden roll: only you see it.' : 'Hidden roll: only you and the Dungeon Master see it.'} The eye button makes every roll hidden.</td></tr>
    </table>
    <p class="note">Dice available: d4, d6, d8, d10, d12, d20. Click an example to put it in the roll box. Underlined dice in sheets, lore and the compendium can be clicked to roll.</p>`;
  pop.classList.remove('hidden');
  pop.onclick = (e) => {
    const c = e.target.closest('[data-try]');
    if (!c) return;
    $('#exprInput').value = c.dataset.try;
    $('#exprInput').focus();
    pop.classList.add('hidden');
  };
}

// ---------------------------------------------------------------------------
// Dice & realtime
// ---------------------------------------------------------------------------

async function initDice() {
  if (state.dice || state.diceLoading) return;
  state.diceLoading = true;
  try {
    const { DiceTable } = await import('./dice3d.js');
    const dice = new DiceTable($('#stage'));
    dice.onStart = (manifest) => { playDiceSound(manifest.dice?.length || 1); showBannerPending(manifest); };
    dice.onResult = (manifest, result, error) => onDiceResult(manifest, result, error);
    await dice.init();
    state.dice = dice;
  } catch (error) {
    console.error(error);
    toast(`Dice could not load: ${error.message}`, 'error');
  } finally {
    state.diceLoading = false;
  }
}

const HEARTBEAT_MS = 10_000;

function connectSocket() {
  disconnectTable();
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/ws`);
  state.ws = ws;
  let opened = false;
  let heard = Date.now();
  // A line that died without closing (Wi-Fi lost, a phone waking up) is noticed by its silence.
  const beat = setInterval(() => {
    if (state.ws !== ws) return clearInterval(beat);
    if (!opened) return undefined;
    if (Date.now() - heard > HEARTBEAT_MS * 2.5) { clearInterval(beat); const lost = ws.onclose; ws.onclose = null; ws.close(); return lost?.(); }
    if (ws.readyState === 1) ws.send('{"type":"ping"}');
    return undefined;
  }, HEARTBEAT_MS);
  ws.onopen = () => { opened = true; heard = Date.now(); state.wsRetry = 0; };
  ws.onmessage = (event) => {
    heard = Date.now();
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }
    handleSocket(msg);
  };
  ws.onclose = async () => {
    clearInterval(beat);
    if (state.ws !== ws) return;
    state.ws = null;
    setOffline(true);
    // Turned away rather than out of reach: only then is it back to signing in.
    if (!opened) {
      let session;
      try { session = (await api('/api/session')).session; } catch { /* the server is not answering: keep trying */ }
      if (state.ws || $('#table').classList.contains('hidden')) return;
      if (session !== undefined && !(session?.campaign && session.role)) {
        toast('You are no longer signed in. Please sign in again.', 'error');
        return showGate('player');
      }
    }
    state.wsRetry = (state.wsRetry || 0) + 1;
    setTimeout(() => {
      if (!$('#table').classList.contains('hidden') && !state.ws) connectSocket();
    }, Math.min(5000, 800 * state.wsRetry));
    return undefined;
  };
}

// While the table cannot be reached the board is held still, so nothing is drawn or moved for nothing.
function setOffline(on) {
  state.offline = on;
  $('#table').classList.toggle('offline', on);
  $('#netNote').classList.toggle('hidden', !on);
}

// Back after a break: fetch what changed while this device was away.
function catchUp() {
  wlIndex = null;
  loadHistory();
  state.chat.load();
  for (const kind of Object.keys(ENTRY_KINDS)) eachPanel('onEntries', kind);
  eachPanel('onCharacters', null);
}

// Sends to the table, or says so when it cannot.
function wsSend(msg) {
  if (state.ws?.readyState === 1) { state.ws.send(JSON.stringify(msg)); return true; }
  if (Date.now() - (state.saidOffline || 0) > 4000) {
    state.saidOffline = Date.now();
    toast('Not connected to the table. That was not saved.', 'error');
  }
  return false;
}

function handleSocket(msg) {
  switch (msg.type) {
    case 'campaignDeleted':
      disconnectTable();
      if (state.session) state.session = { ...state.session, campaign: null, role: null, characterId: null };
      toast(`The campaign ${msg.name || ''} was deleted.`, 'error');
      showGate('campaign');
      break;
    case 'removed':
      disconnectTable();
      state.session = null;
      store.set('player', '');
      toast('This player was removed from the table.', 'error');
      showGate('player');
      break;
    case 'hello':
      if (state.offline && state.board) state.board.vitalsCache = null;
      if (msg.combat) applyCombat(msg.combat, false);
      if (msg.sounds) applySounds(msg.sounds);
      if (msg.handouts) state.handouts.set(msg.handouts, true);
      if (msg.session?.campaign && state.session) {
        state.session.campaign = msg.session.campaign;
        applyBackground(campaignStyle(state.session.campaign));
        applyFonts(state.session.campaign.fonts);
        state.tabletop?.set(state.session.campaign.tabletop);
      }
      if (state.offline) { setOffline(false); catchUp(); }
      { // a damaged data file: said once, and it stays until closed
        const fresh = (msg.notices || []).filter((n) => !state.toldNotices?.includes(n));
        if (fresh.length) {
          state.toldNotices = [...(state.toldNotices || []), ...fresh];
          openModal(`<h2>Damaged File</h2>${fresh.map((n) => `<p class="data-notice">${icon('info')}<span>${esc(n)}</span></p>`).join('')}
            <div class="footer"><button class="btn primary" data-close>Close</button></div>`);
        }
      }
      break;
    case 'pong': break;
    case 'combatState': applyCombat(msg.combat, true); break;
    case 'combatEnd': applyCombat({ ...(state.combat || {}), active: false }, true); break;
    case 'admitted':
      if (state.combat) state.combat.admitted = msg.admitted;
      paintCombatButton();
      toast(msg.admitted ? 'Players can now see the battle.' : 'Players are back on the waiting screen.');
      break;
    case 'initiative':
      if (state.combat) state.combat.initiative = msg.initiative;
      state.board?.handle(msg);
      paintInitToggle();
      break;
    case 'sight': case 'effect': case 'effects': case 'effectColors': case 'tokenUpdate': case 'tokenMove': case 'tokenRemove': case 'stroke': case 'strokeRemove':
    case 'strokesClear': case 'grid': case 'laser': case 'measure': case 'strokesAdd': case 'elements': case 'elementUpdate': case 'savedBoards':
      if (msg.type === 'savedBoards' && state.savedWaiter) { state.savedWaiter(msg.boards); state.savedWaiter = null; }
      state.board?.handle(msg);
      break;
    case 'campaignStyle':
      if (state.session?.campaign) Object.assign(state.session.campaign, { background: msg.background, look: msg.look || null, fonts: msg.fonts || null });
      applyFonts(msg.fonts);
      applyBackground(campaignStyle({ background: msg.background, look: msg.look }));
      eachPanel('onCampaignStyle');
      eachPanel('onCampaignLook');
      eachPanel('onCampaignFonts');
      break;
    case 'props': state.tabletop?.set(msg.props); break;
    case 'prop': state.tabletop?.patch(msg.prop); break;
    case 'presence': renderPresence(msg.users); break;
    case 'roll':
      if (state.dice) state.dice.enqueue(msg);
      else waitForDice().then(() => state.dice?.enqueue(msg));
      break;
    case 'rollRecorded': addHistory(msg.roll, true); break;
    case 'chat': state.chat.add(msg.message); break;
    case 'chatEdited': state.chat.edited(msg.id, msg.text); break;
    case 'chatRemoved': state.chat.removed(msg.id); break;
    case 'handouts': state.handouts.set(msg.handouts); break;
    case 'handoutShow': state.handouts.view(msg.id); break;
    case 'sounds': applySounds(msg.sounds); break;
    case 'soundPlay': tableSound.shoot(msg); break;
    case 'soundStop': tableSound.stop(msg.id); break;
    case 'soundVolume': {
      const s = [...state.sounds.ambience, ...state.sounds.board, ...(state.sounds.built || [])].find((x) => x.id === msg.id);
      if (msg.id === null) state.sounds.master = msg.volume; else if (s) s.volume = msg.volume;
      tableSound.level(msg.id, msg.volume);
      eachPanel('onSoundLevel', msg.id, msg.volume);
      break;
    }
    case 'rollsCleared': state.rolls = []; renderHistory(); break;
    case 'entries': wlIndex = null; eachPanel('onEntries', msg.kind); break;
    case 'characters': wlIndex = null; eachPanel('onCharacters', msg.characterId); break;
    case 'vitals':
      // Current/temp HP changed: open sheets update their HP boxes in place.
      $$('iframe.sheet-frame').forEach((f) => {
        try { f.contentWindow.postMessage({ type: 'oracle-vitals', characterId: msg.characterId }, location.origin); } catch { /* ignore */ }
      });
      eachPanel('onVitals', msg.characterId);
      state.board?.onVitals?.(msg.characterId);
      break;
    case 'error': toast(msg.message, 'error'); break;
    default: break;
  }
}

function waitForDice() {
  return new Promise((resolve) => {
    const t = setInterval(() => {
      if (state.dice || !state.diceLoading) { clearInterval(t); resolve(); }
    }, 200);
  });
}

function rollFromInput() {
  const input = $('#exprInput');
  const expr = input.value.trim();
  if (!expr) return sendRoll(withAdvantage('1d20')); // an empty box rolls a plain d20
  if (sendRoll(withAdvantage(expr))) {
    const recent = store.get('recentRolls', []);
    store.set('recentRolls', [expr, ...recent.filter((r) => r !== expr)].slice(0, 12));
  }
}

// ---- Advantage and disadvantage ----
// Chosen on the dice bar or on a sheet, used by the next roll with a single d20, then off again.
// Rolls without one (damage, or 2d20a1 typed out) leave it waiting.

function setAdvantage(value) {
  state.advantage = value === 'a' || value === 'd' ? value : '';
  $$('#advPair [data-adv]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.adv === state.advantage)));
  tellSheets();
}

function tellSheets() {
  $$('iframe.sheet-frame').forEach((f) => {
    try { f.contentWindow.postMessage({ type: 'oracle-advantage', value: state.advantage || '' }, location.origin); } catch { /* ignore */ }
  });
}

const ONE_D20 = /(^|[^\da-z])1?d20(?![\dad])/i;
function withAdvantage(expression) {
  const expr = String(expression || '').replace(/\s+/g, '');
  if (!state.advantage || !ONE_D20.test(expr)) return expression;
  const out = expr.replace(ONE_D20, `$12d20${state.advantage}1`);
  setAdvantage('');
  return out;
}

function sendRoll(expression, label = '') {
  let expr = String(expression || '').trim();
  if (!expr) return false;
  try {
    const parsed = parseRollRequest(expr);
    parseExpression(parsed.expression);
    if (state.hiddenMode && !parsed.hidden) expr = `h(${parsed.expression})`;
  } catch (error) {
    toast(error.message, 'error');
    return false;
  }
  if (!state.ws || state.ws.readyState !== 1) {
    toast('Not connected to the table yet.', 'error');
    return false;
  }
  state.ws.send(JSON.stringify({ type: 'roll', expression: expr, skin: state.skin, label }));
  return true;
}

function rollerName(roller) {
  if (!roller) return '';
  if (roller.isDM) return DM_NAME;
  return roller.characterName || roller.playerName;
}

function critClass(dice) {
  const d20s = (dice || []).filter((d) => d.dieType === 'd20' && d.kept !== false && d.sign !== -1);
  if (d20s.length !== 1) return '';
  if (d20s[0].result === 20) return 'crit';
  if (d20s[0].result === 1) return 'fumble';
  return '';
}

const RESULT_STAYS_MS = 3000;

function showBannerPending(manifest) {
  const b = $('#rollBanner');
  clearTimeout(state.banner.timer);
  state.banner.rollId = manifest.rollId;
  b.className = `roll-banner show ${manifest.hidden ? 'hidden-roll' : ''}`;
  b.innerHTML = `
    <div class="who">${icon(manifest.hidden ? 'eyeOff' : manifest.roller?.isDM ? 'crown' : 'd20')} ${esc(rollerName(manifest.roller))}</div>
    ${manifest.label ? `<div class="label">${esc(manifest.label)}</div>` : ''}
    <div class="total pending">···</div>
    <div class="expr">${esc(manifest.expression)}</div>`;
}

function onDiceResult(manifest, result, error) {
  if (error || !result) {
    toast(`Roll failed: ${error?.message || 'unknown error'}`, 'error');
    return;
  }
  // Report the outcome. The server keeps the first report per roll.
  if (state.ws?.readyState === 1) {
    state.ws.send(JSON.stringify({ type: 'rollResult', rollId: manifest.rollId, ...result }));
  }
  // Already settled (this tab was hidden while the dice fell): show what was recorded.
  result = state.rolls.find((r) => r.rollId === manifest.rollId) || result;
  const b = $('#rollBanner');
  clearTimeout(state.banner.timer);
  state.banner.rollId = manifest.rollId;
  b.className = `roll-banner show ${manifest.hidden ? 'hidden-roll' : ''}`;
  b.innerHTML = `
    <div class="who">${icon(manifest.hidden ? 'eyeOff' : manifest.roller?.isDM ? 'crown' : 'd20')} ${esc(rollerName(manifest.roller))}${manifest.hidden ? ', hidden' : ''}</div>
    ${manifest.label ? `<div class="label">${esc(manifest.label)}</div>` : ''}
    <div class="total ${critClass(result.dice)}" data-total>${result.total}</div>
    <div class="expr">${esc(manifest.expression)}</div>
    ${result.breakdown ? `<div class="bd">${esc(result.breakdown)}</div>` : ''}`;
  // The dice and their result go together, a moment after landing. The result stays in the history.
  // The entrance animation is removed before fading; a finished animation with fill-mode
  // would otherwise keep the banner fully visible.
  state.banner.timer = setTimeout(() => {
    b.classList.remove('show');
    void b.offsetWidth;
    b.classList.add('fade');
    state.dice?.fadeOutDice();
    state.banner.timer = setTimeout(() => b.classList.add('hidden'), 700);
  }, RESULT_STAYS_MS);
}

// ---------------------------------------------------------------------------
// Roll history
// ---------------------------------------------------------------------------

async function loadHistory() {
  try {
    state.rolls = (await api('/api/rolls')).rolls;
  } catch {
    state.rolls = [];
  }
  renderHistory();
}

const ROLLS_KEPT = 200;
function addHistory(roll) {
  if (state.rolls.some((r) => r.id === roll.id)) return;
  state.rolls.push(roll);
  if (state.rolls.length > ROLLS_KEPT) state.rolls.shift();
  // Keep the on-screen banner in agreement with the recorded result.
  if (state.banner.rollId === roll.rollId) {
    const t = $('#rollBanner [data-total]');
    if (t && t.textContent !== String(roll.total)) t.textContent = String(roll.total);
  }
  const list = $('#historyList');
  if (list.querySelector('.empty')) list.innerHTML = '';
  list.insertAdjacentHTML('afterbegin', historyItem(roll));
  while (list.children.length > ROLLS_KEPT) list.lastElementChild.remove();
}

function historyItem(r) {
  const mine = r.roller?.playerId === state.session?.player?.id;
  return `<li class="roll-item ${mine ? 'mine' : ''} ${r.hidden ? 'hidden-roll' : ''}">
    <div class="who">${icon(r.hidden ? 'eyeOff' : r.roller?.isDM ? 'crown' : 'd20')}
      <span>${esc(rollerName(r.roller))}</span><time>${timeAgo(r.at)}</time></div>
    <div class="row">
      <div class="expr">${r.label ? `<b>${esc(r.label)}</b>` : ''}${esc(r.expression)}</div>
      <div class="total ${critClass(r.dice)}">${r.total}</div>
    </div>
    ${r.breakdown ? `<div class="bd">${esc(r.breakdown)}</div>` : ''}
  </li>`;
}

function renderHistory() {
  const list = $('#historyList');
  list.innerHTML = state.rolls.length
    ? [...state.rolls].reverse().map(historyItem).join('')
    : '<li class="empty">No rolls yet.</li>';
}

function renderPresence(users) {
  $('#presence').innerHTML = users.map((u) => `
    <span class="pill ${u.isDM ? 'dm' : ''}" title="${esc(u.playerName)}">
      ${u.isDM ? icon('crown') : '<i class="dot"></i>'} ${esc(u.isDM ? u.playerName : `${u.characterName}`)}
    </span>`).join('');
}

// ---------------------------------------------------------------------------
// Sidebar tabs
// ---------------------------------------------------------------------------

function renderTabs() {
  const tabs = isDM() ? TABS_DM : TABS_PLAYER;
  $('#tabRail').innerHTML = tabs.map((t) => t.sep ? '<div class="tab-sep"></div>' : `
    <button class="tab-btn" data-tab="${t.id}" aria-label="${t.label}">${icon(t.icon)}<span class="tip">${t.label}</span></button>`).join('');
  $('#tabRail').onclick = (e) => {
    const b = e.target.closest('[data-tab]');
    if (!b) return;
    const collapsed = $('#table').classList.contains('side-collapsed');
    if (b.dataset.tab === state.tab && !collapsed) return togglePanel('side');
    if (collapsed) togglePanel('side', true);
    selectTab(b.dataset.tab);
  };
  paintUnreadHandouts();
}

// How many handouts are new, on their tab, and on a phone also on the button that opens the panel.
function paintUnreadHandouts(n = state.newHandouts || 0) {
  state.newHandouts = n;
  const tab = $('#tabRail [data-tab="handouts"]');
  if (tab) { tab.dataset.unread = n || ''; tab.setAttribute('aria-label', n ? `Handouts, ${n} new` : 'Handouts'); }
  $('#mSideBtn').dataset.unread = n || '';
  $('#mSideBtn').setAttribute('aria-label', n ? `Panels, ${n} new handouts` : 'Panels');
}

function renderHandouts(body) {
  body.innerHTML = panelHead('Handouts', 'handout');
  body.append(state.handouts.root);
}

function selectTab(id) {
  const tabs = (isDM() ? TABS_DM : TABS_PLAYER).filter((t) => !t.sep);
  if (!tabs.some((t) => t.id === id)) id = tabs[0].id;
  state.tab = id;
  store.set(`tab.${isDM() ? 'dm' : 'p'}`, id);
  $$('.tab-btn').forEach((b) => b.classList.toggle('on', b.dataset.tab === id));
  // Each tab keeps its own page (an encounter being built, a sheet being edited, a search)
  // while another tab is open; it is only built the first time it is opened.
  const host = $('#tabBody');
  for (const p of $$('.tab-pane', host)) p.hidden = p.dataset.pane !== id;
  let body = paneOf(id);
  if (body) { body.onShow?.(); return body; }
  body = document.createElement('div');
  body.className = 'tab-pane';
  body.dataset.pane = id;
  body.panels = {};
  host.appendChild(body);
  const tab = tabs.find((t) => t.id === id);
  const renderers = {
    sheet: renderSheetTab,
    party: renderPartyTab,
    compendium: renderCompendiumTab,
    session: (b) => renderEntriesTab(b, 'session'),
    lore: (b) => renderEntriesTab(b, 'lore'),
    npc: (b) => renderEntriesTab(b, 'npc'),
    note: (b) => renderEntriesTab(b, 'note'),
    prep: renderPrepTab,
    handouts: renderHandouts,
    names: renderNames,
    sounds: renderSounds,
    campaign: renderCampaignTab
  };
  renderers[id](body, tab);
  return body;
}

const paneOf = (id) => $(`#tabBody .tab-pane[data-pane="${id}"]`);
// Live-update hooks (entries changed, a character changed...) belong to the tab that set them.
const panelsOf = (el) => el.closest('.tab-pane')?.panels || {};
function eachPanel(name, ...args) {
  for (const p of $$('#tabBody .tab-pane')) p.panels?.[name]?.(...args);
}

function panelHead(title, iconName, extra = '') {
  return `<div class="panel-head"><span class="icon-title">${icon(iconName)}</span><h2>${esc(title)}</h2>${extra}</div>`;
}

// ---- Character sheet (player) ----

function renderSheetTab(body) {
  const id = state.session.characterId;
  body.innerHTML = `
    ${panelHead(state.session.characterName, 'shield', `
      <button class="icon-btn sm ghost" data-act="token" title="Token picture">${icon('token')}</button>
      <button class="icon-btn sm ghost" data-act="edit" title="Edit character">${icon('pen')}</button>
      <button class="icon-btn sm ghost" data-act="reload" title="Refresh">${icon('refresh')}</button>
      <button class="icon-btn sm ghost" data-act="wide" title="Widen panel">${icon('expand')}</button>`)}
    <iframe class="sheet-frame" src="/cs/character/${id}" title="Character sheet"></iframe>`;
  const frame = $('iframe', body);
  body.querySelector('[data-act="edit"]').onclick = () => goSheet(frame, `/cs/character/${id}/edit`);
  body.querySelector('[data-act="token"]').onclick = () => openTokenImages();
  body.querySelector('[data-act="reload"]').onclick = () => goSheet(frame, `/cs/character/${id}`);
  body.querySelector('[data-act="wide"]').onclick = toggleWide;
  panelsOf(body).onCharacters = (changedId) => {
    if (!changedId || changedId === id) refreshSheet(frame, id);
  };
}

// ---- Name generators ----

async function renderNames(body) {
  body.innerHTML = `${panelHead('Names', 'nameTag')}<div class="panel-scroll"><div class="spinner"></div></div>`;
  let names;
  try { names = await import('./names.js'); } catch {
    $('.panel-scroll', body).innerHTML = '<p class="empty">The names could not be loaded. <button type="button" class="btn sm" data-retry>Try again</button></p>';
    $('[data-retry]', body).onclick = () => location.reload();
    return;
  }
  if (!body.isConnected) return;
  names.renderNamesTab(body, {
    icon, esc, toast, store, panelHead, isDM: isDM(),
    startEntry: startPage,
    savedKey: `names.${state.session.campaign.id}.${state.session.player.id}`
  });
}

// ---------------------------------------------------------------------------
// Table sounds: ambience and soundboard
// ---------------------------------------------------------------------------

const tableSound = new SoundPlayer();
tableSound.allowed = () => state.sound;
tableSound.onChange = () => eachPanel('onSoundPlaying');
tableSound.onProblem = (id) => {
  if (state.badSounds?.has(id)) return; // said once
  (state.badSounds ||= new Set()).add(id);
  const s = isDM() && [...state.sounds.ambience, ...state.sounds.board, ...(state.sounds.built || [])].find((x) => x.id === id);
  toast(s ? `${s.name} cannot play on this device. An MP3 copy plays everywhere.` : 'A table sound cannot play on this device.', 'error');
};

function applySounds(sounds) {
  state.sounds = { board: [], ...sounds };
  tableSound.set(state.sounds);
  eachPanel('onSounds');
}

function renderSounds(body) {
  const ui = renderSoundsTab(body, {
    esc, toast, panelHead, player: tableSound, openModal, store,
    send: wsSend,
    confirm: confirmModal,
    upload: (blob, onProgress) => uploadVideo(blob, 'sound', onProgress),
    data: () => state.sounds,
    soundOn: () => state.sound
  });
  Object.assign(panelsOf(body), { onSounds: ui.draw, onSoundPlaying: ui.playing, onSoundLevel: ui.level });
}

// The speaker button: sound on or off in this browser, and how loud the DM's sounds are here.
function wireSound() {
  const pop = $('#soundPop');
  pop.innerHTML = `<button type="button" class="btn sm" data-mute></button>
    <label><span>Ambience and soundboard</span><input type="range" min="0" max="100" value="${Math.round(tableSound.volume * 100)}"></label>`;
  const paint = () => {
    $('#soundBtn').innerHTML = icon(state.sound ? 'speaker' : 'mute');
    $('#soundBtn').title = state.sound ? 'Sound: on' : 'Sound: off';
    $('[data-mute]', pop).innerHTML = `${icon(state.sound ? 'speaker' : 'mute')} All sound ${state.sound ? 'on' : 'off'}`;
    $('[data-mute]', pop).setAttribute('aria-pressed', state.sound);
    $('input', pop).disabled = !state.sound;
  };
  paint();
  $('#soundBtn').onclick = () => pop.classList.toggle('hidden');
  $('[data-mute]', pop).onclick = () => {
    state.sound = !state.sound;
    store.set('sound', state.sound);
    paint();
    tableSound.switched();
    state.board?.paintFxStyle();
    eachPanel('onSounds');
  };
  $('input', pop).oninput = (e) => tableSound.setVolume(e.target.value / 100);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') pop.classList.add('hidden');
    if (!isDM() || $('#table').classList.contains('hidden') || !store.get('soundKeys', true)) return;
    const s = soundForKey(e, state.sounds);
    if (s) wsSend({ type: 'sound', op: 'play', id: s.id });
  });
}

// Opens the editor of a new NPC or lore page with some of it filled in. Nothing is saved until Save.
async function startPage(kind, payload) {
  const pane = paneOf(kind);
  if (pane?.isEditing?.()) { selectTab(kind); return toast('Save or cancel what you are writing here first.', 'error'); }
  if (pane?.newEntry) { selectTab(kind); return pane.newEntry(payload); }
  state.pendingEntry = { kind, payload };
  return selectTab(kind);
}

// ---- Party (DM) ----

async function renderPartyTab(body) {
  const showList = async () => {
    body.innerHTML = `${panelHead('Party Sheets', 'party', `
      <button class="icon-btn sm ghost" data-act="new" title="New character">${icon('plus')}</button>`)}
      <div class="panel-scroll"><div class="spinner"></div></div>`;
    body.querySelector('[data-act="new"]').onclick = async () => {
      await openSheetEditor('/cs/create', 'New Character');
      showList();
    };
    let chars = [];
    try { chars = (await api('/api/characters?all=1')).characters; } catch (e) { toast(e.message, 'error'); }
    if (!body.isConnected) return;
    const scroll = $('.panel-scroll', body);
    scroll.innerHTML = chars.length ? `<div class="card-list">${chars.map((c) => {
      const pct = c.hp_max ? Math.max(0, Math.min(100, Math.round(((c.hp_current ?? c.hp_max) / c.hp_max) * 100))) : 0;
      return `<button class="card party-card" data-id="${c.id}">
        <div class="card-top"><h3>${esc(c.name)}</h3>
          <span class="hp"><span class="pill">AC ${c.armor_class ?? '–'}</span><span class="pill magenta">HP ${c.hp_current ?? '?'}/${c.hp_max ?? '?'}</span></span></div>
        <div class="sub">Level ${c.level} ${esc(c.species_name)} ${esc(c.class_label || c.class_name)}${c.owner ? `, ${esc(c.owner)}` : ''}</div>
        <div class="hpbar"><i style="width:${pct}%"></i></div>
      </button>`;
    }).join('')}</div>` : '<div class="empty">No characters in this campaign yet.</div>';
    scroll.onclick = (e) => {
      const card = e.target.closest('[data-id]');
      if (card) showSheet(Number(card.dataset.id), chars.find((c) => c.id === Number(card.dataset.id)));
    };
    panelsOf(body).onCharacters = () => showList();
    panelsOf(body).onVitals = () => showList();
    if (state.pendingCharacter) {
      const want = state.pendingCharacter;
      state.pendingCharacter = null;
      const c = chars.find((x) => x.id === want);
      if (c) showSheet(c.id, c);
    }
  };
  const showSheet = (id, c) => {
    body.innerHTML = `${panelHead(c?.name || 'Character', 'shield', `
      <button class="icon-btn sm ghost" data-act="back" title="Back to party">${icon('back')}</button>
      <button class="icon-btn sm ghost" data-act="edit" title="Edit">${icon('pen')}</button>
      <button class="icon-btn sm ghost" data-act="reload" title="Refresh">${icon('refresh')}</button>
      <button class="icon-btn sm ghost" data-act="wide" title="Widen panel">${icon('expand')}</button>`)}
      <iframe class="sheet-frame" src="/cs/character/${id}" title="Character sheet"></iframe>`;
    const frame = $('iframe', body);
    panelsOf(body).onVitals = null;
    body.querySelector('[data-act="back"]').onclick = async () => { if (await mayLeaveSheet(frame)) showList(); };
    body.querySelector('[data-act="edit"]').onclick = () => goSheet(frame, `/cs/character/${id}/edit`);
    body.querySelector('[data-act="reload"]').onclick = () => goSheet(frame, `/cs/character/${id}`);
    body.querySelector('[data-act="wide"]').onclick = toggleWide;
    panelsOf(body).onCharacters = (changedId) => {
      if (!changedId || changedId === id) refreshSheet(frame, id);
    };
  };
  // A [[link]] to a character: open its sheet, unless a sheet here is being edited.
  body.openCharacter = (id) => {
    try {
      if ($('iframe', body)?.contentWindow.location.pathname.endsWith('/edit')) return toast('Save or close the sheet being edited in Party Sheets first.', 'error');
    } catch { /* ignore */ }
    state.pendingCharacter = Number(id);
    return showList();
  };
  showList();
}

// ---- Compendium ----

const COMP_CATS = [
  ['', 'All'], ['spells', 'Spells'], ['monsters', 'Monsters'], ['items', 'Items'],
  ['feats', 'Feats'], ['rules', 'Rules'], ['species', 'Species'], ['backgrounds', 'Backgrounds']
];
// Shown under "More": the smaller sections.
const COMP_MORE = [
  ['options', 'Class Options'], ['deities', 'Deities'], ['languages', 'Languages'], ['hazards', 'Traps & Hazards'],
  ['vehicles', 'Vehicles'], ['objects', 'Objects'], ['rewards', 'Rewards & Boons'], ['facilities', 'Bastions']
];
const COMP_ICON = { spells: 'sparkle', monsters: 'flame', items: 'gem', rules: 'compendium', species: 'user', backgrounds: 'scroll', feats: 'crown',
  options: 'rune', deities: 'temple', languages: 'speech', hazards: 'spikes', vehicles: 'wheel', objects: 'crate', rewards: 'medal', facilities: 'tower' };
const COMP_PILL = { options: 'option', deities: 'deity', languages: 'language', hazards: 'hazard', vehicles: 'vehicle', objects: 'object', rewards: 'reward', facilities: 'bastion' };

function renderCompendiumTab(body, restore = false) {
  const st = state.compendium ||= { q: '', cat: '', results: [] };
  body.innerHTML = `
    ${panelHead('Compendium', 'compendium')}
    <div class="panel-tools"><div class="search-wrap">${icon('search')}
      <input class="input" id="compQ" placeholder="Search spells, monsters, items, rules…" value="${esc(st.q)}" /></div>
      ${isDM() ? `<button class="btn sm primary" id="compNew" title="Write a compendium entry">${icon('plus')} New</button>` : ''}</div>
    <div class="chips" id="compCats">${[...COMP_CATS, ...(isDM() ? [['own', 'Homebrew']] : [])].map(([k, l]) => `<button class="chip ${k === st.cat ? 'on' : ''}" data-cat="${k}">${l}</button>`).join('')}
      <button class="chip chip-more ${COMP_MORE.some(([k]) => k === st.cat) ? 'on' : ''}" data-comp-more-cats aria-expanded="${st.moreCats ? 'true' : 'false'}">More ${icon('chevRight', st.moreCats ? 'down' : '')}</button>
      <div class="chips-more ${st.moreCats ? '' : 'hidden'}">${COMP_MORE.map(([k, l]) => `<button class="chip ${k === st.cat ? 'on' : ''}" data-cat="${k}">${l}</button>`).join('')}</div></div>
    <div class="panel-scroll" id="compBody"></div>`;
  // With nothing typed the whole compendium (or the chosen kind) is listed A to Z, a page at a time.
  const card = (r) => `
        <button class="card" data-cat="${r.cat}" data-id="${r.id}">
          <div class="card-top"><span style="color:var(--magenta)">${icon(COMP_ICON[r.cat] || 'sparkle')}</span><h3>${esc(r.name)}</h3>
            ${r.own && isDM() ? `<span class="comp-own" title="${r.hidden ? 'Homebrew, hidden from players' : 'Homebrew'}">${icon(r.hidden ? 'eyeOff' : 'pen')}</span>` : ''}
            <span class="kind">${esc(COMP_PILL[r.cat] || r.cat)}</span></div>
          ${r.subtitle ? `<div class="sub">${esc(r.subtitle)}</div>` : ''}
        </button>`;
  const PAGE = 60;
  let runId = 0;
  const fetchPage = (offset) => api(`/cs/api/compendium/search?q=${encodeURIComponent(st.q.trim())}${st.cat ? `&cat=${st.cat}` : ''}&limit=${PAGE}&offset=${offset}`);
  const paint = (box) => {
    box.innerHTML = st.results.length ? `<div class="card-list">${st.results.map(card).join('')}</div>
      ${st.more ? `<button type="button" class="btn ghost comp-more" data-comp-more>${icon('chevRight', 'down')} Show more</button>` : ''}`
      : `<div class="empty">${st.q.trim() || !st.empty ? 'Nothing found.' : isDM() ? 'The compendium is empty. Import a free SRD with <b>import-srd.bat</b>, or write an entry with New.' : 'The compendium is empty.'}</div>`;
  };
  const run = async () => {
    const box = $('#compBody', body);
    if (!box) return;
    const id = ++runId;
    box.innerHTML = '<div class="spinner"></div>';
    try {
      const { results, more } = await fetchPage(0);
      if (id !== runId || !$('#compBody', body)) return;
      st.results = results;
      st.more = Boolean(more);
      st.empty = !results.length && !st.q.trim() && !st.cat;
      paint(box);
    } catch (e) {
      box.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
    }
  };
  const loadMore = async (btn) => {
    const id = runId;
    btn.disabled = true;
    try {
      const { results, more } = await fetchPage(st.results.length);
      if (id !== runId) return;
      st.results = st.results.concat(results);
      st.more = Boolean(more);
      const box = $('#compBody', body);
      const top = box.scrollTop;
      paint(box);
      box.scrollTop = top;
    } catch (e) { btn.disabled = false; toast(e.message, 'error'); }
  };
  const debounced = debounce(run, 220);
  $('#compQ', body).addEventListener('input', (e) => { st.q = e.target.value; debounced(); });
  if ($('#compNew', body)) $('#compNew', body).onclick = () => { compNav.stack = []; editCompendiumEntry(body, HB_KINDS.some(([k]) => k === st.cat) ? st.cat : 'spells'); };
  $('#compCats', body).onclick = (e) => {
    const more = e.target.closest('[data-comp-more-cats]');
    if (more) {
      st.moreCats = !st.moreCats;
      $('.chips-more', body).classList.toggle('hidden', !st.moreCats);
      more.setAttribute('aria-expanded', String(st.moreCats));
      more.querySelector('.icon')?.classList.toggle('down', st.moreCats);
      return;
    }
    const c = e.target.closest('[data-cat]');
    if (!c) return;
    st.cat = c.dataset.cat;
    $$('#compCats [data-cat]', body).forEach((x) => x.classList.toggle('on', x === c));
    $('[data-comp-more-cats]', body).classList.toggle('on', COMP_MORE.some(([k]) => k === st.cat));
    run();
  };
  $('#compBody', body).onclick = (e) => {
    const more = e.target.closest('[data-comp-more]');
    if (more) return loadMore(more);
    const c = e.target.closest('.card[data-cat]');
    if (!c) return undefined;
    st.listScroll = $('#compBody', body).scrollTop;
    compNav.stack = [];
    return showCompendiumEntry(body, c.dataset.cat, c.dataset.id);
  };
  // Coming back from an entry: the same list, where it was, without searching again.
  if (restore && st.results?.length) {
    paint($('#compBody', body));
    $('#compBody', body).scrollTop = st.listScroll || 0;
  } else run();
  if (!matchMedia('(pointer: coarse)').matches) $('#compQ', body).focus();
}

// Entries opened from inside an entry (a [[link]] in a stat block or its notes, a double-clicked
// monster while one is open) stack up; Back goes to the previous one, and from the first to the list.
const compNav = { stack: [], cur: null };

// The DM writes an entry, changes one (id), or starts from another one (copy).
async function editCompendiumEntry(body, kind, { id = null, copy = null } = {}) {
  compNav.cur = null;
  const key = (k) => `draft.${state.session.campaign.id}.homebrew.${id ? `${k}.${id}` : 'new'}`;
  const drop = () => { try { localStorage.removeItem(`oor.${key(kind)}`); } catch { /* private mode */ } };
  body.innerHTML = `${panelHead(id ? 'Edit Entry' : 'New Entry', 'compendium')}<div class="panel-scroll editor" data-comp-editing><div class="spinner"></div></div>`;
  const box = $('.panel-scroll', body);
  let start = { entry: {}, hidden: false };
  let choices;
  try {
    const from = id || copy;
    [choices, start] = await Promise.all([api('/cs/api/homebrew/choices'), from ? api(`/cs/api/homebrew/${kind}/${from}`) : start]);
  } catch (err) {
    toast(err.status === 404 ? 'This entry cannot be copied.' : err.message, 'error');
    return id || copy ? showCompendiumEntry(body, kind, id || copy) : renderCompendiumTab(body, true);
  }
  if (!box.isConnected) return undefined;
  if (copy) start = { entry: start.entry, hidden: false };
  const draft = copy ? null : store.get(key(kind), null);
  if (draft) { start = draft; kind = draft.kind; }
  box.innerHTML = `
    ${draft ? `<div class="draft-note"><span>Your unsaved text from ${timeAgoDate(draft.at)} is back.</span><button type="button" class="btn sm ghost" data-drop>Discard it</button></div>` : ''}
    ${id || copy ? '' : `<label class="field"><span>Kind</span><select class="input" data-kind>${HB_KINDS.map(([k, l]) => `<option value="${k}" ${k === kind ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`}
    <label class="field"><span>Name</span><input class="input" data-name maxlength="120" value="${esc(start.entry.name || '')}" /></label>
    <div data-form></div>
    <div class="hint" style="margin-top:0">**bold**, *italic*, # heading, - list. Dice like 2d6+3 become clickable, and [[Fireball]] links to another entry.</div>
    <label class="check" style="margin-bottom:1rem"><input type="checkbox" data-hidden ${start.hidden ? 'checked' : ''} /> ${icon('eyeOff')} Hidden from players</label>
    <div class="footer"><button class="btn ghost" data-cancel>Cancel</button><button class="btn primary" data-save>${icon('check')} Save</button></div>`;
  let form;
  let done = false;
  const collect = () => ({ kind, entry: { ...form.read(), name: $('[data-name]', box).value }, hidden: $('[data-hidden]', box).checked });
  const keep = debounce(() => { if (!done && box.isConnected) store.set(key(kind), { at: Date.now(), ...collect() }); }, 300);
  const build = (entry) => { form = new EntryForm($('[data-form]', box), kind, entry, { esc, choices }, keep); };
  build(start.entry);
  for (const sel of ['[data-name]', '[data-hidden]']) $(sel, box).addEventListener('input', keep);
  const kindBox = $('[data-kind]', box);
  if (kindBox) kindBox.onchange = () => { const { description } = form.read(); kind = kindBox.value; build({ description }); keep(); };
  const finish = () => { done = true; drop(); };
  const away = () => (id || copy ? showCompendiumEntry(body, kind, id || copy) : renderCompendiumTab(body, true));
  if ($('[data-drop]', box)) $('[data-drop]', box).onclick = () => { finish(); editCompendiumEntry(body, kind, { id }); };
  $('[data-cancel]', box).onclick = () => { finish(); away(); };
  $('[data-save]', box).onclick = async (ev) => {
    const btn = ev.currentTarget;
    const { entry, hidden } = collect();
    if (!entry.name.trim()) { toast('Give the entry a name.', 'error'); return $('[data-name]', box).focus(); }
    btn.disabled = true;
    try {
      const saved = await api(`/cs/api/homebrew/${kind}${id ? `/${id}` : ''}`, { method: id ? 'PUT' : 'POST', body: { entry, hidden } });
      finish();
      compendiumChanged(saved.id);
      return showCompendiumEntry(body, saved.cat, saved.id);
    } catch (err) {
      toast(err instanceof TypeError ? 'Not connected to the table. Your text is kept; try again in a moment.' : err.message, 'error');
      btn.disabled = false;
    }
    return undefined;
  };
  if (!matchMedia('(pointer: coarse)').matches) $('[data-name]', box).focus();
  return undefined;
}

// Forget what was looked up about the compendium, so the change shows everywhere.
function compendiumChanged(id) {
  if (state.compendium) state.compendium.results = [];
  wlResolved.clear();
  naturalSize.delete(Number(id));
}

async function deleteCompendiumEntry(body, cat, id, name) {
  if (!await confirmModal('Delete Entry', `Delete “${name}” from the compendium? Characters that have it will lose it. This cannot be undone.`, { confirmText: 'Delete', danger: true })) return;
  try {
    await api(`/cs/api/homebrew/${cat}/${id}`, { method: 'DELETE' });
    compendiumChanged(id);
    toast(`${name} deleted.`);
    compendiumBack(body);
  } catch (err) { toast(err.message, 'error'); }
}

function compendiumBack(body) {
  const prev = compNav.stack.pop();
  if (prev) return showCompendiumEntry(body, prev.cat, prev.id, { scroll: prev.scroll });
  compNav.cur = null;
  return renderCompendiumTab(body, true);
}

// A stat block section: "Name." in bold, then its text (links, dice, lists and tables work).
function sectionHtml(s) {
  const html = rich(s.body || '');
  const name = s.name ? `<b>${esc(s.name)}.</b> ` : '';
  return html.startsWith('<p>') ? `<p>${name}${html.slice(3)}` : `<p>${name}</p>${html}`;
}

// Open one compendium entry in the side panel (a double-clicked monster, a [[link]]).
function openCompendium(cat, id) {
  if ($('#table').classList.contains('side-collapsed')) togglePanel('side', true);
  const body = selectTab('compendium');
  if (body.querySelector('[data-comp-editing]')) return toast('Save or cancel the entry you are editing first.', 'error');
  const shown = compNav.cur && body.querySelector('[data-comp-entry]');
  if (shown && String(compNav.cur.cat) === String(cat) && String(compNav.cur.id) === String(id)) return;
  if (shown) compNav.stack.push({ ...compNav.cur, scroll: $('.panel-scroll', body)?.scrollTop || 0 });
  else compNav.stack = [];
  showCompendiumEntry(body, cat, id);
}

// onBack: a function for a one-off view (an encounter's creature); without it Back follows compNav.
async function showCompendiumEntry(body, cat, id, onBack) {
  const own = typeof onBack === 'function';
  if (!own) compNav.cur = { cat, id };
  body.innerHTML = `${panelHead('Compendium', 'compendium', `<button class="icon-btn sm ghost" data-act="back" title="Back">${icon('back')}</button>`)}
    <div class="panel-scroll detail" ${own ? '' : 'data-comp-entry'}><div class="spinner"></div></div>`;
  body.querySelector('[data-act="back"]').onclick = own ? onBack : () => compendiumBack(body);
  const box = $('.panel-scroll', body);
  const restoreScroll = !own && onBack?.scroll ? onBack.scroll : 0;
  let e;
  try {
    e = await api(`/cs/api/compendium/${cat}/${id}`);
  } catch (err) {
    box.innerHTML = `<div class="empty">${esc(err.message)}</div>`;
    return;
  }
  const mod = (v) => { const m = Math.floor((Number(v) - 10) / 2); return m >= 0 ? `+${m}` : `${m}`; };
  if (isDM() && !own && HB_KINDS.some(([k]) => k === cat)) {
    $('.panel-head', body).insertAdjacentHTML('beforeend', e.own
      ? `<button class="icon-btn sm ghost" data-hb="edit" title="Edit this entry">${icon('pen')}</button><button class="icon-btn sm ghost" data-hb="del" title="Delete this entry">${icon('trash')}</button>`
      : `<button class="icon-btn sm ghost" data-hb="copy" title="Copy into a new entry of your own">${icon('copy')}</button>`);
    $('.panel-head', body).onclick = (ev) => {
      const act = ev.target.closest('[data-hb]')?.dataset.hb;
      if (act === 'edit') editCompendiumEntry(body, cat, { id });
      if (act === 'copy') editCompendiumEntry(body, cat, { copy: id });
      if (act === 'del') deleteCompendiumEntry(body, cat, id, e.name);
    };
  }
  const sections = e.sections || [];
  const kinds = [...new Set(sections.map((s) => s.kind))];
  box.innerHTML = `
    <h2 class="title">${esc(e.name)}${e.audio ? ` <button type="button" class="icon-btn sm ghost comp-say" data-say="${esc(e.audio)}" title="Hear the name">${icon('speaker')}</button>` : ''}</h2>
    ${e.subtitle ? `<div class="subtitle">${esc(e.subtitle)}</div>` : ''}
    ${e.hidden && isDM() ? `<span class="pill dim">${icon('eyeOff')} Hidden from players</span>` : ''}
    <div class="divider-line"></div>
    ${cat === 'monsters' && isDM() ? '<div class="actions" id="encAdd"></div><div class="comp-token" id="compToken"></div>' : ''}
    ${e.fields?.length ? `<dl class="kv">${e.fields.map((f) => `<dt>${esc(f.label)}</dt><dd>${linkDice(esc(f.value))}</dd>`).join('')}</dl>` : ''}
    ${e.stats ? `<div class="statblock">${Object.entries(e.stats).map(([k, v]) => `
      <div><b>${k}</b><span class="roll-link" data-roll="1d20${mod(v)}" data-label="${esc(e.name)} ${k}">${v ?? '–'}</span><br><small>${v != null ? mod(v) : ''}</small></div>`).join('')}</div>` : ''}
    ${e.note ? `<p class="comp-note">${icon('info')} ${esc(e.note)}</p>` : ''}
    ${e.body ? `<div class="rich">${rich(e.body)}</div>` : ''}
    ${kinds.map((k) => `<div class="section-kind">${esc(k)}</div>
      ${sections.filter((s) => s.kind === k).map((s) => `<div class="ability rich">${sectionHtml(s)}</div>`).join('')}`).join('')}
    ${e.lore ? `<details class="comp-lore"><summary>Lore</summary><div class="rich">${rich(e.lore)}</div></details>` : ''}
    ${e.credit ? `<p class="comp-credit">${esc(e.credit)}</p>` : ''}
    <div class="comp-notes" id="compNotes"></div>`;
  const say = box.querySelector('[data-say]');
  if (say) say.onclick = () => { new Audio(`/cs/${say.dataset.say}`).play().catch(() => toast('Could not play the clip.', 'error')); };
  if (cat === 'monsters' && isDM()) {
    setupEncounterAdd($('#encAdd', box), e, { cat, id: Number(id) });
    compendiumToken($('#compToken', box), e, Number(id));
  }
  const notes = compendiumNotes($('#compNotes', box), cat, id);
  if (restoreScroll) {
    box.scrollTop = restoreScroll;
    notes.then(() => { box.scrollTop = restoreScroll; }); // again once the notes have filled in
  }
}

// The monster's default token look in this campaign: every time it is added to the battle map
// (from an encounter, the Monsters panel or the bestiary) it gets this picture, colour, size and border.
async function compendiumToken(box, m, id) {
  let look = (await monsterLooks([id]))[id] || null;
  if (!box.isConnected) return;
  let open = false;
  const baseSize = sizeFromText(m.size) || 1;
  const draw = () => {
    const c = { name: m.name, token: { size: baseSize, ...(look || {}) } };
    box.innerHTML = `<div class="comp-token-row">
        ${tokenPreviewHtml(c)}
        <div class="comp-token-txt"><b>Token style</b><small>${look ? 'Used whenever this monster is added to the battle map.' : 'Plain token. Give it a picture, colour, size or border.'}</small></div>
        <button type="button" class="btn sm" data-ct="toggle" aria-expanded="${open}">${icon(open ? 'check' : 'pen')} ${open ? 'Done' : 'Style'}</button>
      </div>
      ${open ? `${tokenEditorHtml(c)}${look ? `<button type="button" class="btn sm ghost" data-ct="reset">${icon('undo')} Back to the plain token</button>` : ''}` : ''}
      <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" class="hidden" data-ct-file />`;
  };
  const save = async (patch) => {
    try {
      const next = patch ? { ...(look || {}), ...patch } : null;
      look = (await api(`/api/monster-tokens/${id}`, { method: 'PUT', body: { token: next } })).token;
      lookCache.set(id, Promise.resolve(look));
      draw();
    } catch (err) { toast(err.message, 'error'); }
  };
  box.onclick = (ev) => {
    const ct = ev.target.closest('[data-ct]');
    if (ct?.dataset.ct === 'toggle') { open = !open; return draw(); }
    if (ct?.dataset.ct === 'reset') return save(null);
    const col = ev.target.closest('[data-tk-color]');
    if (col) return save({ color: col.dataset.tkColor || null });
    const tk = ev.target.closest('[data-tk]');
    if (tk?.dataset.tk === 'pick') return $('[data-ct-file]', box).click();
    if (tk?.dataset.tk === 'unpick') return save({ image: null });
    return undefined;
  };
  box.onchange = async (ev) => {
    const t = ev.target;
    if (t.matches('[data-tk-color-custom]')) save({ color: t.value });
    if (t.matches('[data-tk-size]')) save({ size: Number(t.value) });
    if (t.matches('[data-tk-border]')) save({ border: t.checked ? null : false });
    if (t.matches('[data-tk-bcolor]')) save({ borderColor: t.value, border: null });
    if (t.matches('[data-ct-file]')) {
      const file = t.files?.[0];
      t.value = '';
      if (!file) return;
      try {
        toast('Uploading the token picture…');
        const small = await prepareBackground(file, 768, { keepAlpha: true });
        const { url } = await uploadImage(small, 'token');
        save({ image: url });
      } catch (err) { toast(err.message, 'error'); }
    }
  };
  draw();
}

async function setupEncounterAdd(box, monster, ref) {
  let encounters = [];
  try { encounters = (await api('/api/entries?kind=encounter')).entries; } catch { /* ignore */ }
  box.innerHTML = encounters.length ? `
    <select class="input" style="flex:1;min-height:36px;font-size:.95rem">${encounters.map((en) => `<option value="${en.id}">${esc(en.title)}</option>`).join('')}</select>
    <button class="btn sm primary">${icon('swords')} Add to encounter</button>` :
    '<span class="pill dim">Create an encounter in Prep to add monsters to it.</span>';
  const btn = $('button', box);
  if (!btn) return;
  btn.onclick = async () => {
    const enc = encounters.find((x) => x.id === $('select', box).value);
    if (!enc) return;
    try {
      for (let tries = 0; ; tries++) {
        // The encounter as it is now, not as it was when this page was opened.
        const { entry } = await api(`/api/entries/${enc.id}`);
        const creatures = [...(entry.fields?.creatures || [])];
        const i = creatures.findIndex((c) => c.name === monster.name);
        if (i >= 0) creatures[i] = { ...creatures[i], count: creatures[i].count + 1 };
        else creatures.push({ name: monster.name, count: 1, ac: String(monster.ac || ''), hp: String(monster.hp || ''), cr: normCr(monster.cr), ref, notes: '', token: null });
        try {
          await api(`/api/entries/${enc.id}`, { method: 'PUT', body: { baseUpdatedAt: entry.updatedAt, fields: { ...entry.fields, creatures } } });
          break;
        } catch (e) { if (e.status !== 409 || tries > 3) throw e; }
      }
      toast(`${monster.name} added to ${enc.title}.`);
    } catch (e) {
      toast(e.message, 'error');
    }
  };
}

// ---- Encounter XP budget (2024 rules) ----

// XP for one creature of each Challenge Rating.
const CR_XP = {
  0: 10, '1/8': 25, '1/4': 50, '1/2': 100, 1: 200, 2: 450, 3: 700, 4: 1100, 5: 1800, 6: 2300, 7: 2900, 8: 3900,
  9: 5000, 10: 5900, 11: 7200, 12: 8400, 13: 10000, 14: 11500, 15: 13000, 16: 15000, 17: 18000, 18: 20000,
  19: 22000, 20: 25000, 21: 33000, 22: 41000, 23: 50000, 24: 62000, 25: 75000, 26: 90000, 27: 105000,
  28: 120000, 29: 135000, 30: 155000
};
const CR_LIST = ['0', '1/8', '1/4', '1/2', ...Array.from({ length: 30 }, (_, i) => String(i + 1))];
// XP budget per character, by character level: [Low, Moderate, High].
const XP_BUDGET = [null,
  [50, 75, 100], [100, 150, 200], [150, 225, 400], [250, 375, 500], [500, 750, 1100],
  [600, 1000, 1400], [750, 1300, 1700], [1000, 1700, 2100], [1300, 2000, 2600], [1600, 2300, 3100],
  [1900, 2900, 4100], [2200, 3700, 4700], [2600, 4200, 5400], [2900, 4900, 6200], [3300, 5400, 7800],
  [3800, 6100, 9800], [4500, 7200, 11700], [5000, 8700, 14200], [5500, 10700, 17200], [6400, 13200, 22000]];
const DIFFICULTIES = ['Low', 'Moderate', 'High'];
const fmtXp = (n) => Number(n || 0).toLocaleString('en-US');

function normCr(cr) {
  const s = String(cr ?? '').trim();
  if (s === '0.125') return '1/8';
  if (s === '0.25') return '1/4';
  if (s === '0.5') return '1/2';
  return CR_LIST.includes(s) ? s : '';
}

// Party defaults for a new encounter: the campaign's characters and their average level.
let partyGuess = null;
async function guessParty() {
  if (!partyGuess) {
    partyGuess = api('/api/characters?all=1').then(({ characters }) => {
      const lv = characters.map((c) => Number(c.level) || 0).filter(Boolean);
      return { size: characters.length || 4, level: lv.length ? Math.round(lv.reduce((a, b) => a + b, 0) / lv.length) : 1 };
    }).catch(() => ({ size: 4, level: 1 }));
    setTimeout(() => { partyGuess = null; }, 60000);
  }
  return partyGuess;
}

// Fill in the CR of compendium monsters saved before CRs were recorded.
async function fillCreatureCr(creatures) {
  let changed = false;
  await Promise.all(creatures.filter((c) => !normCr(c.cr) && c.ref?.cat === 'monsters' && c.ref.id).map(async (c) => {
    try {
      const cr = normCr((await api(`/cs/api/compendium/monsters/${c.ref.id}`)).cr);
      if (cr) { c.cr = cr; changed = true; }
    } catch { /* leave it without a CR */ }
  }));
  return changed;
}

function encounterXp({ creatures = [], partySize, partyLevel, difficulty }) {
  const n1 = parseInt(partySize, 10);
  const n2 = parseInt(partyLevel, 10);
  const size = n1 >= 1 ? Math.min(20, n1) : null;
  const level = n2 >= 1 ? Math.min(20, n2) : null;
  let total = 0;
  let unknown = 0;
  for (const c of creatures) {
    const xp = CR_XP[normCr(c.cr)];
    if (xp == null) { if (String(c.name || '').trim()) unknown += Number(c.count) || 1; continue; }
    total += xp * (Number(c.count) || 1);
  }
  const budgets = size && level ? XP_BUDGET[level].map((x) => x * size) : null;
  let rating = '';
  if (budgets && total > 0) rating = total <= budgets[0] ? 'Low' : total <= budgets[1] ? 'Moderate' : total <= budgets[2] ? 'High' : 'Above High';
  const target = DIFFICULTIES.includes(difficulty) ? difficulty : null;
  const targetBudget = budgets && target ? budgets[DIFFICULTIES.indexOf(target)] : null;
  return { total, unknown, size, level, budgets, rating, target, targetBudget, left: targetBudget != null ? targetBudget - total : null };
}

// The budget panel: party inputs (editor only), budget per difficulty, XP spent and left, and the rating.
function encounterXpHtml(x, { editable = false, guessed = false } = {}) {
  const party = editable ? `
    <div class="enc-party">
      <label><span>Characters</span><input class="input" type="number" min="1" max="20" inputmode="numeric" data-party="partySize" value="${x.size ?? ''}" /></label>
      <label><span>Level</span><input class="input" type="number" min="1" max="20" inputmode="numeric" data-party="partyLevel" value="${x.level ?? ''}" /></label>
    </div>` : (x.size && x.level ? `<div class="enc-party-text">${x.size} character${x.size === 1 ? '' : 's'} of level ${x.level}${guessed ? ' (from the campaign characters; set the party in Edit)' : ''}</div>` : '');
  if (!x.budgets) return `<div class="enc-xp">${party}<p class="hint">Enter the number of characters and their level to see the XP budget.</p></div>`;
  const max = Math.max(x.budgets[2], x.total) || 1;
  const pct = (v) => `${Math.min(100, (v / max) * 100).toFixed(2)}%`;
  const over = x.left != null && x.left < 0;
  const ratingCls = { Low: 'low', Moderate: 'mod', High: 'high', 'Above High': 'over' }[x.rating] || '';
  return `<div class="enc-xp">${party}
    <div class="enc-budgets" role="${editable ? 'radiogroup' : 'list'}" aria-label="XP budget">
      ${DIFFICULTIES.map((d, i) => `<${editable ? 'button type="button" role="radio"' : 'div role="listitem"'} class="enc-budget ${x.target === d ? 'on' : ''}" ${editable ? `data-target="${d}" aria-checked="${x.target === d}"` : ''}>
        <span>${d}</span><b>${fmtXp(x.budgets[i])}</b></${editable ? 'button' : 'div'}>`).join('')}
    </div>
    <div class="enc-meter" aria-hidden="true">
      <i class="enc-fill ${ratingCls}" style="width:${pct(x.total)}"></i>
      <i class="enc-mark" style="left:${pct(x.budgets[0])}"></i><i class="enc-mark" style="left:${pct(x.budgets[1])}"></i><i class="enc-mark" style="left:${pct(x.budgets[2])}"></i>
    </div>
    <dl class="enc-sum">
      <dt>Monsters</dt><dd>${fmtXp(x.total)} XP</dd>
      ${x.target ? `<dt>${over ? 'Over' : 'Left'}</dt><dd class="${over ? 'bad' : 'good'}">${fmtXp(Math.abs(x.left))} XP <small>of the ${x.target} budget</small></dd>`
        : `<dt>Left</dt><dd><small>${editable ? 'Pick a budget above' : 'No target difficulty set'}</small></dd>`}
      <dt>Difficulty</dt><dd><span class="enc-rating ${ratingCls}">${x.rating || 'No monsters yet'}</span></dd>
    </dl>
    ${x.unknown ? `<p class="hint">${x.unknown} creature${x.unknown === 1 ? ' has' : 's have'} no CR and ${x.unknown === 1 ? 'is' : 'are'} not counted.</p>` : ''}
  </div>`;
}

// ---- Encounter token design ----

const TOKEN_SWATCHES = ['#d6304f', '#2fae6b', '#3a7fe0', '#e0952a', '#9b4de0', '#23b5b5', '#e04fa0', '#8fc23a', '#e0612a', '#5a4fe0', '#c9a227', '#7c8aa0'];
const TOKEN_SIZES = [[0.5, 'Tiny'], [1, 'Small / Medium'], [2, 'Large'], [3, 'Huge'], [4, 'Gargantuan']];
const SIZE_SQUARES = { tiny: 0.5, small: 1, medium: 1, large: 2, huge: 3, gargantuan: 4 };
const sizeFromText = (s) => SIZE_SQUARES[String(s || '').trim().split(/[\s,]+/)[0].toLowerCase()] || null;
const tokenInitials = (name) => String(name || '?').replace(/\s+\d+$/, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

// A small round preview of how a creature's token will look on the battle map.
function tokenPreviewHtml(c, cls = '') {
  const t = c.token || {};
  const color = t.color || '#7c8aa0';
  const ring = t.border === false ? 'transparent' : (t.borderColor || color);
  return `<span class="tok-pv ${cls} ${t.image ? 'img' : ''}" style="--tc:${color};--tb:${ring}">${t.image
    ? `<img src="${esc(t.image)}" alt="" loading="lazy" />` : `<b>${esc(tokenInitials(c.name))}</b>`}</span>`;
}

// Default token look per compendium monster (DM, per campaign), cached for this visit.
const lookCache = new Map();
function monsterLooks(ids) {
  const want = [...new Set(ids.map(Number).filter((x) => x > 0))];
  const need = want.filter((id) => !lookCache.has(id));
  if (need.length && isDM()) {
    const all = api(`/api/monster-tokens?ids=${need.join(',')}`).then((r) => r.tokens || {}).catch(() => ({}));
    for (const id of need) lookCache.set(id, all.then((t) => t[id] || null));
  }
  return Promise.all(want.map((id) => lookCache.get(id) || null)).then((list) => Object.fromEntries(want.map((id, i) => [id, list[i]])));
}
const naturalSize = new Map(); // compendium monster id -> squares (Large = 2, ...)
// A creature's own token settings on top of its monster's default.
function mergeLook(def, own) {
  if (!def) return own || null;
  const out = { ...def };
  for (const [k, v] of Object.entries(own || {})) if (v != null) out[k] = v;
  return out;
}

function tokenEditorHtml(c) {
  const t = c.token || {};
  const size = t.size ?? 1;
  return `<div class="tok-edit">
    <div class="tok-edit-row">
      ${tokenPreviewHtml(c, 'lg')}
      <div class="tok-edit-pic">
        <button type="button" class="btn sm" data-tk="pick">${icon('image')} ${t.image ? 'Change picture' : 'Add picture'}</button>
        ${t.image ? `<button type="button" class="btn sm ghost" data-tk="unpick">${icon('trash')} Remove</button>` : ''}
      </div>
    </div>
    <div class="tok-edit-sub">Colour <small>(ring and letters when there is no picture)</small></div>
    <div class="tok-swatches">
      <button type="button" class="tok-auto ${t.color ? '' : 'on'}" data-tk-color="">Auto</button>
      ${TOKEN_SWATCHES.map((col) => `<button type="button" class="cb-dot ${t.color === col ? 'on' : ''}" data-tk-color="${col}" style="background:${col}" title="${col}"></button>`).join('')}
      <label class="cb-dot cb-dot-custom ${t.color && !TOKEN_SWATCHES.includes(t.color) ? 'on' : ''}" title="Custom colour"><input type="color" data-tk-color-custom value="${esc(t.color || '#d6304f')}" /></label>
    </div>
    <div class="tok-edit-grid">
      <label><span>Size</span><select class="input" data-tk-size>${TOKEN_SIZES.map(([v, l]) => `<option value="${v}" ${v === size ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label><span>Border</span><span class="tok-border"><input type="checkbox" data-tk-border ${t.border === false ? '' : 'checked'} aria-label="Show border" />
        <input type="color" data-tk-bcolor value="${esc(t.borderColor || t.color || '#d6304f')}" title="Border colour" ${t.border === false ? 'disabled' : ''} /></span></label>
    </div>
  </div>`;
}

// ---- Entries: lore, NPCs, notes, prep, encounters ----

const ENTRY_KINDS = {
  session: {
    label: 'Session Notes', one: 'Session Note', icon: 'calendar',
    titleLabel: 'Session Title', bodyLabel: 'Description',
    fields: [{ key: 'number', label: 'Session Number', type: 'number' }],
    sub: (e) => (e.editedBy?.name ? `Last edited by ${e.editedBy.name}` : '')
  },
  lore: {
    label: 'Lore', one: 'Lore Entry', icon: 'tome',
    fields: [{ key: 'category', label: 'Category', type: 'select', options: ['History', 'Place', 'Faction', 'Religion', 'Creature', 'Artifact', 'Legend', 'Other'] }],
    sub: (e) => e.fields?.category || ''
  },
  npc: {
    label: 'NPCs', one: 'NPC', icon: 'hood',
    fields: [
      { key: 'role', label: 'Role' },
      { key: 'location', label: 'Location' },
      { key: 'attitude', label: 'Attitude', type: 'select', options: ['', 'Friendly', 'Indifferent', 'Hostile', 'Unknown'] },
      { key: 'appearance', label: 'Appearance', type: 'textarea' }
    ],
    sub: (e) => [e.fields?.role, e.fields?.location].filter(Boolean).join(', ')
  },
  note: { label: 'My Notes', one: 'Note', icon: 'quill', fields: [], sub: (e) => timeAgoDate(e.updatedAt) },
  prep: {
    label: 'Prep Notes', one: 'Prep Note', icon: 'scroll',
    fields: [
      { key: 'session', label: 'Session' },
      { key: 'pinned', label: 'Pinned', type: 'check' },
      { key: 'done', label: 'Done', type: 'check' }
    ],
    sub: (e) => [e.fields?.session, timeAgoDate(e.updatedAt)].filter(Boolean).join(', ')
  },
  encounter: {
    label: 'Encounters', one: 'Encounter', icon: 'swords',
    fields: [
      { key: 'location', label: 'Location' },
      { key: 'difficulty', label: 'Target difficulty', type: 'select', options: ['', 'Low', 'Moderate', 'High'] }
    ],
    creatures: true,
    sub: (e) => {
      const x = encounterXp(e.fields || {});
      return [x.rating ? `${x.rating} (${fmtXp(x.total)} XP)` : e.fields?.difficulty, e.fields?.location,
        `${(e.fields?.creatures || []).reduce((s, c) => s + c.count, 0)} creatures`].filter(Boolean).join(', ');
    }
  }
};

function timeAgoDate(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function renderPrepTab(body) {
  const sub = state.prepSub || 'prep';
  body.innerHTML = `${panelHead('Prep', 'scroll')}
    <div class="subtabs">
      <button class="subtab ${sub === 'prep' ? 'on' : ''}" data-sub="prep">Notes</button>
      <button class="subtab ${sub === 'encounter' ? 'on' : ''}" data-sub="encounter">Encounters</button>
    </div><div id="prepInner" style="display:flex;flex-direction:column;flex:1;min-height:0;border-top:1px solid var(--line)"></div>`;
  $$('.subtab', body).forEach((b) => b.onclick = () => { state.prepSub = b.dataset.sub; renderPrepTab(body); });
  renderEntriesTab($('#prepInner', body), sub, { noHead: true });
}

// ---- Two people changing the same page ----
// base: the page as it was when the editor was opened; mine: what was typed; theirs: what was saved meanwhile.

// Changes in different places are combined. Null when both changed the same lines.
function mergeText(base, mine, theirs) {
  [base, mine, theirs] = [base, mine, theirs].map((s) => String(s || '').replace(/\r\n/g, '\n'));
  if (mine === base || mine === theirs) return theirs;
  if (theirs === base) return mine;
  const b = base === '' ? [] : base.split('\n');
  const change = (text) => {
    const t = text === '' ? [] : text.split('\n');
    let s = 0;
    while (s < b.length && s < t.length && b[s] === t[s]) s++;
    let e = 0;
    while (e < b.length - s && e < t.length - s && b[b.length - 1 - e] === t[t.length - 1 - e]) e++;
    return { from: s, to: b.length - e, put: t.slice(s, t.length - e) };
  };
  const [first, second] = [change(theirs), change(mine)].sort((p, q) => p.from - q.from || p.to - q.to);
  if (first.to > second.from) return null;
  return [...b.slice(0, first.from), ...first.put, ...b.slice(first.to, second.from), ...second.put, ...b.slice(second.to)].join('\n');
}

function mergeCreatures(base = [], mine = [], theirs = []) {
  const key = (c) => `${c.ref?.cat || ''}:${c.ref?.id || ''}:${c.name}`;
  const find = (list, c) => list.find((x) => key(x) === key(c));
  const out = mine.filter((c) => { // gone from theirs, and not touched here
    const was = find(base, c);
    return !was || find(theirs, c) || was.count !== c.count;
  }).map((c) => ({ ...c }));
  for (const t of theirs) {
    const was = find(base, t);
    const here = find(out, t);
    if (!was && !here) out.push(t);
    else if (here) here.count = Math.max(1, here.count + t.count - (was?.count || 0));
  }
  return out;
}

const tagText = (tags) => (Array.isArray(tags) ? tags : String(tags || '').split(',')).map((t) => t.trim()).filter(Boolean).join(', ');

// Their values where this person changed nothing, this person's elsewhere. body is null when the text clashes.
function mergeEntry(base, mine, theirs) {
  const same = (p, q) => JSON.stringify(p ?? '') === JSON.stringify(q ?? '') || String(p ?? '') === String(q ?? '');
  const fields = { ...mine.fields };
  for (const k of Object.keys(fields)) {
    if (k === 'creatures') fields[k] = mergeCreatures(base.fields?.creatures, mine.fields.creatures, theirs.fields?.creatures);
    else if (same(fields[k], base.fields?.[k] ?? (typeof fields[k] === 'boolean' ? false : ''))) fields[k] = theirs.fields?.[k] ?? fields[k];
  }
  return {
    ...mine,
    title: mine.title === base.title ? theirs.title : mine.title,
    tags: tagText(mine.tags) === tagText(base.tags) ? tagText(theirs.tags) : mine.tags,
    secret: Boolean(mine.secret) === Boolean(base.secret) ? theirs.secret : mine.secret,
    fields,
    body: mergeText(base.body, mine.body, theirs.body)
  };
}

// Both changed the same lines: 'both', 'mine', or '' to go on editing.
function clashModal(who) {
  return new Promise((resolve) => {
    let answer = '';
    const m = openModal(`
      <h2>Changed Meanwhile</h2>
      <p>${esc(who || 'Someone else')} changed the same part of this page while you were editing it. Keeping both puts your text after theirs, to tidy up by hand.</p>
      <div class="footer">
        <button class="btn ghost" data-close>Go on editing</button>
        <button class="btn danger" data-pick="mine">Use only mine</button>
        <button class="btn primary" data-pick="both">Keep both</button>
      </div>`, { onClose: () => resolve(answer) });
    $$('[data-pick]', m.el).forEach((b) => { b.onclick = () => { answer = b.dataset.pick; m.close(); }; });
  });
}

// Saves a page that was opened as `base`, combining it with anything saved meanwhile.
// Resolves the saved entry, or null if the person chose to go on editing.
async function saveEntry(base, payload) {
  for (let tries = 0; tries < 5; tries++) {
    try {
      return (await api(`/api/entries/${base.id}`, { method: 'PUT', body: { ...payload, baseUpdatedAt: base.updatedAt } })).entry;
    } catch (err) {
      const theirs = err.status === 409 ? err.data?.entry : null;
      if (!theirs) throw err;
      const who = theirs.editedBy?.name;
      const merged = mergeEntry(base, payload, theirs);
      if (merged.body === null) {
        const answer = await clashModal(who);
        if (!answer) return null;
        merged.body = answer === 'mine' ? payload.body : `${theirs.body}\n\n${payload.body}`;
      } else toast('Combined with changes saved meanwhile.');
      payload = merged;
      base = theirs;
    }
  }
  throw new Error('This page keeps changing. Try saving again.');
}

function renderEntriesTab(body, kind, opts = {}) {
  const cfg = ENTRY_KINDS[kind];
  const st = { q: '', entries: [], view: 'list', current: null };
  const head = (extra = '') => opts.noHead ? (extra ? `<div class="panel-tools" style="justify-content:flex-end">${extra}</div>` : '') : panelHead(cfg.label, cfg.icon, extra);

  // Text not saved yet is kept on this device, so a lost connection, a restart or a closed tab does not lose it.
  const draftKey = (id) => `draft.${state.session.campaign.id}.${state.session.player.id}.${isDM() ? 'dm' : 'p'}.${kind}.${id || 'new'}`;
  const dropDraft = (id) => { try { localStorage.removeItem(`oor.${draftKey(id)}`); } catch { /* private mode */ } };

  const load = async () => {
    try {
      st.entries = (await api(`/api/entries?kind=${kind}`)).entries;
    } catch (e) {
      if (state.offline) return; // keep what is shown
      toast(e.message, 'error');
    }
  };

  const showList = async (reload = true) => {
    st.view = 'list';
    body.innerHTML = `${opts.noHead ? '' : panelHead(cfg.label, cfg.icon)}
      <div class="panel-tools">
        <div class="search-wrap">${icon('search')}<input class="input" placeholder="Search ${cfg.label.toLowerCase()}…" value="${esc(st.q)}" data-q /></div>
        <button class="btn sm primary" data-new>${icon('plus')} New</button>
      </div>
      <div class="panel-scroll"><div class="spinner"></div></div>`;
    $('[data-new]', body).onclick = () => showEditor(null);
    $('[data-q]', body).addEventListener('input', (e) => { st.q = e.target.value; drawList(); });
    if (reload) await load();
    drawList();
  };

  const drawList = () => {
    const box = $('.panel-scroll', body);
    if (!box || st.view !== 'list') return;
    const q = st.q.trim().toLowerCase();
    let list = st.entries.filter((e) => !q || `${e.title} ${e.body} ${(e.tags || []).join(' ')} ${JSON.stringify(e.fields || {})}`.toLowerCase().includes(q));
    if (kind === 'prep') list = list.sort((a, b) => (b.fields?.pinned - a.fields?.pinned) || (a.fields?.done - b.fields?.done));
    if (kind === 'session') list = list.sort((a, b) => ((b.fields?.number ?? -1) - (a.fields?.number ?? -1)) || (b.createdAt - a.createdAt));
    const draft = q ? null : store.get(draftKey(), null);
    const unfinished = draft ? `<button class="card draft-card" data-draft><div class="card-top"><h3>${esc(draft.payload.title || 'Untitled')}</h3><span class="pill">Not saved</span></div>
      <div class="sub">Open to go on writing.</div></button>` : '';
    box.innerHTML = list.length || draft ? `<div class="card-list">${unfinished}${list.map((e) => `
      <button class="card ${e.secret ? 'secret' : ''} ${e.fields?.done ? 'done' : ''}" data-id="${e.id}">
        <div class="card-top">
          ${e.fields?.pinned ? `<span style="color:var(--gold)">${icon('pin')}</span>` : ''}
          ${kind === 'session' && e.fields?.number != null ? `<span class="session-no">Session ${e.fields.number}</span>` : ''}
          <h3>${esc(e.title)}</h3>
          ${e.secret ? `<span class="pill" title="Only the DM can see this">${icon('eyeOff')} DM</span>` : ''}
          ${e.fields?.attitude ? `<span class="pill dim">${esc(e.fields.attitude)}</span>` : ''}
        </div>
        ${cfg.sub(e) ? `<div class="sub">${esc(cfg.sub(e))}</div>` : ''}
        ${e.body ? `<div class="snip">${esc(e.body.replace(/^\s*(#{1,3}|[-*•]|>)\s+/gm, '').replace(/\*\*?/g, '').slice(0, 220))}</div>` : ''}
        ${e.tags?.length ? `<div class="tags">${e.tags.map((t) => `<span class="pill dim">${esc(t)}</span>`).join('')}</div>` : ''}
      </button>`).join('')}</div>` : `<div class="empty">${q ? 'Nothing matches.' : `No ${{ npc: 'NPCs', note: 'notes' }[kind] || cfg.label.toLowerCase()} yet.`}</div>`;
    box.onclick = (ev) => {
      if (ev.target.closest('[data-draft]')) return showEditor(null);
      const card = ev.target.closest('[data-id]');
      return card ? showDetail(st.entries.find((x) => x.id === card.dataset.id)) : undefined;
    };
  };

  const showDetail = (e) => {
    if (!e) return showList();
    st.view = 'detail';
    st.current = e;
    const fieldRows = kind === 'session' ? [] : cfg.fields.filter((f) => f.type !== 'check' && f.type !== 'textarea' && e.fields?.[f.key]);
    const creatures = e.fields?.creatures || [];
    body.innerHTML = `${head('')}
      <div class="panel-scroll detail">
        <div class="actions">
          <button class="btn sm ghost" data-back>${icon('back')} Back</button>
          ${e.canEdit ? `<button class="btn sm" data-edit>${icon('pen')} Edit</button>` : ''}
          ${e.canDelete ?? e.canEdit ? `<button class="btn sm danger" data-del>${icon('trash')} Delete</button>` : ''}
        </div>
        ${kind === 'session' && e.fields?.number != null ? `<div class="session-no big">Session ${e.fields.number}</div>` : ''}
        <h2 class="title">${esc(e.title)}</h2>
        <div class="subtitle">${[
          e.secret ? 'Hidden from players' : '',
          kind !== 'note' ? `Added by ${esc(e.createdBy?.isDM ? DM_NAME : e.createdBy?.name || '')}` : '',
          kind === 'session' && e.editedBy?.name ? `last edited by ${esc(e.editedBy.name)}` : '',
          timeAgoDate(e.updatedAt)
        ].filter(Boolean).join(', ')}</div>
        <div class="divider-line"></div>
        ${fieldRows.length ? `<dl class="kv">${fieldRows.map((f) => `<dt>${esc(f.label)}</dt><dd>${esc(e.fields[f.key])}</dd>`).join('')}</dl>` : ''}
        ${e.fields?.appearance ? `<div class="section-kind">Appearance</div><div class="rich">${rich(e.fields.appearance)}</div>` : ''}
        ${cfg.creatures ? `<div class="section-kind">XP Budget</div><div data-xp-view>${encounterXpHtml(encounterXp(e.fields || {}))}</div>
          <div class="section-kind">Creatures</div>
          ${creatures.length ? `<div class="table-scroll"><table class="creature-table"><thead><tr><th>Creature</th><th>#</th><th>CR</th><th>XP</th><th>AC</th><th>HP</th><th>Notes</th></tr></thead><tbody>
          ${creatures.map((c, i) => `<tr data-ci="${i}">
            <td><span class="tok-name">${tokenPreviewHtml(c, 'sm')}${c.ref ? `<button class="linkish" data-ref-cat="${esc(c.ref.cat)}" data-ref-id="${c.ref.id}">${esc(c.name)}</button>` : esc(c.name)}</span></td>
            <td>${c.count}</td><td data-cr>${esc(normCr(c.cr) || '–')}</td><td data-xp>${CR_XP[normCr(c.cr)] != null ? fmtXp(CR_XP[normCr(c.cr)] * c.count) : '–'}</td>
            <td>${esc(c.ac)}</td><td>${linkDice(esc(c.hp))}</td><td>${linkDice(esc(c.notes))}</td></tr>`).join('')}
          </tbody></table></div>
          <div class="actions"><button class="btn sm" data-init>${icon('d20')} Roll initiative for all</button></div>`
          : '<p class="empty" style="padding:.5rem">No creatures yet. Add them in Edit, or from a monster in the Compendium.</p>'}` : ''}
        ${e.body ? `${cfg.creatures || e.fields?.appearance ? '<div class="section-kind">Notes</div>' : ''}<div class="rich">${rich(e.body)}</div>` : ''}
        ${e.tags?.length ? `<div class="tags" style="display:flex;gap:.3rem;flex-wrap:wrap;margin-top:1rem">${e.tags.map((t) => `<span class="pill dim">${esc(t)}</span>`).join('')}</div>` : ''}
      </div>`;
    $('[data-back]', body).onclick = () => showList(false);
    const edit = $('[data-edit]', body);
    if (edit) edit.onclick = () => showEditor(e);
    const del = $('[data-del]', body);
    if (del) del.onclick = async () => {
      if (!await confirmModal(`Delete ${cfg.one}`, `Delete "${e.title}"? This cannot be undone.`, { confirmText: 'Delete', danger: true })) return;
      try {
        await api(`/api/entries/${e.id}`, { method: 'DELETE' });
        showList();
      } catch (err) { toast(err.message, 'error'); }
    };
    $$('[data-ref-cat]', body).forEach((b) => b.onclick = () =>
      showCompendiumEntry(body, b.dataset.refCat, b.dataset.refId, () => showDetail(st.current)));
    // Encounters saved before CRs were recorded: look them up and refresh the numbers.
    if (cfg.creatures) {
      const view = creatures.map((c) => ({ ...c }));
      const noParty = !(e.fields?.partySize >= 1 && e.fields?.partyLevel >= 1);
      Promise.all([fillCreatureCr(view), noParty ? guessParty() : null]).then(([changed, guess]) => {
        if ((!changed && !guess) || st.current !== e || !body.querySelector('[data-xp-view]')) return;
        const fields = { ...e.fields, creatures: view };
        if (guess) { fields.partySize = guess.size; fields.partyLevel = guess.level; }
        view.forEach((c, i) => {
          const tr = body.querySelector(`[data-ci="${i}"]`);
          if (!tr) return;
          tr.querySelector('[data-cr]').textContent = normCr(c.cr) || '–';
          tr.querySelector('[data-xp]').textContent = CR_XP[normCr(c.cr)] != null ? fmtXp(CR_XP[normCr(c.cr)] * c.count) : '–';
        });
        body.querySelector('[data-xp-view]').innerHTML = encounterXpHtml(encounterXp(fields), { guessed: !!guess });
      });
    }
    const init = $('[data-init]', body);
    if (init) init.onclick = async () => {
      const rolls = [];
      for (const c of creatures) {
        let dexMod = '';
        if (c.ref?.cat === 'monsters') {
          try {
            const m = await api(`/cs/api/compendium/monsters/${c.ref.id}`);
            const v = Math.floor((Number(m.stats?.DEX ?? 10) - 10) / 2);
            dexMod = v ? (v > 0 ? `+${v}` : `${v}`) : '';
          } catch { /* ignore */ }
        }
        for (let i = 0; i < c.count; i++) rolls.push([`1d20${dexMod}`, `${c.name}${c.count > 1 ? ` ${i + 1}` : ''} initiative`]);
      }
      for (const [expr, label] of rolls.slice(0, 30)) sendRoll(`h(${expr})`, label);
    };
  };

  // orig: the saved page, or null for a new one.
  // seed: what a new page starts with.
  const showEditor = (orig, seed = null) => {
    st.view = 'edit';
    const draft = seed ? null : store.get(draftKey(orig?.id), null);
    const base = draft?.base || orig;
    const e = draft ? { ...(orig || {}), ...draft.payload, tags: tagText(draft.payload.tags).split(', ').filter(Boolean) } : seed || orig;
    const nextNumber = Math.max(0, ...st.entries.map((x) => Number(x.fields?.number) || 0)) + 1;
    const f = e?.fields || (kind === 'session' ? { number: nextNumber } : {});
    const creatures = (f.creatures || []).map((c) => ({ ...c }));
    const fieldHtml = cfg.fields.filter((x) => x.type !== 'check').map((x) => {
      const v = f[x.key] ?? '';
      if (x.type === 'select') {
        const opts = v && !x.options.includes(v) ? [...x.options, v] : x.options;
        return `<label class="field"><span>${x.label}</span><select class="input" data-f="${x.key}">
          ${opts.map((o) => `<option ${o === v ? 'selected' : ''} value="${esc(o)}">${esc(o || 'None')}</option>`).join('')}</select></label>`;
      }
      if (x.type === 'textarea') {
        return `<label class="field"><span>${x.label}</span><textarea class="input" style="min-height:90px" data-f="${x.key}">${esc(v)}</textarea></label>`;
      }
      if (x.type === 'number') {
        return `<label class="field"><span>${x.label}</span><input class="input" type="number" min="0" max="9999" inputmode="numeric" data-f="${x.key}" value="${esc(v)}" /></label>`;
      }
      return `<label class="field"><span>${x.label}</span><input class="input" data-f="${x.key}" value="${esc(v)}" /></label>`;
    });
    const checks = cfg.fields.filter((x) => x.type === 'check');
    body.innerHTML = `${head('')}
      <div class="panel-scroll editor">
        ${draft ? `<div class="draft-note"><span>Your unsaved text from ${timeAgoDate(draft.at)} is back.</span><button type="button" class="btn sm ghost" data-draft-drop>Discard it</button></div>` : ''}
        <label class="field"><span>${cfg.titleLabel || 'Title'}</span><input class="input" data-title maxlength="160" value="${esc(e?.title || '')}" /></label>
        ${(() => {
          const defs = cfg.fields.filter((x) => x.type !== 'check');
          const short = fieldHtml.filter((_, i) => defs[i].type !== 'textarea');
          const long = fieldHtml.filter((_, i) => defs[i].type === 'textarea');
          return (short.length > 1 ? `<div class="row">${short.join('')}</div>` : short.join('')) + long.join('');
        })()}
        ${cfg.creatures ? `<div class="field"><span>XP Budget</span><div data-xp-edit></div></div>
          <div class="field"><span>Creatures</span>
          <div class="enc-cres" data-creatures></div>
          <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" class="hidden" data-tok-file />
          <div style="display:flex;gap:.5rem;flex-wrap:wrap">
            <button class="btn sm" data-add-creature>${icon('plus')} Add row</button>
            <div class="search-wrap" style="position:relative">${icon('search')}<input class="input" style="min-height:32px;font-size:.95rem" placeholder="Add from bestiary…" data-bestiary /></div>
          </div>
          <div class="card-list" data-bestiary-results style="margin-top:.5rem"></div>
        </div>` : ''}
        <label class="field"><span>${cfg.bodyLabel || (cfg.creatures ? 'Notes' : 'Details')}</span>
          <textarea class="input" data-body style="min-height:${kind === 'note' || kind === 'prep' || kind === 'session' ? 280 : 200}px">${esc(e?.body || '')}</textarea></label>
        <div class="hint">**bold**, *italic*, # heading, - list, &gt; quote. Dice like 2d6+3 become clickable.</div>
        <label class="field"><span>Tags</span><input class="input" data-tags placeholder="comma, separated" value="${esc((e?.tags || []).join(', '))}" /></label>
        <div style="display:flex;gap:1.4rem;flex-wrap:wrap;margin-bottom:1rem">
          ${checks.map((x) => `<label class="check"><input type="checkbox" data-c="${x.key}" ${f[x.key] ? 'checked' : ''} /> ${x.label}</label>`).join('')}
          ${isDM() && (kind === 'lore' || kind === 'npc') ? `<label class="check"><input type="checkbox" data-secret ${e?.secret ? 'checked' : ''} /> ${icon('eyeOff')} Hidden from players</label>` : ''}
        </div>
        <div class="footer">
          <button class="btn ghost" data-cancel>Cancel</button>
          <button class="btn primary" data-save>${icon('check')} Save</button>
        </div>
      </div>`;

    const drawCreatures = () => {
      const tb = $('[data-creatures]', body);
      if (!tb) return;
      tb.innerHTML = creatures.map((c, i) => {
        const mid = c.ref?.cat === 'monsters' ? c.ref.id : null;
        const shown = { ...c, token: { ...(mergeLook(mid ? defLooks[mid] : null, c.token) || {}) } };
        if (shown.token.size == null && mid && naturalSize.get(mid)) shown.token.size = naturalSize.get(mid);
        return `<div class="enc-cre ${openTok.has(c) ? 'open' : ''}" data-i="${i}">
        <div class="enc-cre-top">
          <button type="button" class="enc-tokbtn" data-tok title="Token: picture, colour, size and border" aria-expanded="${openTok.has(c)}">${tokenPreviewHtml(shown)}</button>
          <input class="input" data-k="name" value="${esc(c.name)}" placeholder="Name" aria-label="Name" />
          <button type="button" class="icon-btn sm ghost" data-cref title="Open in the compendium">${icon('compendium')}</button>
          <button type="button" class="icon-btn sm ghost" data-rm title="Remove">${icon('trash')}</button>
        </div>
        <div class="enc-cre-stats">
          <label><span>#</span><input class="input" data-k="count" type="number" min="1" inputmode="numeric" value="${c.count}" /></label>
          <label><span>CR</span><select class="input" data-k="cr" aria-label="Challenge rating"><option value="">–</option>${CR_LIST.map((r) => `<option ${normCr(c.cr) === r ? 'selected' : ''}>${r}</option>`).join('')}</select></label>
          <label><span>AC</span><input class="input" data-k="ac" value="${esc(c.ac)}" /></label>
          <label><span>HP</span><input class="input" data-k="hp" value="${esc(c.hp)}" /></label>
        </div>
        ${openTok.has(c) ? tokenEditorHtml(shown) + (c.ref && defLooks[c.ref.id] ? '<p class="hint tok-def-note">Starts from this monster\'s token style in the compendium; changes here apply to this encounter only.</p>' : '') : ''}
      </div>`;
      }).join('')
        || '<p class="hint" style="margin:.2rem 0">No creatures yet.</p>';
      drawXp();
    };
    const openTok = new Set(); // creatures whose token designer is open
    let defLooks = {}; // default token looks of the compendium monsters in this encounter
    const loadLooks = () => {
      const ids = creatures.filter((c) => c.ref?.cat === 'monsters').map((c) => c.ref.id);
      return Promise.all([monsterLooks(ids), ...ids.filter((id) => !naturalSize.has(id)).map((id) => api(`/cs/api/compendium/monsters/${id}`)
        .then((m) => naturalSize.set(id, sizeFromText(m.size))).catch(() => naturalSize.set(id, null)))])
        .then(([d]) => { defLooks = d; drawCreatures(); });
    };
    // Live XP budget while building the encounter.
    const party = { partySize: f.partySize ?? null, partyLevel: f.partyLevel ?? null };
    const drawXp = () => {
      const box = $('[data-xp-edit]', body);
      if (!box) return;
      const keep = document.activeElement?.dataset?.party;
      const caret = keep ? document.activeElement.selectionStart : null;
      box.innerHTML = encounterXpHtml(encounterXp({ creatures, ...party, difficulty: $('[data-f="difficulty"]', body)?.value }), { editable: true });
      if (keep) {
        const el = box.querySelector(`[data-party="${keep}"]`);
        el.focus();
        try { el.setSelectionRange(caret, caret); } catch { /* number inputs have no caret */ }
      }
    };
    if (cfg.creatures) {
      drawCreatures();
      const tb = $('[data-creatures]', body);
      tb.addEventListener('input', (ev) => {
        const tr = ev.target.closest('[data-i]');
        if (!tr) return;
        const c = creatures[Number(tr.dataset.i)];
        const k = ev.target.dataset.k;
        if (!k) return;
        c[k] = k === 'count' ? Math.max(1, parseInt(ev.target.value, 10) || 1) : ev.target.value;
        if (k === 'count' || k === 'cr' || k === 'name') drawXp();
      });
      tb.addEventListener('change', (ev) => {
        if (ev.target.dataset.k !== 'cr') return;
        creatures[Number(ev.target.closest('[data-i]').dataset.i)].cr = ev.target.value;
        drawXp();
      });
      const xpBox = $('[data-xp-edit]', body);
      xpBox.addEventListener('input', (ev) => {
        const k = ev.target.dataset.party;
        if (!k) return;
        party[k] = ev.target.value === '' ? null : Math.max(1, Math.min(20, parseInt(ev.target.value, 10) || 1));
        drawXp();
      });
      xpBox.addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-target]');
        if (!b) return;
        const sel = $('[data-f="difficulty"]', body);
        sel.value = sel.value === b.dataset.target ? '' : b.dataset.target;
        drawXp();
      });
      $('[data-f="difficulty"]', body).addEventListener('change', drawXp);
      if (party.partySize == null || party.partyLevel == null) {
        guessParty().then((g) => {
          if (party.partySize == null) party.partySize = g.size;
          if (party.partyLevel == null) party.partyLevel = g.level;
          drawXp();
        });
      }
      fillCreatureCr(creatures).then((changed) => { if (changed) drawCreatures(); });
      loadLooks();
      // Back from the compendium: pick up a monster token style changed there.
      body.closest('.tab-pane').onShow = () => { if (st.view === 'edit' && tb.isConnected) loadLooks(); };
      const tokFile = $('[data-tok-file]', body);
      let tokFor = null;
      const look = (c, patch) => {
        c.token = { ...(c.token || {}), ...patch };
        drawCreatures();
      };
      tb.addEventListener('click', (ev) => {
        const row = ev.target.closest('[data-i]');
        if (!row) return;
        const c = creatures[Number(row.dataset.i)];
        if (ev.target.closest('[data-rm]')) {
          creatures.splice(Number(row.dataset.i), 1);
          openTok.delete(c);
          return drawCreatures();
        }
        if (ev.target.closest('[data-tok]')) {
          if (openTok.has(c)) openTok.delete(c); else openTok.add(c);
          return drawCreatures();
        }
        if (ev.target.closest('[data-cref]')) {
          // Look the monster up; this encounter stays as it is in Prep.
          if (c.ref?.cat && c.ref.id) return openCompendium(c.ref.cat, c.ref.id);
          if (!c.name.trim()) return toast('Give the creature a name first.', 'error');
          return wikiResolve(`monster:${c.name.trim()}`).then((t) => (t ? openCompendium(t.kind, t.id) : toast(`No monster called ${c.name.trim()} in the compendium.`, 'error')));
        }
        const col = ev.target.closest('[data-tk-color]');
        if (col) return look(c, { color: col.dataset.tkColor || null });
        const tk = ev.target.closest('[data-tk]');
        if (tk?.dataset.tk === 'pick') { tokFor = c; return tokFile.click(); }
        if (tk?.dataset.tk === 'unpick') return look(c, { image: null });
        return undefined;
      });
      tb.addEventListener('change', (ev) => {
        const row = ev.target.closest('[data-i]');
        if (!row) return;
        const c = creatures[Number(row.dataset.i)];
        if (ev.target.matches('[data-tk-color-custom]')) look(c, { color: ev.target.value });
        if (ev.target.matches('[data-tk-size]')) look(c, { size: Number(ev.target.value) });
        if (ev.target.matches('[data-tk-border]')) look(c, { border: ev.target.checked });
        if (ev.target.matches('[data-tk-bcolor]')) look(c, { borderColor: ev.target.value, border: true });
      });
      tokFile.addEventListener('change', async () => {
        const file = tokFile.files?.[0];
        tokFile.value = '';
        const c = tokFor;
        tokFor = null;
        if (!file || !c) return;
        try {
          toast('Uploading the token picture…');
          const small = await prepareBackground(file, 768, { keepAlpha: true });
          const { url } = await uploadImage(small, 'token');
          look(c, { image: url });
        } catch (err) { toast(err.message, 'error'); }
      });
      $('[data-add-creature]', body).onclick = () => { creatures.push({ name: '', count: 1, cr: '', ac: '', hp: '', notes: '', ref: null }); drawCreatures(); };
      const results = $('[data-bestiary-results]', body);
      $('[data-bestiary]', body).addEventListener('input', debounce(async (ev) => {
        const q = ev.target.value.trim();
        if (!q) { results.innerHTML = ''; return; }
        try {
          const { results: list } = await api(`/cs/api/compendium/search?cat=monsters&limit=8&q=${encodeURIComponent(q)}`);
          results.innerHTML = list.map((r) => `<button class="card" data-mid="${r.id}" style="padding:.45rem .7rem"><div class="card-top"><h3>${esc(r.name)}</h3><span class="pill dim">${esc(r.subtitle)}</span></div></button>`).join('');
        } catch { results.innerHTML = ''; }
      }, 220));
      results.onclick = async (ev) => {
        const b = ev.target.closest('[data-mid]');
        if (!b) return;
        try {
          const m = await api(`/cs/api/compendium/monsters/${b.dataset.mid}`);
          naturalSize.set(Number(b.dataset.mid), sizeFromText(m.size));
          creatures.push({ name: m.name, count: 1, ac: String(m.ac || ''), hp: String(m.hp || ''), cr: normCr(m.cr), notes: '', ref: { cat: 'monsters', id: Number(b.dataset.mid) }, token: null });
          loadLooks();
          drawCreatures();
          results.innerHTML = '';
          $('[data-bestiary]', body).value = '';
        } catch (err) { toast(err.message, 'error'); }
      };
    }

    const collect = () => {
      const fields = {};
      $$('[data-f]', body).forEach((el) => { fields[el.dataset.f] = el.value; });
      $$('[data-c]', body).forEach((el) => { fields[el.dataset.c] = el.checked; });
      if (cfg.creatures) {
        fields.creatures = creatures.filter((c) => c.name.trim());
        fields.partySize = party.partySize;
        fields.partyLevel = party.partyLevel;
      }
      return {
        kind,
        title: $('[data-title]', body).value,
        body: $('[data-body]', body).value,
        tags: $('[data-tags]', body).value,
        fields,
        secret: $('[data-secret]', body)?.checked || false
      };
    };
    const editor = $('.editor', body);
    const atOpen = seed ? '' : JSON.stringify(collect());
    let done = false;
    const keep = () => {
      if (done || !editor.isConnected) return;
      const payload = collect();
      if (!draft && JSON.stringify(payload) === atOpen) return;
      store.set(draftKey(orig?.id), { at: Date.now(), base: base || null, payload });
    };
    const keepSoon = debounce(keep, 300);
    for (const type of ['input', 'change', 'click']) editor.addEventListener(type, keepSoon);
    const finish = () => { done = true; dropDraft(orig?.id); };
    const dropBtn = $('[data-draft-drop]', body);
    if (dropBtn) dropBtn.onclick = () => { finish(); showEditor(orig); };
    $('[data-cancel]', body).onclick = () => { finish(); return orig ? showDetail(st.entries.find((x) => x.id === orig.id) || orig) : showList(false); };
    $('[data-save]', body).onclick = async (ev) => {
      const btn = ev.currentTarget;
      keep();
      btn.disabled = true;
      try {
        const entry = orig ? await saveEntry(base, collect())
          : (await api('/api/entries', { method: 'POST', body: collect() })).entry;
        if (!entry) return;
        finish();
        await load();
        showDetail(st.entries.find((x) => x.id === entry.id) || entry);
      } catch (err) {
        toast(err instanceof TypeError ? 'Not connected to the table. Your text is kept; try again in a moment.' : err.message, 'error');
      } finally { btn.disabled = false; }
    };
    $('[data-title]', body).focus();
  };

  // A [[link]] to a page of this kind: show it, unless one is being edited here.
  const pane = body.closest('.tab-pane');
  pane.entryKind = kind;
  pane.isEditing = () => st.view === 'edit';
  pane.newEntry = async (payload) => {
    const unfinished = store.get(draftKey(), null);
    if (unfinished && !await confirmModal('Unfinished Page', `“${unfinished.payload.title || 'Untitled'}” was started here and not saved. Discard it and start “${payload.title}”?`, { confirmText: 'Discard it', danger: true })) return showList(false);
    dropDraft();
    return showEditor(null, payload);
  };
  pane.openEntry = async (id) => {
    if (st.view === 'edit') return toast(`Save or cancel the ${cfg.one.toLowerCase()} you are editing first.`, 'error');
    let e = st.entries.find((x) => x.id === id);
    if (!e) { await load(); e = st.entries.find((x) => x.id === id); }
    return e ? showDetail(e) : undefined;
  };
  panelsOf(body).onEntries = async (changedKind) => {
    if (changedKind !== kind) return;
    if (st.view === 'list') {
      await load();
      drawList();
    } else if (st.view === 'detail' && st.current) {
      await load();
      const fresh = st.entries.find((x) => x.id === st.current.id);
      if (fresh) showDetail(fresh);
      else showList(false);
    }
  };

  showList().then(() => {
    const want = state.pendingEntry;
    if (!want || want.kind !== kind) return;
    state.pendingEntry = null;
    if (want.payload) { pane.newEntry(want.payload); return; }
    const e = st.entries.find((x) => x.id === want.id);
    if (e) showDetail(e);
  });
}

// ---- Colour theme (DM): taken from the tabletop picture, a ready-made theme, or a custom one
// where each part of the look (highlights, borders, panels, buttons, text...) has its own colour.
function setupThemePicker(box) {
  const camp = () => state.session?.campaign || null;
  const look = () => camp()?.look || null;
  const pictureTheme = () => completeTheme(camp()?.background?.theme || buildTheme(321, 270, 1, { trim: CLASSIC_TRIM }));
  const startFrom = (key) => (key === 'picture' ? pictureTheme() : completeTheme((THEME_PRESETS.find((p) => p.key === key) || THEME_PRESETS[0]).make()));
  const swatch = (t) => `<span class="theme-sw"><i style="background:${t.bg1}"></i><i style="background:${t.surface3}"></i><i style="background:${t.gold}"></i><i style="background:${t.accent}"></i><i style="background:${t.accentPale}"></i></span>`;
  // the custom theme being edited (not shared until "Use for the table")
  let work = null;
  let from = 'arcane';
  let colors = {};
  let editing = false;
  const resetWork = () => {
    const l = look();
    if (l?.mode === 'custom' && l.theme) { work = completeTheme(l.theme); from = l.preset || 'arcane'; colors = { ...(l.colors || {}) }; }
    else { from = l?.mode === 'preset' ? l.preset : 'picture'; work = startFrom(from); colors = {}; }
  };
  const preview = () => applyTheme(work);
  const restore = () => applyTheme(campaignStyle(camp()).theme);

  const paint = () => {
    const l = look();
    const mode = l?.mode || 'auto';
    if (!work) resetWork();
    box.innerHTML = `
      <button type="button" class="theme-opt ${mode === 'auto' ? 'on' : ''}" data-theme-mode="auto">
        <span class="theme-sw theme-sw-auto">${icon('image')}</span><b>From the picture</b><small>Colours taken from the tabletop image</small></button>
      ${THEME_PRESETS.map((p) => `<button type="button" class="theme-opt ${mode === 'preset' && l?.preset === p.key ? 'on' : ''}" data-theme-preset="${p.key}">
        ${swatch(completeTheme(p.make()))}<b>${esc(p.name)}</b><small>${esc(p.note)}</small></button>`).join('')}
      <div class="theme-opt theme-custom ${mode === 'custom' ? 'on' : ''} ${editing ? 'editing' : ''}">
        <div class="theme-custom-head">${swatch(work)}<b>Custom</b>
          <small>${editing ? 'The whole page shows your colours while you edit. Only you see them until you press Use for the table.' : 'Pick a colour for each part of the look.'}</small></div>
        ${editing ? `
        <label class="theme-from">Start from
          <select class="input" data-theme-from>
            <option value="picture" ${from === 'picture' ? 'selected' : ''}>The tabletop picture</option>
            ${THEME_PRESETS.map((p) => `<option value="${p.key}" ${from === p.key ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
          </select></label>
        <div class="theme-parts">
          ${THEME_GROUPS.map((g) => `<label class="theme-part"><input type="color" data-theme-part="${g.key}" value="${work[g.key]}"><span>${esc(g.label)}</span></label>`).join('')}
        </div>
        <div class="theme-custom-row">
          <button type="button" class="btn sm" data-theme-cancel>Cancel</button>
          <button type="button" class="btn sm primary" data-theme-use>Use for the table</button>
        </div>` : `
        <div class="theme-custom-row"><button type="button" class="btn sm" data-theme-edit>${mode === 'custom' ? 'Edit colours' : 'Make a custom theme'}</button></div>`}
      </div>`;
  };
  const save = async (body) => {
    try {
      const r = await api('/api/campaign/look', { method: 'PUT', body });
      if (camp()) camp().look = r.look;
      editing = false;
      work = null;
      applyBackground(campaignStyle(camp()));
      restore();
      paint();
    } catch (e) { toast(e.message, 'error'); }
  };
  box.onclick = (e) => {
    if (e.target.closest('[data-theme-mode="auto"]')) { editing = false; return save({ mode: 'auto' }); }
    const p = e.target.closest('[data-theme-preset]');
    if (p) {
      editing = false;
      const preset = THEME_PRESETS.find((x) => x.key === p.dataset.themePreset);
      return save({ mode: 'preset', preset: preset.key, theme: completeTheme(preset.make()) });
    }
    if (e.target.closest('[data-theme-edit]')) { resetWork(); editing = true; preview(); return paint(); }
    if (e.target.closest('[data-theme-cancel]')) { editing = false; work = null; restore(); return paint(); }
    if (e.target.closest('[data-theme-use]')) return save({ mode: 'custom', preset: from, colors, theme: work });
    return undefined;
  };
  box.onchange = (e) => {
    if (!e.target.matches('[data-theme-from]')) return;
    from = e.target.value;
    colors = {};
    work = startFrom(from);
    preview();
    paint();
  };
  box.oninput = (e) => {
    const part = e.target.dataset?.themePart;
    if (!part) return;
    colors[part] = e.target.value;
    work = retint(work, part, e.target.value);
    preview();
    const sw = $('.theme-custom-head .theme-sw', box);
    if (sw) sw.outerHTML = swatch(work);
  };
  panelsOf(box.closest('.tab-pane') || box).onCampaignLook = () => { if (!editing) { work = null; paint(); } };
  paint();
}

// ---- Fonts (DM): one for titles, one for headings and buttons, one for text; or the DM's own files.
function setupFontPicker(box) {
  const camp = () => state.session?.campaign || null;
  const now = () => ({ ...Object.fromEntries(FONT_PARTS.map((p) => [p.key, p.usual])), own: [], ...(camp()?.fonts || {}) });
  const save = async (fonts) => {
    try {
      const r = await api('/api/campaign/fonts', { method: 'PUT', body: fonts });
      if (camp()) camp().fonts = r.fonts;
      applyFonts(r.fonts);
    } catch (e) { toast(e.message, 'error'); }
    paint();
  };
  const paint = () => {
    const f = now();
    const groups = [...new Set(FONTS.map((x) => x.group))].map((g) => [g, FONTS.filter((x) => x.group === g)]);
    if (f.own.length) groups.push(['Added by you', f.own.map((o) => ({ key: o.id, name: o.name }))]);
    box.innerHTML = `
      ${FONT_PARTS.map((p) => `<label class="font-part"><span>${esc(p.name)}</span>
        <select class="input" data-font-part="${p.key}">${groups.map(([g, list]) => `<optgroup label="${esc(g)}">${list.map((x) => `<option value="${x.key}" ${f[p.key] === x.key ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</optgroup>`).join('')}</select>
        <span class="font-sample" style="font-family:${esc(fontCss(f[p.key], f))}">${esc(p.sample)}</span></label>`).join('')}
      ${f.own.length ? `<ul class="font-own">${f.own.map((o) => `<li><span style="font-family:${esc(fontCss(o.id, f))}">${esc(o.name)}</span><button type="button" class="icon-btn sm ghost" data-font-drop="${o.id}" title="Remove ${esc(o.name)}" aria-label="Remove ${esc(o.name)}">${icon('trash')}</button></li>`).join('')}</ul>` : ''}
      <div class="font-row">
        <button type="button" class="btn sm" data-font-add>${icon('plus')} Add a font file</button>
        ${FONT_PARTS.some((p) => f[p.key] !== p.usual) ? `<button type="button" class="btn sm ghost" data-font-reset>${icon('undo')} Original fonts</button>` : ''}
        <input type="file" class="hidden" accept="${FONT_ACCEPT}" data-font-file />
      </div>
      <p class="cb-note">For everyone in this campaign. Add only fonts whose licence lets you share them.</p>`;
  };
  box.onchange = async (e) => {
    const part = e.target.dataset.fontPart;
    if (part) return save({ ...now(), [part]: e.target.value });
    const file = e.target.matches('[data-font-file]') && e.target.files[0];
    if (!file) return undefined;
    try {
      const font = await uploadFont(file);
      const f = now();
      return save({ ...f, own: [...f.own, font] });
    } catch (err) { toast(err.message, 'error'); e.target.value = ''; }
    return undefined;
  };
  box.onclick = (e) => {
    if (e.target.closest('[data-font-add]')) return $('[data-font-file]', box).click();
    if (e.target.closest('[data-font-reset]')) return save({ own: now().own });
    const drop = e.target.closest('[data-font-drop]');
    if (drop) { const f = now(); return save({ ...f, own: f.own.filter((o) => o.id !== drop.dataset.fontDrop) }); }
    return undefined;
  };
  panelsOf(box.closest('.tab-pane') || box).onCampaignFonts = paint;
  paint();
}

// ---- Deleting a campaign (DM): type its name, choose what happens to its characters ----
async function deleteCampaignDialog() {
  const camp = state.session.campaign;
  let others = [];
  try { others = (await api('/api/campaigns')).campaigns.filter((c) => c.id !== camp.id); } catch { /* none */ }
  const m = openModal(`
    <h2>${icon('trash')} Delete Campaign</h2>
    <p>This deletes <b>${esc(camp.name)}</b> for everyone at the table: its lore, NPCs, sessions, prep notes, encounters, everyone's notes, its roll history and battle board, and its compendium notes and monster token styles. Anyone in it now is sent back to choosing a campaign. Saved battles are kept. <b>It cannot be undone</b>, but a backup copy of everything is saved in the table's <code>data/backups</code> folder first.</p>
    <label class="field"><span>Its characters</span>
      <select class="input" data-del-chars>
        <option value="">Delete them too</option>
        ${others.map((c) => `<option value="${c.id}">Move them to ${esc(c.name)}</option>`).join('')}
      </select></label>
    <label class="field"><span>Type the campaign's name to confirm</span>
      <input class="input" data-del-name autocomplete="off" placeholder="${esc(camp.name)}" /></label>
    <div class="error-text" data-del-err></div>
    <div class="footer"><button class="btn ghost" data-close>Cancel</button>
      <button class="btn danger" data-del-go disabled>${icon('trash')} Delete campaign</button></div>`);
  const name = $('[data-del-name]', m.el);
  const go = $('[data-del-go]', m.el);
  const matches = () => name.value.trim().toLowerCase() === camp.name.trim().toLowerCase();
  name.addEventListener('input', () => { go.disabled = !matches(); });
  name.focus();
  go.onclick = async () => {
    if (!matches()) return;
    go.disabled = true;
    try {
      const r = await api(`/api/campaigns/${camp.id}`, { method: 'DELETE', body: { name: name.value, moveTo: $('[data-del-chars]', m.el).value } });
      m.close();
      toast(`${camp.name} was deleted. Backup saved as ${r.backup}${r.characters ? `; ${r.characters} character${r.characters === 1 ? '' : 's'} ${r.moved ? 'moved' : 'deleted'}` : ''}.`);
      // The server already ended this session and closed the connection; back to the campaigns.
    } catch (e) {
      $('[data-del-err]', m.el).textContent = e.message;
      go.disabled = false;
    }
  };
}

// ---- Campaign (DM) ----

async function renderCampaignTab(body) {
  body.innerHTML = `${panelHead('Campaign', 'map')}
    <div class="panel-scroll">
      <div class="detail">
        <h2 class="title">${esc(state.session.campaign.name)}</h2>
        <div class="divider-line"></div>
      </div>
      <div class="section-kind">Tabletop image or video</div>
      <div class="bg-setting">
        <div class="bg-preview" data-bg-preview></div>
        <div class="bg-actions">
          <button class="btn sm" data-bg-change>${icon('image')} Change tabletop image or video</button>
          <button class="btn sm" data-bg-remove>${icon('refresh')} Remove tabletop image or video</button>
          <p class="bg-note" data-bg-note></p>
        </div>
        <input type="file" accept="image/*,video/mp4,video/webm" class="hidden" data-bg-file />
      </div>
      <div class="section-kind" style="margin-top:2rem">Colour theme</div>
      <div class="theme-pick" data-theme-pick></div>
      <div class="section-kind" style="margin-top:2rem">Fonts</div>
      <div class="font-pick" data-font-pick></div>
      <div class="section-kind" style="margin-top:2rem">Import from another campaign</div>
      <label class="field"><span>Source campaign</span><select class="input" data-src></select></label>
      <div data-import-list></div>
      <div class="section-kind" style="margin-top:2rem">New campaign</div>
      <div style="display:flex;gap:.5rem">
        <input class="input" data-new-name placeholder="Campaign name" maxlength="80" />
        <button class="btn primary" data-new>${icon('plus')} Create</button>
      </div>
      <p style="color:var(--faint);font-size:.9rem">Creates the campaign; switch to it from the campaign screen.</p>
      <div class="section-kind danger-kind" style="margin-top:2.4rem">Delete this campaign</div>
      <p class="cb-note">Removes the campaign for everyone: its lore, NPCs, sessions, prep, encounters, notes, roll history and battle board. A backup copy is saved first.</p>
      <button class="btn danger sm" data-del-campaign>${icon('trash')} Delete campaign…</button>
    </div>`;
  setupBackgroundSetting(body);
  setupThemePicker($('[data-theme-pick]', body));
  setupFontPicker($('[data-font-pick]', body));
  $('[data-del-campaign]', body).onclick = () => deleteCampaignDialog();
  const KIND_LABEL = { session: 'Session Notes', lore: 'Lore', npc: 'NPCs', prep: 'Prep Notes', encounter: 'Encounters', note: 'My Notes' };
  let campaigns = [];
  try { campaigns = (await api('/api/campaigns')).campaigns.filter((c) => c.id !== state.session.campaign.id); } catch { /* ignore */ }
  const src = $('[data-src]', body);
  src.innerHTML = campaigns.length
    ? `<option value="">Choose…</option>${campaigns.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}`
    : '<option value="">No other campaigns</option>';
  const list = $('[data-import-list]', body);
  src.onchange = async () => {
    if (!src.value) { list.innerHTML = ''; return; }
    list.innerHTML = '<div class="spinner"></div>';
    let entries = [];
    try { entries = (await api(`/api/import/${src.value}`)).entries; } catch (e) { list.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
    if (!entries.length) { list.innerHTML = '<div class="empty">That campaign has nothing to import.</div>'; return; }
    const groups = Object.keys(KIND_LABEL).filter((k) => entries.some((e) => e.kind === k));
    list.innerHTML = `${groups.map((k) => `
      <div style="margin:.6rem 0 .3rem;display:flex;align-items:center;gap:.6rem">
        <label class="check"><input type="checkbox" data-group="${k}" /> <b style="font-family:var(--font-head);color:var(--gold);font-size:.85rem;letter-spacing:.1em;text-transform:uppercase">${KIND_LABEL[k]}</b></label>
      </div>
      ${entries.filter((e) => e.kind === k).map((e) => `<label class="check" style="display:flex;margin:.15rem 0 .15rem 1.6rem"><input type="checkbox" data-eid="${e.id}" data-kind="${k}" /> ${esc(e.title)}</label>`).join('')}`).join('')}
      <div style="margin-top:1rem"><button class="btn primary" data-do-import>${icon('import')} Import selected</button></div>`;
    $$('[data-group]', list).forEach((g) => g.onchange = () => {
      $$(`[data-kind="${g.dataset.group}"]`, list).forEach((c) => { c.checked = g.checked; });
    });
    $('[data-do-import]', list).onclick = async () => {
      const entryIds = $$('[data-eid]', list).filter((c) => c.checked).map((c) => c.dataset.eid);
      if (!entryIds.length) return toast('Select something to import.', 'error');
      try {
        const { imported } = await api('/api/import', { method: 'POST', body: { sourceCampaignId: src.value, entryIds } });
        toast(`Imported ${imported} ${imported === 1 ? 'entry' : 'entries'}.`);
        $$('input[type=checkbox]', list).forEach((c) => { c.checked = false; });
      } catch (e) { toast(e.message, 'error'); }
    };
  };
  $('[data-new]', body).onclick = async () => {
    const name = $('[data-new-name]', body).value.trim();
    if (!name) return;
    try {
      await api('/api/campaigns', { method: 'POST', body: { name } });
      toast(`Campaign "${name}" created.`);
      renderCampaignTab(body);
    } catch (e) { toast(e.message, 'error'); }
  };
}

// ---------------------------------------------------------------------------
// Panels: collapsible on desktop, slide-over drawers on phones
// ---------------------------------------------------------------------------

const mobileQuery = window.matchMedia('(max-width: 900px)');

function applyPanelState() {
  const table = $('#table');
  if (mobileQuery.matches) {
    table.classList.add('hist-collapsed', 'side-collapsed');
  } else {
    table.classList.toggle('hist-collapsed', store.get('histCollapsed', false));
    table.classList.toggle('side-collapsed', store.get('sideCollapsed', false));
  }
  $('#scrim').classList.remove('on');
  paintLeft();
}

function togglePanel(which, forceOpen = false) {
  const table = $('#table');
  const cls = which === 'hist' ? 'hist-collapsed' : 'side-collapsed';
  const open = forceOpen || table.classList.contains(cls);
  if (mobileQuery.matches && open) {
    // Only one drawer at a time on a phone.
    table.classList.add('hist-collapsed', 'side-collapsed');
  }
  table.classList.toggle(cls, !open);
  if (mobileQuery.matches) {
    $('#scrim').classList.toggle('on', !table.classList.contains('hist-collapsed') || !table.classList.contains('side-collapsed'));
  } else {
    store.set(which === 'hist' ? 'histCollapsed' : 'sideCollapsed', !open);
  }
  $('#sideToggle').title = table.classList.contains('side-collapsed') ? 'Open panel' : 'Collapse panel';
  paintLeft();
  setTimeout(() => state.board?.resize(), 320);
}

// The left panel: chat or roll history.
function toggleLeft(view) {
  const open = !$('#table').classList.contains('hist-collapsed');
  const same = store.get('leftView', 'rolls') === view;
  store.set('leftView', view);
  if (!open || same) togglePanel('hist'); else paintLeft();
  if (view === 'chat' && !mobileQuery.matches && !$('#table').classList.contains('hist-collapsed')) state.chat.show(true, true);
}

// From a notification: the chat, with the box ready to type in (on a phone the keyboard waits for a tap).
function openChat() {
  store.set('leftView', 'chat');
  if ($('#table').classList.contains('hist-collapsed')) togglePanel('hist', true); else paintLeft();
  state.chat.show(true, !mobileQuery.matches);
}

function paintLeft() {
  const view = store.get('leftView', 'rolls') === 'chat' ? 'chat' : 'rolls';
  const open = !$('#table').classList.contains('hist-collapsed');
  $('#history').dataset.view = view;
  $('#leftTitle').textContent = view === 'chat' ? 'Chat' : 'Rolls';
  for (const [id, of, name] of [['#chatToggle', 'chat', 'chat'], ['#historyToggle', 'rolls', 'roll history']]) {
    const on = open && view === of;
    $(id).classList.toggle('on', on);
    $(id).setAttribute('aria-pressed', on);
    $(id).title = on ? `Collapse ${name}` : `${name[0].toUpperCase()}${name.slice(1)}`;
  }
  state.chat?.show(open && view === 'chat');
}

// On a phone, a roll made from a drawer (a character sheet, the compendium, lore, NPCs...) closes the
// drawer first and rolls once it has slid away, so the dice can be seen. Elsewhere it rolls at once.
const DRAWER_SLIDE_MS = 300; // .history / .sidebar transition on phones
const ROLL_AFTER_CLOSE_MS = DRAWER_SLIDE_MS + 150;
function rollFromMenu(expression, label = '') {
  const table = $('#table');
  const drawerOpen = mobileQuery.matches
    && (!table.classList.contains('side-collapsed') || !table.classList.contains('hist-collapsed'));
  if (!drawerOpen) return sendRoll(withAdvantage(expression), label);
  try {
    parseExpression(parseRollRequest(String(expression || '').trim()).expression); // a bad roll: say so, keep the drawer
  } catch (error) {
    toast(error.message, 'error');
    return false;
  }
  closeDrawers();
  const expr = withAdvantage(expression);
  setTimeout(() => sendRoll(expr, label), ROLL_AFTER_CLOSE_MS);
  return true;
}

function closeDrawers() {
  if (!mobileQuery.matches) return;
  $('#table').classList.add('hist-collapsed', 'side-collapsed');
  $('#scrim').classList.remove('on');
  paintLeft();
}

// ---------------------------------------------------------------------------
// Dice sound
// ---------------------------------------------------------------------------

const diceAudio = { last: 0 };
function playDiceSound(count) {
  if (!state.sound) return;
  const now = performance.now();
  if (now - diceAudio.last < 120) return;
  diceAudio.last = now;
  try {
    const a = new Audio('/assets/audio/dice-roll.wav');
    a.volume = Math.min(1, 0.55 + count * 0.05);
    a.play().catch(() => {});
  } catch { /* audio unavailable */ }
}

// ---------------------------------------------------------------------------
// Combat mode
// ---------------------------------------------------------------------------

// Pictures on the tabletop: everyone sees them, only the DM can touch them.
function setupTabletop() {
  state.tabletop ||= new Tabletop($('#props'), {
    send: wsSend,
    toast,
    pick: async (file) => {
      let pic = await cropImage(file, { openModal, confirm: 'Add image' });
      if (!pic) return null;
      if (pic.type !== 'image/gif') pic = await prepareBackground(pic, 2600, { keepAlpha: true }); // a scaled GIF would stop moving
      const { url } = await uploadImage(pic, 'element');
      const img = new Image();
      img.src = url;
      await img.decode();
      return { url, w: img.naturalWidth, h: img.naturalHeight };
    }
  });
  state.tabletop.start(isDM());
  state.tabletop.set(state.session.campaign.tabletop);
}

function setupBoard() {
  const layer = $('#combatLayer');
  $('#table').classList.remove('in-combat');
  $('#battleWait')?.classList.add('hidden');
  state.combat = null;
  paintInitToggle();
  if (state.board && state.board.dmBuilt === isDM()) {
    state.board.visible = false;
    state.board.state = null;
    state.board.closePop();
    layer.classList.add('hidden');
    layer.classList.remove('on', 'leaving');
    paintCombatButton();
    return;
  }
  layer.innerHTML = '';
  layer.classList.add('hidden');
  state.board = new CombatBoard(layer, {
    isDM,
    playerId: () => state.session?.player?.id,
    characterId: () => state.session?.characterId,
    soundOn: () => state.sound,
    send: wsSend,
    toast,
    sendRoll,
    api,
    upload: uploadImage,
    crop: (file, confirm) => cropImage(file, { openModal, confirm }),
    openTokenImages,
    openSheet: (id) => openWikiTarget('character', id),
    characters: async () => (await api('/api/characters?all=1')).characters,
    openCompendium,
    monsterLooks,
    confirm: (title, msg) => confirmModal(title, msg, { confirmText: 'Confirm', danger: true })
  });
  state.board.dmBuilt = isDM();
  state.combat = null;
  paintCombatButton();
}

// A video background: a still picture from it (for the colours and wherever the video cannot play),
// then the video itself, with the upload's progress shown in the note.
const VIDEO_MAX_MB = 95;
async function uploadVideoBackground(file, note) {
  if (!/^video\/(mp4|webm)$/.test(file.type)) throw new Error('Please choose an MP4 or WebM video.');
  if (file.size > VIDEO_MAX_MB * 1024 * 1024) throw new Error(`That video is too large (limit ${VIDEO_MAX_MB} MB). A shorter or smaller copy works.`);
  note.textContent = 'Reading the video…';
  const poster = await videoPoster(file);
  const still = await fetch('/api/upload?kind=background', { method: 'POST', headers: { 'Content-Type': poster.type }, body: poster })
    .then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Upload failed.'); return d; });
  const video = await uploadVideo(file, 'background', (pct) => { note.textContent = `Uploading the video… ${pct}%`; });
  note.textContent = 'Reading the colours…';
  const theme = await extractTheme(still.url);
  await api('/api/campaign/background', { method: 'PUT', body: { url: still.url, video: video.url, theme } });
}

// A video upload (tabletop background or battle map), reporting progress in whole percents.
function uploadVideo(file, kind, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/upload?kind=${kind}`);
    xhr.setRequestHeader('Content-Type', file.type);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(Math.floor((e.loaded / e.total) * 100)); };
    xhr.onload = () => {
      let d = {};
      try { d = JSON.parse(xhr.responseText); } catch { /* ignore */ }
      if (xhr.status >= 200 && xhr.status < 300 && d.url) resolve(d);
      else reject(new Error(d.error || (xhr.status === 413 ? `That file is too large (limit ${VIDEO_MAX_MB} MB).` : 'Upload failed.')));
    };
    xhr.onerror = () => reject(new Error('The upload was interrupted. Try again.'));
    xhr.send(file);
  });
}

// A video battle map from this device: a still picture from it (the board's shape; shown until the
// video can play), then the video. Resolves the map for the 'setMap' / 'start' messages.
async function uploadVideoMap(file, say) {
  if (!/^video\/(mp4|webm)$/.test(file.type)) throw new Error('Please choose an MP4 or WebM video.');
  if (file.size > VIDEO_MAX_MB * 1024 * 1024) throw new Error(`That video is too large (limit ${VIDEO_MAX_MB} MB). A shorter or smaller copy works.`);
  say('Reading the video…');
  const poster = await videoPoster(file, 4096);
  const size = await new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => { resolve({ w: img.naturalWidth, h: img.naturalHeight }); URL.revokeObjectURL(img.src); };
    img.onerror = () => reject(new Error('Could not take a picture from the video.'));
    img.src = URL.createObjectURL(poster);
  });
  say('Uploading the map…');
  const { url } = await uploadImage(poster, 'map');
  const { url: video } = await uploadVideo(file, 'map', (pct) => say(`Uploading the video… ${pct}%`));
  return { url, video, ...size };
}

async function uploadImage(file, kind, characterId = null) {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new Error('Please choose a PNG, JPEG, WebP or GIF image.');
  const res = await fetch(`/api/upload?kind=${kind}${characterId ? `&character=${characterId}` : ''}`, { method: 'POST', headers: { 'Content-Type': file.type }, body: file });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Upload failed.');
  return data;
}

function applyCombat(combat, animate) {
  const was = !!state.combat?.active && !state.combat?.waiting;
  state.combat = combat;
  const board = state.board;
  // Players wait on a holding screen until the DM admits them.
  const wait = !!(combat?.active && combat.waiting);
  showWaiting(wait);
  if (combat?.active && !wait) {
    board.setState(combat);
    if (!was) enterCombatView(animate);
  } else if (was) {
    exitCombatView();
  }
  paintCombatButton();
  paintInitToggle();
}

function showWaiting(on) {
  const el = $('#battleWait');
  if (!el) return;
  if (on) {
    el.classList.remove('hidden', 'leaving');
    void el.offsetWidth;
    el.classList.add('on');
  } else if (!el.classList.contains('hidden')) {
    el.classList.remove('on');
    el.classList.add('leaving');
    setTimeout(() => { el.classList.add('hidden'); el.classList.remove('leaving'); }, 700);
  }
}

function enterCombatView(animate) {
  const table = $('#table');
  table.classList.add('in-combat');
  state.dice?.fadeOutDice();
  $('#rollBanner').classList.add('hidden');
  state.board.show();
  if (!animate) state.board.root.classList.add('instant');
  setTimeout(() => state.board.root.classList.remove('instant'), 50);
}

function exitCombatView() {
  const bg = $('#stageBg');
  // Fade the board away while the backdrop eases back from a close zoom.
  bg.classList.add('returning');
  void bg.offsetWidth;
  bg.classList.add('settle');
  state.board.hide(() => {
    $('#table').classList.remove('in-combat');
    bg.classList.remove('returning', 'settle');
  });
}

function paintCombatButton() {
  const b = $('#combatBtn');
  if (!b) return;
  const active = !!state.combat?.active;
  b.innerHTML = active ? `${icon('door')}<span>Exit Combat</span>` : `${icon('swords')}<span>Combat</span>`;
  b.classList.toggle('danger', active);
  const a = $('#admitBtn');
  if (!a) return;
  a.classList.toggle('hidden', !(isDM() && active));
  const admitted = !!state.combat?.admitted;
  a.innerHTML = admitted ? `${icon('eyeOff')}<span>Close to Players</span>` : `${icon('door2')}<span>Admit Players</span>`;
  a.classList.toggle('gold', !admitted);
  a.title = admitted ? 'Send players back to the waiting screen' : 'Let players see the battle';
}

function paintInitToggle() {
  const b = $('#initToggle');
  const show = isDM() && !!state.combat?.active;
  b.classList.toggle('hidden', !show);
  const on = !!state.combat?.initiative?.collecting;
  b.classList.toggle('on', on);
  b.innerHTML = `${icon('hourglass')}<span>${on ? 'Stop Initiative' : 'Roll Initiative'}</span>`;
}

function startCombatDialog() {
  // The battle that was left with Exit Combat, if there is one.
  const last = state.combat?.board ? state.board?.state || state.combat : null;
  const things = last ? last.tokens.length + last.elements.length + last.strokes.length + (last.sight?.walls?.length || 0) : 0;
  const monsters = last ? last.tokens.filter((t) => t.kind === 'monster').length : 0;
  const m = openModal(`
    <h2>Combat Mode</h2>
    ${last ? `<button class="choice resume-choice" data-c="resume">${icon('swords')}<b>Resume Last Battle</b><small>${monsters} monster${monsters === 1 ? '' : 's'}, as you left it</small></button>` : ''}
    <p>Choose a battle map, or play on a grid or a blank whiteboard.</p>
    <div class="combat-choices">
      <button class="choice" data-c="map">${icon('image')}<b>Import Map</b><small>Image or video (MP4, WebM) from this device</small></button>
      <button class="choice" data-c="grid">${icon('grid')}<b>Skip Import</b><small>10 × 10 grid</small></button>
      <button class="choice" data-c="whiteboard">${icon('pencil')}<b>Whiteboard</b><small>Blank board to draw on</small></button>
      <button class="choice" data-c="saved">${icon('save')}<b>Load Saved</b><small>A battle you saved earlier</small></button>
    </div>
    <div class="saved-pick hidden" data-saved-pick></div>
    <div class="error-text" data-err></div>
    <input type="file" accept="image/*,video/mp4,video/webm" class="hidden" data-file />
    <div class="footer"><button class="btn ghost" data-close>Cancel</button></div>`);
  const mayReplace = async () => !things || confirmModal('Start a New Battle', 'This replaces the last battle. To keep it, choose Resume Last Battle and save it first.', { confirmText: 'Replace it', danger: true });
  const start = async (mode, map, ok = false) => {
    if (!ok && !await mayReplace()) return;
    wsSend({ type: 'combat', action: 'start', mode, map });
    m.close();
  };
  const fileInput = $('[data-file]', m.el);
  m.el.addEventListener('click', (e) => {
    const c = e.target.closest('[data-c]');
    if (!c) return;
    if (c.dataset.c === 'resume') { wsSend({ type: 'combat', action: 'start', resume: true }); return m.close(); }
    if (c.dataset.c === 'map') return fileInput.click();
    if (c.dataset.c === 'saved') return showSavedPicker();
    start(c.dataset.c);
  });
  const showSavedPicker = async () => {
    const box = $('[data-saved-pick]', m.el);
    box.classList.remove('hidden');
    box.innerHTML = '<div class="spinner"></div>';
    const boards = await new Promise((resolve) => {
      state.savedWaiter = resolve;
      state.ws?.send(JSON.stringify({ type: 'combat', action: 'listBoards' }));
      setTimeout(() => { if (state.savedWaiter === resolve) { state.savedWaiter = null; resolve([]); } }, 4000);
    });
    box.innerHTML = boards.length
      ? `<ul class="cb-saved-list">${boards.map((b) => `<li><div><b>${esc(b.name)}</b><small>${esc(b.campaign)}, ${b.monsters} monsters</small></div>
          <button class="btn sm" data-load="${b.id}">Start</button></li>`).join('')}</ul>`
      : '<p class="cb-note">Nothing saved yet. Save a battle from the board while in combat.</p>';
  };
  m.el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-load]');
    if (!b || !await mayReplace()) return;
    wsSend({ type: 'combat', action: 'start', savedId: b.dataset.load });
    m.close();
  });
  fileInput.addEventListener('change', async () => {
    let file = fileInput.files?.[0];
    if (!file) return;
    fileInput.value = '';
    if (!await mayReplace()) return;
    const err = $('[data-err]', m.el);
    err.textContent = '';
    try {
      if (!file.type.startsWith('video/')) file = await cropImage(file, { openModal, confirm: 'Use map' });
      if (!file) return;
      err.textContent = 'Uploading map…';
      if (file.type.startsWith('video/')) {
        // A looping video map; everyone sees its first frame until the video has loaded.
        return start('map', await uploadVideoMap(file, (t) => { err.textContent = t; }), true);
      }
      const size = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => { resolve({ w: img.naturalWidth, h: img.naturalHeight }); URL.revokeObjectURL(img.src); };
        img.onerror = () => reject(new Error('That file could not be read as an image.'));
        img.src = URL.createObjectURL(file);
      });
      const { url } = await uploadImage(file, 'map');
      start('map', { url, ...size }, true);
    } catch (e) {
      err.textContent = e.message;
    }
  });
}

async function endCombat() {
  if (!await confirmModal('Exit Combat', 'Leave combat mode for everyone? The board is kept: use the Combat button to resume it.', { confirmText: 'Exit Combat' })) return;
  wsSend({ type: 'combat', action: 'end' });
}

// ---------------------------------------------------------------------------
// Tabletop image (DM): the picture behind the table, and the colours taken from it
// ---------------------------------------------------------------------------

function setupBackgroundSetting(body) {
  const preview = $('[data-bg-preview]', body);
  const note = $('[data-bg-note]', body);
  const file = $('[data-bg-file]', body);
  const removeBtn = $('[data-bg-remove]', body);
  const paint = () => {
    const bg = state.session?.campaign?.background;
    preview.style.backgroundImage = bg?.url ? `url("${bg.url}")` : "url('/assets/clouds.webp')";
    removeBtn.disabled = !bg?.url;
    note.textContent = bg?.video ? 'Custom tabletop video, played silently on a loop; the colours follow it. MP4 or WebM, up to 95 MB.'
      : bg?.url ? 'Custom tabletop image; the colours follow it. A video (MP4 or WebM, up to 95 MB) works too.'
        : 'Default tabletop image and colours. Pick an image, or a video (MP4 or WebM, up to 95 MB).';
    preview.innerHTML = `${bg?.video ? `<span class="pill bg-video-pill">${icon('play')} Video</span>` : ''}${bg?.theme ? `<span class="bg-swatches">${['accent', 'violet', 'bg2', 'accentPale'].map((k) => `<i style="background:${bg.theme[k]}"></i>`).join('')}</span>` : ''}`;
  };
  paint();
  panelsOf(body).onCampaignStyle = paint;
  $('[data-bg-change]', body).onclick = () => file.click();
  file.onchange = async () => {
    let chosen = file.files?.[0];
    file.value = '';
    if (!chosen) return;
    if (!chosen.type.startsWith('video/')) {
      try { chosen = await cropImage(chosen, { openModal, confirm: 'Use picture' }); } catch (e) { toast(e.message, 'error'); return; }
      if (!chosen) return;
    }
    const btn = $('[data-bg-change]', body);
    btn.disabled = true;
    note.textContent = 'Uploading…';
    try {
      if (chosen.type.startsWith('video/')) {
        await uploadVideoBackground(chosen, note);
        toast('Tabletop video changed for everyone at the table. Each device shows it once it has downloaded.');
        return;
      }
      const prepared = await prepareBackground(chosen);
      const res = await fetch('/api/upload?kind=background', { method: 'POST', headers: { 'Content-Type': prepared.type }, body: prepared });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Upload failed.');
      note.textContent = 'Reading the colours…';
      const theme = await extractTheme(data.url);
      await api('/api/campaign/background', { method: 'PUT', body: { url: data.url, theme } });
      toast('Tabletop image changed for everyone at the table.');
    } catch (e) {
      toast(e.message, 'error');
      paint();
    } finally {
      btn.disabled = false;
    }
  };
  removeBtn.onclick = async () => {
    if (!await confirmModal('Remove Tabletop Image', 'Go back to the original tabletop image and colours for everyone?', { confirmText: 'Remove' })) return;
    try {
      await api('/api/campaign/background', { method: 'DELETE' });
      toast('Original tabletop image restored.');
    } catch (e) { toast(e.message, 'error'); }
  };
}

// ---------------------------------------------------------------------------
// A character's saved token pictures: the player's own, or (for the DM) `who`: { id, name }
// ---------------------------------------------------------------------------

async function openTokenImages(who = null) {
  const name = who?.name || state.session.characterName || '';
  const query = who ? `?character=${who.id}` : '';
  const m = openModal(`
    <h2>Token Picture</h2>
    <div class="tok-head">
      <div class="tok-preview" data-tok-preview></div>
      <div><b>${esc(name)}</b><p class="cb-note">Saved pictures stay with this character in every session. Pick one to use it on the battle board.</p></div>
    </div>
    <div class="tok-grid" data-tok-grid><div class="spinner"></div></div>
    <div class="error-text" data-tok-err></div>
    <div class="footer tok-footer">
      <button class="btn ghost" data-tok-plain>Use plain crest</button>
      <button class="btn primary" data-tok-upload>${icon('upload')} Add picture</button>
      <button class="btn" data-close>Done</button>
    </div>
    <input type="file" accept="image/*" class="hidden" data-tok-file />`);
  const grid = $('[data-tok-grid]', m.el);
  const err = $('[data-tok-err]', m.el);
  let data = { active: null, images: [] };
  const initials = (name || '?').split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const paint = () => {
    const pv = $('[data-tok-preview]', m.el);
    pv.style.backgroundImage = data.active ? `url("${data.active}")` : '';
    pv.textContent = data.active ? '' : initials;
    $('[data-tok-plain]', m.el).disabled = !data.active;
    grid.innerHTML = data.images.length ? data.images.map((img) => `
      <div class="tok-item ${img.url === data.active ? 'on' : ''}">
        <button class="tok-pick" data-use="${esc(img.url)}" style="background-image:url('${esc(img.url)}')" title="Use this picture"></button>
        <button class="tok-del" data-del="${esc(img.url)}" title="Delete this picture">${icon('close')}</button>
      </div>`).join('') : '<p class="cb-note">No saved pictures yet. Add one from your phone or computer.</p>';
  };
  const call = async (method, body) => {
    err.textContent = '';
    try {
      data = await api(`/api/token-images${query}`, { method, body });
      paint();
    } catch (e) { err.textContent = e.message; }
  };
  await call('GET');
  grid.addEventListener('click', async (e) => {
    const use = e.target.closest('[data-use]');
    if (use) return call('PUT', { url: use.dataset.use });
    const del = e.target.closest('[data-del]');
    if (del && await confirmModal('Delete Picture', 'Remove this picture from your saved token pictures?', { confirmText: 'Delete', danger: true })) {
      await call('DELETE', { url: del.dataset.del });
    }
    return undefined;
  });
  $('[data-tok-plain]', m.el).onclick = () => call('PUT', { url: null });
  const file = $('[data-tok-file]', m.el);
  $('[data-tok-upload]', m.el).onclick = () => file.click();
  file.onchange = async () => {
    const chosen = file.files?.[0];
    file.value = '';
    if (!chosen) return;
    err.textContent = 'Uploading…';
    try {
      const small = await prepareBackground(chosen, 768, { keepAlpha: true }); // small uploads; see-through parts stay see-through
      await uploadImage(small, 'token', who?.id);
      await call('GET');
      toast('Token picture saved.');
    } catch (e) { err.textContent = e.message; }
  };
}

boot();
