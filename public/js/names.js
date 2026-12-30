// The Names tab: people, creatures, places, groups and things, for anyone at the table.
// Everything is made here in the browser from the lists in names-people.js (made up for this app,
// and a public domain list) and names-words.js (written by hand).
import { BOOKS, CREATURES, PEOPLE } from './names-people.js';
import { COMPOUNDS, EXTRA_PEOPLE, KINDS, WORDS } from './names-words.js';

const split = (s) => (s ? s.split('|') : []);
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const chance = (p) => Math.random() < p;
const upper = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

const LISTS = ['f', 'm', 'n', 'last', 'nick', 'virtue'];
const people = new Map();
for (const p of PEOPLE) people.set(p.label, { ...p });
for (const [label, extra] of Object.entries(EXTRA_PEOPLE)) {
  const have = people.get(label) || { label };
  for (const [key, value] of Object.entries(extra)) have[key] = have[key] && LISTS.includes(key) ? `${have[key]}|${value}` : value;
  people.set(label, have);
}
for (const [label, names] of Object.entries(CREATURES)) {
  people.set(label, { label, group: / Giant$/.test(label) ? 'Giants' : 'Monsters', n: names });
}
for (const p of people.values()) for (const key of LISTS) if (p[key]) p[key] = [...new Set(split(p[key]))];
for (const key of Object.keys(WORDS)) WORDS[key] = split(WORDS[key]);

const PEOPLE_GROUPS = ['Common species', 'More species', 'By sound', 'Human cultures'];
const inGroup = (g) => [...people.values()].filter((p) => p.group === g && (p.f || p.m || p.n)).sort((a, b) => a.label.localeCompare(b.label));

// People who are more than a first and a family name.
const EXTRA_KINDS = [
  { cat: 'people', group: 'Titles and nicknames', id: 'titled', label: 'Noble with a title', templates: ['{title} {person}', '{title} {first} of {kind:kingdom}'], page: 'npc' },
  { cat: 'people', group: 'Titles and nicknames', id: 'hero', label: 'Hero or tyrant', templates: ['{first} {epithet}', '{person}, {epithet}'], page: 'npc' },
  { cat: 'people', group: 'Titles and nicknames', id: 'street', label: 'Street name', templates: ['{first} “{nickB}” {last}', '{nickA} {first}', '{nickA} {nickB}', '{first} {nickB}'], page: 'npc' },
  { cat: 'people', group: 'Titles and nicknames', id: 'sailor', label: 'Sailor', special: 'sailor', page: 'npc' },
  { cat: 'people', group: 'Titles and nicknames', id: 'syllables', label: 'Any fantasy name', special: 'syllables', page: 'npc' },
  { cat: 'creatures', group: 'Great and terrible', id: 'dragon', label: 'Dragon', special: 'dragon', page: 'npc' }
];
const kinds = new Map([...EXTRA_KINDS, ...KINDS].map((k) => [k.id, k]));

// ---------------------------------------------------------------------------
// Invented names: the letters follow each other the way they do in the chosen list
// ---------------------------------------------------------------------------

const chains = new Map();
function chainOf(list, order) {
  const key = `${order}|${list.length}|${list[0]}|${list[list.length - 1]}`;
  let c = chains.get(key);
  if (c) return c;
  c = new Map();
  for (const name of list) {
    const s = `${'^'.repeat(order)}${name.toLowerCase()}$`;
    for (let i = order; i < s.length; i++) {
      const at = s.slice(i - order, i);
      if (!c.has(at)) c.set(at, []);
      c.get(at).push(s[i]);
    }
  }
  chains.set(key, c);
  return c;
}

const hasVowel = (s) => /[aeiouyæøœ]/i.test(s.normalize('NFD'));
const RUDE = /nig+[ae]|fag|cunt|shit|fuck|coon|kike|spic\b|rape|rapi|slut|whore|nazi|hitler|penis|dick|cock|anus|tits|porn/i;

