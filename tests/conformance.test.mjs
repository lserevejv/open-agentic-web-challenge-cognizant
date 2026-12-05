// The seven MVP §6 interoperability checks, against the built sites served
// as two separate origins.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runConformance } from '../kiln/conformance.js';
import { buildForTests, distFetch, testBridgeFactory, kilnActionsFactory, KILN_BASE, UNITS_BASE } from './helpers.mjs';

buildForTests();

test('interoperability evidence distinguishes local results from the optional provider (with bridge)', async () => {
  const openBridge = await testBridgeFactory();
  const results = await runConformance({
    kilnBase: KILN_BASE,
    unitsBase: UNITS_BASE,
    fetch: distFetch(),
    kilnActions: await kilnActionsFactory(),
    openBridge,
  });
  for (const r of results) {
    assert.equal(r.status, r.id === 2 ? 'partial' : 'pass', `check ${r.id} (${r.title}) failed: ${r.error}\n${r.evidence.join('\n')}`);
  }
  assert.equal(results.length, 7);
  // The peer's bridge only ever received the allowed private-context field.
  for (const c of openBridge.calls) {
    for (const k of Object.keys(c.privateContext)) assert.equal(k, 'preferred_units');
  }
});

test('checks with no bridge report unavailable peer actions', async () => {
  const results = await runConformance({
    kilnBase: KILN_BASE,
    unitsBase: UNITS_BASE,
    fetch: distFetch(),
    kilnActions: await kilnActionsFactory(),
  });
  for (const r of results) assert.equal(r.status, r.id === 2 ? 'partial' : 'pass', `check ${r.id} failed: ${r.error}`);
  const c4 = results.find((r) => r.id === 4);
  assert.ok(c4.evidence.some((e) => e.includes('fail closed')));
});

test('a failing environment is reported as FAIL, not pass', async () => {
  // The second origin is unreachable: checks that need it must fail visibly.
  const results = await runConformance({
    kilnBase: KILN_BASE,
    unitsBase: 'https://unreachable.kiln.example/',
    fetch: distFetch(),
    kilnActions: await kilnActionsFactory(),
  });
  const c4 = results.find((r) => r.id === 4);
  assert.equal(c4.status, 'fail');
  assert.ok(c4.error);
});
