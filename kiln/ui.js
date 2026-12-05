// Kiln runtime: the assistant UI.
// Chat, consent cards (origin + purpose + what is sent), write confirmations
// (destination + exact arguments), router settings (BYOK, deletable), a
// private-context panel, and a live activity log of everything contacted.
// All untrusted text is rendered with textContent, never as HTML.
// SPDX-License-Identifier: Apache-2.0

import { KilnRuntime, loadSite } from './engine.js';
import { createActionRegistry } from './actions.js';
import { createChatRouter, PRESETS } from './llm.js';
import { createLocalRouter } from './local-router.js';
import { Trace } from './trace.js';
import { ConsentLedger } from './consent.js';
import { openBridge } from './bridge.js';
import { loadProfile, saveProfile, deleteProfile } from './settings.js';
import { parseNetworkRef } from './validate.js';

/** Tiny DOM builder. Strings become text nodes (never HTML). */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  for (const c of children.flat()) {
    if (c === undefined || c === null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const ERROR_TITLES = {
  invalid_network: 'Invalid network',
  cycle: 'Cycle stopped',
  over_budget: 'Limit reached',
  denied_origin: 'Contact not allowed',
  setup: 'Setup needed',
  router: 'Model provider error',
  peer: 'Other site unavailable',
  aborted: 'Stopped',
};

/**
 * Mount a Kiln assistant.
 * @param {HTMLElement} root
 * @param {object} options
 * @param {string} [options.manifestUrl]
 * @param {string} [options.networkName]
 * @param {import('./actions.js').ActionDefinition[]} [options.actions]
 * @param {string} [options.greeting]
 * @param {{key: string, label: string, placeholder?: string, help?: string}[]} [options.privateContextFields]
 * @param {Partial<import('./engine.js').DEFAULT_LIMITS>} [options.limits]
 * @param {(proposal: object) => object} [options.describeAction]  extra plain-language details for confirmations
 * @param {typeof fetch} [options.fetch]
 * @param {(o: {origin: string, url: string}) => any} [options.openBridge]  override the iframe bridge (tests, embedding)
 */
export async function mountAssistant(root, options = {}) {
  const trace = new Trace();
  const actions = createActionRegistry(options.actions || [], { origin: globalThis.location?.origin });
  const dialogs = createDialogHost();
  const privateValues = {};
  let site;
  try {
    site = await loadSite({ manifestUrl: options.manifestUrl || './agent-manifest.json', networkName: options.networkName, actions, fetch: options.fetch, trace });
  } catch (e) {
    root.replaceChildren(h('div', { class: 'kiln kiln-broken', role: 'alert' }, `The assistant could not start: ${e.message}. The rest of this page still works.`));
    throw e;
  }
  const policy = site.manifest.peer_policy || {};
  const consent = new ConsentLedger({
    selfOrigin: site.origin,
    trace,
    policy: { mode: policy.mode, allowed: site.manifest.allowed_peers, denied: policy.deny_origins },
    ask: (req) => dialogs.consent(req),
  });
  const runtime = new KilnRuntime({
    site,
    router: createLocalRouter(),
    fetch: options.fetch,
    consent,
    trace,
    limits: options.limits,
    confirm: (proposal) => dialogs.confirm(proposal, options.describeAction),
    privateContext: () => ({ ...privateValues }),
    openBridge: options.openBridge || ((o) => openBridge({ ...o, document })),
  });
  trace.secrets = () => runtime.router?.secrets?.() || [];

  const brand = site.manifest.brand || site.entry.name;
  const description = site.entry.description || site.network.metadata?.description || '';
  const samples = site.entry.sample_queries || site.network.metadata?.sample_queries || [];
  if (site.manifest.theme?.primary) root.style.setProperty('--kiln-primary', site.manifest.theme.primary);

  // ---------- layout ----------
  const routerBadge = h('span', { class: 'kiln-router' });
  const targetSelect = h('select', { class: 'kiln-target-select', 'aria-label': 'Which agent network to talk to' },
    h('option', { value: '' }, `${brand} (this site)`));
  const log = h('div', { class: 'kiln-log', role: 'log', 'aria-live': 'polite', 'aria-label': 'Conversation' });
  const input = h('textarea', { class: 'kiln-text', rows: '2', placeholder: 'Ask something…', 'aria-label': 'Your message' });
  const send = h('button', { class: 'kiln-send', type: 'submit' }, 'Send');
  const stop = h('button', { class: 'kiln-stop', type: 'button', hidden: true }, 'Stop');
  const form = h('form', { class: 'kiln-input' }, input, h('div', { class: 'kiln-buttons' }, send, stop));
  const chips = h('div', { class: 'kiln-samples', 'aria-label': 'Example questions' },
    samples.slice(0, 5).map((q) => h('button', { type: 'button', class: 'kiln-chip', onclick: () => { input.value = q; input.focus(); } }, q)));
  const activityList = h('ol', { class: 'kiln-activity-list' });
  const activity = h('details', { class: 'kiln-panel kiln-activity' },
    h('summary', {}, 'Activity: what this page did and contacted'),
    h('p', { class: 'kiln-note' }, 'Router calls, permissions, other sites contacted, actions and receipts. Keys are never shown.'),
    activityList,
    h('div', { class: 'kiln-row' },
      h('button', { type: 'button', onclick: () => { consent.reset(); note('Permissions reset. You will be asked again before any other site is contacted.'); } }, 'Reset permissions'),
      h('button', { type: 'button', onclick: () => { runtime.clearHistory(); log.replaceChildren(); greet(); } }, 'Clear conversation')));
  const settings = buildSettings();
  const privatePanel = buildPrivatePanel();

  const ui = h('section', { class: 'kiln', 'aria-label': `${brand} assistant` },
    h('header', { class: 'kiln-head' },
      h('div', {}, h('strong', { class: 'kiln-brand' }, brand), description ? h('span', { class: 'kiln-desc' }, description) : null),
      routerBadge),
    h('label', { class: 'kiln-target' }, h('span', {}, 'Talking to'), targetSelect),
    log, chips, form, settings.el, privatePanel, activity);
  root.replaceChildren(ui, dialogs.el);

  trace.subscribe((ev) => {
    const line = describeEvent(ev, site.origin);
    if (!line) return;
    activityList.append(h('li', { class: `kiln-ev kiln-ev-${ev.type}` }, h('time', {}, ev.time.slice(11, 19)), ' ', line));
    while (activityList.children.length > 200) activityList.firstElementChild.remove();
  });

  function bubble(role, text) {
    const el = h('div', { class: `kiln-msg kiln-${role}` }, text);
    log.append(el);
    log.scrollTop = log.scrollHeight;
    return el;
  }
  function note(text) { return bubble('note', text); }
  function greet() {
    bubble('assistant', options.greeting || `Hi! I'm the ${brand} assistant. ${description}`.trim());
  }

  function setRouterBadge() {
    const r = runtime.router;
    routerBadge.textContent = `Model: ${r.label}`;
    routerBadge.title = r.kind === 'local' ? 'A browser-local statistical model selects tools. Replies come from their results.' :
      `Requests go from this browser to ${r.origin}.`;

  }

  // Apply a saved profile, if any.
  const saved = loadProfile();
  if (saved && saved.preset !== 'demo') {
    try { runtime.setRouter(routerFromProfile(saved, options.fetch)); } catch (e) { note(`Saved model settings could not be used: ${e.message}`); }
  } else {
    runtime.setRouter(createLocalRouter());
  }
  setRouterBadge();
  settings.fill(saved);
  greet();
  if (!site.validation.ok) bubble('error', `This site's network is invalid: ${site.validation.errors.join('; ')}`);

  // ---------- sending ----------
  let controller = null;
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const text = input.value.trim();
    if (!text || controller) return;
    input.value = '';
    bubble('user', text);
    const out = bubble('assistant', '');
    out.classList.add('kiln-pending');
    let streamed = '';
    controller = new AbortController();
    send.disabled = true;
    stop.hidden = false;
    try {
      const res = await runtime.ask(text, {
        signal: controller.signal,
        target: targetSelect.value || undefined,
        onText: (t) => { streamed += t; out.textContent = streamed; },
      });
      out.textContent = res.text || '(no answer)';
    } catch (e) {
      out.remove();
      const title = ERROR_TITLES[e.code] || 'Error';
      bubble('error', `${title}: ${e.message}`);
    } finally {
      out.classList.remove('kiln-pending');
      controller = null;
      send.disabled = false;
      stop.hidden = true;
      log.scrollTop = log.scrollHeight;
    }
  });
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); form.requestSubmit(); }
  });
  stop.addEventListener('click', () => controller?.abort());

  // ---------- settings ----------
  function buildSettings() {
    const preset = h('select', { 'aria-label': 'Model provider' },
      h('option', { value: 'demo' }, 'Local intent model (default)'),
      PRESETS.map((p) => h('option', { value: p.id }, p.label)));
    const baseUrl = h('input', { type: 'url', placeholder: 'https://…/v1', autocomplete: 'off', spellcheck: 'false' });
    const model = h('input', { type: 'text', placeholder: 'model id', autocomplete: 'off', spellcheck: 'false' });
    const key = h('input', { type: 'password', placeholder: 'API key (stays in this browser)', autocomplete: 'off', spellcheck: 'false' });
    const remember = h('input', { type: 'checkbox' });
    const status = h('p', { class: 'kiln-note', role: 'status' });
    const sync = () => {
      const p = PRESETS.find((x) => x.id === preset.value);
      const demo = preset.value === 'demo';
      for (const el of [baseUrl, model, key, remember]) el.disabled = demo;
      if (p) {
        if (p.baseUrl) baseUrl.value = p.baseUrl;
        model.placeholder = p.modelHint;
        key.placeholder = p.needsKey ? 'API key (required, stays in this browser)' : 'API key (optional)';
      }
    };
    preset.addEventListener('change', sync);
    const save = h('button', { type: 'button', class: 'kiln-primary' }, 'Save and use');
    const del = h('button', { type: 'button' }, 'Delete saved setup');
    save.addEventListener('click', () => {
      const profile = { preset: preset.value, baseUrl: baseUrl.value.trim(), model: model.value.trim(), apiKey: key.value.trim(), remember: remember.checked };
      try {
        const router = profile.preset === 'demo' ? createLocalRouter() : routerFromProfile(profile, options.fetch);
        runtime.setRouter(router);
        if (profile.preset === 'demo') deleteProfile(); else saveProfile(profile);
        setRouterBadge();
        status.textContent = profile.preset === 'demo' ? 'Using the local intent model.' :
          `Using ${router.label}. ${profile.remember ? 'Saved on this device.' : 'Kept in memory for this tab only.'}`;
      } catch (e) {
        status.textContent = e.message;
      }
    });
    del.addEventListener('click', () => {
      deleteProfile();
      key.value = '';
      preset.value = 'demo';
      sync();
      runtime.setRouter(createLocalRouter());
      setRouterBadge();
      status.textContent = 'Deleted. Nothing about your model or key is stored by this page now.';
    });
    const el = h('details', { class: 'kiln-panel kiln-settings' },
      h('summary', {}, '⚙ AI model settings'),
      h('p', { class: 'kiln-note' }, 'Bring your own model. This page calls the router you choose directly from your browser. Your key goes only to that router: never to this site, never to other sites\' agents, never into prompts or logs.'),
      h('label', {}, 'Provider ', preset),
      h('label', {}, 'Router URL ', baseUrl),
      h('label', {}, 'Model ', model),
      h('label', {}, 'API key ', key),
      h('label', { class: 'kiln-check' }, remember, ' Remember on this device (otherwise kept only until you close the tab)'),
      h('div', { class: 'kiln-row' }, save, del),
      status);
    return {
      el,
      fill(p) {
        preset.value = p?.preset || 'demo';
        sync();
        if (p) {
          if (p.baseUrl) baseUrl.value = p.baseUrl;
          model.value = p.model || '';
          key.value = p.apiKey || '';
          remember.checked = !!p.remember;
        }
      },
    };
  }

  function buildPrivatePanel() {
    const fields = options.privateContextFields || [];
    if (!fields.length) return null;
    const rows = fields.map((f) => {
      const inp = h('input', { type: 'text', placeholder: f.placeholder || '', autocomplete: 'off' });
      inp.addEventListener('input', () => {
        if (inp.value.trim()) privateValues[f.key] = inp.value.trim(); else delete privateValues[f.key];
      });
      return h('label', {}, `${f.label} `, inp, f.help ? h('small', {}, f.help) : null);
    });
    return h('details', { class: 'kiln-panel kiln-private' },
      h('summary', {}, '🔒 Private context'),
      h('p', { class: 'kiln-note' }, 'Kept in this tab only. It is never put into prompts. A field crosses to another site only if this site\'s network explicitly allows that field for that call; the Activity log shows what was forwarded and what was withheld.'),
      rows);
  }

  return {
    runtime,
    trace,
    consent,
    site,
    /** Add another site's network (by URL) to the "Talking to" list. */
    addTarget(url, label) {
      const ref = parseNetworkRef(url);
      if (![...targetSelect.options].some((o) => o.value === ref.url)) {
        targetSelect.append(h('option', { value: ref.url }, label || `${ref.name} at ${new URL(ref.origin).host}`));
      }
      targetSelect.value = ref.url;
      note(`Now talking to ${ref.name} at ${ref.origin}. It runs here, with your model; you will be asked before ${new URL(ref.origin).host} is contacted.`);
      return ref;
    },
    ask: (text) => { input.value = text; form.requestSubmit(); },
  };
}

