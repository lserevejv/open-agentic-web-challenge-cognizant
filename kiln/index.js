// Kiln: an independent, zero-dependency browser runtime for the Open Agentic
// Web MVP Profile 0.3. Import what you need:
//
//   import { mountAssistant } from './kiln/index.js';
//   mountAssistant(document.querySelector('#assistant'), { actions });
//
// SPDX-License-Identifier: Apache-2.0

export const KILN_VERSION = '1.0.0';
export const KILN_PROFILE = 'worldwide-agentic-web-mvp/0.3';

export { KilnRuntime, loadSite, DEFAULT_LIMITS, allowedDownstream } from './engine.js';
export { validateNetwork, validateManifest, parseNetworkRef, selectNetwork, checkSecureUrl, classifyRef } from './validate.js';
export { parseHocon, resolveCommondefs } from './hocon.js';
export { createActionRegistry, invokeAction } from './actions.js';
export { createChatRouter, PRESETS } from './llm.js';
export { createDemoRouter } from './demo-router.js';
export { ConsentLedger } from './consent.js';
export { PeerLoader } from './peers.js';
export { McpClient } from './mcp.js';
export { Trace } from './trace.js';
export { serveBridge, openBridge } from './bridge.js';
export * from './errors.js';

export { createLocalRouter } from './local-router.js';
export { mountAssistant } from './ui.js';
