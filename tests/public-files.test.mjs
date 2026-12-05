import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { handle } from '../scripts/serve.mjs';
import { buildForTests, DIST } from './helpers.mjs';

buildForTests();
for (const [site, network] of [['kiln','kiln_guide'], ['units','units_desk']]) {
  test(`${site} distribution serves the declared graph, UI, runtime and peer metadata`, async () => {
    const dir = join(DIST, site);
    const manifest = await handle(dir, 'GET', '/agent-manifest.json');
    const data = JSON.parse(manifest.body);
    assert.equal(manifest.status, 200);
    assert.equal(manifest.headers['Access-Control-Allow-Origin'], '*');
    const entry = data.networks.find(n => n.name === network);
    const resources = ['/', '/kiln/index.js', '/kiln/LICENSE.txt', '/kiln/README.md', '/links.json', entry.hocon, data.llm_router.module];
    for (const p of resources) {
      const response = await handle(dir, 'GET', p);
      assert.equal(response.status, 200, p);
      assert.ok(response.body.length > 0, p);
    }
    assert.match(manifest.headers['Content-Type'], /json/);
    const graph = JSON.parse((await handle(dir, 'GET', entry.hocon)).body);
    assert.ok(graph.tools.some(t => t.name === entry.front_man));
  });
}