export function routerFromProfile(p, fetchImpl) {
  const preset = PRESETS.find((x) => x.id === p.preset);
  return createChatRouter({
    baseUrl: p.baseUrl || preset?.baseUrl,
    model: p.model,
    apiKey: p.apiKey,
    needsKey: !!preset?.needsKey,
    fetch: fetchImpl,
  });
}

// ---------- dialogs ----------
function createDialogHost() {
  const el = h('dialog', { class: 'kiln-dialog', 'aria-modal': 'true' });
  let chain = Promise.resolve();
  function open(build) {
    const p = chain.then(() => new Promise((resolve) => {
      const done = (v) => {
        if (typeof el.close === 'function' && el.open) el.close(); else el.removeAttribute('open');
        el.replaceChildren();
        resolve(v);
      };
      el.replaceChildren(...build(done));
      el.oncancel = (e) => { e.preventDefault(); done(null); };
      if (typeof el.showModal === 'function' && el.isConnected) {
        try { el.showModal(); } catch { el.setAttribute('open', ''); }
      } else {
        el.setAttribute('open', '');
      }
      el.querySelector('[data-default]')?.focus();
    }));
    chain = p.catch(() => {});
    return p;
  }
  return {
    el,
    async consent(req) {
      const sends = ['mcp call', 'bridge call'].includes(req.kind)
        ? ['Only these arguments:', h('pre', {}, JSON.stringify(req.detail?.arguments ?? {}, null, 2))]
        : req.kind === 'bridge'
          ? ['A hidden page from that site runs in its own sandboxed frame. Only the lookup arguments, and private-context fields this site explicitly allows, are passed to it.']
          : ['A plain GET request for public files. No cookies, no API key, no private context.'];
      const v = await open((done) => [
        h('h2', {}, 'Allow contact with another site?'),
        h('p', { class: 'kiln-origin' }, req.origin),
        h('p', {}, h('strong', {}, 'Why: '), req.purpose),
        h('p', {}, h('strong', {}, 'What is sent: '), ...sends),
        h('p', { class: 'kiln-note' }, 'Anything that site returns is treated as untrusted input. Your model and key stay with you.'),
        h('div', { class: 'kiln-row' },
          h('button', { type: 'button', onclick: () => done('once') }, 'Allow once'),
          h('button', { type: 'button', onclick: () => done('session') }, 'Allow for this session'),
          h('button', { type: 'button', 'data-default': true, class: 'kiln-primary', onclick: () => done('deny') }, "Don't allow")),
      ]);
      return v || 'deny';
    },
    async confirm(proposal, describe) {
      let extra = null;
      try { extra = describe ? describe(proposal) : null; } catch { extra = null; }
      const v = await open((done) => [
        h('h2', {}, proposal.effect === 'irreversible' ? 'This cannot be undone. Go ahead?' : 'Allow this change?'),
        h('p', {}, h('strong', {}, 'Action: '), proposal.action.replace(/^website_/, '').replace(/_/g, ' '), ' ',
          h('span', { class: `kiln-effect kiln-effect-${proposal.effect}` }, proposal.effect)),
        h('p', {}, h('strong', {}, 'On: '), proposal.origin),
        proposal.summary ? h('p', {}, proposal.summary) : null,
        extra ? h('p', {}, String(extra)) : null,
        h('p', {}, h('strong', {}, 'Exact details:')),
        h('pre', {}, JSON.stringify(proposal.args, null, 2)),
        h('p', { class: 'kiln-note' }, `Request ${proposal.request_id.slice(0, 8)}. The assistant asked for this; only you can approve it.`),
        h('div', { class: 'kiln-row' },
          h('button', { type: 'button', class: proposal.effect === 'irreversible' ? 'kiln-danger' : '', onclick: () => done(true) }, proposal.effect === 'irreversible' ? 'Yes, do it' : 'Yes, go ahead'),
          h('button', { type: 'button', 'data-default': true, class: 'kiln-primary', onclick: () => done(false) }, 'No, leave it')),
      ]);
      return v === true;
    },
  };
}

