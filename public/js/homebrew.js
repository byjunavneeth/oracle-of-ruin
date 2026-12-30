// The form in which the DM writes compendium entries: spells, monsters, items and the rest.
// Each kind is described by a list of fields; the same list draws the form and reads it back.
import { icon } from './icons.js';

const ABILITIES = ['Strength', 'Dexterity', 'Constitution', 'Intelligence', 'Wisdom', 'Charisma'];
const SHORT = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
const DAMAGE = ['Acid', 'Bludgeoning', 'Cold', 'Fire', 'Force', 'Lightning', 'Necrotic', 'Piercing', 'Poison', 'Psychic', 'Radiant', 'Slashing', 'Thunder'];
const SCHOOLS = ['Abjuration', 'Conjuration', 'Divination', 'Enchantment', 'Evocation', 'Illusion', 'Necromancy', 'Transmutation'];
const SIZES = ['Tiny', 'Small', 'Medium', 'Large', 'Huge', 'Gargantuan'];
const CREATURES = ['Aberration', 'Beast', 'Celestial', 'Construct', 'Dragon', 'Elemental', 'Fey', 'Fiend', 'Giant', 'Humanoid', 'Monstrosity', 'Ooze', 'Plant', 'Undead'];
const CRS = ['0', '1/8', '1/4', '1/2', ...Array.from({ length: 30 }, (_, i) => String(i + 1))];
const PROPERTIES = ['Ammunition', 'Finesse', 'Heavy', 'Light', 'Loading', 'Reach', 'Special', 'Thrown', 'Two-Handed', 'Versatile'];
const MASTERY = ['Cleave', 'Graze', 'Nick', 'Push', 'Sap', 'Slow', 'Topple', 'Vex'];
const ITEM_TYPES = ['Weapon', 'Armor', 'Shield', 'Wondrous item', 'Potion', 'Ring', 'Rod', 'Scroll', 'Staff', 'Wand', 'Ammunition', 'Adventuring gear', 'Tools', 'Poison'];
const RARITIES = [['', 'Not magic'], 'Common', 'Uncommon', 'Rare', 'Very Rare', 'Legendary', 'Artifact'];

export const KINDS = [['spells', 'Spell'], ['monsters', 'Monster'], ['items', 'Item'], ['feats', 'Feat'], ['rules', 'Rule'],
  ['species', 'Species'], ['backgrounds', 'Background'], ['options', 'Class Option'], ['deities', 'Deity'], ['languages', 'Language'],
  ['hazards', 'Trap or Hazard'], ['vehicles', 'Vehicle'], ['objects', 'Object'], ['rewards', 'Reward or Boon'], ['facilities', 'Bastion Facility']];

// Field: [key, label, type, more]. "row" puts its fields two to a line; "more" folds them away.
const text = (key, label, ph = '', opts = null) => ({ key, label, type: 'text', ph, opts });
const area = (key, label, ph = '', tall = 90) => ({ key, label, type: 'area', ph, tall });
const pick = (key, label, opts) => ({ key, label, type: 'select', opts });
const many = (key, label, opts) => ({ key, label, type: 'many', opts });
const yes = (key, label) => ({ key, label, type: 'yes' });
const blocks = (key, label, one) => ({ key, label, type: 'blocks', one });
const row = (...fields) => ({ type: 'row', fields });
const group = (label, fields, when) => ({ type: 'group', label, fields, when });
const more = (label, fields) => ({ type: 'more', label, fields });

