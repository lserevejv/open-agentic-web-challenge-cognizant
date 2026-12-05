// Kiln runtime: consent before contact (MVP 3.2 step 4 and section 5).
// Each external origin must be named, with a purpose, and approved before
// the page contacts it. Approvals last for one operation ("once") or for
// the destination origin for the rest of the session. No answer means no.
// SPDX-License-Identifier: Apache-2.0

import { ConsentDeniedError } from './errors.js';

export class ConsentLedger {
  /**
   * @param {object} opts
   * @param {(req: {origin: string, purpose: string, kind: string, detail?: any}) => Promise<'once'|'session'|'deny'>} [opts.ask]
   * @param {{mode?: string, allowed?: string[], denied?: string[]}} [opts.policy] site peer policy
   * @param {string} [opts.selfOrigin]
   * @param {import('./trace.js').Trace} [opts.trace]
   */
  constructor({ ask, policy = {}, selfOrigin, trace } = {}) {
    this.ask = ask;
    this.policy = {
      mode: policy.mode || 'consent',
      allowed: (policy.allowed || []).map(originOf).filter(Boolean),
      denied: (policy.denied || []).map(originOf).filter(Boolean),
    };
    this.selfOrigin = selfOrigin ? originOf(selfOrigin) : null;
    this.trace = trace;
    this.sessionAllowed = new Set();
    this.sessionDenied = new Set();
  }

  /** Request context retained for callers compiled against Kiln 1.0. */
  scope() {
    return { allowed: new Set() };
  }

  /**
   * Resolve when contact is allowed; throw ConsentDeniedError otherwise.
   * @returns {Promise<string>} how it was allowed
   */
  async require({ origin, purpose, kind = 'contact', detail, scope, askEveryTime = false }) {
    const o = originOf(origin);
    if (!o) throw new ConsentDeniedError(`refused: ${origin} is not a valid origin`);
    const record = (decision, via) => {
      this.trace?.add('consent', { origin: o, kind, purpose, decision, via });
      return via;
    };
    if (this.selfOrigin && o === this.selfOrigin) return record('allowed', 'same-origin');
    if (this.policy.denied.includes(o)) {
      record('denied', 'site policy');
      throw new ConsentDeniedError(`${o} is on this site's deny list`, { origin: o, via: 'policy' });
    }
    if (this.sessionDenied.has(o)) {
      record('denied', 'denied earlier this session');
      throw new ConsentDeniedError(`you declined contact with ${o} earlier in this session`, { origin: o, via: 'session' });
    }
    if (this.policy.mode === 'closed' && !this.policy.allowed.includes(o)) {
      record('denied', 'closed peer policy');
      throw new ConsentDeniedError(`this site's peer policy is closed and does not list ${o}`, { origin: o, via: 'policy' });
    }
    if (!askEveryTime && this.sessionAllowed.has(o)) return record('allowed', 'approved for this session');
    if (typeof this.ask !== 'function') {
      record('denied', 'no way to ask the visitor');
      throw new ConsentDeniedError(`no consent prompt is available, so ${o} was not contacted`, { origin: o });
    }
    let answer;
    try {
      answer = await this.ask({ origin: o, purpose, kind, detail });
    } catch {
      answer = 'deny';
    }
    if (answer === 'session') {
      this.sessionAllowed.add(o);
      return record('allowed', 'visitor approved for this session');
    }
    if (answer === 'once') {
      // One approval authorizes only this contact.
      return record('allowed', 'visitor approved once');
    }
    this.sessionDenied.add(o);
    record('denied', 'visitor declined');
    throw new ConsentDeniedError(`you declined contact with ${o}`, { origin: o, via: 'visitor' });
  }

  /** Forget all session decisions (the visitor's "reset permissions"). */
  reset() {
    this.sessionAllowed.clear();
    this.sessionDenied.clear();
    this.trace?.add('consent', { decision: 'reset', via: 'visitor' });
  }

  snapshot() {
    return { allowed: [...this.sessionAllowed], denied: [...this.sessionDenied], policy: this.policy };
  }
}

export function originOf(value) {
  try { return new URL(value).origin; } catch { return null; }
}
