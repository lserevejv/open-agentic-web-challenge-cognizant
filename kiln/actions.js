// Kiln runtime: local site actions (MVP 3.1 and section 5).
//
// A site action is a function the page already has (read the cart, save a
// report, ...), exposed to agents as a `website_<name>` tool. The runtime:
//   * validates arguments against the action's JSON Schema,
//   * shows the destination origin and the exact arguments, and waits for
//     the visitor, before any write or irreversible action,
//   * runs exactly the reviewed (frozen) arguments,
//   * reports a timeout or crash after a write began as an UNKNOWN outcome
//     and never repeats that write on its own,
//   * issues a receipt binding request id, origin, action, arguments and
//     result.
// SPDX-License-Identifier: Apache-2.0

import { validateSchema, isObjectSchema } from './schema.js';
import { TOOL_NAME_RE } from './validate.js';

export const EFFECTS = Object.freeze(['read', 'write', 'irreversible']);

/**
 * @typedef {object} ActionDefinition
 * @property {string} name          without the website_ prefix
 * @property {string} description
 * @property {object} parameters    JSON Schema (object)
 * @property {'read'|'write'|'irreversible'} effect
 * @property {boolean} [share]      may peers call it through the bridge? (reads only)
 * @property {string[]} [privateContext]  private-context fields this action may receive
 * @property {(args: object) => string} [summarize]  plain-language line for the dialog
 * @property {(args: object, ctx: object) => any} run
 */

export function createActionRegistry(definitions = [], { origin } = {}) {
  const map = new Map();
  for (const def of definitions) {
    if (!def || typeof def !== 'object') throw new TypeError('action definitions must be objects');
    if (!TOOL_NAME_RE.test(`website_${def.name}`)) throw new TypeError(`invalid action name ${def.name}`);
    if (map.has(def.name)) throw new TypeError(`duplicate action ${def.name}`);
    if (!EFFECTS.includes(def.effect)) throw new TypeError(`action ${def.name} needs effect read, write or irreversible`);
    if (typeof def.description !== 'string' || !def.description) throw new TypeError(`action ${def.name} needs a description`);
    if (!isObjectSchema(def.parameters)) throw new TypeError(`action ${def.name} needs an object JSON Schema`);
    if (typeof def.run !== 'function') throw new TypeError(`action ${def.name} needs run()`);
    if (def.share && def.effect !== 'read') throw new TypeError(`action ${def.name}: only read actions can be shared with peers`);
    map.set(def.name, Object.freeze({ ...def }));
  }
  return {
    origin,
    names: new Set(map.keys()),
    get: (name) => map.get(name) || null,
    list: () => [...map.values()],
    toolDef(name) {
      const d = map.get(name);
      if (!d) return null;
      const tag = d.effect === 'read' ? '' : d.effect === 'write' ? ' [changes the page; the visitor confirms first]' : ' [irreversible; the visitor confirms first]';
      return { type: 'function', function: { name: `website_${d.name}`, description: `${d.description}${tag}`, parameters: d.parameters } };
    },
    describeShared() {
      return [...map.values()].filter((d) => d.share && d.effect === 'read')
        .map((d) => ({ name: d.name, description: d.description, parameters: d.parameters, effect: 'read' }));
    },
  };
}

export function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

export function canonicalJson(v) {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}

export async function sha256Hex(text) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const buf = await subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function newRequestId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Invoke a site action with all the runtime guarantees.
 * @param {ReturnType<typeof createActionRegistry>} registry
 * @param {string} name     action name without website_
 * @param {object} rawArgs
 * @param {object} opts
 * @param {(proposal: object) => Promise<boolean>} [opts.confirm]
 * @param {import('./trace.js').Trace} [opts.trace]
 * @param {object} [opts.privateContext]
 * @param {Set<string>} [opts.unknownOutcomes]  keys of writes with unknown outcomes (never auto-repeat)
 * @param {number} [opts.timeoutMs]
 * @param {string} [opts.agent]
 */
