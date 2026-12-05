// Engine, router, actions, consent and MCP behaviour, with in-memory sites.
import test from 'node:test';
import assert from 'node:assert/strict';
import { KilnRuntime, DEFAULT_LIMITS } from '../kiln/engine.js';
import { validateNetwork } from '../kiln/validate.js';
import { createActionRegistry, invokeAction } from '../kiln/actions.js';
import { createChatRouter, readStream } from '../kiln/llm.js';
import { createDemoRouter, chooseTool, fillArgs } from '../kiln/demo-router.js';
import { ConsentLedger } from '../kiln/consent.js';
import { Trace } from '../kiln/trace.js';
import { BudgetError, SetupError, RouterError, ConsentDeniedError } from '../kiln/errors.js';

const KEY = 'sk-test-SECRET-123456';
const fn = (name, description, instructions, tools = [], extra = {}) => ({ name, function: { description, parameters: { type: 'object', properties: { request: { type: 'string' } }, required: ['request'] } }, instructions, tools, ...extra });

function site({ network, actions = [], manifest = {} }) {
  const registry = createActionRegistry(actions, { origin: 'https://caller.example' });
  const validation = validateNetwork(network, { siteActions: registry.names, strictSiteActions: true });
  assert.ok(validation.ok, validation.errors.join('; '));
  return { origin: 'https://caller.example', siteBase: 'https://caller.example/', name: 'caller_net', manifest: { networks: [{ name: 'caller_net', hocon: 'x' }], ...manifest }, entry: { name: 'caller_net' }, network, validation, actions: registry, links: null };
}

/** A scripted router: each call pops the next reply. Records what it was sent. */
function scripted(replies) {
  const seen = [];
  return {
    kind: 'byok', label: 'scripted', origin: 'https://router.example', model: 'm', secrets: () => [KEY], seen,
    async complete(req) {
      seen.push(JSON.parse(JSON.stringify(req.messages)));
      const r = replies.shift();
      if (!r) return { content: 'done', toolCalls: [] };
      return typeof r === 'function' ? r(req) : r;
    },
  };
}
const call = (name, args, id = name) => ({ content: '', toolCalls: [{ id, name, arguments: JSON.stringify(args) }] });

test('delegation to an internal agent and a confirmed write with a receipt', async () => {
  let saved = null;
  const actions = [{ name: 'save', effect: 'write', description: 'Save a note', parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false }, run: (a) => { saved = a.text; return { ok: true }; } }];
  const network = { tools: [fn('front', 'Front', 'Use helper', ['helper']), fn('helper', 'Helper', 'Save notes', ['website_save'])] };
  const router = scripted([call('helper', { request: 'save hi' }), call('website_save', { text: 'hi' }), { content: 'saved it', toolCalls: [] }, { content: 'All done', toolCalls: [] }]);
  const proposals = [];
  const rt = new KilnRuntime({ site: site({ network, actions }), router, confirm: async (p) => { proposals.push(p); return true; } });
  const res = await rt.ask('please save hi');
  assert.equal(res.text, 'All done');
  assert.equal(saved, 'hi');
  assert.equal(proposals.length, 1);
  assert.equal(proposals[0].origin, 'https://caller.example');
  assert.deepEqual(proposals[0].args, { text: 'hi' });
  assert.ok(Object.isFrozen(proposals[0].args));
  const receipt = rt.trace.ofType('receipt')[0];
  assert.equal(receipt.status, 'ok');
  assert.match(receipt.args_sha256, /^[0-9a-f]{64}$/);
});

test('a declined write changes nothing and is not reported as success', async () => {
  let ran = false;
  const actions = [{ name: 'wipe', effect: 'irreversible', description: 'Wipe', parameters: { type: 'object', properties: {} }, run: () => { ran = true; } }];
  const out = await invokeAction(createActionRegistry(actions), 'wipe', {}, { confirm: async () => false });
  assert.equal(ran, false);
  assert.equal(out.status, 'declined_by_user');
  const none = await invokeAction(createActionRegistry(actions), 'wipe', {}, {});
  assert.equal(none.status, 'declined_by_user', 'no confirm function means no');
});

