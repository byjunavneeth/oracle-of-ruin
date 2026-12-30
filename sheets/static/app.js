function formatPipeTables(root) {
  const targets = root.matches?.('.info-desc, .feat-det p, .features dd, .spell-desc')
    ? [root] : [...root.querySelectorAll('.info-desc, .feat-det p, .features dd, .spell-desc')];
  targets.forEach((target) => {
    if (target.dataset.tablesFormatted) return;
    const lines = target.textContent.split('\n');
    const fragment = document.createDocumentFragment();
    let i = 0;
    while (i < lines.length) {
      const heading = lines[i].trim().match(/^[-•]\s*(Skill Proficiencies|Tool Proficiencies|Languages|Ability Scores|Feat|Equipment)::\s*(.*)$/i);
      if (heading) {
        const title = document.createElement('strong');
        title.className = 'formatted-heading';
        title.textContent = `${heading[1]}::`;
        fragment.appendChild(title);
        if (heading[2]) fragment.appendChild(document.createTextNode(` ${heading[2]}`));
        if (i < lines.length - 1) fragment.appendChild(document.createElement('br'));
        i++;
        continue;
      }
      if (!lines[i].trim().startsWith('|') || !lines[i].trim().endsWith('|')) {
        fragment.appendChild(document.createTextNode(lines[i]));
        if (i < lines.length - 1) fragment.appendChild(document.createElement('br'));
        i++;
        continue;
      }
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith('|') && lines[i].trim().endsWith('|')) {
        rows.push(lines[i].trim().slice(1, -1).split('|').map(cell => cell.trim()));
        i++;
      }
      if (rows.length < 2) {
        fragment.appendChild(document.createTextNode(rows[0].join(' | ')));
        continue;
      }
      const table = document.createElement('table');
      table.className = 'formatted-table';
      rows.forEach((cells, rowIndex) => {
        if (cells.every(cell => /^:?-{3,}:?$/.test(cell))) return;
        const tr = document.createElement('tr');
        cells.forEach(cell => {
          const el = document.createElement(rowIndex === 0 ? 'th' : 'td');
          el.textContent = cell;
          tr.appendChild(el);
        });
        table.appendChild(tr);
      });
      fragment.appendChild(table);
      if (i < lines.length) fragment.appendChild(document.createElement('br'));
    }
    target.replaceChildren(fragment);
    target.dataset.tablesFormatted = 'true';
  });
}

formatPipeTables(document);
new MutationObserver((mutations) => {
  mutations.forEach((mutation) => mutation.addedNodes.forEach((node) => {
    if (node.nodeType === Node.ELEMENT_NODE) formatPipeTables(node);
  }));
}).observe(document.body, {childList: true, subtree: true});
