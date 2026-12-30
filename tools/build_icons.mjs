// Writes the app's own icons as files for the README and the manual: node tools/build_icons.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { iconBody } from '../public/js/icons.js';

const docs = ['README.md', 'docs/MANUAL.md', 'docs/BACKUPS.md', 'docs/SRD-IMPORT.md'];
const root = new URL('../', import.meta.url);
const names = new Set(docs.flatMap((f) => [...readFileSync(new URL(f, root), 'utf8').matchAll(/icons\/(\w+)\.svg/g)].map((m) => m[1])));
mkdirSync(new URL('docs/icons', root), { recursive: true });
for (const name of names) {
  // A gold that can be read on GitHub's light and dark pages alike.
  const body = iconBody(name).replaceAll('currentColor', '#b98a2f');
  writeFileSync(new URL(`docs/icons/${name}.svg`, root), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="#b98a2f" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${body}</svg>\n`);
}
console.log(`${names.size} icons`);
