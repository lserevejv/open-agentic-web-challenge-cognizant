// Kiln runtime: error types. Every failure is named so the UI can show a
// clear, specific message (MVP section 5: fail closed, never report a
// failed or blocked invocation as a success).
// SPDX-License-Identifier: Apache-2.0

export class KilnError extends Error {
  constructor(message, code, details) {
    super(message);
    this.name = 'KilnError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

/** Network or manifest failed validation before any model call. */
export class InvalidNetworkError extends KilnError {
  constructor(message, details) { super(message, 'invalid_network', details); this.name = 'InvalidNetworkError'; }
}

/** A run tried to re-enter an agent that is already on its call stack. */
export class CycleError extends KilnError {
  constructor(message, details) { super(message, 'cycle', details); this.name = 'CycleError'; }
}

/** A finite limit (depth, invocations, model calls, remote calls, time, steps) was hit. */
export class BudgetError extends KilnError {
  constructor(message, details) { super(message, 'over_budget', details); this.name = 'BudgetError'; }
}

/** The visitor or the site policy refused contact with an origin. */
export class ConsentDeniedError extends KilnError {
  constructor(message, details) { super(message, 'denied_origin', details); this.name = 'ConsentDeniedError'; }
}

/** Inference is not set up (for example a router that needs a key has none). */
export class SetupError extends KilnError {
  constructor(message, details) { super(message, 'setup', details); this.name = 'SetupError'; }
}

/** The router (LLM provider) returned an error. */
export class RouterError extends KilnError {
  constructor(message, details) { super(message, 'router', details); this.name = 'RouterError'; }
}

/** A peer site could not be loaded (manifest, name resolution, fetch, validation). */
export class PeerError extends KilnError {
  constructor(message, details) { super(message, 'peer', details); this.name = 'PeerError'; }
}

/** Errors that must stop the whole run rather than be handed back to the model. */
export function isFatal(err) {
  return err instanceof BudgetError || err instanceof CycleError || err instanceof SetupError ||
    err instanceof RouterError || err?.name === 'AbortError';
}
