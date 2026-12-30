// The crop window shown after picking a picture for the board or the tabletop.
import { icon } from './icons.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const MAX_SIDE = 6000; // of the cropped picture; phones cannot make much larger ones
const HANDLES = [['nw', 'top left corner'], ['n', 'top edge'], ['ne', 'top right corner'], ['e', 'right edge'],
  ['se', 'bottom right corner'], ['s', 'bottom edge'], ['sw', 'bottom left corner'], ['w', 'left edge']];

const load = (url) => new Promise((resolve, reject) => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = () => reject(new Error('That file could not be read as an image.'));
  img.src = url;
});

// Is any of it see-through? Looked up on a small copy.
function seeThrough(canvas) {
  const c = document.createElement('canvas');
  c.width = Math.min(256, canvas.width);
  c.height = Math.min(256, canvas.height);
  const g = c.getContext('2d');
  g.drawImage(canvas, 0, 0, c.width, c.height);
  const { data } = g.getImageData(0, 0, c.width, c.height);
  for (let i = 3; i < data.length; i += 4) if (data[i] < 250) return true;
  return false;
}

async function cut(img, file, { x, y, w, h }) {
  const k = Math.min(1, MAX_SIDE / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * k));
  canvas.height = Math.max(1, Math.round(h * k));
  const g = canvas.getContext('2d');
  if (!g) throw new Error('This device could not crop the picture. Try it uncropped.');
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, x, y, w, h, 0, 0, canvas.width, canvas.height);
  const png = file.type !== 'image/jpeg' && seeThrough(canvas);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, png ? 'image/png' : 'image/jpeg', 0.94));
  if (!blob) throw new Error('This device could not crop the picture. Try it uncropped.');
  return new File([blob], png ? 'cropped.png' : 'cropped.jpg', { type: blob.type });
}