test('unknown outcome after a write starts is reported and never repeated automatically', async () => {
  let attempts = 0;
  const actions = [{ name: 'pay', effect: 'irreversible', description: 'Pay', parameters: { type: 'object', properties: { amount: { type: 'number' } }, required: ['amount'] }, run: () => { attempts++; throw new Error('connection reset'); } }];
  const reg = createActionRegistry(actions);
  const unknownOutcomes = new Set();
  const first = await invokeAction(reg, 'pay', { amount: 5 }, { confirm: async () => true, unknownOutcomes });
  assert.equal(first.status, 'unknown_outcome');
  const second = await invokeAction(reg, 'pay', { amount: 5 }, { confirm: async () => true, unknownOutcomes });
  assert.equal(second.status, 'refused');
  assert.equal(attempts, 1);
});

test('action arguments are validated and {ok:false} is a failure, not success', async () => {
  const reg = createActionRegistry([{ name: 'r', effect: 'read', description: 'R', parameters: { type: 'object', properties: { n: { type: 'number' } }, required: ['n'] }, run: (a) => (a.n > 0 ? { v: a.n } : { ok: false, reason: 'must be positive' }) }]);
  assert.equal((await invokeAction(reg, 'r', {})).status, 'invalid_arguments');
  assert.equal((await invokeAction(reg, 'r', { n: -1 })).status, 'failed');
  assert.deepEqual((await invokeAction(reg, 'r', { n: 2 })).result, { v: 2 });
  assert.equal((await invokeAction(reg, 'missing', {})).status, 'unavailable');
  assert.throws(() => createActionRegistry([{ name: 'w', effect: 'write', share: true, description: 'w', parameters: { type: 'object' }, run() {} }]), /only read actions/);
});

test('budgets: model calls, steps, depth and time all stop the run', async () => {
  const network = { tools: [fn('front', 'F', 'x', ['helper']), fn('helper', 'H', 'x', [])] };
  const loop = () => call('helper', { request: 'again' }, `c${Math.random()}`);
  const mk = (limits, replies) => new KilnRuntime({ site: site({ network }), router: scripted(replies), limits });
  await assert.rejects(mk({ maxModelCalls: 2 }, [loop(), { content: 'x', toolCalls: [] }, loop()]).ask('go'), BudgetError);
  const many = Array.from({ length: 30 }, loop);
  await assert.rejects(mk({ maxSteps: 3 }, [loop(), { content: 'h', toolCalls: [] }, loop(), { content: 'h', toolCalls: [] }, loop(), { content: 'h', toolCalls: [] }]).ask('go'), /steps/);
  await assert.rejects(mk({ maxInvocations: 3 }, many.map((c, i) => (i % 2 ? { content: 'h', toolCalls: [] } : c))).ask('go'), /invocations limit/);
  const slow = { ...scripted([]), complete: (req) => new Promise((resolve, reject) => { req.signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; reject(e); }); }) };
  const rt = new KilnRuntime({ site: site({ network }), router: slow, limits: { maxSeconds: 0.05 } });
  await assert.rejects(rt.ask('go'), /time limit/);
  const ends = rt.trace.ofType('run_end');
  assert.equal(ends.at(-1).status, 'failed');
  assert.equal(DEFAULT_LIMITS.concurrency, 1);
});

test('repeated sequential calls to the same agent are not a cycle', async () => {
  const network = { tools: [fn('front', 'F', 'x', ['helper']), fn('helper', 'H', 'x', [])] };
  const router = scripted([call('helper', { request: '1' }, 'a'), { content: 'one', toolCalls: [] }, call('helper', { request: '2' }, 'b'), { content: 'two', toolCalls: [] }, { content: 'both', toolCalls: [] }]);
  const res = await new KilnRuntime({ site: site({ network }), router }).ask('twice');
  assert.equal(res.text, 'both');
});

