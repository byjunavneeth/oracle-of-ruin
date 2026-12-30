// Character sheet tabs, feats, inventory and equipment. Feats and items are recorded and shown; the one
// number they change is the automatic Armor Class (worn armor, Shields and protective items).
(function () {
  const root = document.getElementById('sheet-root');
  if (!root) return;
  const base = root.dataset.base || '';
  const charId = root.dataset.id;
  const rules = root.dataset.rules === '2014' ? '2014' : '2024';
  const url = (path) => `${base}/character/${charId}/${path}`;
  const store = {
    get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { sessionStorage.setItem(k, v); } catch { /* ignore */ } },
    del(k) { try { sessionStorage.removeItem(k); } catch { /* ignore */ } }
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  // Saving as you type: waits for a pause, but whatever is still waiting is sent before the page goes
  // away (a reload here or from the table, closing the tab).
  const waiting = new Set();
  function saveLater(fn, ms) {
    let t = null;
    const run = () => { clearTimeout(t); t = null; waiting.delete(run); return fn(); };
    return Object.assign(() => { clearTimeout(t); t = setTimeout(run, ms); waiting.add(run); }, { now: () => (t ? run() : undefined) });
  }
  const sending = new Set();
  window.sheetFlush = async () => { for (const run of [...waiting]) run(); await Promise.allSettled([...sending]); };
  // The page may be drawn again before that last save has landed: the text is handed over to it.
  const carried = (() => {
    try {
      const c = JSON.parse(sessionStorage.getItem(`sheetText:${charId}`) || 'null');
      sessionStorage.removeItem(`sheetText:${charId}`);
      return c && Date.now() - c.at < 15000 ? c : {};
    } catch { return {}; }
  })();
  window.addEventListener('pagehide', () => {
    if (!waiting.size && !sending.size) return;
    const texts = { at: Date.now() };
    for (const id of ['inv-text', 'story-text']) {
      const el = document.getElementById(id);
      if (el && el.value !== el.defaultValue) texts[id] = el.value;
    }
    for (const run of [...waiting]) run();
    try { sessionStorage.setItem(`sheetText:${charId}`, JSON.stringify(texts)); } catch { /* full or blocked */ }
  });
  function carryOver(el) {
    if (carried[el.id] != null && carried[el.id] !== el.value) { el.value = carried[el.id]; el.dispatchEvent(new Event('input')); }
  }

  function post(path, body) {
    const p = postNow(path, body);
    sending.add(p);
    p.finally(() => sending.delete(p)).catch(() => {});
    return p;
  }
  async function postNow(path, body) {
    const text = JSON.stringify(body);
    const res = await fetch(url(path), {
      // keepalive lets it finish after the page is gone (browsers allow it up to 64 KB)
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: text, keepalive: text.length < 20000
    });
    let data = {};
    try { data = await res.json(); } catch { /* empty */ }
    if (!res.ok) throw new Error(data.error || 'That change could not be saved.');
    return data;
  }

  // Reload keeping the tab and scroll position.
  window.sheetRefresh = refresh;
  async function refresh() {
    await window.sheetFlush();
    store.set(`sheetScroll:${charId}`, String(window.scrollY));
    window.location.reload();
  }

  function flash(message) {
    let el = document.getElementById('sheet-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'sheet-toast';
      el.className = 'sheet-toast';
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(flash.t);
    flash.t = setTimeout(() => el.classList.remove('show'), 3200);
  }

  // ------------------------------------------------------------------ tabs
  const tabs = [...document.querySelectorAll('.sheet-tab')];
  const panes = [...document.querySelectorAll('.sheet-pane')];
  function showTab(name) {
    if (!panes.some((p) => p.dataset.pane === name)) name = 'general';
    tabs.forEach((t) => {
      const on = t.dataset.tab === name;
      t.classList.toggle('on', on);
      t.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    panes.forEach((p) => { p.hidden = p.dataset.pane !== name; });
    store.set(`sheetTab:${charId}`, name);
  }
  tabs.forEach((t) => t.addEventListener('click', () => { showTab(t.dataset.tab); window.scrollTo(0, 0); }));
  showTab(store.get(`sheetTab:${charId}`) || 'general');
  const savedScroll = store.get(`sheetScroll:${charId}`);
  if (savedScroll) {
    store.del(`sheetScroll:${charId}`);
    requestAnimationFrame(() => window.scrollTo(0, Number(savedScroll) || 0));
  }

  // ------------------------------------------------------------------ dialogs
  function openDialog(dlg) {
    dlg.querySelector('[data-error]').textContent = '';
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
    const first = dlg.querySelector('input:not([type=hidden]), textarea');
    if (first && window.matchMedia('(pointer: fine)').matches) first.focus();
  }
  function closeDialog(dlg) { if (dlg.close) dlg.close(); else dlg.removeAttribute('open'); }
  document.querySelectorAll('[data-dialog-cancel]').forEach((b) => b.addEventListener('click', () => closeDialog(b.closest('dialog'))));

  // ------------------------------------------------------------------ search pickers
  function picker(input, list, search, render, onPick) {
    let seq = 0;
    const run = debounce(async () => {
      const q = input.value.trim();
      const mine = ++seq;
      if (!q) { list.innerHTML = ''; return; }
      list.innerHTML = '<p class="hint">Searching…</p>';
      try {
        const res = await fetch(search(q));
        const { results } = await res.json();
        if (mine !== seq) return;
        list.innerHTML = results.length ? results.map(render).join('') : '<p class="hint">Nothing found.</p>';
      } catch {
        list.innerHTML = '<p class="hint">Search failed.</p>';
      }
    }, 220);
    input.addEventListener('input', run);
    list.addEventListener('click', async (e) => {
      const more = e.target.closest('[data-more]');
      if (more) {
        const row = more.closest('.pick-row');
        const box = row.querySelector('.pick-desc');
        if (!box.hidden) { box.hidden = true; more.textContent = 'Details'; return; }
        more.textContent = 'Hide';
        box.hidden = false;
        if (!box.dataset.loaded) {
          box.textContent = 'Loading…';
          try {
            const r = await fetch(`${base}/api/compendium/${more.dataset.more}`);
            const d = await r.json();
            const facts = (d.fields || []).map((f) => `<b>${esc(f.label)}</b> ${esc(f.value)}`).join('<br>');
            box.innerHTML = `${facts ? `<p>${facts}</p>` : ''}<div class="feat-desc">${esc(d.body || 'No description.')}</div>`;
            box.dataset.loaded = '1';
          } catch { box.textContent = 'Could not load details.'; }
        }
        return;
      }
      const add = e.target.closest('[data-pick]');
      if (!add) return;
      add.disabled = true;
      try {
        await onPick(add.dataset.pick, add.dataset.name);
      } catch (err) {
        add.disabled = false;
        flash(err.message);
      }
    });
  }

  // ------------------------------------------------------------------ text and details filled in from the rules
  const autoData = JSON.parse(document.getElementById('auto-data')?.textContent || '{}');
  document.addEventListener('click', async (e) => {
    const edit = e.target.closest('[data-auto-edit]');
    const restore = e.target.closest('[data-auto-restore]');
    if (!edit && !restore) return;
    e.preventDefault();
    e.stopPropagation();
    const key = edit ? edit.dataset.autoEdit : restore.dataset.autoRestore;
    const entry = autoData[key];
    if (!entry) return;
    const send = async (body) => { await post('auto-text', { key, ...body }); refresh(); };
    if (restore) {
      try { await send({ values: entry.values }); } catch (err) { flash(err.message); }
      return;
    }
    window.AutoEdit.open({
      ...entry,
      canHide: 'fts'.includes(key[0]),
      save: (values) => send({ values }),
      reset: () => send({ reset: true }),
      hide: () => send({ values: entry.values, hidden: true })
    });
  }, true);

  // ------------------------------------------------------------------ feats
  const featQ = document.getElementById('feat-q');
  if (featQ) {
    picker(featQ, document.getElementById('feat-results'),
      (q) => `${base}/api/feats/search?q=${encodeURIComponent(q)}&rules=${rules}`,
      (f) => `<div class="pick-row">
        <div class="pick-main">
          <span class="pick-name">${esc(f.name)}</span>
          <span class="pick-meta">${esc([f.category ? `${f.category} feat` : 'Feat', f.source_abbr].filter(Boolean).join(', '))}</span>
          ${f.prerequisite ? `<span class="pick-meta">Prerequisite: ${esc(f.prerequisite)}</span>` : ''}
        </div>
        <div class="pick-actions">
          <button type="button" class="btn btn-sm" data-more="feats/${f.id}">Details</button>
          <button type="button" class="btn btn-sm" data-pick="${f.id}" data-name="${esc(f.name)}">Add</button>
        </div>
        <div class="pick-desc" hidden></div>
      </div>`,
      async (id, name) => {
        await post('feats', { op: 'add', feat_id: Number(id) });
        store.set(`sheetFlash:${charId}`, `${name} added. Apply its bonuses yourself with Edit; nothing changes automatically.`);
        refresh();
      });
  }

  const featDialog = document.getElementById('feat-dialog');
  document.getElementById('feat-custom-btn')?.addEventListener('click', () => {
    featDialog.querySelector('form').reset();
    openDialog(featDialog);
  });
  featDialog?.querySelector('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      await post('feats', { op: 'add_custom', name: f.name.value, description: f.description.value });
      closeDialog(featDialog);
      refresh();
    } catch (err) { featDialog.querySelector('[data-error]').textContent = err.message; }
  });

  document.querySelectorAll('[data-feat-remove]').forEach((b) => b.addEventListener('click', async () => {
    if (!window.confirm(`Remove the feat "${b.dataset.name}" from this character?`)) return;
    try { await post('feats', { op: 'remove', uid: b.dataset.featRemove }); refresh(); } catch (err) { flash(err.message); }
  }));

  // ------------------------------------------------------------------ spells (add / remove without the editor)
  const LEVEL = (n) => (n === 0 ? 'Cantrip' : `Level ${n}`);
  document.querySelectorAll('.spell-picker').forEach((box) => {
    const cls = box.dataset.class || '';
    picker(box.querySelector('#spell-q, input[type=search]'), box.querySelector('.pick-list'),
      (q) => `${base}/api/spells/search?q=${encodeURIComponent(q)}&class=${encodeURIComponent(cls)}&rules=${rules}`,
      (sp) => {
        const meta = [LEVEL(sp.level), sp.school, sp.concentration ? 'Concentration' : '', sp.ritual ? 'Ritual' : '', sp.source_abbr].filter(Boolean).join(', ');
        return `<div class="pick-row">
          <div class="pick-main">
            <span class="pick-name">${esc(sp.name)}</span>
            <span class="pick-meta">${esc(meta)}</span>
            ${cls && !sp.on_class ? `<span class="pick-meta off-list">Not on the ${esc(cls)} spell list</span>` : ''}
          </div>
          <div class="pick-actions">
            <button type="button" class="btn btn-sm" data-more="spells/${sp.id}">Details</button>
            <button type="button" class="btn btn-sm" data-pick="${sp.id}" data-name="${esc(sp.name)}">Add</button>
          </div>
          <div class="pick-desc" hidden></div>
        </div>`;
      },
      async (id, name) => {
        await post('spells', { op: 'add', spell_id: Number(id) });
        store.set(`sheetFlash:${charId}`, `${name} added to this sheet.`);
        refresh();
      });
  });
  document.addEventListener('click', async (e) => {
    const add = e.target.closest('[data-spell-add]');
    const rem = e.target.closest('[data-spell-remove]');
    if (!add && !rem) return;
    e.preventDefault();
    e.stopPropagation();
    const b = add || rem;
    if (rem && !window.confirm(`Remove ${b.dataset.name} from this sheet?`)) return;
    b.disabled = true;
    try {
      await post('spells', { op: add ? 'add' : 'remove', spell_id: Number(add ? b.dataset.spellAdd : b.dataset.spellRemove) });
      if (add) {
        b.outerHTML = '<span class="spell-tag on">Added</span>';
        flash(`${b.dataset.name} added. It shows under prepared spells after you switch back.`);
        store.set(`sheetCastable:${charId}`, '1');
        return;
      }
      store.set(`sheetFlash:${charId}`, `${b.dataset.name} removed.`);
      refresh();
    } catch (err) { b.disabled = false; flash(err.message); }
  }, true);
  // Switching back to prepared spells after adding from the castable list reloads to show them.
  document.getElementById('show-prepared-spells')?.addEventListener('click', () => {
    if (store.get(`sheetCastable:${charId}`)) { store.del(`sheetCastable:${charId}`); refresh(); }
  });

  // ------------------------------------------------------------------ HP pushed from the battle board
  window.addEventListener('message', async (e) => {
    if (e.origin !== window.location.origin || e.data?.type !== 'oracle-vitals') return;
    if (e.data.characterId && String(e.data.characterId) !== String(charId)) return;
    try {
      const r = await fetch(url('vitals'));
      if (!r.ok) return;
      const v = await r.json();
      for (const field of ['hp_current', 'hp_temp']) {
        const input = document.querySelector(`.sheet-hp-input[data-field="${field}"]`);
        if (input && document.activeElement !== input) input.value = v[field] ?? '';
      }
      if (v.exhaustion != null) paintExhaustion(v.exhaustion);
      paintDeath(v.hp_current, v.death_success, v.death_fail);
      const hd = document.querySelector('.hd-input');
      if (hd && v.hit_dice_left != null && document.activeElement !== hd) hd.value = v.hit_dice_left;
    } catch { /* ignore */ }
  });

  // ------------------------------------------------------------------ inventory and coins (save as you type)
  const invState = document.getElementById('inv-state');
  const inv = document.getElementById('inv-text');
  function setState(text, bad) {
    if (!invState) return;
    invState.textContent = text;
    invState.classList.toggle('bad', !!bad);
  }
  async function saveInventory(fields) {
    setState('Saving…');
    try {
      await post('inventory', fields);
      setState('Saved');
      return true;
    } catch (err) { setState(err.message, true); return false; }
  }
  if (inv) {
    let saved = inv.value;
    const save = () => {
      if (inv.value === saved) return undefined;
      saved = inv.value;
      return saveInventory({ equipment: saved }).then((ok) => { if (!ok) saved = null; });
    };
    const later = saveLater(save, 600);
    inv.addEventListener('input', () => { setState('Editing…'); later(); });
    inv.addEventListener('blur', save);
    carryOver(inv);
  }
  // Backstory: free text, saved as you write.
  const story = document.getElementById('story-text');
  const storyState = document.getElementById('story-state');
  if (story) {
    let saved = story.value;
    const show = (text, bad) => { storyState.textContent = text; storyState.classList.toggle('bad', !!bad); };
    const save = async () => {
      if (story.value === saved) return;
      const text = story.value;
      show('Saving…');
      try {
        await post('backstory', { backstory: text });
        saved = text;
        show(story.value === text ? 'Saved' : 'Editing…');
      } catch (err) { show(err.message, true); }
    };
    const later = saveLater(save, 800);
    story.addEventListener('input', () => { show('Editing…'); later(); });
    story.addEventListener('blur', save);
    carryOver(story);
  }

  document.querySelectorAll('[data-coin]').forEach((input) => {
    const later = saveLater(() => saveInventory({ [input.dataset.coin]: input.value || 0 }), 500);
    input.addEventListener('input', later);
    input.addEventListener('focus', () => input.select());
  });

  // ------------------------------------------------------------------ equipment from the database
  const itemQ = document.getElementById('item-q');
  if (itemQ) {
    picker(itemQ, document.getElementById('item-results'),
      (q) => `${base}/api/items/search?q=${encodeURIComponent(q)}&rules=${rules}`,
      (i) => {
        const rarity = i.rarity && i.rarity !== 'none' ? i.rarity.replace(/\b\w/g, (c) => c.toUpperCase()) : '';
        const meta = [rarity, i.kind, i.damage ? `${i.damage} ${i.damage_type || ''}`.trim() : '', i.requires_attunement ? 'Attunement' : '', i.source].filter(Boolean).join(', ');
        return `<div class="pick-row">
          <div class="pick-main"><span class="pick-name">${esc(i.name)}</span><span class="pick-meta">${esc(meta)}</span></div>
          <div class="pick-actions">
            <button type="button" class="btn btn-sm" data-more="items/${i.id}">Details</button>
            <button type="button" class="btn btn-sm" data-pick="${i.id}" data-name="${esc(i.name)}">Add</button>
          </div>
          <div class="pick-desc" hidden></div>
        </div>`;
      },
      async (id, name) => {
        await post('items', { op: 'add', item_id: Number(id) });
        store.set(`sheetFlash:${charId}`, `${name} added.`);
        refresh();
      });
  }
  document.querySelectorAll('[data-item-remove]').forEach((b) => b.addEventListener('click', async () => {
    if (!window.confirm(`Remove ${b.dataset.name}?`)) return;
    try { await post('items', { op: 'remove', item_id: Number(b.dataset.itemRemove) }); refresh(); } catch (err) { flash(err.message); }
  }));
  document.querySelectorAll('[data-attune]').forEach((b) => b.addEventListener('click', async () => {
    try { await post('items', { op: 'attune', item_id: Number(b.dataset.attune), on: b.dataset.on === '1' }); refresh(); } catch (err) { flash(err.message); }
  }));

  document.querySelectorAll('[data-wear]').forEach((b) => b.addEventListener('click', async () => {
    try { await post('items', { op: 'wear', item_id: Number(b.dataset.wear), on: b.dataset.on === '1' }); refresh(); } catch (err) { flash(err.message); }
  }));
  document.querySelectorAll('[data-wear-bonus]').forEach((input) => input.addEventListener('change', async () => {
    try { await post('items', { op: 'wear', item_id: Number(input.dataset.wearBonus), on: true, bonus: input.value }); refresh(); } catch (err) { flash(err.message); }
  }));

  // ------------------------------------------------------------------ custom equipment
  const itemDialog = document.getElementById('item-dialog');
  const itemForm = itemDialog?.querySelector('form');
  const TITLES = { weapon: 'Weapon', wondrous: 'Wondrous Item', consumable: 'Consumable' };
  let editing = null;

  function openItem(type, item) {
    editing = item || null;
    itemForm.reset();
    itemForm.type.value = type;
    itemDialog.querySelector('[data-item-title]').textContent = `${item ? 'Edit' : 'New'} ${TITLES[type]}`;
    itemDialog.querySelectorAll('[data-for]').forEach((el) => { el.hidden = !el.dataset.for.split(' ').includes(type); });
    if (item) {
      for (const el of itemForm.elements) {
        if (!el.name || el.name === 'type' || !(el.name in item)) continue;
        if (el.type === 'checkbox') el.checked = !!item[el.name];
        else el.value = item[el.name] ?? '';
      }
    }
    openDialog(itemDialog);
  }
  document.querySelectorAll('[data-new-item]').forEach((b) => b.addEventListener('click', () => openItem(b.dataset.newItem)));
  document.querySelectorAll('[data-custom-edit]').forEach((b) => b.addEventListener('click', () => {
    const item = JSON.parse(b.dataset.customEdit);
    openItem(item.type, item);
  }));
  itemForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const type = itemForm.type.value;
    const data = { type };
    for (const el of itemForm.elements) {
      if (!el.name || el.name === 'type') continue;
      const holder = el.closest('[data-for]');
      if (holder && holder.hidden) continue;
      data[el.name] = el.type === 'checkbox' ? el.checked : el.value;
    }
    try {
      if (editing) await post('custom-items', { op: 'update', uid: editing.uid, item: data });
      else await post('custom-items', { op: 'add', item: data });
      closeDialog(itemDialog);
      refresh();
    } catch (err) { itemDialog.querySelector('[data-error]').textContent = err.message; }
  });
  document.querySelectorAll('[data-custom-remove]').forEach((b) => b.addEventListener('click', async () => {
    if (!window.confirm(`Remove ${b.dataset.name}?`)) return;
    try { await post('custom-items', { op: 'remove', uid: b.dataset.customRemove }); refresh(); } catch (err) { flash(err.message); }
  }));
  document.querySelectorAll('[data-custom-attune]').forEach((b) => b.addEventListener('click', async () => {
    try {
      await post('custom-items', { op: 'update', uid: b.dataset.customAttune, item: { attuned: b.dataset.on === '1' } });
      refresh();
    } catch (err) { flash(err.message); }
  }));

  // Consumable quantities change in place.
  document.querySelectorAll('[data-qty-uid]').forEach((box) => {
    const out = box.querySelector('output');
    const save = saveLater(async () => {
      try { await post('custom-items', { op: 'update', uid: box.dataset.qtyUid, item: { quantity: Number(out.value) } }); }
      catch (err) { flash(err.message); }
    }, 400);
    box.addEventListener('click', (e) => {
      const b = e.target.closest('[data-step]');
      if (!b) return;
      const n = Math.max(0, Math.min(9999, Number(out.value) + Number(b.dataset.step)));
      out.value = n;
      box.closest('.consumable').classList.toggle('empty', n === 0);
      save();
    });
  });


  // ------------------------------------------------------------------ exhaustion
  // Only recorded and explained: the rule text comes from the rules data, and nothing is applied
  // to rolls or Speed. A Long Rest lowers the level by 1.
  const exhVal = document.querySelector('.exh-val');
  const exhNote = document.querySelector('.exh-note');
  const exhRows = [...document.querySelectorAll('.exh-table tbody tr')];
  function paintExhaustion(level) {
    const lv = Math.max(0, Math.min(6, Number(level) || 0));
    root.dataset.exhaustion = String(lv);
    if (exhVal) exhVal.textContent = lv;
    document.querySelector('.exh-row')?.classList.toggle('on', lv > 0);
    exhRows.forEach((tr) => tr.classList.toggle('current', Number(tr.dataset.level) === lv));
    if (exhNote) {
      const row = exhRows.find((tr) => Number(tr.dataset.level) === lv);
      exhNote.hidden = !lv;
      exhNote.classList.toggle('dead', lv >= exhRows.length && exhRows.length > 0);
      exhNote.textContent = lv ? `Level ${lv}: ${row ? row.querySelector('.exh-effect').textContent.trim() : 'see the Exhaustion rules'}.` : '';
    }
  }
  paintExhaustion(root.dataset.exhaustion);
  document.querySelector('.exh-row')?.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-exh-step]');
    if (!b) return;
    const now = Number(root.dataset.exhaustion) || 0;
    const next = Math.max(0, Math.min(6, now + Number(b.dataset.exhStep)));
    if (next === now) return;
    paintExhaustion(next);
    try {
      const v = await post('vitals', { exhaustion: next });
      paintExhaustion(v.exhaustion);
    } catch (err) {
      paintExhaustion(now);
      flash(err.message);
    }
  });

  // ------------------------------------------------------------------ death saves
  // Shown only at 0 Hit Points. Marked by hand, because bonuses and house rules vary.
  const deathBar = document.getElementById('death-bar');
  const deathNow = () => ({ death_success: Number(deathBar.dataset.success) || 0, death_fail: Number(deathBar.dataset.fail) || 0 });
  function paintDeath(hp, success, fail) {
    if (!deathBar) return;
    deathBar.hidden = hp === null || hp === '' || hp === undefined || Number(hp) !== 0;
    deathBar.dataset.success = success || 0;
    deathBar.dataset.fail = fail || 0;
    const now = deathNow();
    deathBar.querySelectorAll('[data-death]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.n) <= now[b.dataset.death])));
    const note = deathBar.querySelector('.death-note');
    note.textContent = now.death_fail >= 3 ? 'Three failures: the character dies.'
      : now.death_success >= 3 ? 'Three successes: the character is Stable.'
        : '10 or higher is a success. A 1 is two failures. A 20 gives back 1 Hit Point.';
    note.classList.toggle('dead', now.death_fail >= 3);
  }
  const hpBox = document.querySelector('.sheet-hp-input[data-field="hp_current"]');
  if (deathBar) paintDeath(hpBox?.value, deathBar.dataset.success, deathBar.dataset.fail);
  hpBox?.addEventListener('change', () => {
    const down = hpBox.value !== '' && Number(hpBox.value) === 0;
    paintDeath(hpBox.value, down ? deathBar.dataset.success : 0, down ? deathBar.dataset.fail : 0);
  });
  deathBar?.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-death]');
    if (!b) return;
    const before = deathNow();
    const n = Number(b.dataset.n);
    const next = { ...before, [b.dataset.death]: before[b.dataset.death] === n ? n - 1 : n }; // the last mark again: take it back
    paintDeath(0, next.death_success, next.death_fail);
    try {
      await post('vitals', { [b.dataset.death]: next[b.dataset.death] });
    } catch (err) {
      paintDeath(0, before.death_success, before.death_fail);
      flash(err.message);
    }
  });

  // ------------------------------------------------------------------ Hit Point Dice, edited directly
  const hdInput = document.querySelector('.hd-input');
  hdInput?.addEventListener('change', async () => {
    const max = Number(hdInput.max) || 0;
    const want = Math.max(0, Math.min(max, parseInt(hdInput.value, 10) || 0));
    hdInput.value = want;
    try {
      const v = await post('vitals', { hit_dice_left: want });
      hdInput.value = v.hit_dice_left;
      hdInput.setCustomValidity('');
    } catch (err) {
      hdInput.setCustomValidity(err.message);
      flash(err.message);
    }
  });
  hdInput?.addEventListener('keydown', (e) => { if (e.key === 'Enter') hdInput.blur(); });

  // ------------------------------------------------------------------ Short and Long Rests (the character's rules)
  const restDlg = document.getElementById('rest-dialog');
  const restBody = restDlg?.querySelector('[data-rest-body]');
  let rest = null; // { type, info, rolls: [], arcane: {} }
  const ord = (n) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;
  const sign = (n) => (n >= 0 ? `+${n}` : `${n}`);
  const rollDie = (faces) => {
    const a = new Uint32Array(1);
    crypto.getRandomValues(a);
    return (a[0] % faces) + 1;
  };
  const spentSlots = (info, pactOnly) => info.slots.filter((s) => (pactOnly == null || (s.label === 'Pact') === pactOnly)).reduce((n, s) => n + (s.used || 0), 0);
  const featList = (names) => names.map((n) => `<b>${esc(n)}</b>`).join(', ');

  // Each roll is { die, roll }; a character with several classes has a pool of dice per size.
  function healOf(info, rolls) { return rolls.reduce((n, r) => n + Math.max(1, r.roll + info.con_mod), 0); }
  const poolsOf = (info) => (info.hit_pools && info.hit_pools.length ? info.hit_pools : [{ die: info.hit_die, total: info.hit_dice_total, left: info.hit_dice_left }]);
  const poolLeft = (d) => (poolsOf(rest.info).find((p) => p.die === d)?.left || 0) - rest.rolls.filter((r) => r.die === d).length;

  function renderShort() {
    const { info, rolls } = rest;
    const left = info.hit_dice_left - rolls.length;
    const healed = healOf(info, rolls);
    const max = info.hp_max;
    const cur = info.hp_current;
    const after = cur == null ? null : max != null ? Math.min(max, cur + healed) : cur + healed;
    const pools = poolsOf(info);
    const pick = rest.pick;
    const pickLeft = poolLeft(pick);
    const dieTxt = `1d${pick}${info.con_mod ? sign(info.con_mod) : ''}`;
    const pactSpent = info.pact ? spentSlots(info, true) : 0;
    const ar = info.arcane_recovery;
    const arSpent = ar ? info.slots.filter((s) => s.level <= ar.max_level && s.used) : [];
    const arUsed = Object.entries(rest.arcane).reduce((n, [lvl, c]) => n + Number(lvl) * c, 0);
    restBody.innerHTML = `
      <h2>Short Rest</h2>
      <p class="rest-lead">An hour of light activity. Finishing it changes this sheet like this:</p>
      <ul class="rest-changes">
        <li><b>Hit Point Dice</b>: spend any you have left to heal. Each die heals its roll${info.con_mod ? ` ${sign(info.con_mod)} (Constitution)` : ''}, at least 1 HP. You have <b>${info.hit_dice_left}</b> of ${info.hit_dice_total} (${pools.map((p) => `${p.left} d${p.die}`).join(', ')}).</li>
        ${info.pact ? `<li><b>Pact Magic</b>: ${pactSpent ? `your ${pactSpent} spent Pact slot${pactSpent === 1 ? '' : 's'} come${pactSpent === 1 ? 's' : ''} back.` : 'your Pact slots are already all available.'}</li>` : ''}
        ${ar ? `<li><b>Arcane Recovery</b> (Wizard): ${ar.used ? 'already used since your last Long Rest.' : `recover spent slots adding up to ${ar.budget} slot level${ar.budget === 1 ? '' : 's'}, none above 5th. Once per Long Rest.`}</li>` : ''}
        ${info.short_features.length ? `<li><b>Features</b> that recharge on a Short Rest: ${featList(info.short_features)}. Their uses are not tracked here, so reset them yourself.</li>` : ''}
        <li class="rest-same">No change: ${info.pact ? '' : ar && !ar.used ? 'other spell slots, ' : 'spell slots, '}Hit Point maximum, Temporary HP, Exhaustion, Heroic Inspiration.</li>
      </ul>
      <section class="rest-box">
        <div class="rest-box-head"><span>Hit Point Dice left</span><b>${left} / ${info.hit_dice_total}</b>
          ${cur != null ? `<span>HP</span><b>${cur}${healed ? ` &rarr; ${after}` : ''} / ${max ?? '?'}</b>` : ''}</div>
        ${pools.length > 1 ? `<div class="hd-pools-pick" role="radiogroup" aria-label="Which Hit Point Die">${pools.map((p) => `<button type="button" role="radio" class="btn btn-sm ${p.die === pick ? 'active' : ''}" aria-checked="${p.die === pick}" data-hd-pick="${p.die}">d${p.die} <small>(${poolLeft(p.die)} left)</small></button>`).join('')}</div>` : ''}
        <div class="hd-actions">
          <button type="button" class="btn" data-hd-roll ${pickLeft > 0 ? '' : 'disabled'}>Roll ${dieTxt}</button>
          <span class="hd-or">or enter your own roll</span>
          <input type="number" min="1" max="${pick}" inputmode="numeric" placeholder="1-${pick}" data-hd-manual ${pickLeft > 0 ? '' : 'disabled'} aria-label="Your Hit Point Die roll (d${pick})">
          <button type="button" class="btn" data-hd-add ${pickLeft > 0 ? '' : 'disabled'}>Add</button>
        </div>
        ${rolls.length ? `<ul class="hd-log">${rolls.map((r, i) => `<li><span>d${r.die}: <b>${r.roll}</b>${info.con_mod ? ` ${sign(info.con_mod)}` : ''} = <b>${Math.max(1, r.roll + info.con_mod)} HP</b></span>
          <button type="button" class="hd-undo" data-hd-undo="${i}" aria-label="Take back this die">&times;</button></li>`).join('')}</ul>`
          : `<p class="hint">${left > 0 ? 'Roll one die at a time and decide after each roll whether to spend another. You can also finish without spending any.' : 'No Hit Point Dice left. A Long Rest brings them back.'}</p>`}
      </section>
      ${ar && !ar.used && arSpent.length ? `<section class="rest-box">
        <div class="rest-box-head"><span>Arcane Recovery</span><b>${arUsed} / ${ar.budget} slot levels</b></div>
        <div class="ar-grid">${arSpent.map((s) => {
          const n = rest.arcane[s.level] || 0;
          return `<div class="ar-row"><span>${ord(s.level)} level <small>(${s.used} spent)</small></span>
            <button type="button" class="exh-btn" data-ar="${s.level}" data-ar-step="-1" ${n ? '' : 'disabled'} aria-label="One less">&minus;</button><b>${n}</b>
            <button type="button" class="exh-btn" data-ar="${s.level}" data-ar-step="1" ${n < s.used && arUsed + s.level <= ar.budget ? '' : 'disabled'} aria-label="One more">+</button></div>`;
        }).join('')}</div>
      </section>` : ''}
      <p class="rest-rule">${info.ruleset === '2014' ? '2014 rules. A rest needs at least 1 Hit Point to start.' : '2024 rules. A rest needs at least 1 Hit Point to start, and rolling Initiative, casting a spell or taking damage interrupts it.'}</p>`;
    restDlg.querySelector('[data-rest-finish]').textContent = 'Finish Short Rest';
  }

  function renderLong() {
    const { info } = rest;
    const rows = [];
    if (info.hp_max != null && info.hp_current !== info.hp_max) rows.push(`<b>HP</b>: ${info.hp_current ?? '?'} &rarr; ${info.hp_max} (full)`);
    if (info.hp_temp) rows.push(`<b>Temporary HP</b>: ${info.hp_temp} &rarr; 0`);
    if (info.hit_dice_used) {
      const back = info.long_rest_hit_dice ?? info.hit_dice_used;
      rows.push(`<b>Hit Point Dice</b>: ${info.hit_dice_left} &rarr; ${info.hit_dice_left + back}${back === info.hit_dice_used ? ' (all spent dice come back)' : ` (up to half your total come back: ${back})`}`);
    }
    const spent = spentSlots(info);
    if (spent) rows.push(`<b>Spell slots</b>: ${spent} spent slot${spent === 1 ? '' : 's'} come${spent === 1 ? 's' : ''} back`);
    if (info.exhaustion) rows.push(`<b>Exhaustion</b>: ${info.exhaustion} &rarr; ${info.exhaustion - 1}`);
    if (info.arcane_recovery?.used) rows.push('<b>Arcane Recovery</b> can be used again');
    const feats = [...info.long_features, ...info.short_features];
    restBody.innerHTML = `
      <h2>Long Rest</h2>
      <p class="rest-lead">At least 8 hours, mostly asleep. Finishing it changes this sheet like this:</p>
      <ul class="rest-changes">
        ${rows.length ? rows.map((r) => `<li>${r}</li>`).join('') : '<li>Nothing to restore: HP, Hit Point Dice and spell slots are already full.</li>'}
        ${feats.length ? `<li><b>Features</b> that recharge: ${featList(feats)}. Their uses are not tracked here, so reset them yourself.</li>` : ''}
        <li class="rest-same">No change: Hit Point maximum, Heroic Inspiration, equipment.</li>
      </ul>
      <p class="rest-rule">${info.ruleset === '2014' ? '2014 rules. A rest needs at least 1 Hit Point to start. Only one Long Rest counts in 24 hours.' : '2024 rules. A rest needs at least 1 Hit Point to start. After a Long Rest you must wait 16 hours before starting another.'}</p>`;
    restDlg.querySelector('[data-rest-finish]').textContent = 'Finish Long Rest';
  }

  function renderRest() {
    if (rest.type === 'short') renderShort(); else renderLong();
    const err = restDlg.querySelector('[data-error]');
    const blocked = rest.info.hp_current != null && rest.info.hp_current < 1 ? 'At 0 HP you cannot start a rest. Get at least 1 Hit Point first.'
      : rest.info.exhaustion >= 6 ? 'A character with 6 levels of Exhaustion is dead.' : '';
    err.textContent = blocked || rest.error || '';
    restDlg.querySelector('[data-rest-finish]').disabled = Boolean(blocked) || rest.busy;
  }

  document.querySelectorAll('[data-rest]').forEach((b) => b.addEventListener('click', async () => {
    try {
      const r = await fetch(url('rest'));
      const info = await r.json();
      if (!r.ok) throw new Error(info.error || 'Could not read the sheet.');
      rest = { type: b.dataset.rest, info, rolls: [], arcane: {} };
      rest.pick = (poolsOf(info).find((p) => p.left > 0) || poolsOf(info)[0]).die;
      renderRest();
      openDialog(restDlg);
      renderRest();
    } catch (err) {
      flash(err.message);
    }
  }));

  restDlg?.addEventListener('click', (e) => {
    if (!rest) return;
    const pickBtn = e.target.closest('[data-hd-pick]');
    if (pickBtn) {
      rest.pick = Number(pickBtn.dataset.hdPick);
      rest.error = '';
      renderRest();
      return;
    }
    const left = poolLeft(rest.pick);
    if (e.target.closest('[data-hd-roll]') && left > 0) {
      rest.rolls.push({ die: rest.pick, roll: rollDie(rest.pick) });
      rest.error = '';
      renderRest();
      restDlg.querySelector('[data-hd-roll]')?.focus();
      return;
    }
    if (e.target.closest('[data-hd-add]') && left > 0) {
      const input = restDlg.querySelector('[data-hd-manual]');
      const v = parseInt(input.value, 10);
      if (!(v >= 1 && v <= rest.pick)) {
        rest.error = `Enter a roll from 1 to ${rest.pick}.`;
        renderRest();
        return;
      }
      rest.rolls.push({ die: rest.pick, roll: v });
      rest.error = '';
      renderRest();
      return;
    }
    const undo = e.target.closest('[data-hd-undo]');
    if (undo) {
      rest.rolls.splice(Number(undo.dataset.hdUndo), 1);
      renderRest();
      return;
    }
    const ar = e.target.closest('[data-ar]');
    if (ar) {
      const lvl = Number(ar.dataset.ar);
      rest.arcane[lvl] = Math.max(0, (rest.arcane[lvl] || 0) + Number(ar.dataset.arStep));
      if (!rest.arcane[lvl]) delete rest.arcane[lvl];
      renderRest();
    }
  });
  restDlg?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('[data-hd-manual]')) {
      e.preventDefault();
      restDlg.querySelector('[data-hd-add]')?.click();
    }
  });

  document.getElementById('rest-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!rest || rest.busy) return;
    rest.busy = true;
    rest.error = '';
    renderRest();
    try {
      const body = rest.type === 'short' ? { type: 'short', rolls: rest.rolls, arcane: rest.arcane } : { type: 'long' };
      const r = await post('rest', body);
      closeDialog(restDlg);
      store.set(`sheetFlash:${charId}`, r.type === 'long' ? 'Long Rest finished. HP, Hit Point Dice and spell slots restored.'
        : r.healed ? `Short Rest finished. Healed ${r.healed} HP.` : 'Short Rest finished.');
      refresh();
    } catch (err) {
      rest.busy = false;
      rest.error = err.message;
      renderRest();
    }
  });

  const pending = store.get(`sheetFlash:${charId}`);
  if (pending) { store.del(`sheetFlash:${charId}`); setTimeout(() => flash(pending), 150); }
})();
