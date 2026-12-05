// Runs kiln/conformance.js live and renders the evidence.
// SPDX-License-Identifier: Apache-2.0

import { runConformance } from './kiln/conformance.js';
import { openBridge } from './kiln/bridge.js';
import { loadProfile } from './kiln/settings.js';
import { routerFromProfile, describeEvent } from './kiln/ui.js';
import { createKilnActions } from './site-actions.js';

const $ = (id) => document.getElementById(id);
const kilnBase = new URL('./', document.baseURI).href;
const unitsBase = '{{UNITS_BASE}}';
$('kiln-origin').textContent = kilnBase;
$('units-origin').textContent = unitsBase;

const profile = loadProfile();
let byok = null;
if (profile && profile.preset !== 'demo') {
  try {
    byok = routerFromProfile(profile);
    $('use-byok').disabled = false;
    $('byok-label').textContent = byok.label;
  } catch { byok = null; }
}

function li(r) {
  const item = document.createElement('li');
  const status = document.createElement('span');
  status.className = `status status-${r.status}`;
  status.textContent = r.status.toUpperCase();
  const title = document.createElement('strong');
  title.textContent = `${r.id}. ${r.title}`;
  item.append(status, title);
  if (r.error) {
    const p = document.createElement('p');
    p.className = 'err';
    p.textContent = r.error;
    item.append(p);
  }
  const ul = document.createElement('ul');
  ul.className = 'evidence';
  for (const e of r.evidence) {
    const x = document.createElement('li');
    x.textContent = e;
    ul.append(x);
  }
  item.append(ul);
  return item;
}

$('run').addEventListener('click', async () => {
  $('run').disabled = true;
  $('results').replaceChildren();
  $('log').replaceChildren();
  $('summary').textContent = 'running…';
  const askMe = $('ask-me').checked;
  try {
    const results = await runConformance({
      kilnBase,
      unitsBase,
      kilnActions: (getRuntime) => createKilnActions({ getRuntime }).definitions,
      openBridge: (o) => openBridge({ ...o, document }),
      byokRouter: $('use-byok').checked ? byok : null,
      ask: askMe ? async (req) => (window.confirm(`Allow contact with ${req.origin} for this check?\n\n${req.purpose}`) ? 'session' : 'deny') : undefined,
      onResult: (r) => $('results').append(li(r)),
      onTrace: (ev) => {
        const line = describeEvent(ev, new URL(kilnBase).origin);
        if (!line) return;
        const d = document.createElement('div');
        d.textContent = `${ev.time.slice(11, 19)}  ${line}`;
        $('log').append(d);
        $('log').scrollTop = $('log').scrollHeight;
      },
    });
    const pass = results.filter((r) => r.status === 'pass').length;
    $('summary').textContent = `${pass} passed · ${results.filter(r => r.status === 'partial').length} partial · ${results.filter(r => r.status === 'fail').length} failed`;
  } catch (e) {
    $('summary').textContent = `could not run: ${e.message}`;
  } finally {
    $('run').disabled = false;
  }
});
