// Kiln runtime: pluggable inference (MVP section 4).
// One client for any OpenAI-compatible /chat/completions router (OpenAI,
// OpenRouter, Otari, LiteLLM, Ollama, ...). The browser calls the router the
// visitor chose, directly. The key is only ever placed in the Authorization
// header of requests to that router: never in URLs, prompts, traces or peer
// requests.
// SPDX-License-Identifier: Apache-2.0

import { RouterError, SetupError } from './errors.js';
import { checkSecureUrl } from './validate.js';

export const PRESETS = Object.freeze([
  { id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', needsKey: true, modelHint: 'for example gpt-5.2' },
  { id: 'openrouter', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', needsKey: true, modelHint: 'for example openai/gpt-5.2 or anthropic/claude-sonnet-4.5' },
  { id: 'otari', label: 'Otari (Mozilla)', baseUrl: 'https://api.otari.ai/api/v1', needsKey: true, modelHint: 'for example alibaba/qwen3.8-flash' },
  { id: 'ollama', label: 'Ollama on this computer', baseUrl: 'http://localhost:11434/v1', needsKey: false, modelHint: 'for example qwen3:8b (must support tools)' },
  { id: 'custom', label: 'Other OpenAI-compatible router', baseUrl: '', needsKey: false, modelHint: 'the model id your router expects' },
]);

/**
 * @param {object} cfg
 * @param {string} cfg.baseUrl  e.g. https://api.openai.com/v1
 * @param {string} cfg.model
 * @param {string} [cfg.apiKey]
 * @param {boolean} [cfg.needsKey]
 * @param {typeof fetch} [cfg.fetch]
 * @param {boolean} [cfg.stream]
 * @param {number} [cfg.timeoutMs]
 * @param {string} [cfg.label]
 */
export function createChatRouter(cfg) {
  const doFetch = cfg.fetch || globalThis.fetch.bind(globalThis);
  const secure = checkSecureUrl(cfg.baseUrl || '');
  if (!secure.ok) throw new SetupError(`Router URL problem: ${secure.reason}`);
  const base = secure.url.href.replace(/\/+$/, '');
  const endpoint = `${base}/chat/completions`;
  const apiKey = cfg.apiKey ? String(cfg.apiKey).trim() : '';
  if (cfg.needsKey && !apiKey) throw new SetupError('This router needs an API key. Add it in ⚙ AI model settings.');
  const model = String(cfg.model || '').trim();
  if (!model) throw new SetupError('Choose a model name in ⚙ AI model settings.');
  if (apiKey && /\s/.test(apiKey)) throw new SetupError('The API key contains spaces; paste it again.');
  const stream = cfg.stream !== false;
  const timeoutMs = cfg.timeoutMs ?? 90000;

  return {
    kind: 'byok',
    label: cfg.label || `${secure.url.host} · ${model}`,
    origin: secure.url.origin,
    baseUrl: base,
    model,
    secrets: () => (apiKey ? [apiKey] : []),

    /**
     * @param {{messages: object[], tools?: object[], signal?: AbortSignal, onText?: (t: string) => void}} req
     * @returns {Promise<{content: string, toolCalls: {id: string, name: string, arguments: string}[], finishReason?: string}>}
     */
    async complete({ messages, tools, signal, onText }) {
      const body = { model, messages, stream };
      if (tools && tools.length) {
        body.tools = tools;
        body.tool_choice = 'auto';
      }
      const headers = { 'Content-Type': 'application/json', Accept: stream ? 'text/event-stream' : 'application/json' };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(new Error('router timeout')), timeoutMs);
      const onAbort = () => ctl.abort(signal.reason);
      signal?.addEventListener('abort', onAbort, { once: true });
      let res;
      try {
        res = await doFetch(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          credentials: 'omit', redirect: 'error',
          referrerPolicy: 'no-referrer',
          signal: ctl.signal,
        });
      } catch (e) {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        if (signal?.aborted) throw abortError();
        throw new RouterError(`Could not reach the router at ${secure.url.host}. It must allow browser (CORS) requests. ${scrub(e?.message || '', apiKey)}`.trim());
      }
      try {
        if (!res.ok) {
          const text = scrub(await safeText(res), apiKey).slice(0, 400);
          const hint = res.status === 401 || res.status === 403 ? ' Check the API key in ⚙ AI model settings.' :
            res.status === 404 ? ' Check the router URL and model name.' :
              res.status === 429 ? ' The router is rate limiting or out of credit.' : '';
          throw new RouterError(`Router error ${res.status}.${hint} ${text}`.trim(), { status: res.status });
        }
        const type = res.headers.get('content-type') || '';
        if (stream && type.includes('text/event-stream') && res.body) {
          return await readStream(res.body, onText);
        }
        const json = await res.json();
        return fromCompletion(json, onText);
      } catch (e) {
        if (signal?.aborted) throw abortError();
        if (e instanceof RouterError) throw e;
        throw new RouterError(`The router's reply could not be read: ${scrub(e?.message || String(e), apiKey)}`);
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      }
    },
  };
}

