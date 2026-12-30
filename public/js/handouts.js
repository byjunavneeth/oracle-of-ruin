// Handouts, a tab of the right panel: pictures, PDFs, Word files and plain text.
// The DM adds them and chooses which ones the players see; anyone opens them in a full-screen viewer.

// The PDF reader loads the first time a PDF is opened. Phones cannot show a PDF inside a page by themselves.
const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/legacy/build/';
let pdfjs = null;
// Its second half runs apart from the page. It is fetched once, only as this exact copy, and used for every PDF.
const WORKER_IS = 'sha384-vbNBYP03jHFPlgtK4qSXtazEmGfmpTWlSsfq9OiU20MroW/Q9TbaEXiM7PpeWg+6';
const loadPdfjs = () => (pdfjs ||= Promise.all([
  import(`${PDFJS}pdf.min.mjs`),
  fetch(`${PDFJS}pdf.worker.min.mjs`, { integrity: WORKER_IS }).then((r) => (r.ok ? r.text() : Promise.reject(new Error('missing'))))
]).then(([lib, worker]) => {
  lib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([worker], { type: 'text/javascript' }));
  return lib;
}).catch(() => { pdfjs = null; throw new Error('The PDF reader could not be loaded. Download the file to read it.'); }));

const WORD = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', pdf: 'application/pdf', docx: WORD };
const LABEL = { image: 'Picture', pdf: 'PDF', doc: 'Word file', text: 'Text' };
const ICON = { image: 'picture', pdf: 'pdfFile', doc: 'wordFile', text: 'handout' };
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
// Runs each(0 to 1), easing out, over ms. going() false stops it. Resolves when it ends.
const glide = (ms, each, going = () => true) => new Promise((resolve) => {
  if (still()) { each(1); resolve(); return; }
  const t0 = performance.now();
  const tick = (now) => {
    if (!going()) { resolve(); return; }
    const t = Math.max(0, Math.min(1, (now - t0) / ms));
    each(1 - (1 - t) ** 3);
    if (t < 1) requestAnimationFrame(tick); else resolve();
  };
  requestAnimationFrame(tick);
});
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6];
const POP_MS = 12_000;

export class Handouts {
  // ctx: { esc, icon, api, toast, openModal, confirm, store, isDM, upload(blob, onProgress), maxMb, seenKey(), onUnread(n) }
  constructor(root, pops, ctx) {
    Object.assign(this, { root, pops, ctx, list: [], viewing: null });
    root.innerHTML = '<ul class="ho-list"></ul><div class="ho-note hidden" role="status"></div><div class="ho-add"></div><input type="file" multiple hidden />';
    this.ul = root.querySelector('.ho-list');
    this.note = root.querySelector('.ho-note');
    this.picker = root.querySelector('input');
    this.picker.accept = '.png,.jpg,.jpeg,.webp,.gif,.pdf,.docx,.txt,.md';
    this.picker.onchange = () => { const files = [...this.picker.files]; this.picker.value = ''; this.addFiles(files); };
    root.onclick = (e) => {
      const b = e.target.closest('[data-ho]');
      if (!b) return undefined;
      const id = b.closest('li')?.dataset.id;
      if (b.dataset.ho === 'file') return this.picker.click();
      if (b.dataset.ho === 'text') return this.write();
      if (b.dataset.ho === 'share') return this.change(id, { shared: !this.list.find((h) => h.id === id)?.shared });
      return this.view(id);
    };
    // Files can be dropped straight onto the panel.
    const drag = (e) => { if (!ctx.isDM() || !e.dataTransfer?.types.includes('Files')) return; e.preventDefault(); root.classList.toggle('drop', e.type === 'dragover'); };
    for (const type of ['dragover', 'dragleave']) root.addEventListener(type, drag);
    root.addEventListener('drop', (e) => { drag(e); if (ctx.isDM()) this.addFiles([...e.dataTransfer.files]); });
  }

  // first: the list as this person arrives. Later lists may bring something new.
  set(list, first = false) {
    const known = new Set(this.list.map((h) => h.id));
    const fresh = first || this.ctx.isDM() ? [] : list.filter((h) => !known.has(h.id));
    this.list = list;
    if (this.viewing && !list.some((h) => h.id === this.viewing)) this.close();
    this.paint();
    for (const h of fresh.slice(0, 3)) this.pop(h);
  }

