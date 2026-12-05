import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHocon, resolveCommondefs, HoconError } from '../kiln/hocon.js';
import { validateNetwork, validateManifest, parseNetworkRef, checkSecureUrl, classifyRef } from '../kiln/validate.js';
import { validateSchema } from '../kiln/schema.js';

test('HOCON: comments, unquoted keys, = and :, triple quotes, dotted paths, merging', () => {
  const v = parseHocon(`
    # comment
    // another
    llm_config { model_name = gpt-5.2 }
    max_steps: 6
    a.b.c = true
    a.b.d = null
    list = [1, 2.5, "x"
      -3e2]
    text = """line 1
line "2" """
    obj { x = 1 }
    obj { y = 2 }
    trailing = [ "a", ]
  `);
  assert.deepEqual(v.llm_config, { model_name: 'gpt-5.2' });
  assert.equal(v.max_steps, 6);
  assert.deepEqual(v.a, { b: { c: true, d: null } });
  assert.deepEqual(v.list, [1, 2.5, 'x', -300]);
  assert.equal(v.text, 'line 1\nline "2" ');
  assert.deepEqual(v.obj, { x: 1, y: 2 });
  assert.deepEqual(v.trailing, ['a']);
});

test('HOCON: plain JSON parses identically', () => {
  const json = { tools: [{ name: 'a', function: { description: 'd' }, instructions: 'i \\ "q"', tools: [] }], n: -1.5 };
  assert.deepEqual(parseHocon(JSON.stringify(json, null, 2)), json);
});

test('HOCON: includes and substitutions are refused for published networks', () => {
  assert.throws(() => parseHocon('include "other.conf"\na = 1'), /include is not allowed/);
  assert.throws(() => parseHocon('a = ${HOME}'), /substitutions/);
  assert.throws(() => parseHocon('a = [1, 2'), HoconError);
  assert.throws(() => parseHocon('a = "unterminated'), /unterminated|newline/);
  assert.throws(() => parseHocon('a += 1'), /\+=/);
});

test('HOCON: ${} inside a quoted string is literal text', () => {
  assert.equal(parseHocon('a = "costs ${5}"').a, 'costs ${5}');
});

test('commondefs: replacement_strings applied once inside tools; unknown braces kept', () => {
  const out = resolveCommondefs({
    commondefs: { replacement_strings: { rule: 'Be exact.', nested: '{rule}' }, replacement_values: { SCHEMA: { type: 'object' } } },
    tools: [{ name: 'a', instructions: '{rule} Output {"k": 1}. {nested}', p: 'SCHEMA' }],
  });
  assert.equal(out.commondefs, undefined);
  assert.equal(out.tools[0].instructions, 'Be exact. Output {"k": 1}. {rule}');
  assert.deepEqual(out.tools[0].p, { type: 'object' });
});

const A = (name, tools = [], extra = {}) => ({ name, function: { description: `${name} agent` }, instructions: 'do it', tools, ...extra });

test('validate: a good two-agent network', () => {
  const v = validateNetwork({ tools: [A('front', ['helper', 'website_x', 'https://peer.example/net', { url: 'https://mcp.example/mcp', tools: ['t'] }]), A('helper')] }, { siteActions: new Set(['x']) });
  assert.ok(v.ok, v.errors.join('; '));
  assert.equal(v.front, 'front');
  assert.equal(v.capabilities.peers[0].name, 'net');
  assert.equal(v.capabilities.mcp[0].origin, 'https://mcp.example');
});

