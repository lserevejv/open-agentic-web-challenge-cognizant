// Kiln runtime: the peer loading protocol (MVP 3.2).
//   1 reference  -> site base + exact network name (HTTPS outside loopback)
//   4 consent    -> before every new origin, including redirect targets
//   5 resolution -> exact manifest entry name, otherwise fail
//   6 definition -> manifest `hocon` resolved against the site base; JSON or HOCON
//   then validation before anything runs. Requests never carry cookies or the
//   visitor's key (credentials: 'omit', no Authorization header).
// SPDX-License-Identifier: Apache-2.0

import { parseNetworkRef, validateManifest, validateNetwork, selectNetwork, checkSecureUrl } from './validate.js';
import { parseHocon, resolveCommondefs } from './hocon.js';
import { PeerError, ConsentDeniedError } from './errors.js';

const MAX_BYTES = 2_000_000;

export class PeerLoader {
  /**
   * @param {object} opts
   * @param {typeof fetch} [opts.fetch]
   * @param {import('./consent.js').ConsentLedger} opts.consent
   * @param {import('./trace.js').Trace} [opts.trace]
   * @param {number} [opts.timeoutMs]
   */
  constructor({ fetch: doFetch, consent, trace, timeoutMs = 15000 }) {
    this.fetch = doFetch || globalThis.fetch.bind(globalThis);
    this.consent = consent;
    this.trace = trace;
    this.timeoutMs = timeoutMs;
    this.cache = new Map();
  }

  /**
   * Fetch a public file after consent for its origin (and any redirect target).
   * @returns {Promise<{text: string, finalUrl: string}>}
   */
  async fetchPublic(url, { purpose, kind, scope, signal }) {
    const secure = checkSecureUrl(url);
    if (!secure.ok) throw new PeerError(secure.reason);
    await this.consent.require({ origin: secure.url.origin, purpose, kind, scope });
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.timeoutMs);
    const onAbort = () => ctl.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    let res;
    try {
      this.trace?.add('fetch', { origin: secure.url.origin, url: secure.url.href, kind, credentials: 'omit' });
      res = await this.fetch(secure.url.href, {
        method: 'GET', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', mode: 'cors', signal: ctl.signal,
        headers: { Accept: 'application/json, text/plain;q=0.8, */*;q=0.1' },
      });
    } catch (e) {
      if (signal?.aborted) throw e;
      throw new PeerError(ctl.signal.aborted ? `timed out fetching ${secure.url.href}` :
        `could not fetch ${secure.url.href}; use a direct URL and enable cross-origin GET (Access-Control-Allow-Origin) (${e?.message || e})`);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
    const finalUrl = res.url || secure.url.href;
    if (new URL(finalUrl).origin !== secure.url.origin) throw new PeerError('Use the final public artifact URL directly.');
    if (!res.ok) throw new PeerError(`${finalUrl} answered HTTP ${res.status}`);
    const text = await res.text();
    if (text.length > MAX_BYTES) throw new PeerError(`${finalUrl} is larger than ${MAX_BYTES} bytes`);
    return { text, finalUrl };
  }

  /**
   * Load and validate a peer network. Results are cached for the session.
   * @param {string} refUrl e.g. https://units.example/units_desk
   */
  async load(refUrl, { purpose, scope, signal, onRemoteCall, allowInvalid = false } = {}) {
    let ref;
    try { ref = parseNetworkRef(refUrl); } catch (e) { throw new PeerError(e.message); }
    const cached = this.cache.get(ref.url);
    if (cached) {
      // Contact already happened, but the visitor's decision still governs use.
      await this.consent.require({ origin: ref.origin, purpose: purpose || `use the "${ref.name}" network`, kind: 'peer', scope });
      return cached;
    }
    const why = purpose || `load the "${ref.name}" agent network`;
    onRemoteCall?.();
    const man = await this.fetchPublic(ref.manifestUrl, { purpose: `${why}: read ${ref.manifestUrl}`, kind: 'peer manifest', scope, signal });
    let manifest;
    try { manifest = JSON.parse(man.text); } catch { throw new PeerError(`${ref.manifestUrl} is not valid JSON`); }
    const mv = validateManifest(manifest);
    if (!mv.ok) throw new PeerError(`invalid agent-manifest.json at ${ref.siteBase}: ${mv.errors.join('; ')}`, { manifest: mv });
    const entry = selectNetwork(manifest, ref.name);
    if (!entry) {
      const names = manifest.networks.map((n) => n?.name).filter(Boolean).join(', ');
      throw new PeerError(`${ref.siteBase} publishes no network named exactly "${ref.name}" (it lists: ${names || 'none'})`);
    }
    const base = new URL(man.finalUrl);
    const defUrl = new URL(entry.hocon, new URL('./', base)).href;
    onRemoteCall?.();
    const def = await this.fetchPublic(defUrl, { purpose: `${why}: read its network definition`, kind: 'peer network', scope, signal });
    let network;
    const trimmed = def.text.trim();
    try {
      network = JSON.parse(trimmed);
    } catch {
      try { network = parseHocon(trimmed); } catch (e) { throw new PeerError(`the network definition at ${defUrl} is neither JSON nor valid HOCON: ${e.message}`); }
    }
    network = resolveCommondefs(network);
    const validation = validateNetwork(network, { frontMan: entry.front_man });
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(def.text));
    const definitionSha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    const loaded = { definitionSha256, ref, manifest, manifestCheck: mv, entry, network, validation, definitionUrl: def.finalUrl, origin: ref.origin };
    if (!validation.ok) {
      // Fail closed: an invalid peer never runs. Inspection may still report it.
      if (allowInvalid) return loaded;
      throw new PeerError(`the "${ref.name}" network from ${ref.origin} failed validation: ${validation.errors.join('; ')}`, { validation });
    }
    if (validation.capabilities.links.length) {
      onRemoteCall?.();
      const linksFile = await this.fetchPublic(new URL('links.json', ref.siteBase).href,
        {purpose: `resolve links declared by ${ref.name}`, kind: 'peer links', scope, signal});
      try { loaded.links = JSON.parse(linksFile.text); }
      catch { throw new PeerError('The peer link map is invalid JSON.'); }
    }
    this.cache.set(ref.url, loaded);
    this.trace?.add('peer_loaded', { origin: ref.origin, network: ref.name, front: validation.front, agents: validation.agents.size, warnings: validation.warnings });
    return loaded;
  }

  /** Inspect without running (used by the Kiln "fire test" report). */
  async inspect(refUrl, opts = {}) {
    return this.load(refUrl, { ...opts, allowInvalid: true });
  }
}

export { ConsentDeniedError };
