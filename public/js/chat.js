// The table's chat, on the left beside the roll history. Everyone in the campaign sees every message.
import { icon } from './icons.js';

const URL_RE = /(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]])/g;
const colorOf = (from) => (from.color == null || from.isDM ? '' : `chat-c${from.color}`);
const GROUP_MS = 5 * 60 * 1000; // messages this close together from one person share a heading
const MAX = 200;
const POPS = 3; // notifications on screen at once
const POP_MS = 10_000;

export class Chat {
  // pops: where notifications go. ctx: { esc, linkDice, api, toast, send, confirm, store, me() -> { id, dm },
  //   seenKey(), muted(), nameOf(from), onUnread(count), onOpen() }
  constructor(root, pops, ctx) {
    this.root = root;
    this.pops = pops;
    this.ctx = ctx;
    this.messages = [];
    this.open = false;
    root.innerHTML = `<ol class="chat-list" role="log" aria-label="Chat messages" tabindex="0"></ol>
      <button type="button" class="chat-new hidden">New messages</button>
      <div class="chat-editing hidden"><span>Editing your message</span><button type="button" class="icon-btn sm ghost" title="Cancel (Esc)" aria-label="Cancel editing">${icon('close')}</button></div>
      <form class="chat-form">
        <textarea class="input" rows="1" maxlength="2000" placeholder="Message" aria-label="Message to everyone" enterkeyhint="send"></textarea>
        <button class="icon-btn" title="Send" aria-label="Send">${icon('send')}</button>
      </form>`;
    this.list = root.querySelector('.chat-list');
    this.newer = root.querySelector('.chat-new');
    this.input = root.querySelector('textarea');
    root.querySelector('form').onsubmit = (e) => { e.preventDefault(); this.submit(); };
    this.input.onkeydown = (e) => {
      if (e.key === 'Escape' && this.editing) { e.stopPropagation(); this.edit(null); return; }
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
      e.preventDefault();
      this.submit();
    };
    this.input.oninput = () => this.fit();
    this.newer.onclick = () => this.toEnd();
    this.list.onscroll = () => { if (this.atEnd()) this.seen(); };
    this.editBar = root.querySelector('.chat-editing');
    this.editBar.querySelector('button').onclick = () => this.edit(null);
    this.list.onclick = (e) => {
      const b = e.target.closest('[data-chat]');
      const li = e.target.closest('.chat-msg');
      if (b?.dataset.chat === 'edit') return this.edit(li.dataset.id);
      if (b) return this.remove(li.dataset.id);
      // On a touch screen, tapping a message brings up its buttons.
      const on = li && !e.target.closest('a, .roll-link') && !li.classList.contains('picked');
      this.list.querySelector('.picked')?.classList.remove('picked');
      if (on) li.classList.add('picked');
      return undefined;
    };
    pops.onclick = (e) => {
      const pop = e.target.closest('.chat-pop');
      if (!pop) return;
      if (e.target.closest('.chat-pop-x')) pop.remove(); else ctx.onOpen();
    };
    document.addEventListener('visibilitychange', () => { if (this.atEnd()) this.seen(); });
    // The panel changed size (the phone's keyboard, a longer message being written): stay at the end.
    new ResizeObserver(() => { if (this.stuck) this.list.scrollTop = this.list.scrollHeight; }).observe(this.list);
  }

  // A seat was taken at the table.
  start() {
    this.messages = [];
    this.closePops();
    this.edit(null);
    this.input.value = '';
    this.fit();
    this.draw();
    this.count();
    return this.load();
  }

  async load() {
    const key = this.ctx.seenKey();
    try {
      const { messages } = await this.ctx.api('/api/chat');
      if (key !== this.ctx.seenKey()) return; // another seat was taken meanwhile
      // Anything that arrived while this was loading is newer than all of it.
      const known = new Set(messages.map((m) => m.id));
      const last = messages.at(-1)?.at || 0;
      const stuck = !this.messages.length || this.atEnd();
      this.messages = [...messages, ...this.messages.filter((m) => !known.has(m.id) && m.at > last)].slice(-MAX);
      this.draw();
      if (stuck) this.toEnd();
      this.count();
    } catch { /* the next connection loads it again */ }
  }

