#!/usr/bin/env node
// Serve the two built sites on two different local origins, with the CORS
// header agentic files need (MVP 3.3/3.4).
//
//   node scripts/build.mjs && node scripts/serve.mjs
//   -> Kiln       http://127.0.0.1:8080/
//   -> Units Desk http://localhost:8081/
//
// Options: --kiln-port=8080 --units-port=8081 --dist=dist
// SPDX-License-Identifier: Apache-2.0

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, normalize, sep, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.hocon': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

/** Pure request handler: (root, method, url) -> {status, headers, body}. */
export async function handle(root, method, rawUrl) {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
  };
  if (method === 'OPTIONS') {
    return { status: 204, headers: { ...headers, 'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS', 'Access-Control-Allow-Headers': 'Accept, Content-Type' }, body: null };
  }
  if (method !== 'GET' && method !== 'HEAD') return { status: 405, headers, body: 'method not allowed' };
  let path;
  try { path = decodeURIComponent(new URL(rawUrl, 'http://x').pathname); } catch { return { status: 400, headers, body: 'bad url' }; }
  const rel = normalize(path).replace(/^([/\\])+/, '');
  if (rel.split(sep).includes('..')) return { status: 403, headers, body: 'forbidden' };
  let file = join(root, rel);
  try {
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
    const body = await readFile(file);
    return { status: 200, headers: { ...headers, 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' }, body: method === 'HEAD' ? null : body };
  } catch {
    return { status: 404, headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' }, body: 'not found' };
  }
}

function serve(root, host, port, label) {
  const server = createServer(async (req, res) => {
    const r = await handle(root, req.method, req.url);
    res.writeHead(r.status, r.headers);
    res.end(r.body ?? undefined);
  });
  server.on('error', (e) => {
    console.error(`${label}: cannot listen on ${host}:${port} (${e.code}).`);
    process.exitCode = 1;
  });
  server.listen(port, host, () => console.log(`${label.padEnd(10)} http://${host}:${port}/   (${root})`));
  return server;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = (name, d) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? d;
  const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
  const dist = join(ROOT, arg('dist', 'dist'));
  // Two different origins: 127.0.0.1 and localhost are different hosts, and the ports differ too.
  serve(join(dist, 'kiln'), '127.0.0.1', Number(arg('kiln-port', 8080)), 'Kiln');
  serve(join(dist, 'units'), 'localhost', Number(arg('units-port', 8081)), 'Units Desk');
  console.log('Build first with the matching origins (the defaults match): node scripts/build.mjs');
}
