// Picks where the data lives: the online database when this site has a server
// with one connected, otherwise demo mode on this device.

import { createLocalBackend } from './local.js';

const SEEN = 'familyos.online.site'; // remembers the answer, for opening with no signal
export let hasOnline = false;

async function findServer() {
  // GitHub Pages only serves files, so there's nothing to ask.
  if (location.hostname.endsWith('.github.io') || location.protocol === 'file:') return null;
  try {
    const res = await fetch('/api/status', { cache: 'no-store', signal: AbortSignal.timeout(6000) });
    if (res.ok) {
      const s = await res.json();
      if (s.online) localStorage.setItem(SEEN, JSON.stringify(s));
      else localStorage.removeItem(SEEN);
      return s.online ? s : null;
    }
    if (res.status === 404) return null;
  } catch { /* no signal, or no server */ }
  return JSON.parse(localStorage.getItem(SEEN) || 'null');
}

// `demo` opens the made-up family even when the online database is connected.
export async function pickBackend({ demo = false } = {}) {
  const server = await findServer();
  hasOnline = !!server;
  if (!server || demo) return createLocalBackend();
  // The site has more than one address, but a sign-in only works on one.
  if (server.home && server.home !== location.origin) {
    const code = sessionStorage.getItem('familyos.join');
    location.replace(`${server.home}/app.html${code ? `#join=${code}` : location.hash}`);
    return new Promise(() => {});
  }
  const { createOnlineBackend } = await import('./online.js');
  return createOnlineBackend(server);
}