  get seen() { return new Set(this.ctx.store.get(this.ctx.seenKey(), [])); }
  markSeen(id) {
    const seen = this.seen;
    if (seen.has(id)) return;
    seen.add(id);
    this.ctx.store.set(this.ctx.seenKey(), [...seen].filter((x) => this.list.some((h) => h.id === x)));
    this.paint();
  }

  paint() {
    const { esc, icon, isDM } = this.ctx;
    const dm = isDM();
    const seen = this.seen;
    const isNew = (h) => !dm && !seen.has(h.id);
    this.ul.innerHTML = this.list.map((h) => `<li data-id="${h.id}" class="${isNew(h) ? 'new' : ''} ${h.shared ? '' : 'off'}">
        <button type="button" class="ho-open" data-ho="open">
          <span class="ho-thumb"${h.kind === 'image' ? ` style="background-image:url('${h.url}')"` : ''}>${h.kind === 'image' ? '' : icon(ICON[h.kind])}</span>
          <span class="ho-text"><b>${esc(h.title)}</b><small>${LABEL[h.kind]}${dm && !h.shared ? ', hidden from players' : ''}</small></span></button>
        ${dm ? `<button type="button" class="icon-btn ghost sm" data-ho="share" aria-pressed="${h.shared}" title="${h.shared ? 'Players can see this. Click to hide it' : 'Hidden from players. Click to share it'}">${icon(h.shared ? 'eye' : 'eyeOff')}</button>` : ''}
      </li>`).join('') || `<li class="ho-none">${dm ? 'Add a picture, PDF, Word file or text for your players.' : 'The DM has not shared any handouts yet.'}</li>`;
    const add = this.root.querySelector('.ho-add');
    add.hidden = !dm;
    add.style.display = dm ? '' : 'none';
    if (dm && !add.children.length) add.innerHTML = '<button type="button" class="btn sm" data-ho="file">Add file</button><button type="button" class="btn sm ghost" data-ho="text">Write text</button>';
    this.ctx.onUnread(this.list.filter(isNew).length);
  }

  pop(h) {
    const { esc, icon } = this.ctx;
    const el = document.createElement('div');
    el.className = 'chat-pop frame';
    el.innerHTML = `<button type="button" class="chat-pop-open"><b>${icon('handout')}<span>New handout</span></b><span class="chat-pop-text">${esc(h.title)}</span></button>
      <button type="button" class="chat-pop-x icon-btn sm ghost" aria-label="Close">${icon('close')}</button>`;
    el.onclick = (e) => {
      e.stopPropagation(); // the chat's own notifications live in the same place
      el.remove();
      if (!e.target.closest('.chat-pop-x')) this.view(h.id);
    };
    this.pops.append(el);
    while (this.pops.children.length > 3) this.pops.firstElementChild.remove();
    setTimeout(() => el.remove(), POP_MS);
  }

  async change(id, body) {
    try { await this.ctx.api(`/api/handouts/${id}`, { method: 'PUT', body }); return true; } catch (e) { this.ctx.toast(e.message, 'error'); return false; }
  }

  // ---------------------------------------------------------------- adding (DM)
  async addFiles(files) {
    const { api, toast, upload, maxMb } = this.ctx;
    const say = (t) => { this.note.textContent = t; this.note.classList.toggle('hidden', !t); };
    for (const file of files) {
      const dot = file.name.lastIndexOf('.');
      const ext = file.name.slice(dot + 1).toLowerCase();
      const title = dot > 0 ? file.name.slice(0, dot) : file.name;
      try {
        if (ext === 'txt' || ext === 'md') {
          if (file.size > 200_000) throw new Error('That text file is too long (limit 200 KB).');
          await api('/api/handouts', { method: 'POST', body: { title, text: await file.text() } });
          continue;
        }
        if (ext === 'doc') throw new Error('Old .doc files cannot be shown here. Save it as .docx or PDF first.');
        if (!TYPES[ext]) throw new Error('Handouts can be pictures, PDFs, Word files (.docx) or text files.');
        if (file.size > maxMb * 1024 * 1024) throw new Error(`That file is too large (limit ${maxMb} MB).`);
        say(`Uploading ${file.name}…`);
        // Some computers do not say what kind of file a .docx is: go by its name.
        const { url } = await upload(new Blob([file], { type: TYPES[ext] }), (pct) => say(`Uploading ${file.name}… ${pct}%`));
        await api('/api/handouts', { method: 'POST', body: { title, url } });
      } catch (e) { toast(`${file.name}: ${e.message}`, 'error'); }
    }
    say('');
  }

