// Kiln runtime: the engine that executes a data-only agent network in the
// browser (MVP 3.1, 3.2, 4 and 5).
//
//  * Agent loop with tool calls, delegation to internal agents, error
//    propagation and bounded history.
//  * Finite limits on depth, agent invocations, model calls, remote calls,
//    elapsed time and steps per agent; tool calls run one at a time
//    (concurrency 1). Over-budget runs stop and are never reported as
//    successful.
//  * Re-entering an agent that is already on the call stack is a cycle and
//    stops the run; calling the same agent again later is fine.
//  * Peers run here, with the CALLER's router and limits. Peer router
//    metadata is informational only. The key never leaves for the peer.
//  * Private context (sly_data) is deny-by-default: only fields an agent
//    names in allow.to_downstream.sly_data cross to a peer.
// SPDX-License-Identifier: Apache-2.0

import { validateSchema, isObjectSchema } from './schema.js';
import {
  validateNetwork, validateManifest, selectNetwork, classifyRef, toolRefsOf, parseNetworkRef, checkSecureUrl, DEFAULT_PARAMETERS,
} from './validate.js';
import { parseHocon, resolveCommondefs } from './hocon.js';
import { invokeAction } from './actions.js';
import { PeerLoader } from './peers.js';
import { McpClient, mcpResultToValue } from './mcp.js';
import { ConsentLedger } from './consent.js';
import { Trace } from './trace.js';
import {
  BudgetError, CycleError, InvalidNetworkError, KilnError, isFatal,
} from './errors.js';

export const DEFAULT_LIMITS = Object.freeze({
  maxDepth: 4, // nested agent invocations, peers included
  maxInvocations: 16, // agent invocations per visitor request
  maxModelCalls: 32, // router calls per visitor request
  maxRemoteCalls: 8, // manifest/network fetches, MCP and bridge calls per request
  maxSeconds: 120, // wall-clock time per visitor request
  maxSteps: 8, // model turns per agent invocation
  maxHistoryMessages: 12, // front-agent conversation memory
  maxToolResultChars: 12000,
  concurrency: 1, // tool calls are executed one at a time
});

const COUNTER_LIMIT = { invocations: 'maxInvocations', modelCalls: 'maxModelCalls', remoteCalls: 'maxRemoteCalls' };

/**
 * Load this site's own manifest and network (same origin) and validate them
 * strictly against the site actions the page provides.
 */
export async function loadSite({ manifestUrl, networkName, fetch: doFetch, actions, trace } = {}) {
  const f = doFetch || globalThis.fetch.bind(globalThis);
  const getText = async (url) => {
    trace?.add('load', { url });
    const res = await f(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!res.ok) throw new InvalidNetworkError(`${url} answered HTTP ${res.status}`);
    return res.text();
  };
  const absolute = new URL(manifestUrl, globalThis.location?.href).href;
  let manifest;
  try { manifest = JSON.parse(await getText(absolute)); } catch (e) {
    if (e instanceof KilnError) throw e;
    throw new InvalidNetworkError(`agent-manifest.json is not valid JSON: ${e.message}`);
  }
  const mv = validateManifest(manifest);
  if (!mv.ok) throw new InvalidNetworkError(`agent-manifest.json is invalid: ${mv.errors.join('; ')}`, mv);
  const entry = networkName ? selectNetwork(manifest, networkName) : manifest.networks[0];
  if (!entry) throw new InvalidNetworkError(`agent-manifest.json has no network named "${networkName}"`);
  const defUrl = new URL(entry.hocon, absolute).href;
  const text = (await getText(defUrl)).trim();
  let network;
  try { network = JSON.parse(text); } catch {
    try { network = parseHocon(text); } catch (e) { throw new InvalidNetworkError(`network definition could not be parsed: ${e.message}`); }
  }
  network = resolveCommondefs(network);
  const validation = validateNetwork(network, { frontMan: entry.front_man, siteActions: actions?.names || new Set(), strictSiteActions: true });
  let links = null;
  try {
    const lt = await getText(new URL('links.json', absolute).href);
    links = JSON.parse(lt);
  } catch { links = null; }
  const siteBase = new URL('./', absolute).href;
  return { origin: new URL(absolute).origin, siteBase, manifestUrl: absolute, manifest, entry, name: entry.name, network, validation, actions: actions || null, links };
}