const details = (ph = '') => area('description', 'Description', ph, 160);
const extra = (ph) => () => [text('subtitle', 'Short line under the name', ph), { key: 'fields', label: 'Facts', type: 'pairs' }, details()];
const FORMS = {
  spells: (c) => [
    row(pick('level', 'Level', [['0', 'Cantrip'], ...Array.from({ length: 9 }, (_, i) => String(i + 1))]), pick('school', 'School', SCHOOLS)),
    row(text('casting_time', 'Casting time', '', ['Action', 'Bonus Action', 'Reaction', '1 minute', '10 minutes', '1 hour']), text('range', 'Range', '', ['Self', 'Touch', '30 feet', '60 feet', '90 feet', '120 feet', '150 feet'])),
    row(text('components', 'Components', 'V, S, M (a pinch of ash)'), text('duration', 'Duration', '', ['Instantaneous', '1 round', '1 minute', '10 minutes', '1 hour', '8 hours', '24 hours', 'Until dispelled'])),
    { type: 'line', fields: [yes('concentration', 'Concentration'), yes('ritual', 'Ritual')] },
    details('What the spell does'),
    area('higher_levels', 'At higher levels', 'The damage increases by 1d6 for each spell slot level above 1.', 60),
    many('classes', 'Classes that can learn it', c.classes),
    more('Damage and area', [
      row(text('damage', 'Damage, healing', '8d6'), pick('saves', 'Saving throw', [['', 'None'], ...ABILITIES])),
      many('damage_types', 'Damage type', DAMAGE),
      row(pick('attack', 'Spell attack', [['', 'None'], ['melee', 'Melee'], ['ranged', 'Ranged']]), { ...pick('area.shape', 'Area', [['', 'None'], 'Cone', 'Cube', 'Cylinder', 'Emanation', 'Line', 'Sphere', 'Square', 'Wall']) }),
      group('A cantrip\'s dice by character level', [{ type: 'three', fields: [text('cantrip_damage.5', 'Level 5', '2d10'), text('cantrip_damage.11', 'Level 11', '3d10'), text('cantrip_damage.17', 'Level 17', '4d10')] }], (v) => (v('level') || '0') === '0'),
      { type: 'line', fields: [yes('healing', 'It heals')] }])],
  monsters: () => [
    row(pick('size', 'Size', SIZES), text('type', 'Creature type', '', CREATURES)),
    row(text('alignment', 'Alignment', '', ['Lawful good', 'Neutral good', 'Chaotic good', 'Lawful neutral', 'Neutral', 'Chaotic neutral', 'Lawful evil', 'Neutral evil', 'Chaotic evil', 'Unaligned']), pick('cr', 'Challenge rating', [['', '–'], ...CRS])),
    row(text('ac', 'Armor Class', '15'), text('hp', 'Hit Points', '45')),
    row(text('hit_dice', 'Hit dice', '6d8+18'), text('speed', 'Speed', '30 ft., fly 60 ft.')),
    { type: 'six', fields: ABILITIES.map((a, i) => ({ ...text(`abilities.${SHORT[i]}`, SHORT[i].toUpperCase(), '10'), num: true })) },
    blocks('traits', 'Traits', 'trait'), blocks('actions', 'Actions', 'action'), blocks('bonus_actions', 'Bonus Actions', 'bonus action'),
    blocks('reactions', 'Reactions', 'reaction'), blocks('legendary_actions', 'Legendary Actions', 'legendary action'),
    more('Saves, skills, senses and resistances', [
      { ...text('saves', 'Saving throws', 'Dex +5, Wis +3'), map: true }, { ...text('skills', 'Skills', 'Perception +5, Stealth +7'), map: true },
      text('senses', 'Senses', 'Darkvision 60 ft.'), row(text('passive_perception', 'Passive Perception', '15'), text('languages', 'Languages', 'Common')),
      text('resistances', 'Resistances', 'cold, necrotic'), text('immunities', 'Immunities', 'poison'), text('vulnerabilities', 'Vulnerabilities'),
      text('condition_immunities', 'Condition immunities', 'charmed, poisoned'), text('gear', 'Gear')]),
    more('Lore', [details('Where it lives, what it wants')])],
  items: () => [
    row(pick('type', 'Type', ITEM_TYPES), pick('rarity', 'Rarity', RARITIES)),
    row(text('value', 'Price', '15 gp'), text('weight', 'Weight in pounds', '3')),
    { type: 'line', fields: [yes('attune', 'Needs attunement')] },
    group('', [text('attunement', 'Attunement by', 'a wizard (leave empty for anyone)')], (v) => v('attune')),
    group('Weapon', [
      row(pick('category', 'Kind', [['simple', 'Simple'], ['martial', 'Martial']]), pick('damage_type', 'Damage type', [['', '–'], ...DAMAGE])),
      row(text('damage', 'Damage', '1d8'), text('versatile_damage', 'Two-handed', '1d10')),
      row(text('range', 'Range in feet', '20/60'), text('bonus', 'Magic bonus', '+1')),
      many('properties', 'Properties', PROPERTIES), pick('mastery', 'Mastery', [['', 'None'], ...MASTERY])], (v) => v('type') === 'Weapon'),
    group('Armor', [
      row(pick('armor', 'Kind', [['light', 'Light'], ['medium', 'Medium'], ['heavy', 'Heavy']]), text('strength', 'Strength needed', '13')),
      { type: 'line', fields: [yes('stealth_disadvantage', 'Disadvantage on Stealth')] }], (v) => v('type') === 'Armor'),
    group('', [text('ac', 'Armor Class', 'Armor: 14. Shield: 2')], (v) => ['Armor', 'Shield'].includes(v('type'))),
    group('', [text('ac_bonus', 'Bonus to Armor Class', '+1')], (v) => v('type') !== 'Weapon'),
    details('What it looks like and what it does')],
  feats: () => [
    row(pick('category', 'Category', ['Origin', 'General', 'Fighting Style', 'Epic Boon']), text('prerequisite', 'Prerequisite', 'Level 4+')),
    many('ability_choices', 'Raises one of these by 1', ABILITIES), { type: 'line', fields: [yes('repeatable', 'Can be taken more than once')] }, details()],
  rules: () => [text('category', 'Category', '', ['Rule', 'House Rule', 'Condition', 'Action', 'Weapon Mastery']), details()],
  species: () => [
    row(pick('size', 'Size', SIZES), text('speed', 'Speed in feet', '30')),
    text('ability_bonuses', 'Ability bonuses (2014 rules)', '+2 Dex, +1 Wis'), blocks('traits', 'Traits', 'trait'), { key: 'spells', label: 'Spells it gives', type: 'spells' }, details()],
  backgrounds: (c) => [
    many('skills', 'Skills', c.skills), row(text('tools', 'Tools', 'Thieves\' Tools'), text('languages', 'Languages', 'Two of your choice')),
    text('ability_scores', 'Ability scores (2024 rules)', '+2 and +1, or +1 to each, among Str, Dex, Con'),
    row(text('feat', 'Feat', 'Alert'), text('feature_name', 'Feature name', 'Shelter of the Faithful')),
    area('feature', 'What the feature does'), area('equipment', 'Equipment', '', 60), details()],
  options: extra('Eldritch Invocation'), deities: extra('God of the dead'), languages: extra('Exotic, spoken by devils'), hazards: extra('Trap'),
  vehicles: extra('Ship'), objects: extra('Large object'), rewards: extra('Dark gift'), facilities: extra('Special facility, level 9')
};

