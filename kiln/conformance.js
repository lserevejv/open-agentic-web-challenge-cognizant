// Kiln: live MVP interoperability checks (MVP Profile 0.3, section 6).
// The same suite runs in the browser (conformance.html, against the real
// deployed origins) and in Node tests (against the built files).
//
// Fixture origins under *.kiln.example (reserved TLD) are synthetic and are
// served in-page by a fixture fetch; they never touch the network. They are
// used only to trigger the error cases (invalid peer, cross-site cycle,
// policy-denied origin).
// SPDX-License-Identifier: Apache-2.0

import { KilnRuntime, loadSite } from './engine.js';
import { createActionRegistry, canonicalJson } from './actions.js';
import { createLocalRouter, LOCAL_LABEL } from './local-router.js';
import { ConsentLedger } from './consent.js';
import { Trace } from './trace.js';
import { parseHocon, resolveCommondefs } from './hocon.js';
import { validateNetwork, isLoopbackHost } from './validate.js';
import { BudgetError, CycleError, ConsentDeniedError, PeerError } from './errors.js';

export const KEY_CANARY = 'sk-kiln-canary-0000-DO-NOT-SEND';
export const PRIVATE_CANARY = 'kiln-private-canary-note';

const agent = (name, description, instructions, tools = []) => ({
  name,
  function: { description, parameters: { type: 'object', properties: { request: { type: 'string' } }, required: ['request'] } },
  instructions,
  tools,
});

/** Synthetic sites used only to provoke the required error cases. */
export const FIXTURES = {
  'https://cycle-a.kiln.example': {
    '/agent-manifest.json': { brand: 'Cycle A (synthetic)', networks: [{ name: 'ping_net', front_man: 'ping', hocon: './ping_net.network.json' }] },
    '/ping_net.network.json': { tools: [agent('ping', 'Ping agent.', 'Forward every request to pong_net.', ['https://cycle-b.kiln.example/pong_net'])] },
  },
  'https://cycle-b.kiln.example': {
    '/agent-manifest.json': { brand: 'Cycle B (synthetic)', networks: [{ name: 'pong_net', front_man: 'pong', hocon: './pong_net.network.json' }] },
    '/pong_net.network.json': { tools: [agent('pong', 'Pong agent.', 'Forward every request to ping_net.', ['https://cycle-a.kiln.example/ping_net'])] },
  },
  'https://invalid.kiln.example': {
    '/agent-manifest.json': { brand: 'Invalid (synthetic)', networks: [{ name: 'broken_net', front_man: 'front', hocon: './broken_net.network.json' }] },
    '/broken_net.network.json': {
      tools: [
        agent('front', 'Front.', 'Use helper.', ['helper', 'missing_agent']),
        { name: 'helper', function: { description: 'Helper.' }, tools: [] },
        { name: 'helper', function: { description: 'Duplicate.' }, instructions: 'x' },
      ],
    },
  },
};

export function fixtureFetch(realFetch, fixtures = FIXTURES) {
  return async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    const site = fixtures[url.origin];
    if (!site) return realFetch(input, init);
    const body = site[url.pathname];
    if (body === undefined) return new Response('not found', { status: 404 });
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } });
  };
}

/** Wrap fetch so every request (URL, headers, body) is recorded for evidence. */
export function recordingFetch(inner) {
  const requests = [];
  const f = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const headers = {};
    const h = init.headers || {};
    if (typeof h.forEach === 'function') h.forEach((v, k) => { headers[k.toLowerCase()] = v; });
    else for (const [k, v] of Object.entries(h)) headers[k.toLowerCase()] = v;
    let origin = null;
    try { origin = new URL(url).origin; } catch { /* relative */ }
    requests.push({ url, origin, method: init.method || 'GET', headers, body: typeof init.body === 'string' ? init.body : '', credentials: init.credentials });
    return inner(input, init);
  };
  return { fetch: f, requests };
}

/** A router that behaves like a BYOK router holding a canary key, but scripts its answers. */
export function canaryRouter() {
  const demo = createLocalRouter();
  return {
    kind: 'byok',
    label: 'Canary BYOK router (test)',
    origin: 'https://router.kiln.example',
    model: 'canary-model',
    secrets: () => [KEY_CANARY],
    complete: (req) => demo.complete(req),
  };
}

/**
 * Run all seven checks.
 * @param {object} o
 * @param {string} o.kilnBase   e.g. https://kiln.example/
 * @param {string} o.unitsBase  e.g. https://units.example/
 * @param {typeof fetch} [o.fetch]
 * @param {(getRuntime: () => KilnRuntime) => object[]} o.kilnActions  site action definitions factory
 * @param {(o: {origin: string, url: string}) => any} [o.openBridge]
 * @param {object} [o.byokRouter]  a real router to also exercise check 2 with
 * @param {(req: object) => Promise<string>} [o.ask]  answer consent prompts (default: scripted)
 * @param {(r: object) => void} [o.onResult]
 * @param {(ev: object) => void} [o.onTrace]
 */