function invent(list) {
  const single = list.filter((n) => !/\s/.test(n));
  if (single.length < 6) return pick(list);
  const known = new Set(single.map((n) => n.toLowerCase()));
  const lengths = single.map((n) => n.length);
  const min = Math.min(3, Math.min(...lengths) + 1);
  const capitals = single.some((n) => /-\p{Lu}/u.test(n));
  const max = Math.max(...lengths) + 1;
  for (let tries = 0; tries < 60; tries++) {
    const order = tries < 30 && single.length >= 45 ? 3 : 2;
    const c = chainOf(single, order);
    let s = '^'.repeat(order);
    while (s.length < max + order + 1) {
      const ch = pick(c.get(s.slice(-order)));
      if (ch === '$') break;
      s += ch;
    }
    s = s.slice(order);
    if (s.length < min || s.length > max || known.has(s) || RUDE.test(s) || !hasVowel(s) || /(.)\1\1/.test(s) || /[-'’]$/.test(s)) continue;
    return s.replace(capitals ? /(^|-)(\p{L})/gu : /(^)(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).replace(/^(O['’])(\p{L})/u, (m, a, b) => a + b.toUpperCase());
  }
  // Very small lists: the front of one name and the end of another.
  for (let tries = 0; tries < 30; tries++) {
    const [a, b] = [pick(single), pick(single)];
    const s = a.slice(0, Math.ceil(a.length / 2)) + b.slice(Math.floor(b.length / 2)).toLowerCase();
    if (!known.has(s.toLowerCase()) && !RUDE.test(s)) return s;
  }
  return pick(single);
}

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

// opts: sex 'any' | 'f' | 'm', last (add the family name), invented
function personName(label, opts = {}) {
  const any = !people.has(label);
  const p = any ? pick([...inGroup('Common species'), ...inGroup('Common species'), ...inGroup('More species')]) : people.get(label);
  const sexes = opts.sex === 'f' || opts.sex === 'm' ? [opts.sex] : ['f', 'm'].filter((s) => p[s]);
  let pool = p[pick(sexes)];
  if (!pool || (opts.sex === 'any' && p.n && chance(.2))) pool = p.n || p.f || p.m;
  const make = (list) => (opts.invented ? invent(list) : pick(list));
  let first = p.virtue && !opts.invented && chance(.2) ? pick(p.virtue) : opts.invented && p.made ? fill(pick(p.made)) : make(pool);
  let last = '';
  if (opts.last) {
    if (p.last) last = opts.invented && p.compound ? pick(split(COMPOUNDS[p.compound][0])) + pick(split(COMPOUNDS[p.compound][1])) : p.made ? pick(p.last) : make(p.last);
    if (p.nick && (p.label === 'Goliath' || !p.last)) {
      const nick = pick(p.nick);
      first = p.label === 'Satyr' ? `${first} “${nick}”` : `${first} ${nick.replace(/^The /, 'the ')}`;
    }
  }
  const name = !last ? first : p.lastFirst ? `${last} ${first}` : p.label === 'Catfolk' ? `${first} of the ${last} clan` : `${first} ${last}`;
  return { name, note: any ? p.label : '', style: p.label };
}

const hasLast = (label) => { const p = people.get(label); return !p || Boolean(p.last || p.nick); };
const hasSexes = (label) => { const p = people.get(label); return !p || Boolean(p.f && p.m); };
const lastWord = (label) => {
  const p = people.get(label);
  const w = p?.lastLabel || (p?.nick && !p.last ? 'Nickname' : 'Family name');
  return /name$|^Epithet$/.test(w) ? w : `${w} name`;
};

// ---------------------------------------------------------------------------
// Everything else: filling in templates
// ---------------------------------------------------------------------------

// A name without its leading "The", and without what follows a comma, to sit inside another name.
const bare = (s) => s.replace(/^The /, '').replace(/,.*$/, '');
const EVERYDAY = ['English', 'Everyday', 'Halfling', 'Dwarf', 'Elf', 'Lyrical', 'Norse and Nordic'];
const FAMILIES = ['English', 'English', 'Everyday', 'Halfling', 'Dwarf', 'Guttural', 'Lyrical'];

function fill(template, depth = 0) {
  if (depth > 8) return '';
  return template.replace(/\{([\w:]+)\}/g, (_, key, at) => {
    if (key === 'person') return personName(pick(EVERYDAY), { sex: 'any', last: true }).name;
    if (key === 'first') return personName(pick(EVERYDAY), { sex: 'any' }).name;
    if (key === 'last') return pick(people.get(pick(FAMILIES)).last);
    if (key.startsWith('kind:')) {
      const name = makeKind(key.slice(5), depth + 1).name;
      return /^The /.test(name) && !/The $/.test(template.slice(0, at)) ? `the ${bare(name)}` : bare(name);
    }
    const words = WORDS[key];
    if (!words) throw new Error(`No words for {${key}}`);
    return fill(pick(words), depth + 1);
  });
}

const tidy = (s) => upper(s
  .replace(/(\p{Ll})\1\1/gu, '$1$1') // Mill + lake
  .replace(/s’s(?= |$)/g, 's’')
  .replace(/\bA (?=[AEIOU]\p{Ll})/gu, 'An ')
  .replace(/^(The )?(\p{Lu}\p{L}+) \2\b/u, '$1$2')
  .replace(/(\p{Ll}) (Bane of Giants|Breaker of Chains|Keeper of Secrets|Slayer of Wyrms|Who Walked Away)$/u, '$1, $2')
  .replace(/\s+/g, ' ').trim());

const IRREGULAR = { Wolf: 'Wolves', Fox: 'Foxes', Finch: 'Finches', Goose: 'Geese', Ox: 'Oxen', Lynx: 'Lynxes', Phoenix: 'Phoenixes', Ash: 'Ashes', Birch: 'Birches', Beech: 'Beeches', Larch: 'Larches', Holly: 'Hollies', Cypress: 'Cypresses' };
const plural = (s) => s.replace(/\b(\p{Lu}\p{Ll}+)s\b/gu, (m, w) => IRREGULAR[w] || m);

const SHOPS = ['apothecary', 'bakery', 'bookshop', 'curio', 'general', 'jeweller', 'magic', 'smith', 'stable', 'tailor'];
const HAG = [
  ['Auntie', 'Cousin', 'Crooked', 'Dame', 'Grandmother', 'Mama', 'Mother', 'Nanny', 'Sister', 'Sweet', ...BOOKS.hag[0]],
  ['Bess', 'Dorcas', 'Edda', 'Gerta', 'Hester', 'Ingrith', 'Marl', 'Nettie', 'Orla', 'Prudence', 'Rosalind', 'Tabitha', 'Winifred', ...BOOKS.hag[1]],
  ['Ashpot', 'Batgut', 'Candlefat', 'Dampstitch', 'Eelbroth', 'Fingerbone', 'Leechkiss', 'Marrowsuck', 'Moldbread', 'Nettlerash', 'Ratstew', 'Spiderlace', 'Thornhug', ...BOOKS.hag[2]]
];
const SPECIAL = {
  tavern() {
    const n = Math.random();
    if (n < .2) return `${pick(BOOKS.tavern[0])} ${pick(BOOKS.tavern[1])}`;
    if (n < .44) return fill('The {adj} {beast}');
    if (n < .58) return fill('The {adj} {folk}');
    if (n < .68) return fill('The {beast} and {thing}');
    if (n < .8) return `The ${pick(WORDS.tavernPair)}`;
    if (n < .86) return pick(WORDS.tavernFunny);
    return fill(pick(['The {folk}’s {thing}', '{last}’s {innWord}', 'The {thing} {innWord}', 'The {adj} {thing}']));
  },
  ship: () => (chance(.2) ? `The ${pick(BOOKS.ship[0])} ${pick(BOOKS.ship[1])}`
    : fill(pick(['The {adj} {shipNoun}', 'The {adj} {shipNoun}', 'The {shipNoun}', '{first}’s {shipNoun}', 'The {beast} of {kind:sea}', 'The {shipNoun} of {cityA}{cityB}']))),
  sailor: () => (chance(.5) ? `${pick(BOOKS.crew[0])} ${pick(BOOKS.crew[1])}`
    : fill(pick(['{nickA} {first}', '“{nickB}” {last}', 'Captain {person}', 'Captain {nickA} {last}', '{first} {nickB}']))),
  hag: () => HAG.map(pick).join(' '),
  dragon() {
    let s = pick(BOOKS.dragon);
    for (let i = chance(.4) ? 2 : 1; i; i--) s += pick(BOOKS.dragon).toLowerCase();
    s = s.replace(/([aeiou])\1+/g, '$1');
    return chance(.5) ? s : `${s}, ${fill(pick(['the {adj}', 'the {colour} Death', 'Bane of {cityA}{cityB}', 'Terror of {kind:mountain}', 'Keeper of the {adj} Hoard', 'the {colour} Wyrm', 'Mother of {element}', 'Last of the {colour} Brood']))}`;
  },
  warband: () => fill(pick([`The ${pick(BOOKS.warband[0])} ${pick(BOOKS.warband[1])}`, 'The {adj} {tribeWord}', 'The {tribeA}{tribeB}s', 'The {beast} Eaters', 'The {grim} Bringers', 'Children of {demonA}{demonB}'])),
  syllables() {
    const [a, b, c] = BOOKS.syllables;
    return upper(`${pick(a)}${pick(b)}${chance(.2) ? pick(b) : ''}${pick(c)}`);
  }
};

function makeKind(id, depth = 0) {
  const k = kinds.get(id);
  if (id === 'shop') { const at = pick(SHOPS); return { ...makeKind(at, depth), note: kinds.get(at).label }; }
  let name;
  for (let tries = 0; tries < 8; tries++) {
    name = plural(tidy(k.special ? SPECIAL[k.special]() : fill(pick(k.templates), depth)));
    if (!/(\p{L}{3,}) ?\1/iu.test(name)) break; // Bridgebridge
  }
  return { name, note: k.note && !depth ? tidy(fill(k.note, 1)) : '' };
}

// ---------------------------------------------------------------------------
// Ready-made: a few linked things at once, each of which can be rolled again
// ---------------------------------------------------------------------------

const word = (key) => () => fill(`{${key}}`);
const some = (...ids) => () => makeKind(pick(ids)).name;
const READY = [
  {
    id: 'npc', label: 'A person', page: 'npc', person: true,
    parts: [['Job', word('job')], ['Looks', word('look')], ['Habit', word('quirk')], ['Wants', word('want')], ['Secret', word('secretOf')]]
  },
  {
    id: 'tavern', label: 'A tavern', page: 'lore', category: 'Place', name: some('tavern'),
    parts: [['Feel', word('tavernNote')], ['Owner', word('person')], ['Drink', () => { const d = makeKind('drink'); return `${d.name}. ${d.note}`; }], ['Dish', some('dish')], ['Rumour', word('rumour')]]
  },
  {
    id: 'shop', label: 'A shop', page: 'lore', category: 'Place', name: () => { const s = makeKind('shop'); return `${s.name} (${s.note.toLowerCase()})`; },
    parts: [['Owner', word('person')], ['Oddity', word('shopQuirk')], ['On the shelf', word('wares')], ['Rumour', word('rumour')]]
  },
  {
    id: 'town', label: 'A town', page: 'lore', category: 'Place', name: some('town'),
    parts: [['Size', word('size')], ['Known for', word('famous')], ['Ruled by', word('ruler')], ['Trouble', word('trouble')], ['Tavern', some('tavern')], ['Temple', some('temple')]]
  },
  {
    id: 'faction', label: 'A group', page: 'lore', category: 'Faction', name: some('thieves', 'trade', 'merchant', 'order', 'cult', 'mages', 'secret', 'mercs'),
    parts: [['Leader', some('hero', 'titled')], ['State', word('groupAim')], ['Meets at', some('tavern', 'temple', 'castle', 'ruins', 'street')], ['Rival', some('thieves', 'cult', 'order', 'house')]]
  },
  {
    id: 'treasure', label: 'A magic item', page: 'lore', category: 'Artifact', name: some('weapon', 'weapon', 'armour', 'jewel'),
    parts: [['Oddity', word('weaponNote')], ['Made by', word('person')], ['Lost at', some('dungeon', 'ruins', 'tomb', 'battlefield')], ['Wanted by', some('cult', 'order', 'thieves', 'mages')]]
  }
];

// ---------------------------------------------------------------------------
// The tab
// ---------------------------------------------------------------------------

const CATS = [
  { id: 'people', label: 'People', icon: 'user', first: 'any' },
  { id: 'creatures', label: 'Creatures', icon: 'skull', first: 'dragon' },
  { id: 'places', label: 'Places', icon: 'tower', first: 'tavern' },
  { id: 'groups', label: 'Groups', icon: 'party', first: 'party' },
  { id: 'things', label: 'Things', icon: 'gem', first: 'weapon' },
  { id: 'ready', label: 'Ready-made', icon: 'scroll', first: 'npc' }
];
const HOW_MANY = 10;

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* not allowed outside https */ }
  const box = document.createElement('textarea');
  box.value = text;
  box.setAttribute('readonly', '');
  box.style.cssText = 'position:fixed;top:0;opacity:0';
  document.body.appendChild(box);
  box.select();
  box.setSelectionRange(0, text.length);
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { /* blocked */ }
  box.remove();
  return ok;
}

// ctx: { icon, esc, toast, store, panelHead, startEntry(kind, payload), isDM, savedKey }
export function renderNamesTab(body, ctx) {
  const { icon, esc } = ctx;
  const old = ctx.store.get('names', null) || {};
  const st = { cat: 'people', sex: 'any', last: true, invented: false, readyStyle: 'any', ...old, kind: { ...(old.kind || {}) } };
  if (!CATS.some((c) => c.id === st.cat)) st.cat = 'people';
  for (const c of CATS) {
    const v = st.kind[c.id];
    const real = c.id === 'ready' ? READY.some((r) => r.id === v) : people.has(v) || kinds.has(v);
    if (!real) st.kind[c.id] = c.first;
  }
  let shown = []; // what is on screen: [{ name, note, kind }]
  let before = []; // earlier lists, newest last
  let card = null; // the ready-made one
  let saved = ctx.store.get(ctx.savedKey, null) || [];
  let view = 'make';
  const keep = () => ctx.store.set('names', st);

  const option = (v, label, chosen) => `<option value="${esc(v)}"${v === chosen ? ' selected' : ''}>${esc(label)}</option>`;
  const group = ([label, list], chosen) => (list.length ? `<optgroup label="${esc(label)}">${list.map(([v, l]) => option(v, l, chosen)).join('')}</optgroup>` : '');
  const kindsOf = (cat) => {
    const groups = new Map();
    for (const k of kinds.values()) if (k.cat === cat) groups.set(k.group, [...(groups.get(k.group) || []), [k.id, k.label]]);
    return [...groups].map(([g, list]) => [g, list.sort((a, b) => a[1].localeCompare(b[1]))]);
  };
  const listsOf = (groups) => groups.map((g) => [g, inGroup(g).map((p) => [p.label, p.label])]);
  const styles = (chosen) => option('any', 'Any species', chosen) + listsOf(PEOPLE_GROUPS).map((g) => group(g, chosen)).join('');
  const options = () => {
    const now = kind();
    if (st.cat === 'ready') return READY.map((r) => option(r.id, r.label, now)).join('');
    if (st.cat === 'people') return styles(now) + kindsOf('people').map((g) => group(g, now)).join('');
    return [...kindsOf(st.cat), ...(st.cat === 'creatures' ? listsOf(['Monsters', 'Giants']) : [])].map((g) => group(g, now)).join('');
  };

  const kind = () => st.kind[st.cat];
  const ready = () => (st.cat === 'ready' ? READY.find((r) => r.id === kind()) : null);
  // These names come from lists of names (so they can be invented), not from templates.
  const fromLists = () => (st.cat === 'people' && kind() === 'any') || people.has(kind());
  const personal = () => (st.cat === 'people' && fromLists()) || Boolean(ready()?.person);
  const style = () => (st.cat === 'people' ? kind() : st.readyStyle);
  const person = (label) => personName(label, { sex: st.sex, last: st.last && personal(), invented: st.invented });

  const generate = () => {
    const r = ready();
    if (r) {
      const p = r.person ? person(style()) : { name: r.name() };
      card = { name: p.name, style: p.style || '', v: Object.fromEntries(r.parts.map(([label, make]) => [label, make()])) };
      return;
    }
    if (shown.length) before = [...before.slice(-19), shown];
    const list = [];
    for (let tries = 0; list.length < HOW_MANY && tries < 80; tries++) {
      const n = { ...(fromLists() ? person(kind()) : makeKind(kind())), kind: kind() };
      if (list.some((x) => x.name === n.name)) continue;
      if (tries < 50 && shown.some((x) => x.name === n.name)) continue; // not the same again, unless the list is short
      list.push(n);
    }
    shown = list;
  };

  const pageOf = (id) => {
    const k = kinds.get(id);
    return k?.page === 'lore' ? { kind: 'lore', fields: { category: k.category } } : { kind: 'npc', fields: {} };
  };
  const isSaved = (name) => saved.some((s) => s.name === name);
  const row = (n, i) => `
    <li class="name-row" data-i="${i}">
      <button type="button" class="name-copy" data-copy title="Copy"><b>${esc(n.name)}</b>${n.note ? `<small>${esc(n.note)}</small>` : ''}</button>
      <button type="button" class="icon-btn sm ghost name-star ${isSaved(n.name) ? 'on' : ''}" data-star aria-pressed="${isSaved(n.name)}" aria-label="Keep ${esc(n.name)}" title="Keep for later">${icon('bookmark')}</button>
      <button type="button" class="icon-btn sm ghost" data-page aria-label="Start a page for ${esc(n.name)}" title="Start ${pageOf(n.kind).kind === 'npc' ? 'an NPC' : 'a lore'} page">${icon('quill')}</button>
    </li>`;

  const seg = (name, label, value, list) => `<div class="name-seg" role="group" aria-label="${label}">${list.map(([v, l]) => `<button type="button" data-set="${name}" data-v="${v}" aria-pressed="${v === value}" class="${v === value ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  const controls = () => {
    const bits = [];
    if (ready()?.person) bits.push(`<label class="field name-field"><span>Species or culture</span><select class="input" data-ready-style>${styles(style())}</select></label>`);
    if (personal() && hasSexes(style())) bits.push(seg('sex', 'First names', st.sex, [['any', 'Any'], ['f', 'Female'], ['m', 'Male']]));
    if (fromLists() || personal()) bits.push(seg('source', 'Where names come from', st.invented ? 'invented' : 'lists', [['lists', 'Known names'], ['invented', 'Invented']]));
    if (personal() && hasLast(style())) bits.push(`<label class="check name-last"><input type="checkbox" data-last ${st.last ? 'checked' : ''}> ${lastWord(style())}</label>`);
    return bits.length ? `<div class="name-options">${bits.join('')}</div>` : '';
  };

  const savedLabel = () => `${icon('bookmark')} Kept${saved.length ? ` (${saved.length})` : ''}`;
  const again = (what, label) => `<button type="button" class="icon-btn sm ghost" data-again="${what}" aria-label="${label}" title="${label}">${icon('refresh')}</button>`;

  const drawResults = () => {
    const r = ready();
    body.querySelector('[data-out]').innerHTML = r ? `
      <article class="name-card">
        <header><h3>${esc(card.name)}</h3>${again('name', 'Another name')}</header>
        ${card.style ? `<p class="name-style">${esc(card.style)}</p>` : ''}
        <dl>${r.parts.map(([label]) => `<div><dt>${label}</dt><dd>${esc(upper(card.v[label]))}</dd>${again(label, `Another ${label.toLowerCase()}`)}</div>`).join('')}</dl>
        <footer><button type="button" class="btn sm" data-card-copy>${icon('copy')} Copy</button>
          <button type="button" class="btn sm" data-card-page>${icon('quill')} ${r.page === 'npc' ? 'Start an NPC page' : 'Start a lore page'}</button></footer>
      </article>` : `<ul class="name-list">${shown.map(row).join('')}</ul>`;
    body.querySelector('[data-back]').hidden = Boolean(r) || !before.length;
  };

  const draw = () => {
    const kept = view === 'saved';
    const top = body.querySelector('.names-scroll')?.scrollTop || 0;
    body.innerHTML = `${ctx.panelHead('Names', 'nameTag', `<button type="button" class="btn sm ghost" data-view>${kept ? `${icon('back')} Back` : savedLabel()}</button>`)}
      ${kept ? `<div class="panel-scroll">${saved.length ? `<ul class="name-list">${[...saved].reverse().map((n, i) => row({ ...n, note: n.note || kinds.get(n.kind)?.label || n.kind }, i)).join('')}</ul>`
    : '<p class="empty">Nothing kept yet. Press the bookmark beside a name to keep it here, on this device.</p>'}</div>` : `
      <div class="panel-scroll names-scroll">
        <div class="name-cats" role="group" aria-label="What to name">${CATS.map((c) => `<button type="button" data-cat="${c.id}" aria-pressed="${c.id === st.cat}" class="${c.id === st.cat ? 'on' : ''}">${icon(c.icon)}<span>${c.label}</span></button>`).join('')}</div>
        <label class="field name-field"><span>${st.cat === 'people' ? 'Species or culture' : 'Kind'}</span><select class="input" data-kind>${options()}</select></label>
        ${controls()}
        <div data-out aria-live="polite"></div>
      </div>
      <div class="name-go">
        <button type="button" class="btn" data-back title="Previous names" aria-label="Previous names">${icon('undo')}</button>
        <button type="button" class="btn primary" data-go>${icon('refresh')} Generate</button>
      </div>`}`;
    if (kept) return;
    drawResults();
    body.querySelector('.names-scroll').scrollTop = top;
  };
  const changed = (focus) => {
    shown = [];
    before = [];
    keep();
    generate();
    draw();
    body.querySelector(focus)?.focus({ preventScroll: true });
  };

  const listed = (el) => {
    const i = Number(el.closest('[data-i]').dataset.i);
    return view === 'saved' ? saved[saved.length - 1 - i] : shown[i];
  };
  const cardEntry = () => {
    const r = ready();
    const { v } = card;
    const line = (label) => `**${label}:** ${upper(v[label])}`;
    if (r.person) {
      return { title: card.name, secret: ctx.isDM, fields: { role: upper(v.Job), appearance: `${card.style ? `${card.style}. ` : ''}${upper(v.Looks)}.` }, body: ['Habit', 'Wants', 'Secret'].map(line).join('\n\n') };
    }
    return { title: card.name, secret: ctx.isDM, fields: { category: r.category }, body: r.parts.map(([label]) => line(label)).join('\n\n') };
  };
  const copied = async (text, what) => ctx.toast(await copyText(text) ? `Copied ${what}.` : 'This browser does not allow copying. Type the name instead.');

  body.onclick = (e) => {
    const t = (sel) => e.target.closest(sel);
    let b;
    if (t('[data-view]')) { view = view === 'saved' ? 'make' : 'saved'; return draw(); }
    if ((b = t('[data-cat]'))) {
      if (st.cat === b.dataset.cat) return undefined;
      st.cat = b.dataset.cat;
      return changed(`[data-cat="${st.cat}"]`);
    }
    if ((b = t('[data-set]'))) {
      if (b.dataset.set === 'sex') st.sex = b.dataset.v; else st.invented = b.dataset.v === 'invented';
      return changed(`[data-set="${b.dataset.set}"][data-v="${b.dataset.v}"]`);
    }
    if (t('[data-go]')) { generate(); return drawResults(); }
    if (t('[data-back]')) { if (before.length) shown = before.pop(); return drawResults(); }
    if ((b = t('[data-copy]'))) { const { name } = listed(b); return copied(name, `“${name}”`); }
    if ((b = t('[data-star]'))) {
      const n = listed(b);
      const on = !isSaved(n.name);
      saved = on ? [...saved, { name: n.name, note: n.note || '', kind: n.kind }].slice(-300) : saved.filter((s) => s.name !== n.name);
      ctx.store.set(ctx.savedKey, saved);
      if (view === 'saved') return draw();
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on);
      body.querySelector('[data-view]').innerHTML = savedLabel();
      return undefined;
    }
    if ((b = t('[data-page]'))) {
      const n = listed(b);
      const p = pageOf(n.kind);
      const species = n.kind === 'any' ? n.note : people.has(n.kind) ? n.kind : '';
      return ctx.startEntry(p.kind, { title: n.name, secret: ctx.isDM, fields: { ...p.fields, ...(species ? { appearance: `${species}.` } : {}) }, body: n.note && n.kind !== 'any' ? `${n.note}${/[.!”]$/.test(n.note) ? '' : '.'}` : '' });
    }
    if ((b = t('[data-again]'))) {
      const r = ready();
      const what = b.dataset.again;
      if (what !== 'name') card.v[what] = r.parts.find(([label]) => label === what)[1]();
      else card.name = r.person ? person(card.style).name : r.name();
      drawResults();
      body.querySelector(`[data-again="${what}"]`)?.focus({ preventScroll: true });
      return undefined;
    }
    if (t('[data-card-copy]')) return copied([card.name, card.style, ...ready().parts.map(([label]) => `${label}: ${upper(card.v[label])}`)].filter(Boolean).join('\n'), `“${card.name}”`);
    if (t('[data-card-page]')) return ctx.startEntry(ready().page, cardEntry());
    return undefined;
  };
  body.onchange = (e) => {
    if (e.target.matches('[data-kind]')) { st.kind[st.cat] = e.target.value; return changed('[data-kind]'); }
    if (e.target.matches('[data-ready-style]')) { st.readyStyle = e.target.value; return changed('[data-ready-style]'); }
    if (e.target.matches('[data-last]')) { st.last = e.target.checked; return changed('[data-last]'); }
    return undefined;
  };

  generate();
  draw();
}