const optionPairs = (opts) => opts.map((o) => (Array.isArray(o) ? o : [o, o]));
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const listOf = (v) => (Array.isArray(v) ? v : v ? String(v).split(',').map((x) => x.trim()) : []);
const at = (entry, key) => key.split('.').reduce((o, k) => o?.[k], entry);

function toMap(s) {
  const out = {};
  for (const part of String(s).split(',')) {
    const m = part.trim().match(/^(.+?)\s*([+\-−]?\s*\d+)$/);
    if (m) out[m[1].trim()] = (/^\d/.test(m[2]) ? `+${m[2]}` : m[2].replace(/\s/g, '').replace('−', '-'));
  }
  return out;
}
const fromMap = (v) => (v && typeof v === 'object' ? Object.entries(v).map(([k, n]) => `${k[0].toUpperCase()}${k.slice(1)} ${typeof n === 'number' && n >= 0 ? '+' : ''}${n}`).join(', ') : v || '');

// An entry from an SRD (being copied) can hold the same thing in other shapes than the form.
function forForm(kind, entry) {
  const e = structuredClone(entry || {});
  for (const k of kind === 'monsters' ? ['abilities', 'saves'] : []) {
    if (e[k] && typeof e[k] === 'object') e[k] = Object.fromEntries(Object.entries(e[k]).map(([a, v]) => [a.slice(0, 3).toLowerCase(), v]));
  }
  if (typeof e.value === 'number') e.value = `${e.value} gp`;
  if (Number(e.weight)) e.weight = String(Number(e.weight));
  if (e.attunement) { e.attune = true; if (e.attunement === true) e.attunement = ''; }
  if (e.type && ITEM_TYPES.every((t) => !same(t, e.type)) && e.armor) e.type = 'Armor';
  return e;
}

