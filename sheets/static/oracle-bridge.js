// Bridge between the embedded character sheet and the Oracle of Ruin table.
// Clicking any element with data-roll asks the parent window to roll it on the table.
(function () {
  const inFrame = window.parent && window.parent !== window;

  function post(message) {
    if (!inFrame) return;
    window.parent.postMessage(message, window.location.origin);
  }

  document.addEventListener('click', (event) => {
    const target = event.target.closest('[data-roll]');
    if (!target) return;
    event.preventDefault();
    const expression = String(target.dataset.roll || '').replace(/\s+/g, '');
    if (!expression) return;
    post({ type: 'oracle-roll', expression, label: target.dataset.rollLabel || '' });
  });

  // Dice written in a spell's text (8d6, 1d4 + 1) become clickable too, and its small headings stand out.
  const DICE = /\b(\d{0,3}d(?:100|4|6|8|10|12|20)(?:\s*[+-]\s*(?:\d{0,3}d(?:100|4|6|8|10|12|20)|\d{1,3}))*)\b/gi;
  const HEADING = /^\s*(Using a Higher-Level Spell Slot|Cantrip Upgrade|At Higher Levels)\.?/;
  document.querySelectorAll('.spell-desc').forEach((box) => {
    const name = box.closest('.spell-card')?.querySelector('h4')?.textContent || '';
    const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach((node) => {
      const head = node.nodeValue.match(HEADING);
      const parts = node.nodeValue.slice(head ? head[0].length : 0).split(DICE);
      if (!head && parts.length < 2) return;
      const out = document.createDocumentFragment();
      if (head) out.appendChild(Object.assign(document.createElement('strong'), { className: 'spell-sub', textContent: head[0].trim() }));
      parts.forEach((text, i) => {
        if (i % 2 === 0) { if (text) out.appendChild(document.createTextNode(text)); return; }
        const b = Object.assign(document.createElement('button'), { type: 'button', className: 'dice-link', textContent: text });
        b.dataset.roll = text.replace(/\s+/g, '');
        b.dataset.rollLabel = name;
        out.appendChild(b);
      });
      node.replaceWith(out);
    });
  });

  document.querySelectorAll('[data-roll]').forEach((el) => {
    el.classList.add('rollable');
    // Keep a title already there (e.g. "Set by hand in the editor (automatic: +4)").
    el.title = el.title ? `${el.title}. Click to roll ${el.dataset.roll}` : `Roll ${el.dataset.roll}`;
  });

  // [[Links]] in this sheet's text and text boxes work like the table's notes: the table does it.
  if (inFrame) {
    try { window.parent.oracleLinks?.attach(document); } catch (e) { /* another site: no links */ }
  }

  // Advantage and disadvantage for the next d20 roll. The table keeps the choice, so the dice bar
  // and every open sheet show the same thing.
  const adv = document.getElementById('adv-bar');
  if (adv && inFrame) {
    adv.hidden = false;
    adv.addEventListener('click', (event) => {
      const b = event.target.closest('[data-adv]');
      if (b) post({ type: 'oracle-advantage', value: b.getAttribute('aria-pressed') === 'true' ? '' : b.dataset.adv });
    });
    window.addEventListener('message', (event) => {
      if (event.origin !== window.location.origin || event.data?.type !== 'oracle-advantage') return;
      adv.querySelectorAll('[data-adv]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.adv === event.data.value)));
    });
  }

  // Tell the parent which page is showing so it can react (e.g. close the editor after saving).
  post({ type: 'oracle-sheet-page', path: window.location.pathname });
})();
