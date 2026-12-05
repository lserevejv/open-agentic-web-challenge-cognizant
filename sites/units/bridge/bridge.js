// Units Desk bridge: serves only the shared read actions to callers.
// SPDX-License-Identifier: Apache-2.0
import { serveBridge } from '../kiln/bridge.js';
import { createActionRegistry } from '../kiln/actions.js';
import { createUnitsActions } from '../site-actions.js';

serveBridge({
  registry: createActionRegistry(createUnitsActions(), { origin: location.origin }),
  allowOrigins: '*', // public, read-only lookups; nothing private is reachable
});