export async function invokeAction(registry, name, rawArgs, opts = {}) {
  const { confirm, trace, privateContext = {}, unknownOutcomes = new Set(), timeoutMs = 15000, agent } = opts;
  const def = registry?.get(name);
  if (!def) {
    trace?.add('error', { kind: 'site_action_unavailable', action: name, agent });
    return { status: 'unavailable', error: `website_${name} is not available on this page` };
  }
  const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {};
  const problems = validateSchema(def.parameters, args);
  if (problems.length) {
    trace?.add('action', { action: name, agent, status: 'invalid_arguments', problems });
    return { status: 'invalid_arguments', error: problems.join('; ') };
  }
  const requestId = newRequestId();
  const proposal = deepFreeze(structuredClone({
    request_id: requestId,
    action: `website_${name}`,
    origin: registry.origin || globalThis.location?.origin || 'this page',
    effect: def.effect,
    args,
    summary: safeSummary(def, args),
  }));
  const argsKey = `${name}:${canonicalJson(proposal.args)}`;
  const allowedContext = {};
  for (const k of def.privateContext || []) if (Object.prototype.hasOwnProperty.call(privateContext, k)) allowedContext[k] = privateContext[k];
  const ctx = deepFreeze({ requestId, privateContext: structuredClone(allowedContext) });

  if (def.effect !== 'read') {
    if (unknownOutcomes.has(argsKey)) {
      trace?.add('action', { action: name, agent, request_id: requestId, status: 'refused_repeat' });
      return { status: 'refused', error: 'an earlier attempt of exactly this action has an unknown outcome, so it is not repeated automatically; ask the visitor to check the page first' };
    }
    let approved = false;
    if (typeof confirm === 'function') {
      try { approved = (await confirm(proposal)) === true; } catch { approved = false; }
    }
    trace?.add('confirmation', { action: name, agent, request_id: requestId, origin: proposal.origin, args: proposal.args, decision: approved ? 'approved' : 'declined' });
    if (!approved) return { status: 'declined_by_user', error: 'the visitor did not approve this action; nothing was changed' };
  }

  const approvedAt = new Date().toISOString();
  let outcome;
  try {
    const value = await withTimeout(Promise.resolve().then(() => def.run(structuredClone(proposal.args), ctx)), timeoutMs);
    if (value && typeof value === 'object' && value.ok === false) {
      outcome = { status: 'failed', error: String(value.reason || 'the page refused the request') };
    } else {
      outcome = { status: 'ok', result: value === undefined ? null : value };
    }
  } catch (e) {
    const msg = e?.message || String(e);
    outcome = def.effect === 'read'
      ? { status: 'failed', error: msg }
      : { status: 'unknown_outcome', error: msg, note: 'Do not retry. Ask the visitor to check the page.' };
    if (def.effect !== 'read') unknownOutcomes.add(argsKey);
  }

  if (def.effect !== 'read') {
    const receipt = {
      request_id: requestId,
      action: proposal.action,
      origin: proposal.origin,
      effect: def.effect,
      args: proposal.args,
      args_sha256: await sha256Hex(canonicalJson(proposal.args)),
      approved_at: approvedAt,
      finished_at: new Date().toISOString(),
      status: outcome.status,
      result_sha256: outcome.status === 'ok' ? await sha256Hex(canonicalJson(outcome.result)) : null,
    };
    trace?.add('receipt', receipt);
    outcome.receipt = { request_id: requestId, status: outcome.status };
  } else {
    trace?.add('action', { action: name, agent, request_id: requestId, status: outcome.status, error: outcome.error });
  }
  return outcome;
}

function safeSummary(def, args) {
  if (typeof def.summarize !== 'function') return '';
  try { return String(def.summarize(args) || ''); } catch { return ''; }
}

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms); }),
  ]).finally(() => clearTimeout(timer));
}
