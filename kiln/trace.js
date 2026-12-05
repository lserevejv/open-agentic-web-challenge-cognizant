// Kiln runtime: observability (MVP section 5). Records the router, contacted
// origins, calls, consent decisions, errors and receipts, and scrubs secrets
// (the visitor's key) out of everything it stores.
// SPDX-License-Identifier: Apache-2.0

export class Trace {
  /** @param {{secrets?: () => string[], limit?: number}} [opts] */
  constructor(opts = {}) {
    this.secrets = opts.secrets || (() => []);
    this.limit = opts.limit ?? 500;
    this.events = [];
    this.listeners = new Set();
    this.seq = 0;
  }

  redact(value) {
    const secrets = (this.secrets() || []).filter((s) => typeof s === 'string' && s.length >= 4);
    const scrub = (v, depth = 0) => {
      if (typeof v === 'string') {
        let out = v;
        for (const s of secrets) out = out.split(s).join('[redacted]');
        return out;
      }
      if (depth > 8) return '[…]';
      if (Array.isArray(v)) return v.map((x) => scrub(x, depth + 1));
      if (v && typeof v === 'object') {
        const o = {};
        for (const [k, x] of Object.entries(v)) {
          o[k] = /^(authorization|api[_-]?key|apikey|token|password|secret)$/i.test(k) ? '[redacted]' : scrub(x, depth + 1);
        }
        return o;
      }
      return v;
    };
    return scrub(value);
  }

  add(type, data = {}) {
    const event = { seq: ++this.seq, time: new Date().toISOString(), type, ...this.redact(data) };
    this.events.push(event);
    if (this.events.length > this.limit) this.events.splice(0, this.events.length - this.limit);
    for (const fn of this.listeners) {
      try { fn(event); } catch { /* listeners must not break the run */ }
    }
    return event;
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Origins this page contacted (other than itself), from fetch events. */
  contactedOrigins() {
    return [...new Set(this.events.filter((e) => e.type === 'fetch' && e.origin).map((e) => e.origin))];
  }

  ofType(type) {
    return this.events.filter((e) => e.type === type);
  }

  clear() {
    this.events = [];
  }
}