test('BYOK router: key only in the Authorization header to the chosen router, streamed tool calls assembled', async () => {
  const requests = [];
  const enc = new TextEncoder();
  const sse = (chunks) => new Response(new ReadableStream({ start(c) { for (const ch of chunks) c.enqueue(enc.encode(ch)); c.close(); } }), { headers: { 'content-type': 'text/event-stream' } });
  const fetchImpl = async (url, init) => {
    requests.push({ url, init });
    if (requests.length === 1) {
      return sse([
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"web","arguments":"{\\"te"}}]}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"site_x","arguments":"xt\\":\\"hi\\"}"}}]}}]}\n',
        '\ndata: [DONE]\n\n',
      ]);
    }
    return sse(['data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n', 'data: {"choices":[{"delta":{"content":"lo"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n']);
  };
  const actions = [{ name: 'x', effect: 'read', description: 'X', parameters: { type: 'object', properties: { text: { type: 'string' } } }, run: (a) => ({ echoed: a.text }) }];
  const network = { tools: [fn('front', 'F', 'x', ['website_x'])] };
  const router = createChatRouter({ baseUrl: 'https://router.example/v1/', model: 'm1', apiKey: KEY, needsKey: true, fetch: fetchImpl });
  const rt = new KilnRuntime({ site: site({ network, actions }), router, fetch: fetchImpl });
  let streamed = '';
  const res = await rt.ask('hi', { onText: (t) => { streamed += t; } });
  assert.equal(res.text, 'Hello');
  assert.equal(streamed, 'Hello');
  assert.equal(requests.length, 2);
  for (const r of requests) {
    assert.equal(r.url, 'https://router.example/v1/chat/completions');
    assert.equal(r.init.headers.Authorization, `Bearer ${KEY}`);
    assert.equal(r.init.credentials, 'omit');
    assert.ok(!r.url.includes(KEY));
    assert.ok(!r.init.body.includes(KEY), 'key must never be inside the prompt/body');
  }
  const body2 = JSON.parse(requests[1].init.body);
  const toolMsg = body2.messages.find((m) => m.role === 'tool');
  assert.deepEqual(JSON.parse(toolMsg.content).result, { echoed: 'hi' });
  assert.ok(!JSON.stringify(rt.trace.events).includes(KEY));
});

test('router setup and error messages never contain the key', async () => {
  assert.throws(() => createChatRouter({ baseUrl: 'https://r.example/v1', model: 'm', needsKey: true }), SetupError);
  assert.throws(() => createChatRouter({ baseUrl: 'http://r.example/v1', model: 'm' }), /HTTPS/);
  assert.throws(() => createChatRouter({ baseUrl: 'https://r.example/v1', model: '' }), /model/);
  assert.ok(createChatRouter({ baseUrl: 'http://localhost:11434/v1', model: 'llama' }));
  const r = createChatRouter({ baseUrl: 'https://r.example/v1', model: 'm', apiKey: KEY, fetch: async () => new Response(`bad key ${KEY}`, { status: 401 }) });
  await assert.rejects(r.complete({ messages: [] }), (e) => e instanceof RouterError && /Check the API key/.test(e.message) && !e.message.includes(KEY));
  const down = createChatRouter({ baseUrl: 'https://r.example/v1', model: 'm', apiKey: KEY, fetch: async () => { throw new TypeError('Failed to fetch'); } });
  await assert.rejects(down.complete({ messages: [] }), /CORS/);
  const json = createChatRouter({ baseUrl: 'https://r.example/v1', model: 'm', stream: false, fetch: async () => Response.json({ choices: [{ message: { content: 'ok', tool_calls: [{ id: 't', function: { name: 'f', arguments: '{}' } }] } }] }) });
  const out = await json.complete({ messages: [] });
  assert.equal(out.content, 'ok');
  assert.equal(out.toolCalls[0].name, 'f');
});

