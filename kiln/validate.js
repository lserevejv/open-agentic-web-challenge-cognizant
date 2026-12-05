// Kiln runtime: validation of manifests and data-only agent networks.
// MVP Profile 0.3, sections 2.1 (minimum content), 3.1 (parse and validate
// before any model call), 3.2 (network references) and 3.3 (public files).
// SPDX-License-Identifier: Apache-2.0

import { isObjectSchema } from './schema.js';

export const TOOL_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
const PLACEHOLDER_RE = /\{([a-z][a-z0-9_]{1,40})\}/g;
export const DEFAULT_PARAMETERS = Object.freeze({
  type: 'object',
  properties: { request: { type: 'string', description: 'What the caller wants from this agent.' } },
  required: ['request'],
});

export function isLoopbackHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h.endsWith('.localhost') || h === '::1' || /^127(?:\.\d{1,3}){3}$/.test(h);
}

/** HTTPS everywhere; plain HTTP only on loopback (development). */
export function checkSecureUrl(raw) {
  let url;
  try { url = new URL(raw); } catch { return { ok: false, reason: `not a valid URL: ${raw}` }; }
  if (url.username || url.password) return { ok: false, reason: 'URLs with embedded credentials are refused' };
  if (url.protocol === 'https:') return { ok: true, url };
  if (url.protocol === 'http:' && isLoopbackHost(url.hostname)) return { ok: true, url, loopback: true };
  return { ok: false, reason: `HTTPS is required outside local development: ${url.origin}` };
}

/**
 * MVP 3.2 step 1: the final path component is the network name and the
 * preceding part is the site base where agent-manifest.json lives.
 */
export function parseNetworkRef(raw) {
  const secure = checkSecureUrl(raw);
  if (!secure.ok) throw new RangeError(secure.reason);
  const url = secure.url;
  if (url.search || url.hash) throw new RangeError('a network reference must not have a query or fragment');
  const parts = url.pathname.split('/');
  while (parts.length && parts[parts.length - 1] === '') parts.pop();
  const name = decodeURIComponent(parts.pop() || '');
  if (!name || !TOOL_NAME_RE.test(name)) throw new RangeError(`no valid network name at the end of ${raw}`);
  const basePath = `${parts.join('/')}/`;
  const siteBase = new URL(basePath, url.origin).href;
  return { url: `${siteBase}${encodeURIComponent(name)}`, name, siteBase, origin: url.origin, manifestUrl: new URL('agent-manifest.json', siteBase).href };
}

