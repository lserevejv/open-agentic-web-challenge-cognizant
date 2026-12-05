// Both real sites, driven by the no-key local intent model exactly as a visitor would.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { KilnRuntime, loadSite } from '../kiln/engine.js';
import { createActionRegistry } from '../kiln/actions.js';
import { createLocalRouter } from '../kiln/local-router.js';
import { ConsentLedger } from '../kiln/consent.js';
import { Trace } from '../kiln/trace.js';
import { buildForTests, distFetch, testBridgeFactory, kilnActionsFactory, KILN_BASE, UNITS_BASE, DIST } from './helpers.mjs';
import { convert, definition, findUnit, listUnits } from '../sites/units/units.js';

buildForTests();

async function kilnRuntime({ confirm = async () => true, answer = 'once' } = {}) {
  const fetch = distFetch();
  const trace = new Trace();
  let rt;
  const actions = createActionRegistry((await kilnActionsFactory())(() => rt), { origin: new URL(KILN_BASE).origin });
  const site = await loadSite({ manifestUrl: `${KILN_BASE}agent-manifest.json`, fetch, actions, trace });
  const consent = new ConsentLedger({ selfOrigin: site.origin, trace, policy: { mode: site.manifest.peer_policy.mode, denied: site.manifest.peer_policy.deny_origins }, ask: async () => answer });
  rt = new KilnRuntime({ site, router: createLocalRouter(), fetch, consent, trace, confirm, openBridge: await testBridgeFactory(), privateContext: () => ({ preferred_units: 'metric' }) });
  return rt;
}

async function unitsRuntime({ confirm = async () => true } = {}) {
  const fetch = distFetch();
  const mod = await import(pathToFileURL(join(DIST, 'units', 'site-actions.js')).href);
  const actions = createActionRegistry(mod.createUnitsActions(), { origin: new URL(UNITS_BASE).origin });
  const site = await loadSite({ manifestUrl: `${UNITS_BASE}agent-manifest.json`, fetch, actions });
  return new KilnRuntime({ site, router: createLocalRouter(), fetch, confirm });
}

test('Units Desk: every sample query gets a grounded answer from the local intent model', async () => {
  const rt = await unitsRuntime();
  const qs = rt.site.entry.sample_queries;
  const answers = [];
  for (const q of qs) answers.push((await rt.ask(q)).text);
  assert.match(answers[0], /5 mi = 8\.04672 km/);
  assert.match(answers[1], /350 °F = 176\.666666667 °C/);
  assert.match(answers[2], /1852 m exactly/);
  assert.match(answers[3], /us_gal/);
  assert.match(answers[4], /Pinned mi → km/);
  const receipts = rt.trace.ofType('receipt');
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].action, 'website_save_favourite');
});

test('Units Desk: irreversible clear needs the visitor; declining changes nothing', async () => {
  const rt = await unitsRuntime({ confirm: async () => false });
  const res = await rt.ask('Clear favourites');
  assert.match(res.text, /chose not to go ahead/);
});

test('Kiln: sample queries work end to end, including the peer and the saved-report lifecycle', async () => {
  const rt = await kilnRuntime();
  const qs = rt.site.entry.sample_queries;
  const fire = await rt.ask(qs[0]);
  assert.match(fire.text, /units_desk at https:\/\/units\.test\.kiln\.example: portable with limits/);
  const checks = await rt.ask(qs[1]);
  assert.match(checks.text, /7\. Show visible errors/);
  const conv = await rt.ask(qs[2]);
  assert.match(conv.text, /8\.04672 km/);
  const save = await rt.ask(qs[3]);
  assert.match(save.text, /Saved "first fire test"/);
  const list = await rt.ask(qs[4]);
  assert.match(list.text, /1\. first fire test: portable with limits/);
  const del = await rt.ask(qs[5]);
  assert.match(del.text, /Deleted 1 saved report/);
  assert.match((await rt.ask('List my saved reports')).text, /No saved reports yet/);
});

