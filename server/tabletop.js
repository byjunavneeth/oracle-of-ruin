// Pictures on the tabletop (see public/js/tabletop.js). Kept with the campaign; only the DM changes them.
const ID_RE = /^p_[a-z0-9]{6,32}$/;
const URL_RE = /^\/uploads\/img_[a-f0-9]+\.(png|jpg|webp|gif)$/;
const MAX = 80;

const num = (v, lo, hi, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n * 1e5) / 1e5)) : fallback;
};

function clean(p) {
  if (!ID_RE.test(p?.id || '') || !URL_RE.test(p?.url || '')) return null;
  return { id: p.id, url: p.url, x: num(p.x, 0, 1, 0.5), y: num(p.y, 0, 1, 0.5), w: num(p.w, 0.005, 6, 0.3), h: num(p.h, 0.005, 6, 0.3),
    rot: ((num(p.rot, -3600, 3600, 0) % 360) + 360) % 360, fx: Boolean(p.fx), fy: Boolean(p.fy) };
}

// tell(message, exceptSender): to everyone in the campaign.
export function changeTabletop(campaign, msg, { save, tell }) {
  const list = (campaign.tabletop ||= []);
  if (msg.op === 'put') {
    const prop = clean(msg.prop);
    if (!prop) throw new Error('That picture could not be placed.');
    const i = list.findIndex((p) => p.id === prop.id);
    if (i < 0 && list.length >= MAX) {
      tell({ type: 'props', props: list });
      throw new Error(`The tabletop holds up to ${MAX} pictures.`);
    }
    if (i < 0) { if (msg.live) return; list.push(prop); } else list[i] = prop; // removed while it was being dragged elsewhere: stays removed
    if (!msg.live) save();
    tell({ type: 'prop', prop }, true);
  } else if (msg.op === 'remove') {
    campaign.tabletop = list.filter((p) => p.id !== msg.id);
    save();
    tell({ type: 'props', props: campaign.tabletop });
  } else if (msg.op === 'order' && Array.isArray(msg.ids)) {
    const at = new Map(msg.ids.slice(0, MAX).map((id, i) => [String(id), i]));
    campaign.tabletop = [...list].sort((a, b) => (at.get(a.id) ?? MAX) - (at.get(b.id) ?? MAX));
    save();
    tell({ type: 'props', props: campaign.tabletop });
  }
}
