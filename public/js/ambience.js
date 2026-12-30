// Ambient sounds the app knows by name. They are real recordings and music that are kept out of the code
// download; CREDITS.txt in public/sounds/recorded says whose. The server offers only the files it finds there.
//
// Each has a bed that loops, and some have moments: a howl, a creak, a drip. The moments are kept out of the
// loop and played now and then, never at the same time, pitch or place twice, so nothing is heard to repeat.
// gap: seconds between two of them, from and to.

const FILES = '/sounds/recorded/';

// The sections of the DM's list, top to bottom. A sound's `at` is the id of a part, or of a section.
export const SECTIONS = [
  { id: 'exploration', name: 'Exploration', parts: [['travel', 'Travel'], ['mystery', 'Mystery'], ['sacred', 'Sacred'], ['unease', 'Unease'], ['sorrow', 'Sorrow']] },
  { id: 'combat', name: 'Combat', parts: [['heroic', 'Heroic'], ['intense', 'Intense'], ['tense', 'Tense'], ['boss', 'Boss'], ['downfall', 'Downfall']] },
  { id: 'ambience', name: 'Ambience', parts: [['weather', 'Weather'], ['wilds', 'Wilds'], ['places', 'Places'], ['dread', 'Dread']] }
].map((s) => ({ ...s, parts: s.parts.map(([id, name]) => ({ id, name })) }));

export const AMBIENCE = [
  { id: 'angevin', name: 'Angevin', at: 'travel' },
  { id: 'the-pyre', name: 'The Pyre', at: 'travel' },
  { id: 'moorland', name: 'Moorland', at: 'travel' },
  { id: 'lost-frontier', name: 'Lost Frontier', at: 'mystery' },
  { id: 'lightless-dawn', name: 'Lightless Dawn', at: 'mystery' },
  { id: 'this-house', name: 'This House', at: 'mystery' },
  { id: 'ghost-processional', name: 'Ghost Processional', at: 'mystery' },
  { id: 'organ', name: 'Pipe organ', at: 'sacred' },
  { id: 'choir', name: 'Chanting choir', at: 'sacred' },
  { id: 'vigil', name: 'Night vigil', at: 'sacred' },
  { id: 'horrors', name: 'Uneasy strings', at: 'unease' },
  { id: 'musicbox', name: 'Dark lullaby', at: 'unease' },
  { id: 'beyond', name: 'Music box', at: 'unease' },
  { id: 'strings', name: 'Low strings', at: 'sorrow' },
  { id: 'heavy-heart', name: 'Heavy Heart', at: 'sorrow' },
  { id: 'five-armies', name: 'Five Armies', at: 'heroic' },
  { id: 'full-on', name: 'Full On', at: 'heroic' },
  { id: 'crusade', name: 'Crusade', at: 'heroic' },
  { id: 'strength-of-the-titans', name: 'Strength of the Titans', at: 'heroic' },
  { id: 'rynos-theme', name: 'Rynos Theme', at: 'heroic' },
  { id: 'clash-defiant', name: 'Clash Defiant', at: 'intense' },
  { id: 'corruption', name: 'Corruption', at: 'intense' },
  { id: 'death-and-axes', name: 'Death and Axes', at: 'intense' },
  { id: 'volatile-reaction', name: 'Volatile Reaction', at: 'intense' },
  { id: 'all-this', name: 'All This', at: 'intense' },
  { id: 'the-descent', name: 'The Descent', at: 'intense' },
  { id: 'drums-of-the-deep', name: 'Drums of the Deep', at: 'tense' },
  { id: 'oppressive-gloom', name: 'Oppressive Gloom', at: 'tense' },
  { id: 'the-escalation', name: 'The Escalation', at: 'tense' },
  { id: 'minima', name: 'Minima', at: 'tense' },
  { id: 'satiate-only-strings', name: 'Satiate', at: 'tense' },
  { id: 'final-battle-of-the-dark-wizards', name: 'Final Battle of the Dark Wizards', at: 'boss' },
  { id: 'final-count', name: 'Final Count', at: 'boss' },
  { id: 'halls-of-the-undead', name: 'Halls of the Undead', at: 'boss' },
  { id: 'industrial-revolution', name: 'Industrial Revolution', at: 'boss' },
  { id: 'black-vortex', name: 'Black Vortex', at: 'boss' },
  { id: 'death-of-kings', name: 'Death of Kings', at: 'downfall' },
  { id: 'hero-down', name: 'Hero Down', at: 'downfall' },
  { id: 'for-the-fallen', name: 'For the Fallen', at: 'downfall' },
  { id: 'funeral-march-for-brass', name: 'Funeral March for Brass', at: 'downfall' },
  { id: 'dark-times', name: 'Dark Times', at: 'downfall' },
  { id: 'rain', name: 'Rain', at: 'weather' },
  { id: 'storm', name: 'Thunderstorm', at: 'weather', moments: 10, gap: [14, 40] },
  { id: 'wind', name: 'Howling wind', at: 'weather' },
  { id: 'blizzard', name: 'Blizzard', at: 'weather' },
  { id: 'forest', name: 'Night forest', at: 'wilds', moments: 7, gap: [12, 36] },
  { id: 'wolves', name: 'Wolves', at: 'wilds', moments: 11, gap: [10, 34] },
  { id: 'crows', name: 'Ravens', at: 'wilds', moments: 11, gap: [5, 20] },
  { id: 'swamp', name: 'Swamp', at: 'wilds', moments: 8, gap: [5, 18] },
  { id: 'lake', name: 'Lake shore', at: 'wilds' },
  { id: 'village', name: 'Deserted village', at: 'places', moments: 8, gap: [10, 30] },
  { id: 'house', name: 'Haunted house', at: 'places', moments: 13, gap: [9, 28] },
  { id: 'castle', name: 'Castle halls', at: 'places', moments: 11, gap: [12, 36] },
  { id: 'crypt', name: 'Crypt', at: 'places', moments: 9, gap: [9, 28] },
  { id: 'dungeon', name: 'Dungeon', at: 'places', moments: 12, gap: [9, 28] },
  { id: 'fire', name: 'Fireplace', at: 'places' },
  { id: 'tolling', name: 'Church bell', at: 'places' },
  { id: 'whispers', name: 'Whispers', at: 'dread' },
  { id: 'heart', name: 'Heartbeat', at: 'dread' },
  { id: 'ritual', name: 'Ritual chant', at: 'dread' },
  { id: 'rite', name: 'Dark rite', at: 'dread' },
  { id: 'drone', name: 'Dark drone', at: 'dread' },
  { id: 'presence', name: 'Unseen presence', at: 'dread' }
].map((a) => ({ ...a, id: `amb_${a.id}`, url: `${FILES}${a.id}.mp3` }));

const byUrl = new Map(AMBIENCE.filter((a) => a.moments).map((a) => [a.url, a]));

// The moments that go with a bed: { urls, gap }, or null.
export function momentsOf(url) {
  const a = byUrl.get(url);
  return a ? { urls: Array.from({ length: a.moments }, (_, i) => url.replace('.mp3', `-${i + 1}.mp3`)), gap: a.gap } : null;
}