/** Classify one entry of an agent's `tools` list. */
export function classifyRef(ref, agentNames) {
  if (ref && typeof ref === 'object' && !Array.isArray(ref)) {
    if (typeof ref.url === 'string') {
      const tools = Array.isArray(ref.tools) ? ref.tools.filter((t) => typeof t === 'string') : null;
      return { kind: 'mcp', url: ref.url, tools, label: `MCP ${ref.url}` };
    }
    return { kind: 'invalid', reason: 'object tool references need a "url" (MCP server)' };
  }
  if (typeof ref !== 'string' || !ref) return { kind: 'invalid', reason: 'tool references must be strings or MCP objects' };
  if (agentNames.has(ref)) return { kind: 'agent', name: ref, label: ref };
  if (/^https?:\/\//i.test(ref)) return { kind: 'peer', url: ref, label: ref };
  if (ref.startsWith('website_')) return { kind: 'site_action', action: ref.slice('website_'.length), name: ref, label: ref };
  if (ref.startsWith('@')) return { kind: 'link', link: ref.slice(1), label: ref };
  if (ref.startsWith('/')) return { kind: 'peer_path', path: ref, label: ref };
  return { kind: 'unresolved', name: ref, label: ref };
}

/** Normalise the `tools` field: some publishers write one MCP object instead of a list. */
export function toolRefsOf(agent) {
  const t = agent?.tools;
  if (t === undefined || t === null) return [];
  if (Array.isArray(t)) return t;
  if (typeof t === 'object' && typeof t.url === 'string') return [t];
  return null;
}

/**
 * Validate a resolved (JSON) agent network.
 * @param {object} network
 * @param {object} [opts]
 * @param {string} [opts.frontMan] front agent named by the manifest
 * @param {Set<string>|null} [opts.siteActions] names (without website_) this origin provides
 * @param {boolean} [opts.strictSiteActions] unknown website_* tools are errors, not warnings
 * @param {number} [opts.maxInstructionChars]
 */
export function validateNetwork(network, opts = {}) {
  const errors = [];
  const warnings = [];
  const agents = new Map();
  const graph = new Map();
  const capabilities = { peers: [], mcp: [], siteActions: [], links: [] };
  const result = { ok: false, errors, warnings, agents, graph, capabilities, front: null };

  if (!network || typeof network !== 'object' || Array.isArray(network)) {
    errors.push('the network must be a JSON object');
    return result;
  }
  if (network.commondefs) warnings.push('commondefs is present: placeholders should be resolved before publishing');
  if (!Array.isArray(network.tools) || network.tools.length === 0) {
    errors.push('the network needs a non-empty "tools" list of agents');
    return result;
  }
  for (const key of ['max_steps', 'max_execution_seconds']) {
    if (network[key] !== undefined && !(Number.isFinite(network[key]) && network[key] > 0)) {
      errors.push(`${key} must be a positive number`);
    }
  }

  network.tools.forEach((agent, index) => {
    const where = `tools[${index}]`;
    if (!agent || typeof agent !== 'object' || Array.isArray(agent)) {
      errors.push(`${where}: each agent must be an object`);
      return;
    }
    const name = agent.name;
    if (typeof name !== 'string' || !TOOL_NAME_RE.test(name)) {
      errors.push(`${where}: agent name must be 1-64 letters, digits, _ or - (got ${JSON.stringify(name)})`);
      return;
    }
    if (agents.has(name)) {
      errors.push(`duplicate agent name "${name}"`);
      return;
    }
    agents.set(name, agent);
    if (agent.class !== undefined) {
      errors.push(`agent "${name}" is a coded tool (class ${JSON.stringify(agent.class)}); this runtime only runs declarative agents and refuses undeclared code`);
    }
    if (agent.toolbox !== undefined) {
      errors.push(`agent "${name}" uses toolbox ${JSON.stringify(agent.toolbox)}, a server-side tool that cannot run in the browser`);
    }
    if (agent.demo_mode || network.demo_mode) warnings.push(`agent "${name}": demo_mode lets agents invent answers`);
    if (!agent.function || typeof agent.function !== 'object' || typeof agent.function.description !== 'string' || !agent.function.description.trim()) {
      errors.push(`agent "${name}" needs function.description`);
    } else if (agent.function.parameters !== undefined && !isObjectSchema(agent.function.parameters)) {
      errors.push(`agent "${name}": function.parameters must be an object JSON Schema`);
    }
    if (typeof agent.instructions !== 'string' || !agent.instructions.trim()) {
      errors.push(`agent "${name}" needs instructions`);
    } else {
      const max = opts.maxInstructionChars ?? 24000;
      if (agent.instructions.length > max) warnings.push(`agent "${name}": instructions are ${agent.instructions.length} characters (over ${max})`);
      const leftovers = [...agent.instructions.matchAll(PLACEHOLDER_RE)].map((m) => m[0]);
      if (leftovers.length) warnings.push(`agent "${name}": unresolved placeholders ${[...new Set(leftovers)].join(', ')}`);
    }
    if (toolRefsOf(agent) === null) errors.push(`agent "${name}": "tools" must be a list`);
    if (agent.allow !== undefined && (typeof agent.allow !== 'object' || Array.isArray(agent.allow))) {
      errors.push(`agent "${name}": "allow" must be an object`);
    }
  });

  if (errors.length && agents.size === 0) return result;

  // Front agent: the manifest's front_man, otherwise the first agent (Neuro SAN convention).
  const frontName = opts.frontMan ?? network.tools[0]?.name;
  if (!frontName || !agents.has(frontName)) {
    errors.push(`front agent "${frontName}" is not defined in the network`);
  } else {
    result.front = frontName;
  }

  const names = new Set(agents.keys());
  for (const [name, agent] of agents) {
    const refs = toolRefsOf(agent) || [];
    const edges = [];
    const seen = new Set();
    for (const ref of refs) {
      const c = classifyRef(ref, names);
      const key = typeof ref === 'string' ? ref : JSON.stringify(ref);
      if (seen.has(key)) { warnings.push(`agent "${name}" lists ${c.label || key} twice`); continue; }
      seen.add(key);
      switch (c.kind) {
        case 'agent':
          if (c.name === name) errors.push(`cycle: agent "${name}" calls itself`);
          edges.push(c.name);
          break;
        case 'peer': {
          try {
            const p = parseNetworkRef(c.url);
            capabilities.peers.push({ from: name, ...p });
          } catch (e) {
            errors.push(`agent "${name}": peer reference ${c.url}: ${e.message}`);
          }
          break;
        }
        case 'mcp': {
          const s = checkSecureUrl(c.url);
          if (!s.ok) errors.push(`agent "${name}": MCP server ${c.url}: ${s.reason}`);
          else capabilities.mcp.push({ from: name, url: s.url.href, origin: s.url.origin, tools: c.tools });
          break;
        }
        case 'site_action': {
          if (!TOOL_NAME_RE.test(c.name)) { errors.push(`agent "${name}": invalid site action name ${c.name}`); break; }
          capabilities.siteActions.push({ from: name, action: c.action });
          if (opts.siteActions && !opts.siteActions.has(c.action)) {
            (opts.strictSiteActions ? errors : warnings).push(`agent "${name}": ${c.name} is not provided by this site`);
          }
          break;
        }
        case 'link':
          capabilities.links.push({ from: name, link: c.link });
          break;
        case 'peer_path':
          capabilities.peers.push({ from: name, path: c.path });
          break;
        case 'unresolved':
          errors.push(`agent "${name}" references "${c.name}", which is not an agent, site action, peer URL or MCP server`);
          break;
        default:
          errors.push(`agent "${name}": ${c.reason}`);
      }
    }
    graph.set(name, edges);
  }

  // Static cycles (A -> B -> A). Repeated sequential calls are fine at run
  // time; a definition that can recurse forever is rejected up front.
  const state = new Map();
  const stack = [];
  const reported = new Set();
  function dfs(n) {
    state.set(n, 1);
    stack.push(n);
    for (const m of graph.get(n) || []) {
      if (state.get(m) === 1) {
        const cyc = [...stack.slice(stack.indexOf(m)), m].join(' -> ');
        if (!reported.has(cyc) && m !== n) { reported.add(cyc); errors.push(`cycle: ${cyc}`); }
      } else if (!state.get(m)) {
        dfs(m);
      }
    }
    stack.pop();
    state.set(n, 2);
  }
  for (const n of graph.keys()) if (!state.get(n)) dfs(n);

  if (result.front) {
    const reach = new Set([result.front]);
    const queue = [result.front];
    while (queue.length) {
      for (const m of graph.get(queue.shift()) || []) if (!reach.has(m)) { reach.add(m); queue.push(m); }
    }
    for (const n of agents.keys()) if (!reach.has(n)) warnings.push(`agent "${n}" is unreachable from the front agent`);
  }

  result.ok = errors.length === 0;
  return result;
}

/** MVP 3.3: agent-manifest.json minimum content. */
export function validateManifest(manifest) {
  const errors = [];
  const warnings = [];
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return { ok: false, errors: ['agent-manifest.json must be a JSON object'], warnings };
  }
  if (!Array.isArray(manifest.networks) || manifest.networks.length === 0) {
    errors.push('agent-manifest.json needs a non-empty "networks" list');
  } else {
    const seen = new Set();
    manifest.networks.forEach((n, i) => {
      if (!n || typeof n !== 'object') { errors.push(`networks[${i}] must be an object`); return; }
      if (typeof n.name !== 'string' || !TOOL_NAME_RE.test(n.name)) errors.push(`networks[${i}].name is missing or invalid`);
      else if (seen.has(n.name)) errors.push(`network "${n.name}" is listed twice`);
      else seen.add(n.name);
      if (typeof n.hocon !== 'string' || !n.hocon) errors.push(`networks[${i}].hocon must point to the published network definition`);
      if (typeof n.front_man !== 'string' || !n.front_man) warnings.push(`networks[${i}].front_man is missing; the first agent will be used`);
    });
  }
  if (manifest.llm_router !== undefined && (typeof manifest.llm_router !== 'object' || Array.isArray(manifest.llm_router))) {
    errors.push('llm_router must be an object');
  }
  if (manifest.peer_policy !== undefined && (typeof manifest.peer_policy !== 'object' || Array.isArray(manifest.peer_policy))) {
    errors.push('peer_policy must be an object');
  }
  return { ok: errors.length === 0, errors, warnings };
}

/** Exact-name selection (MVP 3.2 step 5): no fuzzy matching, no fallback. */
export function selectNetwork(manifest, name) {
  const list = Array.isArray(manifest?.networks) ? manifest.networks : [];
  return list.find((n) => n && n.name === name) || null;
}
