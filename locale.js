// Prova l'app sul computer: npm run dev → http://localhost:3000
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { Readable } from 'node:stream';
import { gestisci } from './src/app.js';

const TIPI = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const pubblica = path.resolve(import.meta.dirname, 'public');

export const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname.startsWith('/api/')) {
    const corpo = req.method === 'GET' || req.method === 'HEAD' ? {} : { body: Readable.toWeb(req), duplex: 'half' };
    const r = await gestisci(new Request(url, { method: req.method, headers: req.headers, ...corpo }));
    res.writeHead(r.status, Object.fromEntries(r.headers));
    return res.end(Buffer.from(await r.arrayBuffer()));
  }
  const file = path.join(pubblica, url.pathname === '/' ? 'index.html' : path.normalize(url.pathname));
  try {
    const dati = await readFile(file);
    res.writeHead(200, { 'Content-Type': TIPI[path.extname(file)] || 'application/octet-stream' });
    res.end(dati);
  } catch {
    res.writeHead(404).end();
  }
});

if (process.argv[1] === import.meta.filename) {
  const porta = process.env.PORT || 3000;
  server.listen(porta, () => console.log(`Tornio è su http://localhost:${porta}`));
}