  submit() {
    const text = this.input.value.trim();
    if (this.editing) return this.saveEdit(text);
    if (!text || !this.ctx.send({ type: 'chat', text })) return undefined; // not connected: the text stays
    this.input.value = '';
    this.fit();
    this.stuck = true;
    return undefined;
  }

  // Puts one of your messages in the box to change it; null goes back to what was being written.
  edit(id) {
    const m = id && this.messages.find((x) => x.id === id);
    if (!m && !this.editing) return;
    if (!this.editing) this.draft = this.input.value;
    this.editing = m ? id : null;
    this.input.value = m ? m.text : this.draft;
    this.editBar.classList.toggle('hidden', !m);
    this.list.querySelector('.picked')?.classList.remove('picked');
    for (const li of this.list.querySelectorAll('.chat-msg')) li.classList.toggle('editing', li.dataset.id === this.editing);
    this.fit();
    if (m) this.input.focus({ preventScroll: true });
  }

  async saveEdit(text) {
    const id = this.editing;
    if (!text) { this.ctx.toast('A message cannot be empty. Delete it instead.', 'error'); return; }
    try {
      await this.ctx.api(`/api/chat/${encodeURIComponent(id)}`, { method: 'PUT', body: { text } });
      if (this.editing === id) this.edit(null);
    } catch (e) { this.ctx.toast(e.message, 'error'); }
  }

  // Someone changed a message.
  edited(id, text) {
    const i = this.messages.findIndex((m) => m.id === id);
    if (i < 0) return;
    this.messages[i] = { ...this.messages[i], text, edited: true };
    const li = [...this.list.children].find((el) => el.dataset.id === id);
    if (li) li.outerHTML = this.item(this.messages[i], this.messages[i - 1]);
    const pop = this.popOf(id);
    if (pop) pop.querySelector('.chat-pop-text').textContent = text;
    if (this.stuck) this.list.scrollTop = this.list.scrollHeight;
  }

  // ---- notifications ----
  popOf(id) { return [...this.pops.children].find((p) => p.dataset.id === id); }

  notify(m) {
    if (this.open || this.isMine(m) || this.ctx.muted()) return;
    const { esc } = this.ctx;
    const pop = document.createElement('div');
    pop.className = `chat-pop frame slim ${colorOf(m.from)}`;
    pop.dataset.id = m.id;
    pop.innerHTML = `<button type="button" class="chat-pop-open" title="Open chat"><b>${icon('speech')}<span>${esc(this.ctx.nameOf(m.from))}</span></b><span class="chat-pop-text">${esc(m.text)}</span></button>
      <button type="button" class="chat-pop-x" title="Close" aria-label="Close notification">${icon('close')}</button>`;
    this.pops.append(pop);
    while (this.pops.children.length > POPS) this.pops.firstElementChild.remove();
    // Goes away by itself, but not while it is being looked at.
    const wait = () => { pop.timer = setTimeout(() => { if (pop.matches(':hover, :focus-within')) wait(); else pop.remove(); }, POP_MS); };
    wait();
  }

  closePops() { this.pops.replaceChildren(); }

  add(message) {
    if (this.messages.some((m) => m.id === message.id)) return;
    const stay = this.atEnd() || this.isMine(message);
    const before = this.messages.at(-1);
    this.messages.push(message);
    if (this.messages.length > MAX) this.messages.shift();
    if (!before) this.list.innerHTML = '';
    this.list.insertAdjacentHTML('beforeend', this.item(message, before));
    if (this.list.children.length > MAX) this.list.firstElementChild.remove();
    if (stay) this.toEnd();
    else if (this.open) this.newer.classList.remove('hidden');
    this.notify(message);
    this.count();
  }

  removed(id) {
    this.messages = id ? this.messages.filter((m) => m.id !== id) : [];
    if (id) this.popOf(id)?.remove(); else this.closePops();
    if (this.editing && (!id || id === this.editing)) this.edit(null);
    const top = this.list.scrollTop;
    this.draw();
    this.list.scrollTop = top;
    this.count();
  }

