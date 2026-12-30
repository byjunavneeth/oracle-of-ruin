// Start-up helpers used by start.bat: a public tunnel link for the group and opening the browser.
//
//   ORACLE_TUNNEL=1        start a Cloudflare quick tunnel (https://<random>.trycloudflare.com)
//   ORACLE_OPEN=brave      open the table in Brave (falls back to the default browser)
//   ORACLE_CLOUDFLARED     path to cloudflared, if it is not in tools/ or on PATH
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const GOLD = '\x1b[33m';
const MAGENTA = '\x1b[95m';
const BOLD = '\x1b[1m';
const RESET = '\x1b[0m';

function findCloudflared(root) {
  const candidates = [
    process.env.ORACLE_CLOUDFLARED,
    path.join(root, 'tools', process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared')
  ].filter(Boolean);
  const local = candidates.find((p) => existsSync(p));
  if (local) return local;
  const which = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['cloudflared'], { encoding: 'utf8' });
  const found = which.status === 0 ? which.stdout.split(/\r?\n/).find(Boolean) : null;
  return found || null;
}

function findBrave() {
  const env = process.env;
  const candidates = process.platform === 'win32'
    ? [
      path.join(env.ProgramFiles || 'C:\\Program Files', 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      path.join(env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      path.join(env.LOCALAPPDATA || '', 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe')
    ]
    : process.platform === 'darwin'
      ? ['/Applications/Brave Browser.app/Contents/MacOS/Brave Browser']
      : ['/usr/bin/brave-browser', '/usr/bin/brave', '/snap/bin/brave'];
  return candidates.find((p) => p && existsSync(p)) || null;
}

export function openBrowser(url) {
  const brave = process.env.ORACLE_OPEN === 'brave' ? findBrave() : null;
  try {
    if (brave) {
      spawn(brave, [url], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '""', url], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).unref();
    } else {
      spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch (error) {
    console.log(`  Could not open a browser automatically (${error.message}). Open ${url} yourself.`);
  }
}

// Starts the tunnel and prints the shareable link as the last thing in the terminal.
// Cloudflare sometimes refuses a quick tunnel for a moment (busy, or many restarts in a row), so a
// tunnel that stops before it is connected is tried again a few times before giving up.
const RETRY_DELAYS = [5_000, 15_000, 30_000];

export function startTunnel({ root, port, onExit }) {
  const exe = findCloudflared(root);
  if (!exe) {
    console.log(`\n  ${GOLD}No tunnel:${RESET} cloudflared was not found. Run start.bat (it downloads it), or install it and try again.`);
    console.log(`  Players on your network can still join at your LAN address on port ${port}.\n`);
    return null;
  }
  console.log('  Opening a public link for your group…');
  // A handle that stays the same across retries, so the server can stop whichever try is running.
  const handle = { child: null, stopped: false, kill() { this.stopped = true; this.child?.kill(); } };
  let attempt = 0;

  const run = () => {
    const child = spawn(exe, ['tunnel', '--no-autoupdate', '--url', `http://localhost:${port}`], {
      stdio: ['ignore', 'pipe', 'pipe']
    });
    handle.child = child;
    let link = null;
    let announced = false;
    const errors = []; // cloudflared's last error lines, shown if it gives up
    const timer = setTimeout(() => {
      if (!announced) {
        console.log(`\n  ${GOLD}The tunnel is taking a while.${RESET} Check your internet connection; the table still works on your network.\n`);
      }
    }, 45_000);

    const announce = () => {
      if (announced || !link) return;
      announced = true;
      clearTimeout(timer);
      const line = '═'.repeat(link.length + 8);
      console.log('');
      console.log(`  ${MAGENTA}${line}${RESET}`);
      console.log(`  ${MAGENTA}║${RESET}   ${BOLD}${GOLD}Share this link with your group:${RESET}`);
      console.log(`  ${MAGENTA}║${RESET}   ${BOLD}${link}${RESET}`);
      console.log(`  ${MAGENTA}${line}${RESET}`);
      console.log('  (A new link is made each time you start. Close this window to end the session.)');
      console.log('');
    };

    const onData = (chunk) => {
      const text = chunk.toString();
      for (const l of text.split(/\r?\n/)) {
        if (/\b(ERR|FTL)\b|error|failed/i.test(l)) errors.push(l.replace(/^\S+Z\s+/, '').trim());
      }
      if (errors.length > 4) errors.splice(0, errors.length - 4);
      const m = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
      if (m && !link) {
        link = m[0];
        // Some cloudflared versions never log the connection line; hand the link out shortly anyway.
        setTimeout(announce, 6000);
      }
      // Wait until the tunnel is connected before handing out the link.
      if (link && /Registered tunnel connection|Connection [0-9a-f-]+ registered/i.test(text)) announce();
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (handle.stopped) return onExit?.();
      if (!announced && attempt < RETRY_DELAYS.length) {
        const wait = RETRY_DELAYS[attempt++];
        console.log(`  The public link did not open (code ${code}). Trying again in ${wait / 1000} seconds…`);
        setTimeout(() => { if (!handle.stopped) run(); }, wait);
        return;
      }
      if (!announced) {
        console.log(`\n  ${GOLD}The tunnel stopped (code ${code}).${RESET} The table still works on your network.`);
        if (errors.length) console.log(`  cloudflared said:\n    ${errors.join('\n    ')}`);
        console.log('  Close this window and run start.bat again in a few minutes to get a link.\n');
      } else {
        console.log(`\n  ${GOLD}The public link closed (code ${code}).${RESET} Restart start.bat for a new one; the table still works on your network.\n`);
      }
      onExit?.();
    });
    child.on('error', (error) => console.log(`  Could not start the tunnel: ${error.message}`));
  };
  run();
  return handle;
}
