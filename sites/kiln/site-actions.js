// Kiln site: the page's operations, exposed to agents as website_* tools.
// The page's own form and buttons use the same functions.
// SPDX-License-Identifier: Apache-2.0

import { buildReport } from './kiln/report.js';

const REPORTS_KEY = 'kiln.reports.v1';
const memory = new Map();
const store = {
  get(k) { try { return globalThis.localStorage?.getItem(k) ?? memory.get(k) ?? null; } catch { return memory.get(k) ?? null; } },
  set(k, v) { memory.set(k, v); try { globalThis.localStorage?.setItem(k, v); } catch { /* memory only */ } },
  remove(k) { memory.delete(k); try { globalThis.localStorage?.removeItem(k); } catch { /* ignore */ } },
};

export const MVP_CHECKS = Object.freeze([
  { id: 1, check: 'Publish a two-agent HOCON network and a manifest from an HTTPS host.', kiln: 'kiln_guide.hocon (2 agents) is published next to its resolved kiln_guide.network.json and agent-manifest.json; the live check re-parses the HOCON in the browser and confirms it equals the JSON.' },
  { id: 2, check: 'Run it in a browser with the default router and model, and with BYOK if offered.', kiln: 'Default: the bundled statistical intent model, no key needed. BYOK: any OpenAI-compatible router entered in ⚙ AI model settings, called directly from the browser.' },
  { id: 3, check: 'Call an internal agent and one grounded capability (MCP or a local site action).', kiln: 'kiln_guide delegates to portability_auditor, which calls the site action website_list_reports (and others).' },
  { id: 4, check: 'After approval, load an exact named network from a second origin.', kiln: 'kiln_guide asks units_desk on the Units Desk origin; the visitor approves the origin first; the name must match exactly.' },
  { id: 5, check: 'Show the peer never receives the user key or changes the router.', kiln: 'A canary key is set; every request to the peer origin is recorded and checked for it; the peer\'s declared router is ignored and logged.' },
  { id: 6, check: 'Show private context is absent at the peer unless explicitly allowed.', kiln: 'Only preferred_units (allowed in kiln_guide\'s allow.to_downstream.sly_data) reaches Units Desk; a private canary note never leaves the page.' },
  { id: 7, check: 'Show visible errors for an invalid network, a cycle, an over-budget request and a denied origin.', kiln: 'Each case is triggered live and its error message is shown.' },
]);

export function getReports() {
  try { return JSON.parse(store.get(REPORTS_KEY) || '[]'); } catch { return []; }
}

/**
 * @param {object} opts
 * @param {() => import('./kiln/engine.js').KilnRuntime} opts.getRuntime
 * @param {(what: string, data?: any) => void} [opts.onChange]
 */
export function createKilnActions({ getRuntime, onChange } = {}) {
  let latest = null;
  const api = {
    get latest() { return latest; },
    async inspect(url) {
      const rt = getRuntime?.();
      if (!rt) return { ok: false, reason: 'the runtime is still starting' };
      try {
        const loaded = await rt.peers.inspect(String(url).trim(), { purpose: `fire-test the network at ${url}: read its public agent-manifest.json and network definition` });
        latest = buildReport(loaded);
        onChange?.('report', latest);
        return latest;
      } catch (e) {
        const failed = { ok: false, reason: e.message };
        onChange?.('report-error', { url, error: e.message });
        return failed;
      }
    },
  };

  const definitions = [
    {
      name: 'inspect_network',
      effect: 'read',
      description: 'Fire-test a published agent network by URL (site base + network name): read its agent-manifest.json and network definition after the visitor approves that origin, validate them against MVP Profile 0.3, and report portability.',
      parameters: {
        type: 'object',
        properties: { url: { type: 'string', description: 'Network URL, e.g. https://example.org/my_network', maxLength: 300, pattern: '^https?://' } },
        required: ['url'],
        additionalProperties: false,
      },
      async run(args) {
        const r = await api.inspect(args.url);
        if (r.ok === false) return r;
        const { agents, ...rest } = r;
        return { ...rest, agents: agents.map((a) => `${a.name} -> ${a.calls.map((c) => c.label).join(', ') || 'no tools'}`) };
      },
    },
    {
      name: 'list_checks',
      effect: 'read',
      description: 'List the seven MVP interoperability checks (spec section 6) and how Kiln demonstrates each one.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      run: () => ({
        checks: MVP_CHECKS,
        live_results: 'Open conformance.html on this site to run all seven live.',
        summary: MVP_CHECKS.map((c) => `${c.id}. ${c.check}`).join('\n'),
      }),
    },
    {
      name: 'save_report',
      effect: 'write',
      description: 'Save the most recent inspection to this page\'s saved list under a short title.',
      parameters: {
        type: 'object',
        properties: { title: { type: 'string', minLength: 1, maxLength: 80, description: 'Short title for the saved report.' } },
        required: ['title'],
        additionalProperties: false,
      },
      summarize: (a) => (latest ? `Save "${a.title}" (the ${latest.verdict} report for ${latest.url}) to this page's saved list.` : `Save "${a.title}" (no report yet, so this will be refused).`),
      run(args) {
        if (!latest) return { ok: false, reason: 'inspect a network first; there is no report to save yet' };
        const reports = getReports();
        if (reports.length >= 25) return { ok: false, reason: 'the saved list is full (25); delete reports first' };
        const entry = { title: args.title, saved_at: new Date().toISOString(), url: latest.url, verdict: latest.verdict, summary: latest.summary };
        reports.push(entry);
        store.set(REPORTS_KEY, JSON.stringify(reports));
        onChange?.('reports');
        return { saved: entry, count: reports.length, summary: `Saved "${args.title}" (${latest.verdict}). You now have ${reports.length} saved report(s).` };
      },
    },
    {
      name: 'list_reports',
      effect: 'read',
      description: 'List the reports saved on this page.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      run() {
        const reports = getReports();
        return {
          count: reports.length,
          reports,
          summary: reports.length ? reports.map((r, i) => `${i + 1}. ${r.title}: ${r.verdict} (${r.url})`).join('\n') : 'No saved reports yet.',
        };
      },
    },
    {
      name: 'delete_reports',
      effect: 'irreversible',
      description: 'Delete every saved report on this page.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      summarize: () => `Delete all ${getReports().length} saved report(s) on this page.`,
      run() {
        const n = getReports().length;
        store.remove(REPORTS_KEY);
        onChange?.('reports');
        return { deleted: n, summary: `Deleted ${n} saved report(s).` };
      },
    },
  ];
  return { definitions, api };
}