export class KilnRuntime {
  /**
   * @param {object} o
   * @param {object} o.site            result of loadSite()
   * @param {object} o.router          createChatRouter() or createDemoRouter()
   * @param {typeof fetch} [o.fetch]
   * @param {ConsentLedger} [o.consent]
   * @param {(proposal: object) => Promise<boolean>} [o.confirm]
   * @param {Trace} [o.trace]
   * @param {Partial<typeof DEFAULT_LIMITS>} [o.limits]
   * @param {() => object} [o.privateContext]   current private context (sly_data)
   * @param {(o: {origin: string, url: string}) => any} [o.openBridge]
   */
  constructor(o) {
    this.site = o.site;
    this.router = o.router;
    this.fetch = o.fetch || globalThis.fetch.bind(globalThis);
    this.trace = o.trace || new Trace({ secrets: () => this.router?.secrets?.() || [] });
    if (!o.trace) this.trace.secrets = () => this.router?.secrets?.() || [];
    const policy = this.site?.manifest?.peer_policy || {};
    this.consent = o.consent || new ConsentLedger({
      selfOrigin: this.site?.origin,
      trace: this.trace,
      policy: { mode: policy.mode, allowed: this.site?.manifest?.allowed_peers, denied: policy.deny_origins },
    });
    this.confirm = o.confirm;
    this.limits = { ...DEFAULT_LIMITS, ...(o.limits || {}) };
    this.privateContext = o.privateContext || (() => ({}));
    this.openBridge = o.openBridge || null;
    this.peers = new PeerLoader({ fetch: this.fetch, consent: this.consent, trace: this.trace });
    this.histories = new Map();
    this.unknownOutcomes = new Set();
    this.mcpClients = new Map();
    this.bridges = new Map();
    this.linkOverrides = {};
    this.runCounter = 0;
  }

  setRouter(router) {
    this.router = router;
    this.trace.add('router', { label: router.label, origin: router.origin, model: router.model, kind: router.kind });
  }

  clearHistory() {
    this.histories.clear();
  }

  /**
   * Answer one visitor message.
   * @param {string} text
   * @param {{signal?: AbortSignal, onText?: (t: string) => void, target?: string}} [opts]
   *        target: a peer network URL to talk to directly instead of this site's network
   */
  async ask(text, opts = {}) {
    if (!this.router) throw new KilnError('No router is configured.', 'setup');
    if (typeof text !== 'string' || !text.trim()) throw new KilnError('Type a message first.', 'empty');
    const run = this.newRun(opts.signal);
    run.onPeerRead = opts.onPeerRead;
    const historyKey = opts.target || 'self';
    const history = this.histories.get(historyKey) || [];
    this.trace.add('run_start', { run: run.id, router: this.router.label, router_origin: this.router.origin, model: this.router.model, target: opts.target || this.site?.name });
    try {
      let answer;
      if (opts.target) {
        const out = await this.invokePeer(opts.target, { request: text }, run, { privateContext: {}, origin: this.site?.origin }, null, { history, onText: opts.onText, direct: true });
        answer = out.answer;
      } else {
        const v = this.site?.validation;
        if (!v?.ok) throw new InvalidNetworkError(`This site's network is invalid: ${(v?.errors || ['not loaded']).join('; ')}`, v);
        const ctx = this.siteContext();
        const res = await this.invokeAgent(ctx, v.front, { request: text }, run, { history, onText: opts.onText });
        answer = res.text;
      }
      history.push({ role: 'user', content: text }, { role: 'assistant', content: answer || '' });
      while (history.length > this.limits.maxHistoryMessages) history.shift();
      this.histories.set(historyKey, history);
      this.trace.add('run_end', { run: run.id, status: 'ok', counters: { ...run.counters }, seconds: (Date.now() - run.started) / 1000 });
      return { text: answer, runId: run.id, counters: { ...run.counters } };
    } catch (e) {
      const err = this.translate(e, run);
      this.trace.add('error', { run: run.id, code: err.code || err.name, message: err.message });
      this.trace.add('run_end', { run: run.id, status: 'failed', code: err.code || err.name, counters: { ...run.counters } });
      throw err;
    } finally {
      clearTimeout(run.timer);
    }
  }

