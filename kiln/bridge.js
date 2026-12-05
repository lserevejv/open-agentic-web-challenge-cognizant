// Kiln runtime: the read bridge between origins (MVP 3.4: site actions stay
// on their owning origin and MAY use origin-validated messaging).
//
// The peer publishes a tiny bridge page (bridge/kiln-bridge.html) that runs
// on the PEER's origin. The caller loads it in a hidden iframe (after
// consent) and asks it to run the peer's *shared read* actions. No code from
// the peer ever runs on the caller's origin, and the peer never sees the
// caller's key or more private context than the caller allowed.
// SPDX-License-Identifier: Apache-2.0

import { validateSchema } from './schema.js';

export const BRIDGE_PROTOCOL = 'kiln-bridge/1';

/**
 * Host side: call from the peer's bridge page.
 * @param {object} opts
 * @param {ReturnType<import('./actions.js').createActionRegistry>} opts.registry
 * @param {string[]|'*'} [opts.allowOrigins]  which callers may use the bridge
 * @param {Window} [opts.window]
 */
/**
 * Pure request handler used by serveBridge (and by tests). Only shared READ
 * actions are reachable; arguments are schema-checked; the action receives
 * only the private-context fields it declares.
 */
export async function handleBridgeRequest(registry, msg, callerOrigin, allowOrigins = '*') {
  const shared = new Map(registry.list().filter((d) => d.share && d.effect === 'read').map((d) => [d.name, d]));
  const allowed = allowOrigins === '*' || (Array.isArray(allowOrigins) && allowOrigins.includes(callerOrigin));
  if (!allowed) return { ok: false, error: `the bridge does not serve ${callerOrigin}` };
  if (msg?.type === 'list') {
    return { ok: true, actions: [...shared.values()].map((d) => ({ name: d.name, description: d.description, parameters: d.parameters, privateContext: d.privateContext || [] })) };
  }
  if (msg?.type === 'call') {
    const def = shared.get(msg.action);
    if (!def) return { ok: false, error: `website_${msg.action} is not shared by this site` };
    const args = msg.args && typeof msg.args === 'object' && !Array.isArray(msg.args) ? msg.args : {};
    const problems = validateSchema(def.parameters, args);
    if (problems.length) return { ok: false, error: problems.join('; ') };
    const pc = {};
    const given = msg.privateContext && typeof msg.privateContext === 'object' ? msg.privateContext : {};
    for (const k of def.privateContext || []) if (Object.prototype.hasOwnProperty.call(given, k)) pc[k] = given[k];
    try {
      const value = await def.run(structuredClone(args), Object.freeze({ requestId: String(msg.id), privateContext: Object.freeze(pc), viaBridge: true, caller: callerOrigin }));
      if (value && typeof value === 'object' && value.ok === false) return { ok: false, error: String(value.reason || 'refused') };
      return { ok: true, result: value ?? null };
    } catch (e) {
      return { ok: false, error: e?.message || String(e) };
    }
  }
  return { ok: false, error: 'unknown request' };
}

export function serveBridge({ registry, allowOrigins = '*', window: win = globalThis.window }) {
  async function onMessage(ev) {
    const msg = ev.data;
    if (!msg || msg.protocol !== BRIDGE_PROTOCOL || ev.source !== win.parent) return;
    const body = await handleBridgeRequest(registry, msg, ev.origin, allowOrigins);
    ev.source.postMessage({ protocol: BRIDGE_PROTOCOL, id: msg.id, ...body }, ev.origin);
  }
  win.addEventListener('message', onMessage);
  // Announce readiness. The message carries no data.
  if (win.parent && win.parent !== win) win.parent.postMessage({ protocol: BRIDGE_PROTOCOL, type: 'ready' }, '*');
  return () => win.removeEventListener('message', onMessage);
}

/**
 * Caller side: open a bridge to `origin` using the page at `url`.
 * The caller must have consent for `origin` before calling this.
 */
export function openBridge({ origin, url, document: doc = globalThis.document, timeoutMs = 10000 }) {
  const target = new URL(url);
  if (target.origin !== origin) throw new Error(`bridge page ${url} is not on ${origin}`);
  const frame = doc.createElement('iframe');
  frame.hidden = true;
  frame.setAttribute('aria-hidden', 'true');
  frame.setAttribute('title', `Kiln bridge to ${origin}`);
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
  const win = doc.defaultView;
  let nextId = 1;
  const pending = new Map();
  let readyResolve;
  const ready = new Promise((resolve) => { readyResolve = resolve; });

  function onMessage(ev) {
    if (ev.origin !== origin || ev.source !== frame.contentWindow) return;
    const msg = ev.data;
    if (!msg || msg.protocol !== BRIDGE_PROTOCOL) return;
    if (msg.type === 'ready') { readyResolve(); return; }
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    p.resolve(msg);
  }
  win.addEventListener('message', onMessage);
  frame.src = target.href;
  doc.body.appendChild(frame);

  function request(body) {
    const id = `b${nextId++}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`the bridge at ${origin} did not answer in time`)); }, timeoutMs);
      pending.set(id, { resolve: (m) => { clearTimeout(timer); resolve(m); } });
      ready.then(() => frame.contentWindow.postMessage({ protocol: BRIDGE_PROTOCOL, id, ...body }, origin));
    });
  }

  return {
    origin,
    async list() {
      const m = await request({ type: 'list' });
      if (!m.ok) throw new Error(m.error);
      return m.actions || [];
    },
    async call(action, args, privateContext) {
      const m = await request({ type: 'call', action, args, privateContext });
      if (!m.ok) throw new Error(m.error);
      return m.result;
    },
    close() {
      win.removeEventListener('message', onMessage);
      frame.remove();
    },
  };
}