test('Kiln: declining the peer origin is explained, not hidden', async () => {
  const rt = await kilnRuntime({ answer: 'deny' });
  const res = await rt.ask('Convert 5 miles to km');
  assert.match(res.text, /didn't work: you declined contact/);
});

test('Kiln: fire-testing the challenge site with no network access fails visibly', async () => {
  const rt = await kilnRuntime();
  const res = await rt.ask('Fire test https://worldwideagenticweb.org/worldwide_agentic_web_widget');
  assert.match(res.text, /didn't work|could not fetch/i);
});

test('published network JSON equals the resolved HOCON, and links/manifests agree', async () => {
  const kilnNet = JSON.parse(await readFile(join(DIST, 'kiln', 'kiln_guide.network.json'), 'utf8'));
  assert.equal(kilnNet.tools[1].name, 'portability_auditor');
  assert.deepEqual(kilnNet.tools[0].allow, { to_downstream: { sly_data: ['preferred_units'] } });
  assert.ok(kilnNet.tools[0].tools.includes(`${UNITS_BASE}units_desk`));
  assert.ok(!JSON.stringify(kilnNet).includes('{grounding}'));
  const links = JSON.parse(await readFile(join(DIST, 'kiln', 'links.json'), 'utf8'));
  assert.equal(links.networks.kiln_guide.units_desk, `${UNITS_BASE}units_desk`);
  const card = JSON.parse(await readFile(join(DIST, 'units', '.well-known', 'agent-card.json'), 'utf8'));
  assert.equal(card.skills[0].id, 'units_desk');
});

test('units: exact definitions and refusals', () => {
  assert.equal(convert(1, 'in', 'cm').result, 2.54);
  assert.equal(convert(1, 'mi', 'ft').result, 5280);
  assert.equal(convert(1, 'lb', 'oz').result, 16);
  assert.equal(convert(1, 'imp_gal', 'imp_pt').result, 8);
  assert.equal(convert(1, 'us_gal', 'us_floz').result, 128);
  assert.equal(convert(1, 'acre', 'ft2').result, 43560);
  assert.equal(convert(-40, 'C', 'F').result, -40);
  assert.equal(convert(0, 'K', 'C').result, -273.15);
  assert.equal(convert(1, 'GiB', 'MiB').result, 1024);
  assert.equal(convert(100, 'km/h', 'm/s').result, 27.7777777778);
  assert.equal(convert(1, 'kn', 'km/h').result, 1.852);
  assert.equal(convert(1, 'st', 'lb').result, 14);
  assert.equal(convert(1, 'km', 'kg').ok, false);
  assert.equal(convert(-300, 'C', 'F').ok, false);
  assert.equal(convert(Number.NaN, 'm', 'ft').ok, false);
  assert.equal(convert(1, 'furlong', 'm').ok, false);
  assert.equal(convert(3, 'mi', undefined, 'metric').to, 'km');
  assert.equal(convert(3, 'km', undefined, 'metric').to, 'mi', 'already metric: offer the other system');
  assert.equal(definition('What is a US cup?').unit, 'us_cup');
  assert.equal(findUnit('MB').id, 'MB');
  assert.equal(findUnit('mb').id, 'MB');
  assert.equal(listUnits('nope').ok, false);
});

test('handoff record ties four conversions to the actual peer artifact and read action', async () => {
  const { executeHandoff } = await import('../sites/kiln/handoff.js');
  const { createHash } = await import('node:crypto');
  const graph = await readFile(join(DIST, 'units', 'units_desk.network.json'));
  const digest = createHash('sha256').update(graph).digest('hex');
  const rt = await kilnRuntime();
  for (const [amount, from, to, expected] of [[5,'mi','km',8.04672],[-40,'F','C',-40],[2,'GiB','MiB',2048],[1,'imp_gal','l',4.54609],[1e-7,'mi','km',1.609344e-7]]) {
    const r = await executeHandoff(rt, UNITS_BASE + 'units_desk', amount, from, to);
    assert.deepEqual(r.result, { value: expected, unit: to });
    assert.equal(r.definition.sha256, digest);
    assert.equal(r.definition.url, UNITS_BASE + 'units_desk.network.json');
    assert.deepEqual(r.agents.map(a => a.name), ['kiln_guide','units_clerk']);
  }
  await assert.rejects(executeHandoff(rt, UNITS_BASE + 'units_desk', -500, 'F', 'C'), /absolute zero/);
});
