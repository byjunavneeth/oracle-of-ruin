// Turns docs/MANUAL.md into docs/Oracle-of-Ruin-Manual.pdf: node tools/build_manual.mjs
// Uses the Edge or Chrome on this computer to print the page. Set BROWSER to its path if it is not found.
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { iconBody } from '../public/js/icons.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const docs = pathToFileURL(join(root, 'docs/')).href;
const esc = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const slug = (s) => s.toLowerCase().replace(/[^\w\- ]/g, '').replaceAll(' ', '-');

// Only the Markdown that the manual uses.
function inline(text) {
  const kept = [];
  const keep = (html) => `\u0001${kept.push(html) - 1}\u0002`;
  return esc(text)
    .replace(/`([^`]+)`/g, (_, code) => keep(`<code>${code}</code>`))
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_, alt, src) => keep(`<img src="${docs}${src}" alt="${alt}">`))
    // Links inside the manual work in the PDF; for another file, its name is given.
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, words, to) => (/^(#|https?:)/.test(to) ? `<a href="${to}">${words}</a>` : `${words} (see docs/${to.replace(/#.*/, '')})`))
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/\*([^*]+)\*/g, '<i>$1</i>')
    .replace(/\u0001(\d+)\u0002/g, (_, n) => kept[n]);
}

function blocks(md) {
  const out = [];
  for (const part of md.split(/\n{2,}/)) {
    const lines = part.trim().split('\n');
    let m;
    if (!lines[0] || lines[0] === '---') continue;
    if ((m = lines[0].match(/^(#+) (.*)/))) {
      out.push(`<h${m[1].length} id="${slug(m[2])}">${inline(m[2])}</h${m[1].length}>`);
      if (lines.length > 1) out.push(...blocks(lines.slice(1).join('\n')));
    } else if (lines[0].startsWith('|')) {
      const rows = lines.map((l) => l.replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => inline(c.trim())));
      const pictures = lines[2]?.includes('![');
      out.push(`<table class="${pictures ? 'pics' : ''}"><tr>${rows[0].map((c) => `<th>${c}</th>`).join('')}</tr>${rows.slice(2).map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</table>`);
    } else if (/^(- |\d+\. )/.test(lines[0])) {
      const tag = lines[0].startsWith('- ') ? 'ul' : 'ol';
      out.push(`<${tag}>${lines.map((l) => `<li>${inline(l.replace(/^(- |\d+\. )/, ''))}</li>`).join('')}</${tag}>`);
    } else if (/^!\[[^\]]*\]\([^)]+\)$/.test(part.trim())) out.push(`<p class="pic">${inline(part.trim())}</p>`);
    else out.push(`<p>${inline(lines.join(' '))}</p>`);
  }
  return out;
}

const md = readFileSync(join(root, 'docs/MANUAL.md'), 'utf8').replaceAll('\r\n', '\n')
  .replace(/^# Manual\n/, '').replace(/^\*\*\[Download this manual.*\n/m, '')
  .replace(/^To install and start the table, see.*$/m, 'To install and start the table, see the README that comes with the app.');
const fonts = readFileSync(join(root, 'public/css/fonts.css'), 'utf8').replaceAll("url('/assets", `url('${pathToFileURL(join(root, 'public/assets')).href}`);
const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Oracle of Ruin: Manual</title><style>${fonts}
@page { size: A4; margin: 16mm 17mm 18mm; }
body { font: 11.5pt/1.45 'EB Garamond', Georgia, serif; color: #1d1526; margin: 0; }
.cover { text-align: center; padding: 6mm 0 8mm; border-bottom: 1.5pt solid #b98a2f; margin-bottom: 6mm; color: #b98a2f; }
.cover b { display: block; font: 700 34pt/1.15 'Cinzel Decorative', serif; color: #7a1f63; margin-top: 3mm; }
.cover span { font: 600 15pt 'Cinzel', serif; letter-spacing: .12em; }
h2, h3 { font-family: 'Cinzel', serif; color: #7a1f63; break-after: avoid; }
h2 { font-size: 17pt; border-bottom: .75pt solid #d9c08a; padding-bottom: 1mm; margin: 8mm 0 3mm; }
p, ul, ol { margin: 0 0 3mm; } li { margin-bottom: 1mm; } ul, ol { padding-left: 6mm; }
a { color: #7a1f63; text-decoration-thickness: .5pt; }
code { font: 9.5pt Consolas, monospace; background: #f3ecf7; padding: 0 1mm; border-radius: 1mm; }
table { border-collapse: collapse; width: 100%; margin: 0 0 4mm; } tr { break-inside: avoid; }
th { font: 600 10pt 'Cinzel', serif; text-align: left; color: #7a1f63; border-bottom: 1pt solid #b98a2f; } th, td { padding: 1.3mm 2mm; vertical-align: top; }
td { border-bottom: .5pt solid #e3d8ea; } .pics { table-layout: fixed; break-inside: avoid; } .pics td { border: 0; text-align: center; }
img { max-width: 100%; max-height: 118mm; border-radius: 1.5mm; } .pic { text-align: center; break-inside: avoid; } .pic img { max-height: 95mm; }
</style><div class="cover"><svg viewBox="0 0 24 24" width="58" height="58" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${iconBody('d20')}</svg><b>Oracle of Ruin</b><span>Manual</span></div>
${blocks(md).join('\n')}</html>`;

const browser = [process.env.BROWSER, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => p && existsSync(p));
if (!browser) throw new Error('No Edge or Chrome found. Set BROWSER to its path.');
const work = mkdtempSync(join(tmpdir(), 'oracle-manual-'));
const pdf = join(root, 'docs/Oracle-of-Ruin-Manual.pdf');
try {
  writeFileSync(join(work, 'manual.html'), html);
  spawnSync(browser, ['--headless=new', '--disable-gpu', '--no-first-run', `--user-data-dir=${join(work, 'profile')}`, '--allow-file-access-from-files',
    '--no-pdf-header-footer', '--virtual-time-budget=8000', `--print-to-pdf=${pdf}`, pathToFileURL(join(work, 'manual.html')).href], { timeout: 50000 });
  console.log(`docs/Oracle-of-Ruin-Manual.pdf, ${Math.round(statSync(pdf).size / 1024)} KB`);
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
