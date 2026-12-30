// Makes the download for a release, from what is committed: node tools/build_release.mjs [v1.2.3]
// Puts Oracle-of-Ruin.zip, the manual and the notes (from CHANGELOG.md) in dist/.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const tag = process.argv[2];
if (tag && tag !== `v${version}`) throw new Error(`The tag is ${tag}, but package.json says ${version}.`);

const changes = readFileSync('CHANGELOG.md', 'utf8').replace(/\r/g, '').split(/^## /m).find((part) => part.startsWith(`${version}\n`));
if (!changes) throw new Error(`CHANGELOG.md says nothing about ${version}.`);

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist');
copyFileSync('tools/start-here.txt', 'dist/Start here.txt');
copyFileSync('docs/Oracle-of-Ruin-Manual.pdf', 'dist/Oracle-of-Ruin-Manual.pdf');
// Left out: what only matters on GitHub. The PDF is the manual with its pictures.
const without = ['.github', '.gitattributes', '.gitignore', 'docs/images', 'docs/icons', 'docs/MANUAL.md', 'tools/*.mjs', 'tools/start-here.txt'];
execFileSync('git', ['archive', '--format=zip', '-9', '--prefix=Oracle of Ruin/', '--add-file=dist/Start here.txt', '-o', 'dist/Oracle-of-Ruin.zip',
  'HEAD', '--', '.', ...without.map((p) => `:(exclude)${p}`)], { stdio: 'inherit' });
rmSync('dist/Start here.txt');

writeFileSync('dist/notes.md', `${changes.slice(version.length).trim()}

## Download

**Oracle-of-Ruin.zip** is the app, for Windows. Right-click it, choose **Extract All**, then open the folder and double-click \`import-srd.bat\` once and \`start.bat\` every time you play. They offer to install Node.js and Python if those are missing.

If Windows says it protected your PC, press **More info**, then **Run anyway**.

Already have a table? Copy \`data\`, \`reference\`, \`DMPASSWORD.txt\` and \`BACKUPFOLDER.txt\` from the old folder into the new one.
`);
console.log(`Oracle of Ruin ${version}: dist/Oracle-of-Ruin.zip, ${(statSync('dist/Oracle-of-Ruin.zip').size / 1048576).toFixed(1)} MB`);
