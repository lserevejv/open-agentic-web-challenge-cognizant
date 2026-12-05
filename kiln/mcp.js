// Kiln runtime: a minimal MCP client over Streamable HTTP (JSON-RPC 2.0).
// MVP 3.1: MCP is the baseline grounded capability. The engine asks for
// consent before discovery and before each call; this module only speaks
// the protocol. Third-party servers receive only the approved arguments.
// SPDX-License-Identifier: Apache-2.0

import { KilnError } from './errors.js';

export const MCP_PROTOCOL_VERSION = '2025-06-18';

export class McpClient {
  constructor({ url, fetch: doFetch, timeoutMs = 20000, clientVersion = '1.0.0' }) {
    this.url = url;
    this.fetch = doFetch || globalThis.fetch.bind(globalThis);
    this.timeoutMs = timeoutMs;
    this.clientVersion = clientVersion;
    this.sessionId = null;
    this.nextId = 1;
    this.initialized = false;
  }

  async rpc(method, params, { notification = false, signal } = {}) {
    const id = notification ? undefined : this.nextId++;
    const payload = { jsonrpc: '2.0', method };
    if (params !== undefined) payload.params = params;
    if (!notification) payload.id = id;
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
    if (this.sessionId) headers['Mcp-Session-Id'] = this.sessionId;
    if (this.initialized) headers['MCP-Protocol-Version'] = MCP_PROTOCOL_VERSION;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.timeoutMs);
    const onAbort = () => ctl.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const res = await this.fetch(this.url, {
        method: 'POST', headers, body: JSON.stringify(payload), credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: ctl.signal,
      });
      const sid = res.headers.get('mcp-session-id');
      if (sid) this.sessionId = sid;
      if (notification) return null;
      if (!res.ok) throw new KilnError(`MCP server answered HTTP ${res.status}`, 'mcp', { status: res.status });
      const type = res.headers.get('content-type') || '';
      let message;
      if (type.includes('text/event-stream')) {
        const text = await res.text();
        for (const block of text.split(/\r?\n\r?\n/)) {
          const data = block.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n');
          if (!data) continue;
          try {
            const m = JSON.parse(data);
            if (m.id === id) { message = m; break; }
          } catch { /* skip */ }
        }
      } else {
        message = await res.json();
        if (Array.isArray(message)) message = message.find((m) => m.id === id);
      }
      if (!message) throw new KilnError('MCP server sent no response for the request', 'mcp');
      if (message.error) throw new KilnError(`MCP error ${message.error.code}: ${message.error.message}`, 'mcp', message.error);
      return message.result;
    } catch (e) {
      if (e instanceof KilnError) throw e;
      if (ctl.signal.aborted && !signal?.aborted) throw new KilnError('MCP server timed out', 'mcp_timeout');
      throw new KilnError(`Could not reach the MCP server (it must allow CORS from this page): ${e?.message || e}`, 'mcp');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  async initialize(signal) {
    if (this.initialized) return;
    const result = await this.rpc('initialize', {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'kiln-browser-runtime', version: this.clientVersion },
    }, { signal });
    this.serverInfo = result?.serverInfo || null;
    this.initialized = true;
    try { await this.rpc('notifications/initialized', undefined, { notification: true, signal }); } catch { /* optional */ }
  }

  async listTools(signal) {
    await this.initialize(signal);
    const tools = [];
    let cursor;
    for (let page = 0; page < 5; page++) {
      const result = await this.rpc('tools/list', cursor ? { cursor } : {}, { signal });
      tools.push(...(result?.tools || []));
      cursor = result?.nextCursor;
      if (!cursor) break;
    }
    return tools;
  }

  async callTool(name, args, signal) {
    await this.initialize(signal);
    return this.rpc('tools/call', { name, arguments: args || {} }, { signal });
  }
}

/** Flatten an MCP tools/call result into something compact for a model. */
export function mcpResultToValue(result) {
  if (!result) return { error: 'empty MCP result' };
  const text = (result.content || []).filter((c) => c?.type === 'text').map((c) => c.text).join('\n');
  const value = {};
  if (result.structuredContent !== undefined) value.result = result.structuredContent;
  else value.result = text;
  if (result.isError) return { error: text || 'the MCP tool reported an error' };
  return value;
}