test('SSE reader tolerates CRLF and split lines', async () => {
  const enc = new TextEncoder();
  const body = new ReadableStream({ start(c) { c.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"a"}}]}\r\n\r\ndata: {"choi')); c.enqueue(enc.encode('ces":[{"delta":{"content":"b"}}]}\r\n\r\n')); c.close(); } });
  const r = await readStream(body);
  assert.equal(r.content, 'ab');
});

test('consent ledger: once vs session, denial remembered, closed policy, no prompt means no', async () => {
  const asked = [];
  const answers = ['once', 'once', 'session', 'deny'];
  const ledger = new ConsentLedger({ selfOrigin: 'https://me.example', ask: async (r) => { asked.push(r.origin); return answers.shift(); } });
  assert.equal(await ledger.require({ origin: 'https://me.example/x', purpose: 'p' }), 'same-origin');
  const scope = ledger.scope();
  await ledger.require({ origin: 'https://a.example/m', purpose: 'p', scope });
  await ledger.require({ origin: 'https://a.example/n', purpose: 'p', scope });
  assert.equal(asked.length, 2, 'once requires approval at the next contact');
  await ledger.require({ origin: 'https://b.example', purpose: 'p' });
  await ledger.require({ origin: 'https://b.example', purpose: 'p' });
  assert.equal(asked.length, 3, 'session approval is remembered');
  await assert.rejects(ledger.require({ origin: 'https://c.example', purpose: 'p' }), ConsentDeniedError);
  await assert.rejects(ledger.require({ origin: 'https://c.example', purpose: 'p' }), /earlier in this session/);
  assert.equal(asked.length, 4);
  ledger.reset();
  const closed = new ConsentLedger({ policy: { mode: 'closed', allowed: ['https://ok.example'] }, ask: async () => 'once' });
  await assert.rejects(closed.require({ origin: 'https://nope.example', purpose: 'p' }), /closed/);
  await closed.require({ origin: 'https://ok.example', purpose: 'p' });
  await assert.rejects(new ConsentLedger({}).require({ origin: 'https://x.example', purpose: 'p' }), /no consent prompt/);
});

test('MCP: consent before discovery and before each call; only approved arguments sent', async () => {
  const sent = [];
  const mcpFetch = async (url, init) => {
    const msg = JSON.parse(init.body);
    sent.push({ url, msg, headers: init.headers });
    if (msg.method === 'initialize') return Response.json({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-06-18', serverInfo: { name: 'fake' } } }, { headers: { 'mcp-session-id': 'S1' } });
    if (msg.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (msg.method === 'tools/list') return Response.json({ jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'lookup', description: 'Look up', inputSchema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] } }, { name: 'secret_admin', inputSchema: { type: 'object' } }] } });
    if (msg.method === 'tools/call') {
      const body = `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: `found ${msg.params.arguments.q}` }] } })}\n\n`;
      return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
    }
    return Response.json({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'no' } });
  };
  const network = { tools: [fn('front', 'F', 'x', [{ url: 'https://mcp.example/mcp', tools: ['lookup'] }])] };
  const prompts = [];
  const trace = new Trace();
  const consent = new ConsentLedger({ selfOrigin: 'https://caller.example', trace, ask: async (r) => { prompts.push(r); return 'once'; } });
  const router = scripted([
    (req) => { assert.deepEqual(req.tools.map((t) => t.function.name), ['mcp_lookup'], 'tool filter applied'); return call('mcp_lookup', { q: 'kiln' }); },
    { content: 'ok', toolCalls: [] },
  ]);
  const rt = new KilnRuntime({ site: site({ network }), router, fetch: mcpFetch, consent, trace });
  await rt.ask('look up kiln');
  assert.deepEqual(prompts.map((p) => p.kind), ['mcp discovery', 'mcp call']);
  assert.deepEqual(prompts[1].detail, { tool: 'lookup', arguments: { q: 'kiln' } });
  const callMsg = sent.find((s) => s.msg.method === 'tools/call');
  assert.deepEqual(callMsg.msg.params, { name: 'lookup', arguments: { q: 'kiln' } });
  assert.equal(callMsg.headers['Mcp-Session-Id'], 'S1');
  assert.ok(!sent.some((s) => JSON.stringify(s).includes(KEY)), 'MCP server never sees the router key');
  const toolResult = router.seen[1].find((m) => m.role === 'tool');
  assert.match(toolResult.content, /found kiln/);
});

