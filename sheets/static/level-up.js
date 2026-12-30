// Level Up: first the choices the new level asks for, then a full list of what will change. Nothing is
// saved before Confirm. The server works out both the list and the saved result (level_up.py).
(function () {
  const root = document.getElementById('sheet-root');
  const button = document.getElementById('level-up-btn');
  const dlg = document.getElementById('level-dialog');
  if (!root || !button || !dlg) return;
  const base = root.dataset.base || '';
  const url = `${base}/character/${root.dataset.id}/level-up`;
  const body = dlg.querySelector('[data-lvl-body]');
  const error = dlg.querySelector('[data-error]');
  const next = dlg.querySelector('[data-lvl-next]');
  const back = dlg.querySelector('[data-lvl-back]');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sign = (n) => (n >= 0 ? `+${n}` : `${n}`);
  const ord = (n) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;
  const pressed = (on) => `aria-pressed="${Boolean(on)}"`;
  const die = (faces) => { const a = new Uint32Array(1); crypto.getRandomValues(a); return (a[0] % faces) + 1; };

  let info = null;   // what the sheet has now
  let plan = null;   // the server's answer for the choices so far
  let pick = null;   // the choices
  let review = false;
  let busy = false;
  let lists = {};    // subclasses and spells by class, once loaded

  async function call(body) {
    const res = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'The sheet could not be reached. Try again.');
    return data;
  }
  const get = async (path) => { const r = await fetch(base + path); if (!r.ok) throw new Error('That list could not be loaded.'); return r.json(); };

  const request = (confirm) => ({
    level: info.level, class: pick.class, subclass: pick.subclass, confirm,
    hp: pick.hp === 'average' ? { mode: 'average' } : { mode: 'roll', roll: pick.roll },
    choices: Object.fromEntries((plan?.choices || []).map((c) => [c.id, answer(c)]).filter(([, a]) => a)),
    spells: pick.spells.map((s) => s.id)
  });
  function answer(c) {
    const p = pick.choices[c.id];
    if (!p) return null;
    if (c.kind === 'expertise') return { skills: p.skills };
    if (p.mode === 'scores') return { scores: p.scores };
    return p.feat ? { feat_id: p.feat.id, ability: p.ability } : null;
  }

  // A class change starts the choices over; the server says what the level offers.
  async function choose(cls) {
    pick = { class: cls, subclass: '', hp: 'average', roll: null, choices: {}, spells: [] };
    plan = null;
    if (!cls) return paint();
    plan = await call(request(false));
    for (const c of plan.choices) {
      pick.choices[c.id] = c.kind === 'expertise' ? { skills: [] } : { mode: c.kind === 'asi' ? 'scores' : 'feat', scores: {}, feat: null, ability: '' };
    }
    return paint();
  }

  // ---------------------------------------------------------------- choices
  function paint() {
    if (review) return paintReview();
    const known = info.classes.some((c) => c.class === pick.class);
    body.innerHTML = `
      <h2>${esc(info.name)}: level ${info.level} to ${info.level + 1}</h2>
      <section class="lvl-box"><h3>Gain the level in</h3>
        <div class="lvl-seg">
          ${info.classes.map((c) => `<button type="button" class="btn" data-class="${esc(c.class)}" ${pressed(c.class === pick.class)}>${esc(c.class || 'No class')} <small>${c.level} to ${c.level + 1}</small></button>`).join('')}
          <select data-other aria-label="Another class"><option value="">Another class…</option>${info.others.map((n) => `<option ${!known && n === pick.class ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
        </div>
      </section>
      ${plan ? `${plan.subclass.open ? '<section class="lvl-box" data-sub></section>' : ''}
      <section class="lvl-box" data-hp></section>
      ${plan.choices.map((c) => `<section class="lvl-box" data-choice="${esc(c.id)}"></section>`).join('')}
      <section class="lvl-box" data-spells hidden></section>` : ''}`;
    next.textContent = 'Review';
    back.textContent = 'Cancel';
    next.disabled = busy || !plan;
    if (!plan) return;
    paintSub();
    paintHp();
    plan.choices.forEach(paintChoice);
    paintSpells();
  }

  async function paintSub() {
    const box = body.querySelector('[data-sub]');
    if (!box) return;
    const key = `sub:${pick.class}`;
    box.innerHTML = '<h3>Subclass</h3><select data-subclass aria-label="Subclass" disabled><option>Loading…</option></select>';
    try { lists[key] ||= await get(`/subclasses/${encodeURIComponent(pick.class)}?rules=${info.ruleset}`); } catch (e) { error.textContent = e.message; return; }
    const subs = lists[key].subclasses.filter((s) => s.rules === 'both' || s.rules === info.ruleset);
    const about = subs.find((s) => s.name === pick.subclass);
    box.innerHTML = `<h3>Subclass</h3><select data-subclass aria-label="Subclass"><option value="">Choose later</option>${subs.map((s) => `<option ${s.name === pick.subclass ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>
      ${about?.description ? `<p class="hint">${esc(about.description.slice(0, 400))}${about.description.length > 400 ? '…' : ''}</p>` : ''}`;
  }

  function paintHp() {
    const box = body.querySelector('[data-hp]');
    const { die: d, average, con } = plan;
    const n = pick.hp === 'average' ? average : pick.roll;
    box.innerHTML = `<h3>Hit Points</h3><div class="lvl-seg">
        <button type="button" class="btn" data-hp-mode="average" ${pressed(pick.hp === 'average')}>Average <small>(${average})</small></button>
        <button type="button" class="btn" data-hp-mode="roll" ${pressed(pick.hp === 'roll')}>Roll 1d${d}</button>
        <input type="number" min="1" max="${d}" inputmode="numeric" placeholder="or 1-${d}" value="${pick.hp === 'roll' && pick.roll ? pick.roll : ''}" data-hp-own aria-label="Your own d${d} roll">
      </div><p class="hint" aria-live="polite">${n ? `${pick.hp === 'average' ? 'Average' : 'Rolled'} ${n} ${sign(con)} Constitution = <b>${Math.max(1, n + con)} HP</b>` : 'Enter your roll.'}</p>`;
  }

  function paintChoice(c) {
    const box = [...body.querySelectorAll('[data-choice]')].find((b) => b.dataset.choice === c.id);
    const p = pick.choices[c.id];
    if (c.kind === 'expertise') {
      box.innerHTML = `<h3>Expertise <small>(${p.skills.length} of ${c.count})</small></h3><div class="lvl-seg">${info.skills.map((s) => `<button type="button" class="btn btn-sm" data-skill="${esc(s)}" ${pressed(p.skills.includes(s))} ${p.skills.length >= c.count && !p.skills.includes(s) ? 'disabled' : ''}>${esc(s)}</button>`).join('') || '<p class="hint">No proficient skills left to choose from.</p>'}</div>`;
      return;
    }
    const left = 2 - Object.values(p.scores).reduce((a, b) => a + b, 0);
    box.innerHTML = `<h3>${esc(c.label)}</h3>
      ${c.kind === 'asi' ? `<div class="lvl-seg"><button type="button" class="btn" data-mode="scores" ${pressed(p.mode === 'scores')}>Ability scores</button><button type="button" class="btn" data-mode="feat" ${pressed(p.mode === 'feat')}>Feat</button></div>` : ''}
      ${p.mode === 'scores' ? `<div class="lvl-scores">${info.abilities.map((a) => {
        const up = p.scores[a.key] || 0;
        return `<div class="lvl-score ${up ? 'up' : ''}"><span>${a.label.slice(0, 3)}</span>
          <button type="button" class="exh-btn" data-score="${a.key}" data-by="-1" ${up ? '' : 'disabled'} aria-label="${a.label} less">&minus;</button><b>${a.score + up}</b>
          <button type="button" class="exh-btn" data-score="${a.key}" data-by="1" ${left && a.score + up < 20 ? '' : 'disabled'} aria-label="${a.label} more">+</button></div>`;
      }).join('')}</div><p class="hint">${left ? `${left} point${left === 1 ? '' : 's'} left.` : 'Both points used.'}</p>`
      : p.feat ? `<div class="lvl-chosen"><button type="button" data-feat-clear title="Choose another">${esc(p.feat.name)} &times;</button></div>
        ${p.gives?.from.length > 1 ? `<div class="lvl-seg" style="margin-top:.5rem"><span>+${p.gives.amount} to</span>${p.gives.from.map((a) => `<button type="button" class="btn btn-sm" data-feat-ability="${a.key}" ${pressed(p.ability === a.key)}>${a.label}</button>`).join('')}</div>` : p.gives ? `<p class="hint">+${p.gives.amount} ${p.gives.from[0].label}</p>` : ''}`
        : `<div style="margin-top:.5rem"><input type="search" placeholder="Search feats" data-feat-search aria-label="Search feats"><div class="lvl-list" data-feat-list></div></div>`}`;
    if (p.mode === 'feat' && !p.feat && c.category) findFeats(box, c, '');
  }

  let seq = 0;
  async function findFeats(box, c, q) {
    const mine = ++seq;
    const list = box.querySelector('[data-feat-list]');
    if (!q && !c.category) { list.innerHTML = ''; return; }
    try {
      const { results } = await get(`/api/feats/search?q=${encodeURIComponent(q)}&rules=${info.ruleset}${q ? '' : `&category=${encodeURIComponent(c.category)}`}`);
      if (mine !== seq) return;
      list.innerHTML = results.filter((f) => f.name !== 'Ability Score Improvement').map((f) => `<button type="button" class="lvl-pick" data-feat="${f.id}" data-name="${esc(f.name)}"><span>${esc(f.name)}</span><small>${esc([f.source_abbr, f.prerequisite].filter(Boolean).join(', '))}</small></button>`).join('') || '<p class="hint">Nothing found.</p>';
    } catch (e) { error.textContent = e.message; }
  }

  // New spells: shown when the class has a spell list. How many it should be is stated, not enforced.
  async function paintSpells(q = '', open = false) {
    const box = body.querySelector('[data-spells]');
    const mine = pick;
    const key = `spells:${pick.class}:${pick.subclass}`;
    try { lists[key] ||= await get(`/spells_for/${encodeURIComponent(pick.class)}?level=${plan.class_level}&subclass=${encodeURIComponent(pick.subclass)}&rules=${info.ruleset}&picked=${info.spells.join(',')}`); } catch { return; }
    if (mine !== pick || !box.isConnected) return;
    const have = new Set(info.spells);
    const all = lists[key].spells.filter((s) => s.castable !== false && !have.has(s.id));
    box.hidden = !all.length || lists[key].max_spell_level == null;
    if (box.hidden) return;
    const wanted = plan.summary.groups.find((g) => g.title === 'Spellcasting')?.rows.filter((r) => /cantrips|spells/i.test(r.label) && !/slots|level/.test(r.label)) || [];
    const hint = wanted.map((r) => `${r.label} ${r.from} to ${r.to}`).join(', ');
    if (!box.querySelector('details')) {
      box.innerHTML = `<h3>New spells</h3><p class="hint">${hint ? `${esc(hint)}. ` : 'This level gives no further spells. '}You can also add spells later on the Spells tab.</p>
        <div class="lvl-chosen" data-spell-chosen></div>
        <details ${open ? 'open' : ''}><summary>Choose from the ${esc(pick.class)} list</summary><input type="search" placeholder="Search spells" data-spell-search aria-label="Search spells" style="margin-top:.5rem"><div class="lvl-list" data-spell-list></div></details>`;
    }
    const need = q.trim().toLowerCase();
    let lvl = null;
    box.querySelector('[data-spell-list]').innerHTML = all.filter((s) => s.name.toLowerCase().includes(need)).map((s) => {
      const head = s.level !== lvl ? `<h4>${s.level ? `${ord(s.level)} level` : 'Cantrips'}</h4>` : '';
      lvl = s.level;
      return `${head}<button type="button" class="lvl-pick" data-spell="${s.id}" ${pressed(pick.spells.some((x) => x.id === s.id))}><span>${esc(s.name)}</span><small>${s.concentration ? 'Concentration' : ''}</small></button>`;
    }).join('') || '<p class="hint">Nothing found.</p>';
    box.querySelector('[data-spell-chosen]').innerHTML = pick.spells.map((s) => `<button type="button" data-spell="${s.id}" title="Remove">${esc(s.name)} &times;</button>`).join('');
  }

  // ---------------------------------------------------------------- summary
  function paintReview() {
    const { groups, features, added, open, notes } = plan.summary;
    const table = (g) => (g.compact
      ? `<div class="lvl-chips">${g.rows.map((r) => `<span${r.note ? ` title="${esc(r.note)}"` : ''}>${esc(r.label)} ${esc(r.from)} &rarr; <b>${esc(r.to)}</b></span>`).join('')}</div>`
      : `<table class="lvl-table">${g.rows.map((r) => {
        const wide = String(r.from).length + String(r.to).length > 26 ? ' class="wide"' : '';
        return `<tr><th scope="row">${esc(r.label)}${r.note ? `<small>${esc(r.note)}</small>` : ''}</th><td${wide}><span class="was">${esc(r.from)}</span> &rarr; <span class="now">${esc(r.to)}</span></td></tr>`;
      }).join('')}</table>`);
    body.innerHTML = `<h2>Review: ${esc(plan.class)} ${plan.class_level}</h2>
      <p class="rest-lead">Confirming changes the sheet like this. Nothing is saved until then.</p>
      ${open.length ? `<div class="lvl-open"><b>Not chosen yet</b><ul>${open.map((o) => `<li>${esc(o)}</li>`).join('')}</ul></div>` : ''}
      ${groups.slice(0, 1).map((g) => `<section class="lvl-box"><h3>${esc(g.title)}</h3>${table(g)}</section>`).join('')}
      ${added.length ? `<section class="lvl-box"><h3>Added to the sheet</h3><table class="lvl-table">${added.map((a) => `<tr><th scope="row">${esc(a.label)}</th><td class="wide"><span class="now">${esc(a.names.join(', '))}</span></td></tr>`).join('')}</table></section>` : ''}
      ${features.length ? `<section class="lvl-box"><h3>New features</h3>${features.map((f) => `<details class="lvl-feature"><summary><b>${esc(f.name)}</b> <small>${esc(f.from || '')}${f.level ? ` ${f.level}` : ''}</small></summary><p>${esc(f.description || 'No description.')}</p></details>`).join('')}</section>` : ''}
      ${groups.slice(1).map((g) => `<section class="lvl-box"><h3>${esc(g.title)}</h3>${table(g)}</section>`).join('')}
      ${notes.length ? `<ul class="lvl-notes">${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
      <p class="rest-rule">Not changed: spent Hit Point Dice and spell slots, Temporary HP, XP, equipment.</p>`;
    body.scrollTop = 0;
    next.textContent = `Confirm level ${plan.level}`;
    back.textContent = 'Back';
    next.disabled = busy;
  }

  // ---------------------------------------------------------------- events
  const guard = (fn) => async (e) => { try { await fn(e); } catch (err) { error.textContent = err.message; } };

  button.addEventListener('click', guard(async () => {
    button.disabled = true;
    try {
      info = await call();
      review = false;
      lists = {};
      error.textContent = '';
      // One class: start with it. Several: the player says which.
      await choose(info.classes.length === 1 ? info.classes[0].class : '');
      if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
      body.scrollTop = 0;
    } catch (err) { window.alert(err.message); } finally { button.disabled = false; }
  }));

  body.addEventListener('click', guard(async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    error.textContent = '';
    if (d.class !== undefined) { await choose(d.class); return; }
    if (d.hpMode) { pick.hp = d.hpMode; if (d.hpMode === 'roll') pick.roll = die(plan.die); paintHp(); return; }
    if (d.spell) {
      const id = Number(d.spell);
      if (pick.spells.some((s) => s.id === id)) pick.spells = pick.spells.filter((s) => s.id !== id);
      else pick.spells.push(lists[`spells:${pick.class}:${pick.subclass}`].spells.find((s) => s.id === id));
      const list = body.querySelector('[data-spell-list]');
      const top = list.scrollTop;
      await paintSpells(body.querySelector('[data-spell-search]').value, true);
      list.scrollTop = top;
      return;
    }
    const c = plan?.choices.find((x) => x.id === b.closest('[data-choice]')?.dataset.choice);
    if (!c) return;
    const p = pick.choices[c.id];
    if (d.skill) p.skills = p.skills.includes(d.skill) ? p.skills.filter((s) => s !== d.skill) : [...p.skills, d.skill];
    if (d.mode) p.mode = d.mode;
    if (d.score) p.scores[d.score] = (p.scores[d.score] || 0) + Number(d.by);
    if (d.featAbility) p.ability = d.featAbility;
    if (d.featClear !== undefined) Object.assign(p, { feat: null, gives: null, ability: '' });
    if (d.feat) {
      const { ability } = await get(`/api/feats/${d.feat}/ability`);
      Object.assign(p, { feat: { id: Number(d.feat), name: d.name }, gives: ability, ability: ability?.from.length === 1 ? ability.from[0].key : '' });
    }
    paintChoice(c);
  }));
  body.addEventListener('change', guard(async (e) => {
    error.textContent = '';
    if (e.target.matches('[data-other]')) await choose(e.target.value || info.classes[0].class);
    if (e.target.matches('[data-subclass]')) {
      pick.subclass = e.target.value;
      pick.spells = [];
      plan = { ...await call(request(false)), choices: plan.choices };
      paintSub();
      body.querySelector('[data-spells]').innerHTML = '';
      paintSpells();
    }
    if (e.target.matches('[data-hp-own]')) {
      const n = parseInt(e.target.value, 10);
      if (!e.target.value) return;
      if (!(n >= 1 && n <= plan.die)) throw new Error(`Enter a roll from 1 to ${plan.die}.`);
      pick.hp = 'roll';
      pick.roll = n;
      paintHp();
    }
  }));
  let typing;
  body.addEventListener('input', (e) => {
    clearTimeout(typing);
    if (e.target.matches('[data-spell-search]')) typing = setTimeout(() => paintSpells(e.target.value, true), 120);
    if (e.target.matches('[data-feat-search]')) {
      const box = e.target.closest('[data-choice]');
      typing = setTimeout(() => findFeats(box, plan.choices.find((c) => c.id === box.dataset.choice), e.target.value.trim()), 200);
    }
  });
  // Enter in a search or number box must not jump on to the next step.
  body.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.target.matches('input')) return;
    e.preventDefault();
    e.target.blur();
  });

  back.addEventListener('click', () => {
    error.textContent = '';
    if (review) { review = false; paint(); } else if (dlg.close) dlg.close(); else dlg.removeAttribute('open');
  });
  document.getElementById('level-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy || !plan) return;
    busy = true;
    next.disabled = true;
    error.textContent = '';
    try {
      if (!review) {
        await window.sheetFlush?.();
        plan = await call(request(false));
        review = true;
      } else {
        const done = await call(request(true));
        try { sessionStorage.setItem(`sheetFlash:${root.dataset.id}`, `Now level ${done.level}: ${done.class} ${done.class_level}.`); } catch { /* blocked */ }
        window.sheetRefresh();
        return;
      }
    } catch (err) { error.textContent = err.message; }
    busy = false;
    paint();
  });
})();
