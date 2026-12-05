// Test helpers: serve the built sites as two origins through a fake fetch,
// and provide an in-process bridge that uses the real bridge request handler.
import { readFile } from 'node:fs/promises';
import { join, dirname, extname, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { handleBridgeRequest } from '../kiln/bridge.js';
import { createActionRegistry } from '../kiln/actions.js';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const KILN_BASE = 'https://kiln.test.kiln.example/';
export const UNITS_BASE = 'https://units.test.kiln.example/app/';
export const DIST = join(ROOT, 'dist-test');

let built = false;
/** Build both sites once for the test run, with test origins. */
export function buildForTests() {
  if (built) return;
  execFileSync(process.execPath, [join(ROOT, 'scripts/build.mjs'), `--out=${DIST}`], {
    env: { ...process.env, KILN_BASE, UNITS_BASE },
    stdio: 'pipe',
  });
  built = true;
}

const TYPES = { '.json': 'application/json', '.js': 'text/javascript', '.html': 'text/html', '.hocon': 'text/plain', '.css': 'text/css' };

/**
 * fetch() that serves dist-test/kiln at KILN_BASE and dist-test/units at
 * UNITS_BASE, and records nothing (wrap it with recordingFetch for that).
 * @param {Record<string, (url: URL, init: object) => Response|Promise<Response>>} [extra] other origins
 */
export function distFetch(extra = {}) {
  const roots = [[KILN_BASE, join(DIST, 'kiln')], [UNITS_BASE, join(DIST, 'units')]];
  return async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    if (extra[url.origin]) return extra[url.origin](url, init);
    for (const [base, dir] of roots) {
      if (url.href.startsWith(base)) {
        const rel = normalize(decodeURIComponent(url.pathname.slice(new URL(base).pathname.length)));
        if (rel.startsWith('..')) return new Response('forbidden', { status: 403 });
        try {
          const body = await readFile(join(dir, rel || 'index.html'));
          return new Response(body, { status: 200, headers: { 'content-type': TYPES[extname(rel)] || 'application/octet-stream', 'access-control-allow-origin': '*' } });
        } catch {
          return new Response('not found', { status: 404 });
        }
      }
    }
    throw new TypeError(`fetch failed: no test server for ${url.origin}`);
  };
}

/** In-process stand-in for openBridge(): same handler the real bridge page runs. */
export async function testBridgeFactory() {
  const mod = await import(pathToFileURL(join(DIST, 'units', 'site-actions.js')).href);
  const registry = createActionRegistry(mod.createUnitsActions(), { origin: new URL(UNITS_BASE).origin });
  const calls = [];
  const factory = async ({ origin, url }) => {
    if (origin !== new URL(UNITS_BASE).origin) throw new Error(`no test bridge for ${origin}`);
    if (!url.startsWith(UNITS_BASE)) throw new Error(`unexpected bridge url ${url}`);
    const callerOrigin = new URL(KILN_BASE).origin;
    return {
      origin,
      async list() {
        const r = await handleBridgeRequest(registry, { type: 'list' }, callerOrigin);
        return r.actions;
      },
      async call(action, args, privateContext) {
        calls.push({ action, args, privateContext });
        const r = await handleBridgeRequest(registry, { type: 'call', id: 'x', action, args, privateContext }, callerOrigin);
        if (!r.ok) throw new Error(r.error);
        return r.result;
      },
      close() {},
    };
  };
  factory.calls = calls;
  return factory;
}

export async function kilnActionsFactory() {
  const mod = await import(pathToFileURL(join(DIST, 'kiln', 'site-actions.js')).href);
  return (getRuntime) => mod.createKilnActions({ getRuntime }).definitions;
}