test('MCP: a declined server is reported unavailable and the agent continues', async () => {
  const network = { tools: [fn('front', 'F', 'x', [{ url: 'https://mcp.example/mcp' }])] };
  const consent = new ConsentLedger({ selfOrigin: 'https://caller.example', ask: async () => 'deny' });
  const router = scripted([(req) => { assert.equal(req.tools, undefined); assert.match(req.messages[0].content, /unavailable/); return { content: 'cannot', toolCalls: [] }; }]);
  const rt = new KilnRuntime({ site: site({ network }), router, fetch: async () => { throw new Error('must not be contacted'); }, consent });
  assert.equal((await rt.ask('x')).text, 'cannot');
});

test('demo router: picks tools by keywords, fills arguments, summarises results, admits what it is', async () => {
  const tools = [
    { type: 'function', function: { name: 'website_convert', description: 'Convert a value between units', parameters: { type: 'object', properties: { value: { type: 'number' }, from: { type: 'string' }, to: { type: 'string' } }, required: ['value', 'from'] } } },
    { type: 'function', function: { name: 'website_inspect_network', description: 'Fire-test a network by URL', parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] } } },
  ];
  assert.deepEqual(chooseTool('Convert 5 miles to km', tools), { name: 'website_convert', args: { value: 5, from: 'miles', to: 'km' } });
  assert.deepEqual(chooseTool('fire test https://a.example/net.', tools).args, { url: 'https://a.example/net' });
  assert.equal(chooseTool('fire test please', tools), null, 'required url missing: no call');
  assert.deepEqual(fillArgs('Save favourite "mi" to "km"', { properties: { from: { type: 'string' }, to: { type: 'string' } }, required: ['from', 'to'] }), { from: 'mi', to: 'km' });
  const demo = createDemoRouter();
  const help = await demo.complete({ messages: [{ role: 'user', content: 'tell me a joke' }], tools });
  assert.match(help.content, /not an AI model/);
  const sum = await demo.complete({ messages: [{ role: 'user', content: 'x' }, { role: 'assistant', tool_calls: [] }, { role: 'tool', content: JSON.stringify({ status: 'ok', result: { summary: '5 mi = 8.04672 km' } }) }] });
  assert.equal(sum.content, '5 mi = 8.04672 km');
});

test('trace redacts secrets and secret-looking keys', () => {
  const t = new Trace({ secrets: () => [KEY] });
  const ev = t.add('x', { msg: `has ${KEY}`, nested: { apiKey: 'zzz', Authorization: 'Bearer q' } });
  assert.equal(ev.msg, 'has [redacted]');
  assert.equal(ev.nested.apiKey, '[redacted]');
  assert.equal(ev.nested.Authorization, '[redacted]');
});

test('depth limit stops deep delegation chains', async () => {
  const network = { tools: [fn('a', 'A', 'x', ['b']), fn('b', 'B', 'x', ['c']), fn('c', 'C', 'x', ['d']), fn('d', 'D', 'x', [])] };
  const router = scripted([call('b', { request: '.' }), call('c', { request: '.' }), call('d', { request: '.' })]);
  const rt = new KilnRuntime({ site: site({ network }), router, limits: { maxDepth: 3 } });
  await assert.rejects(rt.ask('deep'), /depth limit reached \(3/);
});