function abortError() {
  const e = new Error('The request was stopped.');
  e.name = 'AbortError';
  return e;
}

function scrub(text, key) {
  return key ? String(text).split(key).join('[redacted]') : String(text);
}

async function safeText(res) {
  try { return await res.text(); } catch { return ''; }
}

function fromCompletion(json, onText) {
  const choice = json?.choices?.[0];
  if (!choice) throw new RouterError('The router returned no choices.');
  const msg = choice.message || {};
  const content = typeof msg.content === 'string' ? msg.content : Array.isArray(msg.content) ? msg.content.map((p) => p?.text || '').join('') : '';
  if (content && onText) onText(content);
  const toolCalls = (msg.tool_calls || []).map((tc, i) => ({
    id: tc.id || `call_${i}`,
    name: tc.function?.name || '',
    arguments: tc.function?.arguments ?? '{}',
  }));
  return { content, toolCalls, finishReason: choice.finish_reason };
}

/** Parse an OpenAI-style SSE stream, assembling tool calls by index. */
export async function readStream(body, onText) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let finishReason;
  const calls = new Map();
  const handle = (data) => {
    if (data === '[DONE]') return true;
    let json;
    try { json = JSON.parse(data); } catch { return false; }
    if (json.error) throw new RouterError(`Router error: ${json.error.message || JSON.stringify(json.error).slice(0, 300)}`);
    const choice = json.choices?.[0];
    if (!choice) return false;
    const delta = choice.delta || choice.message || {};
    if (typeof delta.content === 'string' && delta.content) {
      content += delta.content;
      onText?.(delta.content);
    }
    for (const tc of delta.tool_calls || []) {
      const idx = tc.index ?? calls.size;
      const cur = calls.get(idx) || { id: '', name: '', arguments: '' };
      if (tc.id) cur.id = tc.id;
      if (tc.function?.name) cur.name += tc.function.name;
      if (typeof tc.function?.arguments === 'string') cur.arguments += tc.function.arguments;
      calls.set(idx, cur);
    }
    if (choice.finish_reason) finishReason = choice.finish_reason;
    return false;
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buffer += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).replace(/\r$/, '');
      buffer = buffer.slice(nl + 1);
      if (line.startsWith('data:') && handle(line.slice(5).trim())) {
        reader.cancel().catch(() => {});
        return finish();
      }
    }
    if (done) break;
  }
  if (buffer.startsWith('data:')) handle(buffer.slice(5).trim());
  return finish();

  function finish() {
    const toolCalls = [...calls.entries()].sort((a, b) => a[0] - b[0]).map(([i, c]) => ({
      id: c.id || `call_${i}`, name: c.name, arguments: c.arguments || '{}',
    }));
    return { content, toolCalls, finishReason };
  }
}