export class EntryForm {
  // ctx: { $, $$, esc, choices }. entry: what the form starts with. change: called on every edit.
  constructor(box, kind, entry, ctx, change) {
    Object.assign(this, { box, kind, ctx, change });
    this.entry = forForm(kind, entry);
    this.fields = FORMS[kind](ctx.choices);
    this.groups = [];
    this.n = 0;
    box.innerHTML = this.fields.map((f) => this.html(f)).join('');
    box.oninput = () => { this.show(); change(); };
    box.onchange = box.oninput;
    box.onclick = (e) => {
      const add = e.target.closest('[data-add]');
      const del = e.target.closest('[data-del]');
      if (add) {
        const list = add.closest('[data-list]').querySelector('[data-rows]');
        list.insertAdjacentHTML('beforeend', this.item(add.dataset.add, {}));
        list.lastElementChild.querySelector('.input').focus();
      } else if (del) del.closest('[data-item]').remove();
      else return;
      change();
    };
    this.show();
  }

  // Folds away what does not apply (a potion has no weapon properties).
  show() {
    const v = (key) => { const el = this.box.querySelector(`[data-k="${key}"]`); return el?.type === 'checkbox' ? el.checked : el?.value; };
    this.groups.forEach((when, i) => this.box.querySelector(`[data-group="${i}"]`).classList.toggle('hidden', !when(v)));
  }