  siteContext() {
    const s = this.site;
    return {
      name: s.name, origin: s.origin, siteBase: s.siteBase, network: s.network, validation: s.validation,
      actions: s.actions, links: s.links, isPeer: false, privateContext: this.privateContext() || {},
    };
  }

  newRun(signal) {
    const ctl = new AbortController();
    const seconds = Math.min(this.limits.maxSeconds, Number(this.site?.network?.max_execution_seconds) || Infinity);
    const run = {
      id: `run-${++this.runCounter}`,
      started: Date.now(),
      deadline: Date.now() + seconds * 1000,
      seconds,
      expired: false,
      counters: { invocations: 0, modelCalls: 0, remoteCalls: 0 },
      stack: [],
      signal: ctl.signal,
      scope: this.consent.scope(),
    };
    run.timer = setTimeout(() => { run.expired = true; ctl.abort(); }, seconds * 1000);
    if (signal) {
      if (signal.aborted) ctl.abort();
      else signal.addEventListener('abort', () => ctl.abort(), { once: true });
    }
    return run;
  }

  translate(e, run) {
    if (run.expired && !(e instanceof BudgetError)) return new BudgetError(`time limit reached (${run.seconds} s); the request was stopped`);
    if (e?.name === 'AbortError' || (run.signal.aborted && !(e instanceof KilnError))) {
      const err = new KilnError('Stopped.', 'aborted');
      return err;
    }
    return e;
  }

  check(run) {
    if (run.expired || Date.now() > run.deadline) {
      run.expired = true;
      throw new BudgetError(`time limit reached (${run.seconds} s); the request was stopped`);
    }
    if (run.signal.aborted) {
      const e = new Error('Stopped.');
      e.name = 'AbortError';
      throw e;
    }
  }

  bump(run, counter) {
    this.check(run);
    run.counters[counter]++;
    const limitName = COUNTER_LIMIT[counter];
    const limit = this.limits[limitName];
    if (run.counters[counter] > limit) {
      this.trace.add('budget', { run: run.id, counter, limit });
      throw new BudgetError(`${counter} limit reached (${limit} per request); the request was stopped`, { counter, limit });
    }
  }