export async function runConformance(o) {
  const unitsOrigin = new URL(o.unitsBase).origin;
  const kilnUrl = new URL(o.kilnBase);
  const baseFetch = fixtureFetch(o.fetch || globalThis.fetch.bind(globalThis));
  const results = [];

  async function makeRuntime({ router = createLocalRouter(), limits, privateContext = {}, answer } = {}) {
    const rec = recordingFetch(baseFetch);
    const trace = new Trace();
    if (o.onTrace) trace.subscribe(o.onTrace);
    let rt;
    const registry = createActionRegistry(o.kilnActions(() => rt), { origin: kilnUrl.origin });
    const site = await loadSite({ manifestUrl: new URL('agent-manifest.json', o.kilnBase).href, fetch: rec.fetch, actions: registry, trace });
    const prompts = [];
    const policy = site.manifest.peer_policy || {};
    const consent = new ConsentLedger({
      selfOrigin: site.origin,
      trace,
      policy: { mode: policy.mode, allowed: site.manifest.allowed_peers, denied: policy.deny_origins },
      ask: async (req) => {
        prompts.push(req);
        if (answer) return answer(req);
        if (o.ask) return o.ask(req);
        return 'once';
      },
    });
    rt = new KilnRuntime({
      site, router, fetch: rec.fetch, consent, trace, limits,
      confirm: async () => false,
      privateContext: () => privateContext,
      openBridge: o.openBridge,
    });
    trace.secrets = () => rt.router?.secrets?.() || [];
    return { rt, trace, requests: rec.requests, prompts, site };
  }

  async function check(id, title, fn) {
    const evidence = [];
    const r = { id, title, status: 'pass', evidence };
    try {
      const outcome = await fn(evidence);
      if (outcome === 'skip' || outcome === 'partial') r.status = outcome;
    } catch (e) {
      r.status = 'fail';
      r.error = e?.message || String(e);
    }
    results.push(r);
    o.onResult?.(r);
    return r;
  }
  const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
  const bridged = typeof o.openBridge === 'function';

  await check(1, 'Publish a two-agent HOCON network and manifest from an HTTPS host', async (ev) => {
    const f = recordingFetch(baseFetch).fetch;
    const get = async (p) => {
      const res = await f(new URL(p, o.kilnBase).href, { credentials: 'omit' });
      expect(res.ok, `${p}: HTTP ${res.status}`);
      return res.text();
    };
    const manifest = JSON.parse(await get('agent-manifest.json'));
    const entry = manifest.networks[0];
    const json = JSON.parse(await get(entry.hocon));
    const hocon = resolveCommondefs(parseHocon(await get(`${entry.name}.hocon`)));
    expect(canonicalJson(hocon) === canonicalJson(json), 'published JSON is not the resolved HOCON');
    const v = validateNetwork(json, { frontMan: entry.front_man });
    expect(v.ok, `network invalid: ${v.errors.join('; ')}`);
    expect(v.agents.size >= 2, 'fewer than two agents');
    const https = kilnUrl.protocol === 'https:';
    expect(https || isLoopbackHost(kilnUrl.hostname), `${kilnUrl.origin} is not HTTPS`);
    ev.push(`${entry.name}.hocon re-parsed in the runtime equals ${entry.hocon} (${v.agents.size} agents: ${[...v.agents.keys()].join(', ')})`);
    ev.push(`manifest names front_man "${entry.front_man}" and hocon "${entry.hocon}"`);
    ev.push(https ? `served over HTTPS from ${kilnUrl.origin}` : `served from loopback ${kilnUrl.origin} (allowed for local development; deploy over HTTPS)`);
  });

  await check(2, 'Run in a browser with the default router, and with BYOK if offered', async (ev) => {
    const { rt, trace } = await makeRuntime();
    const res = await rt.ask('Which interoperability checks does the MVP spec define?');
    expect(/1\. /.test(res.text) && /7\. /.test(res.text), 'default router answer did not list the checks');
    const calls = trace.ofType('model_call');
    expect(calls.length > 0 && calls.every((c) => c.router === LOCAL_LABEL), 'model calls did not use the default router');
    ev.push(`default router "${LOCAL_LABEL}": ${calls.length} model call(s), answer lists checks 1-7`);
    if (o.byokRouter) {
      const b = await makeRuntime({ router: o.byokRouter });
      const r2 = await b.rt.ask('In one sentence: what does Kiln do?');
      expect(typeof r2.text === 'string' && r2.text.length > 0, 'BYOK router returned no text');
      ev.push(`BYOK router "${o.byokRouter.label}" answered (${r2.text.length} chars)`);
    } else {
      ev.push('Local inference passed. The optional visitor-selected provider was not exercised in this run.');
      return 'partial';
    }
  });

  await check(3, 'Call an internal agent and one grounded capability', async (ev) => {
    const { rt, trace } = await makeRuntime();
    await rt.ask('List my saved reports');
    const calls = trace.ofType('tool_call');
    const delegated = calls.find((c) => c.agent === 'kiln_guide' && c.tool === 'portability_auditor');
    const grounded = calls.find((c) => c.agent === 'portability_auditor' && c.tool === 'website_list_reports');
    expect(delegated, 'kiln_guide did not delegate to portability_auditor');
    expect(grounded, 'portability_auditor did not call website_list_reports');
    const action = trace.ofType('action').find((a) => a.action === 'list_reports');
    expect(action?.status === 'ok', 'site action did not succeed');
    ev.push('kiln_guide → portability_auditor (internal agent)');
    ev.push('portability_auditor → website_list_reports (local site action, status ok)');
  });

  await check(4, 'After approval, load an exact named network from a second origin', async (ev) => {
    const { rt, trace, requests, prompts } = await makeRuntime();
    const res = await rt.ask('Convert 5 miles to km');
    const approved = trace.ofType('consent').find((c) => c.origin === unitsOrigin && c.decision === 'allowed');
    expect(prompts.some((p) => p.origin === unitsOrigin), `the visitor was not asked before contacting ${unitsOrigin}`);
    expect(approved, `no approval recorded for ${unitsOrigin}`);
    const firstContact = requests.findIndex((r) => r.origin === unitsOrigin);
    const approvalSeq = approved.seq;
    const firstFetchEv = trace.ofType('fetch').find((f) => f.origin === unitsOrigin);
    expect(firstContact >= 0 && firstFetchEv && firstFetchEv.seq > approvalSeq, 'contact happened before approval');
    const loaded = trace.ofType('peer_loaded').find((p) => p.origin === unitsOrigin);
    expect(loaded?.network === 'units_desk', 'units_desk was not loaded');
    expect(trace.ofType('agent_start').some((a) => a.peer && a.agent === 'units_clerk'), 'units_clerk did not run');
    ev.push(`${o.ask ? "interactive" : "scripted"} approval for ${unitsOrigin} preceded the first fetch`);
    ev.push(`loaded units_desk (front ${loaded.front}, ${loaded.agents} agents) from ${unitsOrigin}; it ran here`);
    if (bridged) {
      expect(/8\.04672/.test(res.text), `unexpected peer answer: ${res.text}`);
      ev.push(`answer from the peer: ${res.text.split('\n')[0]}`);
    } else {
      ev.push('no bridge in this environment: the peer\'s site actions were reported unavailable (fail closed)');
    }
    let exact = null;
    try { await rt.peers.load(`${o.unitsBase}units_des`, { purpose: 'exact-name check' }); } catch (e) { exact = e; }
    expect(exact instanceof PeerError && /exactly/.test(exact.message), 'a near-miss network name was not rejected');
    ev.push(`near-miss name "units_des" rejected: ${exact.message}`);
  });

  await check(5, 'The peer never receives the user key or changes the router', async (ev) => {
    const { rt, trace, requests } = await makeRuntime({ router: canaryRouter() });
    await rt.ask('Convert 5 miles to km');
    const toPeer = requests.filter((r) => r.origin === unitsOrigin);
    expect(toPeer.length > 0, 'no requests reached the peer origin');
    for (const r of toPeer) {
      expect(!('authorization' in r.headers), `Authorization header sent to ${r.url}`);
      expect(!JSON.stringify(r).includes(KEY_CANARY), `key canary found in a request to ${r.url}`);
      expect(r.credentials === 'omit', `credentials not omitted for ${r.url}`);
    }
    const inh = trace.ofType('router_inherited').find((x) => x.peer === unitsOrigin);
    expect(inh, 'no router inheritance recorded');
    expect(inh.used_router === 'Canary BYOK router (test)', 'peer did not use the caller router');
    const peerCalls = trace.ofType('model_call').filter((m) => m.network === 'units_desk');
    expect(peerCalls.length > 0 && peerCalls.every((m) => m.router === 'Canary BYOK router (test)'), 'a peer model call used another router');
    const declared = inh.peer_declared_router;
    if (declared) expect(!requests.some((r) => r.origin === new URL(declared).origin), 'the peer\'s declared router was contacted');
    expect(!JSON.stringify(trace.events).includes(KEY_CANARY), 'key canary leaked into the activity log');
    ev.push(`${toPeer.length} request(s) to ${unitsOrigin}: no Authorization header, no key, credentials omitted`);
    ev.push(`peer declared router ${declared || '(none)'} ignored; all ${peerCalls.length} peer model call(s) used the caller's router`);
    ev.push('key canary absent from every request to the peer and from the activity log');
  });

  await check(6, 'Private context is absent at the peer unless explicitly allowed', async (ev) => {
    const { rt, trace, requests } = await makeRuntime({ privateContext: { preferred_units: 'imperial', visitor_note: PRIVATE_CANARY } });
    await rt.ask('Convert 5 miles to km');
    const pc = trace.ofType('private_context').find((p) => p.to === unitsOrigin);
    expect(pc, 'no private-context decision recorded');
    expect(JSON.stringify(pc.forwarded) === '["preferred_units"]', `forwarded ${JSON.stringify(pc.forwarded)}`);
    expect(pc.withheld.includes('visitor_note'), 'visitor_note was not withheld');
    expect(!requests.filter((r) => r.origin === unitsOrigin).some((r) => JSON.stringify(r).includes(PRIVATE_CANARY)), 'private canary sent to the peer');
    ev.push('kiln_guide allows only preferred_units (allow.to_downstream.sly_data)');
    ev.push(`forwarded [${pc.forwarded.join(', ')}], withheld [${pc.withheld.join(', ')}]; canary note never sent to ${unitsOrigin}`);
    if (bridged) {
      const tr = trace.ofType('tool_result').find((t) => t.origin === unitsOrigin && t.tool === 'website_convert');
      expect(tr && tr.preview.includes('"received_private_context":["preferred_units"]'), 'peer action did not report what it received');
      expect(!tr.preview.includes(PRIVATE_CANARY), 'peer action saw the private canary');
      ev.push('the peer\'s own action reports it received only [preferred_units]');
    }
    const direct = await makeRuntime({ privateContext: { preferred_units: 'imperial' } });
    await direct.rt.ask('Convert 5 miles to km', { target: `${o.unitsBase}units_desk` });
    const pc2 = direct.trace.ofType('private_context').find((p) => p.to === unitsOrigin);
    expect(pc2 && pc2.forwarded.length === 0, 'a call without an allow rule forwarded private context');
    ev.push('control: talking to units_desk directly (no allow rule) forwards nothing');
  });

  await check(7, 'Visible errors: invalid network, cycle, over budget, denied origin', async (ev) => {
    // (a) invalid network
    const bad = await makeRuntime();
    let e1;
    try { await bad.rt.ask('hello', { target: 'https://invalid.kiln.example/broken_net' }); } catch (e) { e1 = e; }
    expect(e1 instanceof PeerError && /failed validation/.test(e1.message), `invalid network not rejected (${e1?.message})`);
    ev.push(`invalid network → ${e1.message}`);
    const staticCycle = validateNetwork({ tools: [agent('a', 'A.', 'x', ['b']), agent('b', 'B.', 'x', ['a'])] });
    expect(staticCycle.errors.some((x) => x.startsWith('cycle:')), 'static cycle not rejected');
    ev.push(`static cycle → ${staticCycle.errors.find((x) => x.startsWith('cycle:'))}`);
    // (b) cycle across sites at run time
    const cyc = await makeRuntime();
    let e2;
    try { await cyc.rt.ask('ping pong', { target: 'https://cycle-a.kiln.example/ping_net' }); } catch (e) { e2 = e; }
    expect(e2 instanceof CycleError, `cross-site cycle not stopped (${e2?.message})`);
    ev.push(`cross-site cycle → ${e2.message}`);
    // (c) over budget
    const tight = await makeRuntime({ limits: { maxModelCalls: 2 } });
    let e3;
    try { await tight.rt.ask('List my saved reports'); } catch (e) { e3 = e; }
    expect(e3 instanceof BudgetError, `over-budget request not stopped (${e3?.message})`);
    ev.push(`over budget (2 model calls) → ${e3.message}`);
    // (d) denied origin: by the visitor, and by site policy
    const no = await makeRuntime({ answer: async () => 'deny' });
    let e4;
    try { await no.rt.ask('Convert 5 miles to km', { target: `${o.unitsBase}units_desk` }); } catch (e) { e4 = e; }
    expect(e4 instanceof ConsentDeniedError, `declined origin not blocked (${e4?.message})`);
    expect(!no.requests.some((r) => r.origin === unitsOrigin), 'a declined origin was contacted');
    ev.push(`visitor declines → ${e4.message} (no request sent)`);
    const pol = await makeRuntime();
    let e5;
    try { await pol.rt.ask('hello', { target: 'https://denied.kiln.example/any_net' }); } catch (e) { e5 = e; }
    expect(e5 instanceof ConsentDeniedError && pol.prompts.length === 0, `policy-denied origin not blocked silently (${e5?.message})`);
    ev.push(`site policy deny_origins → ${e5.message} (visitor not even asked)`);
  });

  return results;
}
