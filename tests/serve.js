// Runs the whole of Family OS on this computer: npm run dev
// Set DATABASE_URL to a Postgres database for online mode. Without it, demo mode.

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handle } from '../server/api.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.gz': 'application/gzip', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const { headers } = JSON.parse(await readFile(join(ROOT, 'vercel.json'), 'utf8'));
// The same security headers as the live site, except the one that forces https.
const secure = Object.fromEntries(headers[0].headers.filter((h) => h.key !== 'Strict-Transport-Security').map((h) => [h.key, h.value]));

export function serve(port = 3000) {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname.startsWith('/api/')) {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const out = await handle(new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) }));
      const h = Object.fromEntries(out.headers);
      delete h['set-cookie'];
      const cookies = out.headers.getSetCookie();
      res.writeHead(out.status, { ...h, ...(cookies.length ? { 'set-cookie': cookies } : {}) });
      res.end(Buffer.from(await out.arrayBuffer()));
      return;
    }
    const path = normalize(decodeURIComponent(url.pathname)).replace(/^\/$/, '/index.html');
    try {
      if (path.includes('..') || /^\/(\.|node_modules)/.test(path)) throw new Error('no');
      const file = await readFile(join(ROOT, path));
      res.writeHead(200, { 'Content-Type': TYPES[extname(path)] || 'text/plain', 'Cache-Control': 'no-cache', ...secure });
      res.end(file);
    } catch { res.writeHead(404); res.end('Not found'); }
  });
  return new Promise((resolve) => { server.listen(port, () => resolve(server)); });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = +process.env.PORT || 3000;
  await serve(port);
  console.log(`Family OS is at http://localhost:${port}/app.html (${process.env.DATABASE_URL ? 'online' : 'demo'} mode)`);
}
