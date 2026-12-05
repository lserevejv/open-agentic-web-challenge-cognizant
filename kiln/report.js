// Kiln: the portability ("fire test") report for a published network.
// Turns a loaded peer (manifest + network + validation) into a plain report:
// what the network is, what it calls, and whether it will run in a runtime
// other than the one it was built for.
// SPDX-License-Identifier: Apache-2.0

import { classifyRef, toolRefsOf } from './validate.js';

export function buildReport(loaded) {
  const { ref, manifest, manifestCheck, entry, network, validation } = loaded;
  const names = new Set(validation.agents.keys());
  const agents = [...validation.agents.values()].map((a) => ({
    name: a.name,
    description: a.function?.description || '',
    calls: (toolRefsOf(a) || []).map((r) => {
      const c = classifyRef(r, names);
      return { kind: c.kind, label: c.label || (typeof r === 'string' ? r : JSON.stringify(r)) };
    }),
  }));
  const caps = validation.capabilities;
  const bridged = typeof manifest?.actions?.bridge === 'string';
  const limits = [];
  if (caps.siteActions.length) {
    limits.push(bridged
      ? `${caps.siteActions.length} site action reference(s): only actions its bridge shares can run from another site`
      : `${caps.siteActions.length} site action reference(s) stay on ${ref.origin}; elsewhere they are reported unavailable`);
  }
  if (caps.mcp.length) limits.push(`${caps.mcp.length} MCP server(s): need CORS for browser calls and visitor consent`);
  if (caps.peers.length) limits.push(`${caps.peers.length} peer network(s): each needs visitor consent`);
  if (caps.links.length) limits.push(`${caps.links.length} symbolic link(s) resolved through links.json`);
  const https = ref.url.startsWith('https://');
  let verdict;
  if (!validation.ok) verdict = 'not portable';
  else if (limits.length) verdict = 'portable with limits';
  else verdict = 'portable';
  return {
    url: ref.url,
    origin: ref.origin,
    site_base: ref.siteBase,
    definition: {url: loaded.definitionUrl, sha256: loaded.definitionSha256},
    network: ref.name,
    brand: manifest?.brand || null,
    description: entry?.description || network?.metadata?.description || null,
    front: validation.front,
    agent_count: validation.agents.size,
    agents,
    peers: caps.peers.map((p) => p.url || p.path),
    mcp: caps.mcp.map((m) => m.url),
    site_actions: caps.siteActions.map((s) => `website_${s.action}`),
    declared_router: manifest?.llm_router?.model || manifest?.llm_router?.base_url || manifest?.llm_router?.byok_router || null,
    peer_policy: manifest?.peer_policy?.mode || null,
    https,
    errors: validation.errors,
    warnings: [...(manifestCheck?.warnings || []), ...validation.warnings],
    limits,
    sample_queries: entry?.sample_queries || network?.metadata?.sample_queries || [],
    verdict,
    summary: `${ref.name} at ${ref.origin}: ${verdict}. ${validation.agents.size} agent(s), front agent ${validation.front || 'missing'}. ` +
      (validation.errors.length ? `Errors: ${validation.errors.join('; ')}. ` : '') +
      (limits.length ? `Limits: ${limits.join('; ')}.` : 'The declared graph passed structural validation. Runtime behavior requires a separate invocation.'),
  };
}