  html(f) {
    const { esc } = this.ctx;
    const inner = () => f.fields.map((x) => this.html(x)).join('');
    if (f.type === 'row') return `<div class="row">${inner()}</div>`;
    if (f.type === 'line') return `<div class="hb-line">${inner()}</div>`;
    if (f.type === 'six') return `<div class="hb-six">${inner()}</div>`;
    if (f.type === 'three') return `<div class="hb-three">${inner()}</div>`;
    if (f.type === 'more') return `<details class="hb-more" ${f.fields.some((x) => this.filled(x)) ? 'open' : ''}><summary>${esc(f.label)}</summary>${inner()}</details>`;
    if (f.type === 'group') {
      if (f.when) this.groups.push(f.when);
      return `<div ${f.when ? `data-group="${this.groups.length - 1}"` : ''}>${f.label ? `<div class="hb-label">${esc(f.label)}</div>` : ''}${inner()}</div>`;
    }
    const v = at(this.entry, f.key);
    if (f.type === 'yes') return `<label class="check"><input type="checkbox" data-k="${f.key}" ${v ? 'checked' : ''} /> ${esc(f.label)}</label>`;
    if (f.type === 'many') {
      const have = listOf(v);
      const opts = [...f.opts, ...have.filter((x) => x && !f.opts.some((o) => same(o, x)))];
      return `<div class="field"><span>${esc(f.label)}</span><div class="hb-many" data-many="${f.key}">${opts.map((o) => `<label class="chip"><input type="checkbox" value="${esc(o)}" ${have.some((x) => same(x, o)) ? 'checked' : ''} />${esc(o)}</label>`).join('')}
        ${opts.length ? '' : '<small class="hb-none">None yet. Import an SRD first.</small>'}</div></div>`;
    }
    if (f.type === 'select') {
      const cur = Array.isArray(v) ? v[0] : v;
      const opts = optionPairs(f.opts);
      if (cur && !opts.some(([o]) => same(o, cur))) opts.push([cur, cur]);
      const fallback = f.key === 'size' ? 'Medium' : '';
      return `<label class="field"><span>${esc(f.label)}</span><select class="input" data-k="${f.key}">${opts.map(([o, l]) => `<option value="${esc(o)}" ${same(o, cur ?? fallback) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
    }
    if (f.type === 'area') return `<label class="field"><span>${esc(f.label)}</span><textarea class="input" data-k="${f.key}" style="min-height:${f.tall}px" placeholder="${esc(f.ph)}">${esc(v || '')}</textarea></label>`;
    if (['blocks', 'pairs', 'spells'].includes(f.type)) {
      const rows = f.type === 'pairs' ? Object.entries(v || {}).map(([name, value]) => ({ name, value })) : v || [];
      const one = f.type === 'blocks' ? f.one : f.type === 'pairs' ? 'fact' : 'spell';
      return `<div class="field" data-list="${f.key}" data-type="${f.type}"><span>${esc(f.label)}</span><div data-rows>${rows.map((r) => this.item(f.type, r)).join('')}</div>
        <button type="button" class="btn sm ghost hb-add" data-add="${f.type}">${icon('plus')} Add ${esc(one)}</button></div>`;
    }
    const id = f.opts ? `hbl${++this.n}` : '';
    return `<label class="field"><span>${esc(f.label)}</span><input class="input" data-k="${f.key}" ${f.map ? 'data-map' : ''} ${f.num ? 'inputmode="numeric"' : ''} placeholder="${esc(f.ph)}" value="${esc(f.map ? fromMap(v) : listOf(v).join(', '))}" ${id ? `list="${id}"` : ''} />
      ${id ? `<datalist id="${id}">${f.opts.map((o) => `<option>${esc(o)}</option>`).join('')}</datalist>` : ''}</label>`;
  }

  filled(f) { return f.fields ? f.fields.some((x) => this.filled(x)) : Boolean(listOf(at(this.entry, f.key)).length || (typeof at(this.entry, f.key) === 'object' && Object.keys(at(this.entry, f.key) || {}).length)); }

  item(type, r) {
    const { esc } = this.ctx;
    const del = `<button type="button" class="icon-btn sm ghost" data-del title="Remove" aria-label="Remove">${icon('trash')}</button>`;
    const input = (k, label, v, cls = '') => `<input class="input ${cls}" data-i="${k}" placeholder="${label}" aria-label="${label}" value="${esc(v ?? '')}" />`;
    if (type === 'pairs') return `<div class="hb-item hb-flat" data-item>${input('name', 'Label', r.name)}${input('value', 'Text', r.value, 'wide')}${del}</div>`;
    if (type === 'spells') return `<div class="hb-item hb-flat" data-item>${input('name', 'Spell', r.name, 'wide')}${input('level', 'From level', r.level)}${del}</div>`;
    return `<div class="hb-item" data-item><div class="hb-flat">${input('name', 'Name', r.name, 'wide')}${del}</div>
      <textarea class="input" data-i="description" placeholder="Text" aria-label="Text">${esc(r.description || '')}</textarea></div>`;
  }

  // What is in the form now. Fields the form does not show are kept as they were.
  read() {
    const out = structuredClone(this.entry);
    const put = (key, v) => {
      const [a, b] = key.split('.');
      if (b) out[a] = { ...(typeof out[a] === 'object' ? out[a] : {}), [b]: v };
      else out[a] = v;
    };
    for (const el of this.box.querySelectorAll('[data-k]')) {
      if (el.closest('[data-group].hidden')) { put(el.dataset.k, ''); continue; }
      put(el.dataset.k, el.type === 'checkbox' ? el.checked : 'map' in el.dataset ? toMap(el.value) : el.value);
    }
    for (const el of this.box.querySelectorAll('[data-many]')) out[el.dataset.many] = el.closest('[data-group].hidden') ? [] : [...el.querySelectorAll('input:checked')].map((x) => x.value);
    for (const el of this.box.querySelectorAll('[data-list]')) {
      const rows = [...el.querySelectorAll('[data-item]')].map((it) => Object.fromEntries([...it.querySelectorAll('[data-i]')].map((x) => [x.dataset.i, x.value.trim()])));
      out[el.dataset.list] = el.dataset.type === 'pairs' ? Object.fromEntries(rows.filter((r) => r.name).map((r) => [r.name, r.value])) : rows.filter((r) => r.name || r.description);
    }
    if (this.kind === 'items') {
      out.attunement = out.attune ? out.attunement || true : '';
      delete out.attune;
      if (out.type === 'Shield') out.armor = 'shield';
      delete out.ranged; // worked out again from the range and properties
    }
    if (this.kind === 'spells' && out.saves && !Array.isArray(out.saves)) out.saves = [out.saves];
    return out;
  }
}