test('validate: rejects the things a runtime must reject before any model call', () => {
  const cases = [
    [{}, /non-empty "tools"/],
    [{ tools: [A('a'), A('a')] }, /duplicate agent name/],
    [{ tools: [A('a', ['ghost'])] }, /references "ghost"/],
    [{ tools: [A('a')] }, /front agent "zzz"/, { frontMan: 'zzz' }],
    [{ tools: [A('a', [], { class: 'my.Tool' })] }, /coded tool/],
    [{ tools: [A('a', [], { toolbox: 'web_fetch' })] }, /toolbox/],
    [{ tools: [{ name: 'a', function: { description: 'x' } }] }, /needs instructions/],
    [{ tools: [A('a', ['b']), A('b', ['a'])] }, /cycle: a -> b -> a/],
    [{ tools: [A('a', ['a'])] }, /calls itself/],
    [{ tools: [A('a', ['http://peer.example/net'])] }, /HTTPS is required/],
    [{ tools: [A('bad name')] }, /agent name must be/],
    [{ tools: [A('a', ['website_x'])] }, /not provided by this site/, { siteActions: new Set(), strictSiteActions: true }],
    [{ tools: [A('a')], max_steps: -1 }, /max_steps/],
  ];
  for (const [net, re, opts] of cases) {
    const v = validateNetwork(net, opts);
    assert.equal(v.ok, false, `expected failure for ${re}`);
    assert.ok(v.errors.some((e) => re.test(e)), `${re} not in ${JSON.stringify(v.errors)}`);
  }
});

test('validate: warnings for unreachable agents and leftover placeholders', () => {
  const v = validateNetwork({ tools: [A('a'), { ...A('b'), instructions: 'use {site_name}' }] });
  assert.ok(v.ok);
  assert.ok(v.warnings.some((w) => /unreachable/.test(w)));
  assert.ok(v.warnings.some((w) => /placeholders \{site_name\}/.test(w)));
});

test('validate: a single MCP object in "tools" is accepted', () => {
  const v = validateNetwork({ tools: [A('a', ['b']), { ...A('b'), tools: { url: 'https://x.example/mcp', tools: ['read'] } }] });
  assert.ok(v.ok, v.errors.join(';'));
  assert.equal(v.capabilities.mcp.length, 1);
});

test('manifest validation and exact network references', () => {
  assert.ok(validateManifest({ networks: [{ name: 'n', front_man: 'f', hocon: './n.network.json' }] }).ok);
  assert.ok(!validateManifest({ networks: [] }).ok);
  assert.ok(!validateManifest({ networks: [{ name: 'n' }] }).ok);
  assert.ok(validateManifest({ networks: [{ name: 'n', hocon: 'x' }] }).warnings.length);
  const r = parseNetworkRef('https://user.github.io/repo/my_net');
  assert.equal(r.siteBase, 'https://user.github.io/repo/');
  assert.equal(r.manifestUrl, 'https://user.github.io/repo/agent-manifest.json');
  assert.equal(r.name, 'my_net');
  assert.throws(() => parseNetworkRef('http://example.org/net'), /HTTPS/);
  assert.ok(parseNetworkRef('http://localhost:8081/net'));
  assert.ok(parseNetworkRef('http://127.0.0.1:8081/net'));
  assert.throws(() => parseNetworkRef('https://x.org/net?a=1'), /query/);
  assert.throws(() => parseNetworkRef('https://user:pw@x.org/net'), /credentials/);
  assert.equal(checkSecureUrl('ftp://x').ok, false);
  assert.equal(classifyRef('@units', new Set()).kind, 'link');
});

test('schema validator', () => {
  const s = { type: 'object', properties: { n: { type: 'integer', minimum: 1 }, s: { type: 'string', enum: ['a', 'b'] }, l: { type: 'array', items: { type: 'number' }, maxItems: 2 } }, required: ['n'], additionalProperties: false };
  assert.deepEqual(validateSchema(s, { n: 2, s: 'a', l: [1, 2] }), []);
  assert.ok(validateSchema(s, {}).some((e) => /n: is required/.test(e)));
  assert.ok(validateSchema(s, { n: 1.5 }).some((e) => /expected integer/.test(e)));
  assert.ok(validateSchema(s, { n: 0 }).some((e) => /minimum/.test(e)));
  assert.ok(validateSchema(s, { n: 1, s: 'c' }).some((e) => /one of/.test(e)));
  assert.ok(validateSchema(s, { n: 1, x: 1 }).some((e) => /not an allowed/.test(e)));
  assert.ok(validateSchema(s, { n: 1, l: [1, 2, 3] }).some((e) => /more than 2/.test(e)));
  assert.ok(validateSchema({ type: 'string', pattern: '^https?://' }, 'ftp://x').length);
});
