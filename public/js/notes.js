// The DM's notes on the battle map: a marker each, whose text opens beside it. Players never get them
// (the server leaves them out). These methods are mixed into CombatBoard.
import { icon } from './icons.js';

const PAPER = '#f4ead7';
const MAX_TEXT = 4000;
const newId = (prefix) => `${prefix}${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
const clampTo = (v, max) => Math.round(Math.max(0, Math.min(max, v)) * 10) / 10;

export const mapNotes = {
  get noteBox() { return this.root.querySelector('.cb-cue'); },
  findNote(id) { return this.noteDraft?.id === id ? this.noteDraft : this.state?.notes?.find((n) => n.id === id); },

  // =========================================================================
  // Placing: the toolbar button, then a tap on the map
  // =========================================================================

  aimNote(on = !this.notePlacing) {
    if (on) this.setTool('move'); // puts away drawing, walls and an effect being aimed
    if (on && this.aim) this.stopAim();
    this.notePlacing = on;
    this.root.querySelector('[data-act="note"]')?.classList.toggle('on', on);
    this.canvas.dataset.tool = on ? 'pen' : this.tool; // crosshair
    if (on) { this.closePop(); this.ctx.toast('Tap the map where the note goes.'); }
  },

  hitNote(sx, sy, touch = false) {
    if (!this.isDM || this.wallTool) return null;
    let best = null;
    for (const n of this.state.notes || []) {
      const p = this.toScreen(n.x, n.y);
      const d = Math.hypot(sx - p.x, sy - p.y);
      if (d <= (touch ? 22 : 13) && (!best || d < best.d)) best = { n, d };
    }
    return best?.n || null;
  },

  noteMove(gs, w, p) {
    if (Math.hypot(p.x - gs.start.x, p.y - gs.start.y) > 6) gs.moved = true;
    if (!gs.moved || gs.place) return;
    gs.at = { x: clampTo(w.x, this.state.board.w), y: clampTo(w.y, this.state.board.h) };
    this.dirty = true;
  },

  noteUp(gs, cancelled) {
    this.dirty = true;
    if (cancelled) return;
    if (gs.place) {
      this.aimNote(false);
      const w = this.toWorld(gs.start.x, gs.start.y);
      this.noteDraft = { id: newId('n_'), x: clampTo(w.x, this.state.board.w), y: clampTo(w.y, this.state.board.h), text: '' };
      this.openNote(this.noteDraft.id, true);
      return;
    }
    const note = this.findNote(gs.id);
    if (!note) return;
    if (gs.at) {
      const from = { ...note };
      this.putNote({ ...note, ...gs.at });
      this.record('Move note', () => { const now = this.findNote(gs.id); if (now) this.putNote({ ...now, x: from.x, y: from.y }); });
    } else if (!gs.wasOpen) this.openNote(gs.id);
  },

  // =========================================================================
  // Changes: shown at once, then sent
  // =========================================================================

  putNote(note) {
    const list = this.state.notes ||= [];
    const i = list.findIndex((n) => n.id === note.id);
    if (i < 0) list.push(note);
    else list[i] = note;
    this.send('note', { note });
    this.dirty = true;
  },

  dropNote(id) {
    this.state.notes = (this.state.notes || []).filter((n) => n.id !== id);
    this.send('noteRemove', { id });
    this.dirty = true;
  },

  removeNote(id) {
    const note = this.state.notes?.find((n) => n.id === id);
    if (!note) return;
    this.dropNote(id);
    this.record('Remove note', () => this.putNote(note));
  },

  // =========================================================================
  // The text beside the marker
  // =========================================================================

  openNote(id, edit = false) {
    const note = this.findNote(id);
    if (!note) return;
    this.closePop();
    this.noteOpen = id;
    const box = this.noteBox;
    box.innerHTML = `${edit ? `<textarea maxlength="${MAX_TEXT}" rows="4" placeholder="Note for yourself" aria-label="Note"></textarea>` : '<div class="cb-cue-text" tabindex="0"></div>'}
      <div class="cb-cue-acts">
        ${edit ? '' : `<button type="button" data-cue="edit" title="Edit note" aria-label="Edit note">${icon('pencil')}</button>`}
        <button type="button" data-cue="remove" title="Remove note" aria-label="Remove note">${icon('trash')}</button>
        <button type="button" data-cue="close" title="Close" aria-label="Close">${icon('close')}</button>
      </div>`;
    box.classList.remove('hidden');
    const area = box.querySelector('textarea');
    if (area) {
      area.value = note.text;
      const grow = () => { area.style.height = 'auto'; area.style.height = `${Math.min(area.scrollHeight + 2, 260)}px`; this.placeNote(); };
      area.addEventListener('input', grow);
      grow();
      area.focus({ preventScroll: true });
      area.setSelectionRange(area.value.length, area.value.length);
    } else box.querySelector('.cb-cue-text').textContent = note.text;
    this.placeNote();
    this.dirty = true;
  },

  // Closes the box and keeps what was typed. A note without text is taken away.
  closeNote({ keep = true } = {}) {
    const id = this.noteOpen;
    if (!id) return;
    const area = this.noteBox?.querySelector('textarea');
    const text = area?.value.trim();
    const note = this.findNote(id);
    const isNew = this.noteDraft?.id === id;
    this.noteOpen = null;
    this.noteDraft = null;
    this.noteBox?.classList.add('hidden');
    this.dirty = true;
    if (!keep || !area || !note || text === note.text) return;
    if (!text) { this.removeNote(id); return; }
    this.putNote({ ...note, text });
    this.record(isNew ? 'Add note' : 'Edit note', () => {
      if (isNew) this.dropNote(id);
      else { const now = this.findNote(id); if (now) this.putNote({ ...now, text: note.text }); }
    });
  },

  // Beside the marker, and along with it when the map moves.
  placeNote() {
    const box = this.noteBox;
    const note = this.noteOpen && this.findNote(this.noteOpen);
    if (!note || box.classList.contains('hidden')) return;
    const p = this.toScreen(note.x, note.y);
    const w = box.offsetWidth;
    const h = box.offsetHeight;
    const top0 = this.isPhone() ? this.root.querySelector('.cb-tools').getBoundingClientRect().bottom - this.root.getBoundingClientRect().top + 8 : 8;
    const low = this.ch - h - 84; // clear of the dice bar
    const fit = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    let x = p.x + 18;
    let y = p.y - 14;
    if (x + w > this.cw - 8) x = p.x - 18 - w;
    if (x < 8) { // no room on either side: below it, or above
      x = fit(p.x - w / 2, 8, this.cw - w - 8);
      y = p.y + 18 <= low ? p.y + 18 : p.y - 18 - h;
    }
    box.style.left = `${fit(x, 8, Math.max(8, this.cw - w - 8))}px`;
    box.style.top = `${fit(y, top0, Math.max(top0, low))}px`;
  },

  wireNotes() {
    const box = this.noteBox;
    if (!box) return;
    box.addEventListener('click', (e) => {
      const act = e.target.closest('[data-cue]')?.dataset.cue;
      const id = this.noteOpen;
      if (act === 'edit') this.openNote(id, true);
      if (act === 'close') this.closeNote();
      if (act === 'remove') { this.closeNote({ keep: false }); this.removeNote(id); }
    });
    box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); this.closeNote(); } });
    // One press anywhere else closes it.
    document.addEventListener('pointerdown', (e) => {
      if (!this.noteOpen || box.contains(e.target)) return;
      this.noteShut = { id: this.noteOpen, at: e.timeStamp };
      this.closeNote();
    }, true);
    // A tap that just opened the box must not take the keyboard away from it again.
    this.canvas.addEventListener('mousedown', (e) => { if (this.noteOpen) e.preventDefault(); });
  },

  // New notes from the server.
  setNotes(notes) {
    this.state.notes = notes || [];
    if (this.noteOpen && !this.findNote(this.noteOpen)) this.closeNote({ keep: false });
    else if (this.noteOpen) {
      const shown = this.noteBox.querySelector('.cb-cue-text');
      if (shown) shown.textContent = this.findNote(this.noteOpen).text;
    }
    this.dirty = true;
  },

  drawNotes(g) {
    const held = this.gesture?.kind === 'note' ? this.gesture : null;
    for (const n of [...(this.state.notes || []), ...(this.noteDraft ? [this.noteDraft] : [])]) {
      const { x, y } = (held?.id === n.id && held.at) || n;
      this.wallBadge(g, [x, y], PAPER, 'note', this.noteOpen !== n.id);
    }
  }
};