  // A new text, or changes to a handout: its title, and the text of a written one.
  write(h = null) {
    const { esc, api, openModal } = this.ctx;
    const text = !h || h.kind === 'text';
    const m = openModal(`<h2>${h ? 'Edit handout' : 'New text handout'}</h2>
      <label class="field"><span>Title</span><input class="input" data-t maxlength="100" value="${esc(h?.title || '')}" /></label>
      ${text ? `<label class="field"><span>Text</span><textarea class="input" data-x rows="12" maxlength="200000">${esc(h?.text || '')}</textarea></label>` : ''}
      ${h ? '' : '<label class="check-field"><input type="checkbox" data-s checked /><span>Players can see it right away</span></label>'}
      <p class="error-text" data-e role="alert"></p>
      <div class="footer"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" data-ok>Save</button></div>`);
    const $ = (s) => m.el.querySelector(s);
    $('[data-t]').focus();
    $('[data-ok]').onclick = async () => {
      const body = { title: $('[data-t]').value, ...(text ? { text: $('[data-x]').value } : {}), ...(h ? {} : { shared: $('[data-s]').checked }) };
      try {
        await api(h ? `/api/handouts/${h.id}` : '/api/handouts', { method: h ? 'PUT' : 'POST', body });
        m.close();
        if (h && this.viewing === h.id) this.view(h.id);
      } catch (e) { $('[data-e]').textContent = e.message; }
    };
  }