  async remove(id) {
    if (!await this.ctx.confirm('Delete Message', 'Delete this message for everyone?', { confirmText: 'Delete', danger: true })) return;
    try { await this.ctx.api(`/api/chat/${encodeURIComponent(id)}`, { method: 'DELETE' }); } catch (e) { this.ctx.toast(e.message, 'error'); }
  }

  async clear() {
    if (!await this.ctx.confirm('Clear Chat', 'Delete every chat message in this campaign for everyone?', { confirmText: 'Clear', danger: true })) return;
    try { await this.ctx.api('/api/chat', { method: 'DELETE' }); } catch (e) { this.ctx.toast(e.message, 'error'); }
  }

  // The chat came into view, or was put away.
  show(open, focus = false) {
    const opened = open && !this.open;
    this.open = open;
    if (opened) { this.closePops(); this.toEnd(); }
    if (open && focus) this.input.focus({ preventScroll: true });
  }

  // ---- drawing ----
  isMine(m) { const me = this.ctx.me(); return m.from.playerId === me.id && m.from.isDM === me.dm; }

  item(m, before) {
    const { esc, linkDice } = this.ctx;
    const mine = this.isMine(m);
    const same = before && before.from.playerId === m.from.playerId && before.from.characterName === m.from.characterName
      && before.from.isDM === m.from.isDM && m.at - before.at < GROUP_MS;
    const d = new Date(m.at);
    const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const day = d.toDateString() === new Date().toDateString() ? '' : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, `;
    // Every other piece is a link; the rest is plain text with rollable dice.
    const text = m.text.split(URL_RE).map((part, i) => (i % 2
      ? `<a href="${esc(part)}" target="_blank" rel="noopener noreferrer">${esc(part)}</a>` : linkDice(esc(part)))).join('');
    return `<li class="chat-msg ${colorOf(m.from)} ${mine ? 'mine' : ''} ${m.from.isDM ? 'dm' : ''} ${same ? 'same' : ''} ${this.editing === m.id ? 'editing' : ''}" data-id="${esc(m.id)}">
      ${same ? '' : `<div class="who"><span title="${esc(m.from.playerName)}">${esc(this.ctx.nameOf(m.from))}</span><time>${esc(day + time)}</time></div>`}
      <div class="text">${text}${m.edited ? ' <small>(edited)</small>' : ''}</div>
      ${mine || this.ctx.me().dm ? `<div class="chat-acts">
        ${mine ? `<button type="button" data-chat="edit" title="Edit message" aria-label="Edit message">${icon('pen')}</button>` : ''}
        <button type="button" data-chat="del" title="Delete message" aria-label="Delete message">${icon('trash')}</button></div>` : ''}
    </li>`;
  }

  draw() {
    this.list.innerHTML = this.messages.length
      ? this.messages.map((m, i) => this.item(m, this.messages[i - 1])).join('')
      : '<li class="empty">No messages yet.</li>';
  }

  fit() {
    this.input.style.height = 'auto';
    this.input.style.height = `${Math.min(this.input.scrollHeight + 2, 140)}px`;
  }

  // ---- what has been read ----
  atEnd() { return this.stuck = this.list.scrollHeight - this.list.scrollTop - this.list.clientHeight < 40; }

  toEnd() {
    this.stuck = true;
    this.list.scrollTop = this.list.scrollHeight;
    this.seen();
  }

  seen() {
    if (!this.open || document.hidden) return;
    this.newer.classList.add('hidden');
    const last = this.messages.at(-1)?.at;
    if (last && last > this.ctx.store.get(this.ctx.seenKey(), 0)) this.ctx.store.set(this.ctx.seenKey(), last);
    this.count();
  }

  count() {
    const since = this.ctx.store.get(this.ctx.seenKey(), 0);
    this.ctx.onUnread(this.messages.filter((m) => m.at > since && !this.isMine(m)).length);
  }
}