export function describeEvent(ev, selfOrigin) {
  const host = (o) => { try { return new URL(o).host; } catch { return String(o || ''); } };
  switch (ev.type) {
    case 'router': return `Model set to ${ev.label}`;
    case 'run_start': return `Request started (model: ${ev.router})`;
    case 'run_end': return ev.status === 'ok'
      ? `Request finished: ${ev.counters.modelCalls} model call(s), ${ev.counters.invocations} agent call(s), ${ev.counters.remoteCalls} remote call(s)`
      : `Request failed (${ev.code})`;
    case 'model_call': return `→ ${ev.router_origin ? host(ev.router_origin) : 'local model'}: ${ev.agent} (${ev.network}) step ${ev.step}`;
    case 'agent_start': return ev.peer ? `Running ${ev.agent} from ${host(ev.origin)} here, on your model` : null;
    case 'tool_call': return `${ev.agent} called ${ev.tool}`;
    case 'consent': return `Permission ${ev.decision}${ev.origin ? ` for ${ev.origin === selfOrigin ? 'this site' : ev.origin}` : ''}${ev.via ? ` (${ev.via})` : ''}`;
    case 'fetch': return `Contacted ${ev.origin}: ${ev.kind} (no cookies, no key)`;
    case 'peer_loaded': return `Loaded ${ev.network} from ${host(ev.origin)}: ${ev.agents} agent(s), validated`;
    case 'router_inherited': return `${ev.network} runs on YOUR model (${ev.used_router})${ev.peer_declared_router ? `; its own router ${ev.peer_declared_router} was ignored` : ''}`;
    case 'private_context': return `Private context to ${host(ev.to)}: forwarded [${ev.forwarded.join(', ') || 'nothing'}], withheld [${ev.withheld.join(', ') || 'nothing'}]`;
    case 'bridge_call': return `Asked ${host(ev.origin)}'s bridge: ${ev.action}`;
    case 'confirmation': return `You ${ev.decision} ${ev.action} on ${ev.origin}`;
    case 'receipt': return `Receipt ${String(ev.request_id).slice(0, 8)}: ${ev.action} → ${ev.status}${ev.args_sha256 ? ` (args sha256 ${ev.args_sha256.slice(0, 12)}…)` : ''}`;
    case 'action': return `${ev.action}: ${ev.status}`;
    case 'capability_unavailable': return `Unavailable: ${ev.reason}`;
    case 'budget': return `Limit hit: ${ev.counter}${ev.limit ? ` (${ev.limit})` : ''}${ev.path ? ` ${ev.path}` : ''}`;
    case 'error': return `Error: ${ev.message}`;
    default: return null;
  }
}