  // ---------------------------------------------------------------- viewer
  async view(id) {
    const { esc, icon, api, isDM, toast } = this.ctx;
    let h = this.list.find((x) => x.id === id);
    if (!h) return;
    this.close();
    this.viewing = id;
    this.markSeen(id);
    const dm = isDM();
    const file = h.url ? `<a class="icon-btn ghost" data-ho="download" title="Download" aria-label="Download" href="${h.url}" download="${esc(h.title)}.${h.url.split('.').pop()}">${icon('download')}</a>` : '';
    const el = this.el = document.createElement('div');
    el.className = 'ho-view';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', h.title);
    el.innerHTML = `<div class="ho-bar ${dm ? 'dm' : ''}"><h2>${esc(h.title)}</h2>
        ${dm ? `<button type="button" class="btn sm" data-ho="show" title="Open this on every player's screen">Show to players</button>
          <button type="button" class="icon-btn ghost" data-ho="edit" title="Edit">${icon('quill')}</button>
          <button type="button" class="icon-btn ghost" data-ho="delete" title="Delete">${icon('trash')}</button>` : ''}
        ${file}
        <button type="button" class="icon-btn ghost" data-ho="out" title="Smaller">${icon('zoomOut')}</button>
        <button type="button" class="icon-btn ghost" data-ho="in" title="Larger">${icon('zoomIn')}</button>
        <button type="button" class="icon-btn" data-ho="close" title="Close (Esc)">${icon('close')}</button></div>
      <div class="ho-page" tabindex="0"><p class="ho-wait">Loading…</p></div>
      <div class="ho-turn hidden">
        <button type="button" class="icon-btn" data-ho="prev" title="Previous page" aria-label="Previous page">${icon('prev')}</button>
        <label><input class="input" type="text" inputmode="numeric" maxlength="4" aria-label="Page" /><span></span></label>
        <button type="button" class="icon-btn" data-ho="next" title="Next page" aria-label="Next page">${icon('next')}</button></div>`;
    document.body.append(el);
    const page = this.page = el.querySelector('.ho-page');
    this.zoom = 1;
    this.aim = 0; // the size it is growing or shrinking to
    this.flipping = null;
    this.redraw = null;
    this.turn = null;
    page.focus();
    el.onclick = async (e) => {
      const what = e.target.closest('[data-ho]')?.dataset.ho;
      if (what === 'close') this.close();
      if (what === 'in' || what === 'out') this.step(what === 'in' ? 1 : -1);
      if (what === 'prev' || what === 'next') this.turn?.(what === 'next' ? 1 : -1);
      if (what === 'edit') this.write(h);
      if (what === 'show') {
        const b = e.target.closest('button');
        try { await api(`/api/handouts/${id}/show`, { method: 'POST' }); b.textContent = 'Shown'; setTimeout(() => { b.textContent = 'Show to players'; }, 2500); } catch (err) { toast(err.message, 'error'); }
      }
      if (what === 'delete' && await this.ctx.confirm('Delete Handout', `Delete "${h.title}" for everyone? This cannot be undone.`, { confirmText: 'Delete', danger: true })) {
        try { await api(`/api/handouts/${id}`, { method: 'DELETE' }); } catch (err) { toast(err.message, 'error'); }
      }
    };
    this.onKey = (e) => {
      if (document.querySelector('#modalRoot')?.children.length || e.target.closest?.('input, textarea')) return;
      if (e.key === 'Escape') this.close();
      else if (e.key === '+' || e.key === '=') this.step(1);
      else if (e.key === '-') this.step(-1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', this.onKey, true);
    this.pinch(page, el);
    try {
      h = (await api(`/api/handouts/${id}`)).handout;
      if (this.el !== el) return;
      if (h.kind === 'image') await this.drawImage(h);
      else if (h.kind === 'pdf') await this.drawPdf(h, el);
      else this.drawPaper(h);
    } catch (e) {
      if (this.el === el) page.innerHTML = `<p class="ho-wait">${esc(e.message)}</p>`;
    }
  }

  close() {
    if (!this.el) return;
    window.removeEventListener('keydown', this.onKey, true);
    this.flipping?.stop();
    this.pdf?.destroy();
    this.el.remove();
    Object.assign(this, { el: null, page: null, viewing: null, pdf: null, redraw: null, turn: null, flipping: null, aim: 0 });
  }

  step(by) {
    const at = ZOOMS.findIndex((z) => z >= (this.aim || this.zoom) - 0.01);
    this.zoomTo(ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, (at < 0 ? ZOOMS.length - 1 : at) + by))]);
  }

  // A PDF grows and shrinks smoothly to the new size; a page that is turning lands first.
  async zoomTo(z, point) {
    const { page } = this;
    if (!page?.classList.contains('pdf')) { this.setZoom(z, point); return; }
    const aim = this.aim = Math.max(ZOOMS[0], Math.min(ZOOMS.at(-1), z));
    const going = () => this.page === page && this.aim === aim;
    this.flipping?.hurry();
    await this.flipping?.done;
    if (!going()) return;
    const from = this.zoom;
    const spot = this.spotAt(point);
    await glide(220, (k) => this.setZoom(k === 1 ? aim : from * (aim / from) ** k, point, spot), going);
    if (going()) this.aim = 0;
  }

  // Which part of the sheet is at a point of the screen.
  spotAt(point) {
    const box = this.page.getBoundingClientRect();
    const at = point || { x: box.left + this.page.clientWidth / 2, y: box.top + this.page.clientHeight / 2 };
    const was = this.page.firstElementChild.getBoundingClientRect();
    return { at, x: (at.x - was.left) / was.width, y: (at.y - was.top) / was.height };
  }

  // Zooms about a point on the page (the middle of what is showing when none is given).
  setZoom(z, point, spot = null) {
    const { page } = this;
    if (!page || !this.redraw) return;
    z = Math.max(ZOOMS[0], Math.min(ZOOMS.at(-1), z));
    const sheet = page.firstElementChild;
    spot ||= this.spotAt(point);
    this.zoom = z;
    page.style.setProperty('--z', z);
    page.classList.toggle('larger', z > 1);
    this.redraw();
    // What was under the pointer stays under it.
    const now = sheet.getBoundingClientRect();
    page.scrollLeft += now.left + spot.x * now.width - spot.at.x;
    page.scrollTop += now.top + spot.y * now.height - spot.at.y;
  }

  // Two fingers, or Ctrl and the wheel, zoom; the wheel alone scrolls.
  pinch(page, el) {
    let start = null;
    const both = (t) => ({ d: Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY), x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });
    page.addEventListener('touchstart', (e) => { if (e.touches.length === 2) start = { ...both(e.touches), z: this.zoom }; }, { passive: true });
    page.addEventListener('touchmove', (e) => {
      if (!start || e.touches.length !== 2) return;
      e.preventDefault();
      const now = both(e.touches);
      this.aim = 0;
      this.setZoom(start.z * (now.d / start.d), now);
    }, { passive: false });
    page.addEventListener('touchend', () => { start = null; });
    el.addEventListener('wheel', (e) => { // anywhere in the viewer, or the browser would zoom the whole site
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const by = Math.max(-120, Math.min(120, e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 100 : 1)));
      this.zoomTo((this.aim || this.zoom) * Math.exp(-by / 420), { x: e.clientX, y: e.clientY });
    }, { passive: false });
  }

  async drawImage(h) {
    const { page } = this;
    const img = Object.assign(new Image(), { className: 'main', alt: h.title, src: h.url });
    await img.decode().catch(() => { if (!img.naturalWidth) throw new Error('That picture could not be loaded.'); });
    if (this.page !== page) return;
    const box = document.createElement('div');
    box.className = 'ho-sheet img';
    box.append(img);
    page.replaceChildren(box);
    // Fits the screen at first; a small picture is not blown up beyond twice its size.
    this.redraw = () => {
      const fit = Math.min((page.clientWidth - 16) / img.naturalWidth, (page.clientHeight - 32) / img.naturalHeight, 2);
      img.style.width = `${img.naturalWidth * fit * this.zoom}px`;
    };
    this.redraw();
    img.ondblclick = (e) => this.setZoom(this.zoom > 1.01 ? 1 : 2.5, { x: e.clientX, y: e.clientY });
  }

  // One page at a time, all of it in view, turned like the pages of a book by the buttons below it. There is
  // nothing to scroll until it is made larger, and scrolling then only moves about that page. Only the page showing and its neighbours are kept.
  async drawPdf(h, el) {
    const { page } = this;
    const lib = await loadPdfjs();
    const pdf = await lib.getDocument({ url: h.url, isEvalSupported: false }).promise.catch((e) => {
      throw new Error(e?.name === 'PasswordException' ? 'This PDF is locked with a password, so it cannot be shown here.' : 'That PDF could not be read. Download the file to read it.');
    });
    if (this.el !== el) { pdf.destroy(); return; }
    this.pdf = pdf;
    const last = pdf.numPages;
    const first = (await pdf.getPage(1)).getViewport({ scale: 1 });
    if (this.el !== el) return;
    const sheet = document.createElement('div');
    sheet.className = 'ho-sheet pdf';
    page.classList.add('pdf');
    this.drag(page);
    page.replaceChildren(sheet);
    const leaves = new Map(); // page number -> its element
    const shape = (leaf, view) => { leaf.ratio = view.width / view.height; leaf.style.setProperty('--ratio', leaf.ratio); };
    const pad = 2 * parseFloat(getComputedStyle(page).paddingLeft);
    // How wide a page is drawn, in the document or not: the same sum as .ho-leaf in the style sheet.
    const widthOf = (leaf) => Math.min(page.clientWidth - pad, (page.clientHeight - pad) * leaf.ratio) * this.zoom;
    const leafOf = (n) => {
      if (leaves.has(n)) return leaves.get(n);
      const leaf = document.createElement('div');
      leaf.className = 'ho-leaf';
      shape(leaf, first);
      leaf.setAttribute('role', 'img');
      leaf.setAttribute('aria-label', `Page ${n} of ${last}`);
      leaves.set(n, leaf);
      return leaf;
    };
    // Draws a page as sharp as it is shown now. Resolves when its picture is there.
    const draw = (n) => {
      if (n < 1 || n > last || this.el !== el) return Promise.resolve();
      const leaf = leafOf(n);
      const paint = async () => {
        const p = await pdf.getPage(n);
        const base = p.getViewport({ scale: 1 });
        shape(leaf, base);
        const width = Math.max(1, Math.min(widthOf(leaf) * Math.min(window.devicePixelRatio || 1, 2), 2600));
        if (Math.abs((leaf.drawn || 0) - width) < 2) return;
        const viewport = p.getViewport({ scale: width / base.width });
        const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(viewport.width), height: Math.round(viewport.height) });
        await p.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
        leaf.drawn = width;
        leaf.replaceChildren(canvas);
      };
      return (leaf.job = (leaf.job || Promise.resolve()).then(paint).catch(() => { /* closed meanwhile */ }));
    };
    const bar = el.querySelector('.ho-turn');
    const box = bar.querySelector('input');
    let at = 1; // the page showing
    let want = 1; // the page asked for
    let busy = false;
    const label = () => {
      box.value = want;
      bar.querySelector('[data-ho="prev"]').disabled = want === 1;
      bar.querySelector('[data-ho="next"]').disabled = want === last;
    };
    const settle = async () => {
      for (const n of leaves.keys()) if (Math.abs(n - at) > 1 && n !== want) leaves.delete(n);
      for (const n of [at, at + 1, at - 1]) if (!busy) await draw(n);
    };
    // The view stays where it is while a page turns, however far it is zoomed in or moved: the same spot of
    // the next page is underneath.
    const turnTo = async (to) => {
      const from = leafOf(at);
      const next = leafOf(to);
      const ahead = to > at;
      const tall = (leaf) => widthOf(leaf) / leaf.ratio;
      const spare = Math.max(0, tall(from) - tall(next));
      sheet.style.minHeight = `${Math.max(tall(from), tall(next))}px`;
      sheet.replaceChildren(next);
      at = to;
      // The page that moves is the one on top: this one going over, or the earlier one coming back.
      this.flipping = this.flip(sheet, ahead ? from : next, ahead ? null : from, widthOf);
      await this.flipping?.done;
      this.flipping = null;
      // A shorter page may end above where the view is: move up to it gently.
      const top = page.scrollTop;
      const over = spare ? top - Math.max(0, page.scrollHeight - spare - page.clientHeight) : 0;
      if (over > 1) await glide(260, (k) => { page.scrollTop = top - over * k; });
      sheet.style.minHeight = '';
    };
    const go = async (to) => {
      want = Math.max(1, Math.min(last, Math.round(to) || 1));
      label();
      this.flipping?.hurry();
      if (busy) return;
      busy = true;
      try {
        while (want !== at && this.el === el) {
          const to = want;
          await draw(to); // never turns to an empty page
          if (this.el === el && want === to) await turnTo(to);
        }
      } finally { busy = false; }
      if (this.el === el) settle();
    };
    leafOf(1);
    sheet.append(leaves.get(1));
    this.redraw = () => { this.flipping?.stop(); clearTimeout(this.later); this.later = setTimeout(settle, 180); };
    new ResizeObserver(() => { if (this.el === el) this.redraw(); }).observe(page); // stays sharp when the window changes
    await draw(1);
    if (this.el !== el || last < 2) return;
    label();
    settle();
    bar.classList.remove('hidden');
    bar.querySelector('span').textContent = `of ${last}`;
    this.turn = (by) => go(want + by);
    box.onchange = () => go(parseInt(box.value, 10) || want);
    box.onfocus = () => box.select();
    box.onkeydown = (e) => { if (e.key === 'Enter') { box.blur(); page.focus(); } };
  }

  // A page that is larger than the screen can be taken hold of and moved with the mouse.
  drag(page) {
    let from = null;
    page.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse' || e.button !== 0 || !page.classList.contains('larger')) return;
      from = { x: e.clientX + page.scrollLeft, y: e.clientY + page.scrollTop };
      page.setPointerCapture(e.pointerId);
      page.classList.add('held');
    });
    page.addEventListener('pointermove', (e) => { if (from) page.scrollTo(from.x - e.clientX, from.y - e.clientY); });
    page.addEventListener('lostpointercapture', () => { from = null; page.classList.remove('held'); });
  }

  // Turns a page about its left edge. It is cut into upright strips, each hinged on the one before, so the
  // paper bends as it goes over. under: the page showing beneath it when it comes back. Returns
  // { done, hurry, stop }: a promise, and ways to finish it sooner or at once.
  flip(sheet, leaf, under, widthOf) {
    const picture = leaf.querySelector('canvas');
    if (still() || !picture) {
      sheet.firstElementChild.animate?.([{ opacity: 0.2 }, { opacity: 1 }], 160);
      return null;
    }
    const N = 20;
    const leftOf = (w) => (sheet.clientWidth - w) / 2;
    // The browser draws the page on whole pixels of the screen; this has to start and end on the same ones.
    const dots = window.devicePixelRatio || 1;
    const snap = (x) => Math.round(x * dots) / dots;
    const edge = sheet.getBoundingClientRect().left;
    const left = snap(edge + leftOf(widthOf(leaf))) - edge;
    const width = snap(edge + leftOf(widthOf(leaf)) + widthOf(leaf)) - edge - left;
    const height = width * (picture.height / picture.width);
    const each = width / N;
    const back = Boolean(under);
    const over = document.createElement('div');
    over.className = 'ho-flip';
    over.setAttribute('aria-hidden', 'true');
    const middle = sheet.parentElement.scrollTop + sheet.parentElement.clientHeight / 2; // seen from where the view is
    over.style.cssText = `left:${left}px;top:0;width:${width}px;height:${height}px;perspective:${Math.max(1400, width * 2.4)}px;perspective-origin:50% ${middle}px`;
    const c = under?.querySelector('canvas');
    if (under) { // it lies there until the page coming back covers it
      const copy = under.cloneNode();
      if (c) copy.append(c);
      copy.classList.add('ho-under');
      copy.style.top = 0;
      copy.style.left = `${leftOf(widthOf(under))}px`;
      sheet.append(copy);
      over.under = copy;
    }
    const shade = document.createElement('div'); // the shadow it throws on the page beneath
    shade.className = 'ho-shade';
    over.append(shade);
    const strips = [];
    let parent = over;
    for (let i = 0; i < N; i++) {
      const s = document.createElement('div');
      s.className = 'ho-strip';
      // Cut at whole pixels, and moved by the transform alone: the browser rounds anything else, and the page
      // would change size as it lifts. Each strip runs one pixel under the next, so no gap shows.
      const x = Math.round(i * each);
      const w = Math.round((i + 1) * each) - x + (i < N - 1 ? 1 : 0);
      const scale = picture.width / width;
      s.style.cssText = `width:${w}px;height:${height}px`;
      const front = document.createElement('canvas');
      front.width = Math.max(1, Math.round(w * scale));
      front.height = picture.height;
      front.getContext('2d').drawImage(picture, x * scale, 0, w * scale, picture.height, 0, 0, front.width, front.height);
      const dark = document.createElement('i'); // shading: from what it is at the hinge
      const next = document.createElement('i'); // to what it is at the next one
      const rear = document.createElement('b');
      s.append(front, dark, next, rear);
      parent.append(s);
      parent = s;
      strips.push({ s, dark, next, rear, from: i ? x - Math.round((i - 1) * each) : 0 });
    }
    sheet.append(over);
    const TIME = 900;
    let before = performance.now();
    let t = 0;
    let speed = 1;
    let frame = 0;
    let ended = null;
    const done = new Promise((resolve) => { ended = resolve; });
    const draw = (p) => { // p: 0 lying flat, 1 turned right over
      const turn = p * 176;
      const bend = Math.sin(Math.PI * p) * 74; // how far the free edge trails behind the spine
      let sum = 0;
      strips.forEach(({ s, dark, rear, from }, i) => {
        const a = i ? -(bend / N) * (1.5 - i / N) * 1.0 : turn + bend * 0.42;
        sum += a;
        s.style.transform = `translateX(${from}px) rotateY(${-a}deg)`;
        const lit = Math.cos((sum * Math.PI) / 180);
        const d = Math.max(0, 0.5 * (1 - lit)).toFixed(3);
        dark.style.opacity = d;
        if (i) strips[i - 1].next.style.opacity = d;
        if (i === N - 1) strips[i].next.style.opacity = d;
        rear.style.filter = `brightness(${(0.72 + 0.28 * Math.abs(lit)).toFixed(3)})`;
      });
      shade.style.opacity = (Math.sin(Math.PI * Math.min(1, p * 1.15)) * 0.55).toFixed(3);
      shade.style.transform = `scaleX(${Math.max(0.02, Math.cos(Math.min(1, p * 1.05) * Math.PI / 2) + 0.12).toFixed(3)})`;
      over.style.opacity = Math.min(1, (1 - p) / 0.22).toFixed(3);
    };
    const stop = () => {
      cancelAnimationFrame(frame);
      leaf.style.visibility = '';
      if (c && !under.querySelector('canvas')) under.append(c); // it may be turned to again
      over.under?.remove();
      over.remove();
      ended();
    };
    const tick = (now) => {
      t += (Math.max(0, now - before) / TIME) * speed;
      before = Math.max(before, now);
      if (t >= 1) { stop(); return; }
      const p = t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
      draw(back ? 1 - p : p);
      frame = requestAnimationFrame(tick);
    };
    if (back) leaf.style.visibility = 'hidden'; // until it has come down
    draw(back ? 1 : 0);
    frame = requestAnimationFrame(tick);
    return { done, stop, hurry: () => { speed = 3; } };
  }

  // Word files and plain text, on a light page. Everything is added as text, never as HTML.
  drawPaper(h) {
    const paper = document.createElement('div');
    paper.className = `ho-sheet ho-paper ${h.kind === 'text' ? 'plain' : ''}`;
    if (h.kind === 'text') paper.textContent = h.text;
    else paper.append(...this.blocks(h.blocks, h.id));
    this.page.replaceChildren(paper);
    this.redraw = () => {};
  }

  blocks(list, id) {
    const make = (tag, cls = '') => { const n = document.createElement(tag); if (cls) n.className = cls; return n; };
    const letter = (n) => String.fromCharCode(97 + ((n - 1) % 26));
    const roman = (n) => [[10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']].reduce((s, [v, r]) => { while (n >= v) { s += r; n -= v; } return s; }, '');
    const mark = (b) => {
      if (!b.ordered) return ['\u2022', '\u25e6', '\u25aa'][b.level % 3];
      const n = { lowerLetter: letter, upperLetter: (x) => letter(x).toUpperCase(), lowerRoman: roman, upperRoman: (x) => roman(x).toUpperCase() }[b.format]?.(b.n) ?? b.n;
      return `${n}.`;
    };
    const fill = (box, runs) => {
      for (const r of runs) {
        if (r.img !== undefined) {
          const img = Object.assign(make('img'), { src: `/api/handouts/${id}/picture/${r.img}`, alt: '', loading: 'lazy' });
          if (r.w) img.style.width = `${r.w}px`;
          box.append(img);
          continue;
        }
        let node = document.createTextNode(r.s);
        const wrap = (tag) => { const n = make(tag); n.append(node); node = n; return n; };
        if (r.sup) wrap('sup');
        if (r.sub) wrap('sub');
        if (r.x) wrap('s');
        if (r.u) wrap('u');
        if (r.i) wrap('em');
        if (r.b) wrap('strong');
        if (r.size || r.color) {
          const s = wrap('span').style;
          if (r.size && box.tagName !== 'H1' && box.tagName !== 'H2' && box.tagName !== 'H3') s.fontSize = `${Math.max(0.7, Math.min(5, r.size / 11))}em`;
          if (r.color && !/^#f[0-9a-f]f[0-9a-f]f/i.test(r.color)) s.color = r.color;
        }
        if (r.href) Object.assign(wrap('a'), { href: r.href, target: '_blank', rel: 'noopener noreferrer' });
        box.append(node);
      }
    };
    return list.map((b) => {
      if (b.t === 'break') return make('hr');
      if (b.t === 'table') {
        const t = make('table');
        for (const row of b.rows) {
          const tr = t.insertRow();
          for (const c of row) { const td = tr.insertCell(); if (c.span > 1) td.colSpan = c.span; td.append(...this.blocks(c.blocks, id)); }
        }
        return t;
      }
      if (b.t === 'li') {
        const li = make('div', 'li');
        li.style.marginLeft = `${b.level * 1.6 + 0.4}em`;
        const dot = make('span');
        dot.textContent = mark(b);
        const text = make('span');
        fill(text, b.runs);
        li.append(dot, text);
        return li;
      }
      const p = make(b.t);
      if (b.align) p.style.textAlign = b.align;
      fill(p, b.runs);
      return p;
    });
  }
}