// Resolves the cropped file, the file itself when nothing was cut off, or null when cancelled.
// openModal comes from app.js.
export async function cropImage(file, { openModal, confirm = 'Insert' }) {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new Error('Please choose a PNG, JPEG, WebP or GIF image.');
  const url = URL.createObjectURL(file);
  let img;
  try { img = await load(url); } catch (err) { URL.revokeObjectURL(url); throw err; }
  const W = img.naturalWidth;
  const H = img.naturalHeight;
  if (!W || !H) { URL.revokeObjectURL(url); throw new Error('That image could not be read.'); }

  return new Promise((resolve, reject) => {
    let answered = false;
    const m = openModal(`
      <h2>Crop Picture</h2>
      <div class="crop-stage"><div class="crop-pic" style="aspect-ratio:${W}/${H};width:min(100%, calc(var(--crop-h) * ${W / H}))">
        <img src="${url}" alt="" draggable="false" />
        <div class="crop-shade"><i></i></div>
        <div class="crop-box" tabindex="0" role="group" aria-label="Part to keep. Arrow keys move it.">
          ${HANDLES.map(([h, label]) => `<button type="button" class="crop-h crop-${h}" data-h="${h}" aria-label="Move the ${label} with the arrow keys"></button>`).join('')}
        </div>
      </div></div>
      <div class="crop-tools">
        <div class="cb-seg" role="group" aria-label="Shape">
          ${[['free', 'Free'], ['square', 'Square'], ['same', 'Same shape']].map(([k, l]) => `<button type="button" data-shape-of="${k}">${l}</button>`).join('')}
        </div>
        <button type="button" class="btn sm ghost" data-all>${icon('undo')} Whole picture</button>
        <span class="crop-size" data-size aria-live="polite"></span>
      </div>
      <p class="cb-note">Drag over the part to keep, then adjust its edges.${file.type === 'image/gif' ? ' A cropped GIF no longer moves.' : ''}</p>
      <div class="error-text" data-err></div>
      <div class="footer">
        <button type="button" class="btn ghost" data-close>Cancel</button>
        <button type="button" class="btn primary" data-ok>${icon('check')} <span></span></button>
      </div>`, { onClose: () => { URL.revokeObjectURL(url); if (!answered) resolve(null); } });
    const $ = (sel) => m.el.querySelector(sel);
    m.el.querySelector('.modal').classList.add('crop-modal');
    const pic = $('.crop-pic');
    const boxEl = $('.crop-box');
    let box = { x: 0, y: 0, w: W, h: H };
    let shape = 'free';

    const whole = () => box.w >= W - 0.5 && box.h >= H - 0.5;
    const ratio = () => (shape === 'square' ? 1 : shape === 'same' ? W / H : 0);
    const scale = () => pic.clientWidth / W || 1; // screen pixels per picture pixel
    const paint = () => {
      const css = `left:${(box.x / W) * 100}%;top:${(box.y / H) * 100}%;width:${(box.w / W) * 100}%;height:${(box.h / H) * 100}%`;
      boxEl.style.cssText = css;
      $('.crop-shade i').style.cssText = css;
      pic.classList.toggle('whole', whole());
      pic.classList.toggle('locked', shape !== 'free');
      $('[data-size]').textContent = `${Math.round(box.w)} × ${Math.round(box.h)} pixels`;
      $('[data-all]').disabled = whole();
      $('[data-ok] span').textContent = whole() ? confirm : `Crop and ${confirm.toLowerCase()}`;
      m.el.querySelectorAll('[data-shape-of]').forEach((b) => {
        b.classList.toggle('on', b.dataset.shapeOf === shape);
        b.setAttribute('aria-pressed', String(b.dataset.shapeOf === shape));
      });
    };

    const put = ({ x, y, w, h }) => {
      const bw = clamp(w, 1, W);
      const bh = clamp(h, 1, H);
      box = { x: clamp(x, 0, W - bw), y: clamp(y, 0, H - bh), w: bw, h: bh };
      paint();
    };

    // The box `from` with the side or corner `h` (a compass name) pulled to px, py.
    const pull = (from, h, px, py) => {
      const min = 18 / scale();
      const minW = Math.min(W, min);
      const minH = Math.min(H, min);
      const west = h.includes('w');
      const north = h.includes('n');
      const ax = west ? from.x + from.w : from.x; // the opposite side stays
      const ay = north ? from.y + from.h : from.y;
      const roomW = west ? ax : W - ax;
      const roomH = north ? ay : H - ay;
      let w = /[we]/.test(h) ? clamp(west ? ax - px : px - ax, minW, Math.max(minW, roomW)) : from.w;
      let hh = /[ns]/.test(h) ? clamp(north ? ay - py : py - ay, minH, Math.max(minH, roomH)) : from.h;
      const r = ratio();
      if (r) {
        w = Math.min(Math.max(w, hh * r), Math.max(minW, roomW), Math.max(minH, roomH) * r);
        hh = w / r;
      }
      put({ x: west ? ax - w : ax, y: north ? ay - hh : ay, w, h: hh });
    };

    let drag = null;
    const at = (e) => {
      const r = pic.getBoundingClientRect();
      return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
    };
    const stage = $('.crop-stage');
    stage.addEventListener('pointerdown', (e) => {
      if (e.button || drag) return;
      const p = at(e);
      const h = e.target.closest('[data-h]')?.dataset.h;
      const inside = p.x >= box.x && p.x <= box.x + box.w && p.y >= box.y && p.y <= box.y + box.h;
      const start = { id: e.pointerId, sx: e.clientX, sy: e.clientY, p, from: { ...box } };
      if (h) {
        const hx = h.includes('w') ? box.x : box.x + box.w;
        const hy = h.includes('n') ? box.y : box.y + box.h;
        drag = { ...start, h, dx: hx - p.x, dy: hy - p.y };
      } else if (inside && !whole()) drag = { ...start, move: true };
      else drag = { ...start, p: { x: clamp(p.x, 0, W), y: clamp(p.y, 0, H) }, fresh: true }; // a new box
      stage.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    stage.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const p = at(e);
      if (drag.h) return pull(drag.from, drag.h, p.x + drag.dx, p.y + drag.dy);
      if (drag.move) return put({ ...drag.from, x: drag.from.x + p.x - drag.p.x, y: drag.from.y + p.y - drag.p.y });
      if (!drag.going && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 6) return undefined; // only a tap so far
      drag.going = true;
      return pull({ ...drag.p, w: 0, h: 0 }, `${p.y < drag.p.y ? 'n' : 's'}${p.x < drag.p.x ? 'w' : 'e'}`, p.x, p.y);
    });
    const end = (e) => { if (drag?.id === e.pointerId) drag = null; };
    stage.addEventListener('pointerup', end);
    stage.addEventListener('pointercancel', end);

    boxEl.addEventListener('keydown', (e) => {
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!d) return;
      e.preventDefault();
      const step = e.shiftKey ? 1 : Math.max(1, Math.round(Math.max(W, H) / 200));
      const h = e.target.dataset.h;
      if (!h) return put({ ...box, x: box.x + d[0] * step, y: box.y + d[1] * step });
      return pull(box, h, (h.includes('w') ? box.x : box.x + box.w) + d[0] * step, (h.includes('n') ? box.y : box.y + box.h) + d[1] * step);
    });

    m.el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-shape-of]');
      if (b) {
        shape = b.dataset.shapeOf;
        const r = ratio();
        if (!r) return paint();
        const w = Math.min(box.w, box.h * r);
        return put({ x: box.x + (box.w - w) / 2, y: box.y + (box.h - w / r) / 2, w, h: w / r });
      }
      if (e.target.closest('[data-all]')) { shape = 'free'; return put({ x: 0, y: 0, w: W, h: H }); }
      return undefined;
    });
    const ok = $('[data-ok]');
    ok.addEventListener('click', async () => {
      if (ok.disabled) return;
      ok.disabled = true;
      try {
        const x = Math.round(box.x);
        const y = Math.round(box.y);
        const out = whole() ? file : await cut(img, file, { x, y, w: clamp(Math.round(box.w), 1, W - x), h: clamp(Math.round(box.h), 1, H - y) });
        if (!m.el.isConnected) return; // cancelled meanwhile
        answered = true;
        resolve(out);
        m.close();
      } catch (err) {
        ok.disabled = false;
        $('[data-err]').textContent = err.message;
      }
    });
    paint();
    ok.focus({ preventScroll: true });
    if (!m.el.isConnected) reject(new Error('The crop window could not open.'));
  });
}
