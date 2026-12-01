#!/usr/bin/env node
// Tiny local web server for RELIC. No dependencies. Listens ONLY on this computer
// (127.0.0.1), so nothing on your network can reach it. It just hands the app's own
// files to your browser; it never sees your case data, which stays encrypted in the browser.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT) || 8080;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json',
  '.wasm': 'application/wasm', '.md': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8'
};

http.createServer((req, res) => {
  let url = decodeURIComponent((req.url || '/').split('?')[0]);
  if (url === '/') { res.writeHead(302, { Location: '/src/index.html' }); return res.end(); }
  const file = path.resolve(ROOT, '.' + url);
  if (!file.startsWith(ROOT + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer'
    });
    res.end(data);
  });
}).listen(PORT, '127.0.0.1', () => {
  process.stdout.write(`RELIC is running. Open this address in your browser:\n\n  http://localhost:${PORT}/\n\nPress Ctrl+C to stop.\n`);
});