  async invokeAgent(ctx, agentName, args, run, opts = {}) {
    const key = `${ctx.origin}|${ctx.name}|${agentName}`;
    const label = (k) => { const [o, n, a] = k.split('|'); return o === this.site?.origin ? `${n}/${a}` : `${new URL(o).host}/${n}/${a}`; };
    const idx = run.stack.indexOf(key);
    if (idx >= 0) {
      const path = [...run.stack.slice(idx), key].map(label).join(' -> ');
      this.trace.add('budget', { run: run.id, counter: 'cycle', path });
      throw new CycleError(`cycle detected: ${path}; the request was stopped`);
    }
    if (run.stack.length >= this.limits.maxDepth) {
      this.trace.add('budget', { run: run.id, counter: 'depth', limit: this.limits.maxDepth });
      throw new BudgetError(`depth limit reached (${this.limits.maxDepth} nested agents); the request was stopped`);
    }
    this.bump(run, 'invocations');
    const agent = ctx.validation.agents.get(agentName);
    if (!agent) throw new InvalidNetworkError(`agent "${agentName}" is not defined in ${ctx.name}`);
    run.stack.push(key);
    this.trace.add('agent_start', { run: run.id, network: ctx.name, origin: ctx.origin, agent: agentName, depth: run.stack.length, peer: !!ctx.isPeer });
    try {
      const { tools, handlers, unavailable } = await this.buildTools(ctx, agent, run);
      let system = agent.instructions;
      if (unavailable.length) {
        system += `\n\n[Runtime note] These capabilities are unavailable right now, so do not claim results from them: ${unavailable.join('; ')}.`;
      }
      const messages = [{ role: 'system', content: system }, ...(opts.history || []), { role: 'user', content: userContent(args) }];
      const maxSteps = Math.min(this.limits.maxSteps, Number(ctx.network.max_steps) || Infinity);
      for (let step = 1; step <= maxSteps; step++) {
        this.bump(run, 'modelCalls');
        this.trace.add('model_call', { run: run.id, agent: agentName, network: ctx.name, router: this.router.label, router_origin: this.router.origin, model: this.router.model, step, tools: tools.map((t) => t.function.name) });
        let res;
        try {
          res = await this.router.complete({ messages, tools: tools.length ? tools : undefined, signal: run.signal, onText: opts.onText });
        } catch (e) {
          if (run.expired) throw new BudgetError(`time limit reached (${run.seconds} s); the request was stopped`);
          throw e;
        }
        if (!res.toolCalls?.length) {
          this.trace.add('agent_end', { run: run.id, network: ctx.name, agent: agentName, steps: step });
          return { text: res.content || '' };
        }
        messages.push({
          role: 'assistant',
          content: res.content || null,
          tool_calls: res.toolCalls.map((tc) => ({ id: tc.id, type: 'function', function: { name: tc.name, arguments: tc.arguments || '{}' } })),
        });
        for (const tc of res.toolCalls) {
          this.check(run);
          let out;
          const handler = handlers.get(tc.name);
          let parsed = null;
          try { parsed = tc.arguments ? JSON.parse(tc.arguments) : {}; } catch { parsed = null; }
          this.trace.add('tool_call', { run: run.id, agent: agentName, network: ctx.name, tool: tc.name, args: parsed ?? tc.arguments });
          if (!handler) {
            out = { error: `unknown tool "${tc.name}"; use only the listed tools` };
          } else if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            out = { error: 'tool arguments must be a JSON object' };
          } else {
            try {
              out = await handler(parsed);
            } catch (e) {
              if (isFatal(e) || run.signal.aborted) throw e;
              out = { error: e?.message || String(e), code: e?.code };
              this.trace.add('error', { run: run.id, agent: agentName, tool: tc.name, code: e?.code || e?.name, message: e?.message });
            }
          }
          this.trace.add('tool_result', { run: run.id, agent: agentName, network: ctx.name, origin: ctx.origin, tool: tc.name, status: out?.status || (out?.error ? 'error' : 'ok'), preview: truncate(JSON.stringify(out ?? null), 400) });
          messages.push({ role: 'tool', tool_call_id: tc.id, content: truncate(JSON.stringify(out ?? null), this.limits.maxToolResultChars) });
        }
      }
      this.trace.add('budget', { run: run.id, counter: 'steps', limit: maxSteps, agent: agentName });
      throw new BudgetError(`agent "${agentName}" used all ${maxSteps} steps without finishing; the request was stopped`);
    } finally {
      run.stack.pop();
    }
  }

  async buildTools(ctx, agent, run) {
    const names = new Set(ctx.validation.agents.keys());
    const tools = [];
    const handlers = new Map();
    const unavailable = [];
    const used = new Set();
    const uniq = (base) => {
      let n = sanitize(base).slice(0, 64);
      let i = 2;
      while (used.has(n)) n = `${sanitize(base).slice(0, 60)}_${i++}`;
      used.add(n);
      return n;
    };
    const add = (name, description, parameters, handler) => {
      tools.push({ type: 'function', function: { name, description: String(description || name).slice(0, 1024), parameters } });
      handlers.set(name, handler);
    };
    const refs = toolRefsOf(agent) || [];
    const siteActionRefs = refs.map((r) => classifyRef(r, names)).filter((c) => c.kind === 'site_action');
    let bridgeActions = null;
    if (ctx.isPeer && siteActionRefs.length) bridgeActions = await this.peerBridgeActions(ctx, run, unavailable);

    for (const ref of refs) {
      const c = classifyRef(ref, names);
      switch (c.kind) {
        case 'agent': {
          const sub = ctx.validation.agents.get(c.name);
          const params = isObjectSchema(sub.function?.parameters) ? sub.function.parameters : DEFAULT_PARAMETERS;
          add(uniq(c.name), sub.function?.description, params, async (a) => {
            const errs = validateSchema(params, a);
            if (errs.length) return { error: `invalid arguments for ${c.name}: ${errs.join('; ')}` };
            const r = await this.invokeAgent(ctx, c.name, a, run, {});
            return { answer: r.text };
          });
          break;
        }
        case 'site_action': {
          if (!ctx.isPeer && ctx.actions?.get(c.action)) {
            const def = ctx.actions.toolDef(c.action);
            add(uniq(c.name), def.function.description, def.function.parameters, (a) => invokeAction(ctx.actions, c.action, a, {
              confirm: this.confirm, trace: this.trace, privateContext: ctx.privateContext, unknownOutcomes: this.unknownOutcomes, agent: agent.name,
            }));
          } else if (ctx.isPeer && bridgeActions?.has(c.action)) {
            const d = bridgeActions.get(c.action);
            add(uniq(c.name), `${d.description} [runs on ${new URL(ctx.origin).host}]`, isObjectSchema(d.parameters) ? d.parameters : { type: 'object' }, async (a) => {
              const errs = validateSchema(d.parameters, a);
              if (errs.length) return { status: 'invalid_arguments', error: errs.join('; ') };
              this.bump(run, 'remoteCalls');
              const forwarded = Object.keys(ctx.privateContext || {});
              this.trace.add('bridge_call', { run: run.id, origin: ctx.origin, action: c.name, args: a, private_context_keys: forwarded });
              const bridge = this.bridges.get(ctx.bridgeUrl);
              await this.consent.require({ origin: ctx.origin, purpose: `run the shared lookup ${c.action}`, kind: 'bridge call', detail: {arguments: a} });
              const result = await bridge.call(c.action, a, ctx.privateContext || {});
              run.onPeerRead?.({ origin: ctx.origin, network: ctx.name, definitionSha256: ctx.definitionSha256, definitionUrl: ctx.definitionUrl, action: c.action, result });
              return { status: 'ok', result };
            });
          } else {
            const why = ctx.isPeer ? `${c.name} belongs to ${ctx.origin} and is not shared with other sites` : `${c.name} is not provided by this page`;
            unavailable.push(why);
            this.trace.add('capability_unavailable', { run: run.id, agent: agent.name, network: ctx.name, capability: c.name, reason: why });
          }
          break;
        }
        case 'peer':
        case 'link':
        case 'peer_path': {
          let url;
          if (c.kind === 'peer') url = c.url;
          else if (c.kind === 'peer_path') url = new URL(c.path.replace(/^\/+/, ''), ctx.siteBase).href;
          else {
            const entry = this.linkOverrides[c.link] ?? ctx.links?.networks?.[ctx.name]?.[c.link] ?? ctx.links?.networks?.[c.link];
            url = typeof entry === 'string' ? entry : entry?.url;
          }
          let ref;
          try { ref = parseNetworkRef(url); } catch (e) {
            const why = `${c.label} (${url ? e.message : 'no URL is configured in links.json'})`;
            unavailable.push(why);
            this.trace.add('capability_unavailable', { run: run.id, agent: agent.name, capability: c.label, reason: why });
            break;
          }
          const label = ctx.network.link_labels?.[c.url || url] || ctx.links?.labels?.[c.link];
          const desc = `Ask the "${ref.name}" agent network published by ${new URL(ref.origin).host}${label ? ` (${label})` : ''}. It runs in this browser with the visitor's model, after the visitor approves contact with ${ref.origin}. Send a self-contained request.`;
          add(uniq(`peer_${ref.name}`), desc, DEFAULT_PARAMETERS, (a) => this.invokePeer(ref.url, a, run, ctx, agent));
          break;
        }
        case 'mcp': {
          await this.addMcpTools(ctx, agent, run, c, { add, uniq, unavailable });
          break;
        }
        default: {
          const why = `${c.label || JSON.stringify(ref)} (${c.reason || 'unsupported reference'})`;
          unavailable.push(why);
          this.trace.add('capability_unavailable', { run: run.id, agent: agent.name, capability: c.label, reason: why });
        }
      }
    }
    return { tools, handlers, unavailable };
  }

  async peerBridgeActions(ctx, run, unavailable) {
    if (!ctx.bridgeUrl) return null;
    if (!this.openBridge) {
      unavailable.push(`site actions of ${ctx.origin} (no bridge support in this environment)`);
      return null;
    }
    try {
      const secure = checkSecureUrl(ctx.bridgeUrl);
      if (!secure.ok || secure.url.origin !== ctx.origin) throw new KilnError('the bridge page must be on the peer origin', 'bridge');
      await this.consent.require({ origin: ctx.origin, purpose: `open ${ctx.origin}'s read-only bridge so its agents can use the site's shared lookups`, kind: 'bridge', scope: run.scope });
      let bridge = this.bridges.get(ctx.bridgeUrl);
      if (!bridge) {
        this.bump(run, 'remoteCalls');
        this.trace.add('fetch', { origin: ctx.origin, url: ctx.bridgeUrl, kind: 'bridge page', credentials: 'n/a (iframe)' });
        bridge = await this.openBridge({ origin: ctx.origin, url: ctx.bridgeUrl });
        this.bridges.set(ctx.bridgeUrl, bridge);
      }
      const list = await bridge.list();
      return new Map(list.map((d) => [d.name, d]));
    } catch (e) {
      if (isFatal(e)) throw e;
      unavailable.push(`site actions of ${ctx.origin} (${e.message})`);
      this.trace.add('error', { run: run.id, origin: ctx.origin, kind: 'bridge', message: e.message });
      return null;
    }
  }

  async addMcpTools(ctx, agent, run, c, { add, uniq, unavailable }) {
    const secure = checkSecureUrl(c.url);
    if (!secure.ok) { unavailable.push(`MCP ${c.url} (${secure.reason})`); return; }
    const origin = secure.url.origin;
    try {
      await this.consent.require({ origin, purpose: `list the tools offered by the MCP server ${secure.url.href} (for ${agent.name})`, kind: 'mcp discovery', scope: run.scope });
      let client = this.mcpClients.get(secure.url.href);
      if (!client) {
        client = new McpClient({ url: secure.url.href, fetch: this.fetch });
        this.mcpClients.set(secure.url.href, client);
      }
      this.bump(run, 'remoteCalls');
      this.trace.add('fetch', { origin, url: secure.url.href, kind: 'mcp tools/list', credentials: 'omit' });
      const list = await client.listTools(run.signal);
      const allowed = c.tools ? list.filter((t) => c.tools.includes(t.name)) : list;
      if (c.tools) {
        const missing = c.tools.filter((n) => !list.some((t) => t.name === n));
        if (missing.length) unavailable.push(`MCP tools ${missing.join(', ')} (not offered by ${secure.url.host})`);
      }
      for (const t of allowed) {
        const params = isObjectSchema(t.inputSchema) ? t.inputSchema : { type: 'object', properties: {} };
        add(uniq(`mcp_${t.name}`), `${t.description || t.name} [MCP tool on ${secure.url.host}]`, params, async (a) => {
          const errs = validateSchema(params, a);
          if (errs.length) return { error: `invalid arguments: ${errs.join('; ')}` };
          await this.consent.require({
            origin, kind: 'mcp call', scope: run.scope, detail: { tool: t.name, arguments: a },
            purpose: `call the MCP tool "${t.name}" on ${secure.url.host} with only these arguments`,
            askEveryTime: !this.consent.sessionAllowed.has(origin),
          });
          this.bump(run, 'remoteCalls');
          this.trace.add('fetch', { origin, url: secure.url.href, kind: `mcp tools/call ${t.name}`, args: a, credentials: 'omit' });
          const r = await client.callTool(t.name, a, run.signal);
          return mcpResultToValue(r);
        });
      }
    } catch (e) {
      if (isFatal(e)) throw e;
      unavailable.push(`MCP server ${secure.url.host} (${e.message})`);
      this.trace.add('capability_unavailable', { run: run.id, agent: agent.name, capability: `MCP ${secure.url.href}`, reason: e.message });
    }
  }

  async invokePeer(url, args, run, fromCtx, fromAgent, opts = {}) {
    const errs = validateSchema(DEFAULT_PARAMETERS, args);
    if (errs.length) return { error: `peer requests need a "request" string: ${errs.join('; ')}` };
    const ref = parseNetworkRef(url);
    const who = fromAgent ? `The agent "${fromAgent.name}" wants to ask` : 'You asked to run';
    const purpose = `${who} the "${ref.name}" network published at ${ref.origin}: “${truncate(args.request, 140)}”`;
    const loaded = await this.peers.load(ref.url, { purpose, scope: run.scope, signal: run.signal, onRemoteCall: () => this.bump(run, 'remoteCalls') });
    this.trace.add('router_inherited', {
      run: run.id, peer: ref.origin, network: ref.name,
      peer_declared_router: loaded.manifest?.llm_router?.base_url || null,
      used_router: this.router.label, used_router_origin: this.router.origin,
    });
    const allowKeys = allowedDownstream(fromAgent);
    const source = fromCtx?.privateContext || {};
    const forwarded = {};
    for (const k of allowKeys) if (Object.prototype.hasOwnProperty.call(source, k)) forwarded[k] = source[k];
    this.trace.add('private_context', { run: run.id, to: ref.origin, network: ref.name, forwarded: Object.keys(forwarded), withheld: Object.keys(source).filter((k) => !(k in forwarded)) });
    const bridgeRel = loaded.manifest?.actions?.bridge;
    const peerCtx = {
      name: ref.name, origin: ref.origin, siteBase: ref.siteBase, network: loaded.network, validation: loaded.validation,
      definitionSha256: loaded.definitionSha256, definitionUrl: loaded.definitionUrl, actions: null, links: loaded.links, isPeer: true, privateContext: Object.freeze(forwarded),
      bridgeUrl: typeof bridgeRel === 'string' ? new URL(bridgeRel, ref.siteBase).href : null,
    };
    const front = loaded.entry.front_man || loaded.validation.front;
    const res = await this.invokeAgent(peerCtx, front, { request: args.request }, run, { history: opts.history, onText: opts.onText });
    this.trace.add('peer_result', { run: run.id, origin: ref.origin, network: ref.name, chars: (res.text || '').length });
    return { answer: res.text, from: `${ref.name} at ${ref.origin}` };
  }
}

export function allowedDownstream(agent) {
  const v = agent?.allow?.to_downstream?.sly_data;
  if (Array.isArray(v)) return v.filter((k) => typeof k === 'string');
  if (v && typeof v === 'object') return Object.entries(v).filter(([, on]) => on === true || typeof on === 'string').map(([k]) => k);
  return [];
}

function userContent(args) {
  const keys = Object.keys(args || {});
  if (keys.length === 1 && keys[0] === 'request' && typeof args.request === 'string') return args.request;
  return JSON.stringify(args);
}

function sanitize(s) {
  return String(s).replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'tool';
}

function truncate(s, n) {
  const str = String(s ?? '');
  return str.length > n ? `${str.slice(0, n - 1)}…` : str;
}
