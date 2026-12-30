// The small editor for anything the sheet fills in from the rules: feature and trait text,
// background details, item and spell details. Used by the sheet and by the character editor.
// AutoEdit.open({ label, orig, values, canHide, hidden, save, reset, hide }): save gets
// { field: text } with only what differs from the original.
window.AutoEdit = (function () {
  const LABELS = {
    name: 'Name', description: 'Description', skills: 'Skill proficiencies', tools: 'Tool proficiencies',
    languages: 'Languages', ability_desc: 'Ability scores', feat: 'Feat', equipment: 'Equipment',
    rarity: 'Rarity', hit_modifier: 'Attack bonus', damage: 'Damage', damage_type: 'Damage type',
    armor_class: 'Armor Class', spell_name: 'Spell', gain_level: 'From character level', note: 'Note',
    school: 'School', casting_time: 'Casting time', range: 'Range', components: 'Components', duration: 'Duration',
    casting_ability: 'Spellcasting ability', speed_text: 'Speed', damage_dice: 'Damage dice', save_dc: 'Save DC', saving_throw: 'Saving throw', prerequisite: 'Prerequisite', ability: 'Ability score increase'
  };
  const HINTS = { hit_modifier: '+5', damage: '1d8+3', damage_dice: '8d6', gain_level: 'any level', armor_class: '16' };
  const WIDE = new Set(['description', 'equipment', 'name', 'spell_name', 'components', 'tools', 'prerequisite', 'ability', 'ability_desc']);
  let dlg = null;
  let current = null;

  function make(tag, props, ...kids) {
    const e = Object.assign(document.createElement(tag), props || {});
    e.append(...kids);
    return e;
  }
  function close() { if (dlg.close) dlg.close(); else dlg.removeAttribute('open'); }
  function build() {
    dlg = make('dialog', { className: 'sheet-dialog auto-dialog' });
    dlg.setAttribute('aria-labelledby', 'auto-dialog-title');
    const form = make('form', { method: 'dialog' });
    const button = (text, cls) => make('button', { type: 'button', className: `btn ${cls || ''}`, textContent: text });
    dlg.heading = make('h2', { id: 'auto-dialog-title' });
    dlg.fields = make('div', { className: 'dialog-grid' });
    dlg.error = make('p', { className: 'dialog-error' });
    dlg.error.setAttribute('role', 'alert');
    dlg.resetBtn = button('Reset to original');
    dlg.hideBtn = button('Hide', 'btn-danger');
    const cancel = button('Cancel');
    const save = make('button', { type: 'submit', className: 'btn btn-primary', textContent: 'Save' });
    form.append(dlg.heading, dlg.fields, dlg.error,
      make('div', { className: 'dialog-actions auto-actions' }, dlg.resetBtn, dlg.hideBtn, make('span', { className: 'auto-space' }), cancel, save));
    dlg.append(form);
    document.body.append(dlg);
    const run = async (fn) => {
      dlg.error.textContent = '';
      try { await fn(); close(); } catch (err) { dlg.error.textContent = err.message; }
    };
    cancel.addEventListener('click', close);
    dlg.resetBtn.addEventListener('click', () => run(() => current.reset()));
    dlg.hideBtn.addEventListener('click', () => run(() => current.hide()));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const values = {};
      dlg.fields.querySelectorAll('[data-field]').forEach((i) => {
        const now = i.value.trim();
        if (now !== String(current.orig[i.dataset.field] ?? '').replace(/\r\n/g, '\n').trim()) values[i.dataset.field] = now;
      });
      run(() => current.save(values));
    });
  }

  function open(entry) {
    if (!dlg) build();
    current = entry;
    dlg.heading.textContent = `Edit ${entry.label}`;
    dlg.error.textContent = '';
    dlg.fields.textContent = '';
    for (const [field, orig] of Object.entries(entry.orig)) {
      const long = field === 'description' || field === 'equipment';
      const input = make(long ? 'textarea' : 'input', { placeholder: HINTS[field] || '' });
      input.dataset.field = field;
      input.value = entry.values && field in entry.values ? entry.values[field] : (orig ?? '');
      if (long) input.rows = field === 'description' ? 9 : 4; else input.autocomplete = 'off';
      dlg.fields.append(make('label', { className: WIDE.has(field) ? 'span-2' : '' }, LABELS[field] || field, input));
    }
    dlg.resetBtn.hidden = !Object.keys(entry.values || {}).length;
    dlg.hideBtn.hidden = !entry.canHide;
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
  }
  return { open };
})();
