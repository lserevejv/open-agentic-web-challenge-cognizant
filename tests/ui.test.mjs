// The assistant UI in a simulated DOM (happy-dom): chat, consent card,
// confirmation dialog, router settings (save / delete), activity log.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildForTests, distFetch, testBridgeFactory, kilnActionsFactory, KILN_BASE, UNITS_BASE, DIST } from './helpers.mjs';

buildForTests();

function installDom(url) {
  const window = new Window({ url });
  for (const k of ['window', 'document', 'Node', 'HTMLElement', 'localStorage', 'location', 'Event']) {
    Object.defineProperty(globalThis, k, { value: k === 'window' ? window : window[k], configurable: true, writable: true });
  }
  return window;
}

async function until(fn, ms = 3000) {
  const start = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - start > ms) throw new Error('timed out waiting for the UI');
    await new Promise((r) => setTimeout(r, 10));
  }
}

const texts = (root, sel) => [...root.querySelectorAll(sel)].map((e) => e.textContent);
function send(root, text) {
  root.querySelector('.kiln-text').value = text;
  root.querySelector('.kiln-input').dispatchEvent(new window.Event('submit', { cancelable: true, bubbles: true }));
}
function clickButton(root, label) {
  const b = [...root.querySelectorAll('button')].find((x) => x.textContent === label);
  assert.ok(b, `button "${label}" not found in: ${texts(root, 'button').join(' | ')}`);
  b.click();
}

test('Units Desk assistant: chat, irreversible confirmation, settings, activity', async () => {
  installDom(UNITS_BASE);
  const { mountAssistant } = await import('../kiln/ui.js');
  const { createUnitsActions } = await import(pathToFileURL(join(DIST, 'units', 'site-actions.js')).href);
  const root = document.createElement('div');
  document.body.append(root);
  const a = await mountAssistant(root, { manifestUrl: `${UNITS_BASE}agent-manifest.json`, fetch: distFetch(), actions: createUnitsActions() });

  assert.equal(root.querySelector('.kiln-router').textContent, 'Model: Kiln local intent model');
  assert.equal(root.querySelectorAll('.kiln-chip').length, 5);
  assert.match(root.querySelector('.kiln-assistant').textContent, /Units Desk assistant/);

  send(root, 'Convert 5 miles to km');
  await until(() => texts(root, '.kiln-assistant').some((t) => t.includes('5 mi = 8.04672 km')));

  send(root, 'Clear favourites');
  const dialog = await until(() => root.querySelector('dialog.kiln-dialog[open]'));
  assert.match(dialog.textContent, /This cannot be undone/);
  assert.match(dialog.textContent, /irreversible/);
  assert.match(dialog.textContent, new RegExp(new URL(UNITS_BASE).origin.replace(/[.]/g, '\\.')));
  clickButton(dialog, 'No, leave it');
  await until(() => texts(root, '.kiln-assistant').some((t) => t.includes('chose not to go ahead')));

  // Settings: a key-requiring provider without a key is refused with a clear message.
  const settings = root.querySelector('.kiln-settings');
  const select = settings.querySelector('select');
  select.value = 'openai';
  select.dispatchEvent(new window.Event('change'));
  clickButton(settings, 'Save and use');
  assert.match(settings.querySelector('[role=status]').textContent, /needs an API key/);

  // A custom router with a key, remembered, then deleted.
  select.value = 'custom';
  select.dispatchEvent(new window.Event('change'));
  const [url, model, key] = settings.querySelectorAll('input[type=url], input[type=text], input[type=password]');
  url.value = 'https://router.example/v1';
  model.value = 'm1';
  key.value = 'sk-ui-test-KEY-999';
  settings.querySelector('input[type=checkbox]').checked = true;
  clickButton(settings, 'Save and use');
  assert.equal(root.querySelector('.kiln-router').textContent, 'Model: router.example · m1');
  assert.match(localStorage.getItem('kiln.router.v1'), /router\.example/);
  clickButton(settings, 'Delete saved setup');
  assert.equal(localStorage.getItem('kiln.router.v1'), null);
  assert.equal(root.querySelector('.kiln-router').textContent, 'Model: Kiln local intent model');

  const activity = root.querySelector('.kiln-activity-list').textContent;
  assert.match(activity, /You declined clear_favourites/);
  assert.ok(!activity.includes('sk-ui-test-KEY-999'), 'the key never appears in the activity log');
  assert.ok(a.runtime);
});

test('Kiln assistant: consent card names the origin and purpose; approve and decline both visible', async () => {
  installDom(KILN_BASE);
  const { mountAssistant } = await import('../kiln/ui.js');
  const root = document.createElement('div');
  document.body.append(root);
  let rt;
  const defs = (await kilnActionsFactory())(() => rt);
  const a = await mountAssistant(root, { manifestUrl: `${KILN_BASE}agent-manifest.json`, fetch: distFetch(), actions: defs, openBridge: await testBridgeFactory(), privateContextFields: [{ key: 'preferred_units', label: 'Preferred units' }] });
  rt = a.runtime;
  const unitsOrigin = new URL(UNITS_BASE).origin;

  send(root, 'Convert 5 miles to km');
  let dialog = await until(() => root.querySelector('dialog.kiln-dialog[open]'));
  assert.equal(dialog.querySelector('.kiln-origin').textContent, unitsOrigin);
  assert.match(dialog.textContent, /units_desk/);
  assert.match(dialog.textContent, /No cookies, no API key, no private context/);
  clickButton(dialog, 'Allow for this session');
  await until(() => texts(root, '.kiln-assistant').some((t) => t.includes('8.04672 km')));
  const activity = root.querySelector('.kiln-activity-list').textContent;
  assert.match(activity, new RegExp(`Permission allowed for ${unitsOrigin.replace(/[.]/g, '\\.')}`));
  assert.match(activity, /runs on YOUR model/);

  clickButton(root, 'Reset permissions');
  send(root, 'Convert 3 feet to cm');
  dialog = await until(() => root.querySelector('dialog.kiln-dialog[open]'));
  clickButton(dialog, "Don't allow");
  await until(() => texts(root, '.kiln-assistant').some((t) => t.includes('declined contact')));

  // Talking to another site's network directly, after a denial, shows a clear error.
  a.addTarget(`${UNITS_BASE}units_desk`);
  send(root, 'Convert 1 lb to kg');
  await until(() => texts(root, '.kiln-error').some((t) => /Contact not allowed: you declined contact/.test(t)));

  // Reset permissions, then it works directly.
  clickButton(root, 'Reset permissions');
  send(root, 'Convert 1 lb to kg');
  dialog = await until(() => root.querySelector('dialog.kiln-dialog[open]'));
  clickButton(dialog, 'Allow for this session');
  await until(() => texts(root, '.kiln-assistant').some((t) => t.includes('1 lb = 0.45359237 kg')));
});

test('a broken manifest leaves a readable message instead of a broken page', async () => {
  installDom(KILN_BASE);
  const { mountAssistant } = await import('../kiln/ui.js');
  const root = document.createElement('div');
  document.body.append(root);
  await assert.rejects(mountAssistant(root, { manifestUrl: `${KILN_BASE}missing.json`, fetch: distFetch(), actions: [] }));
  assert.match(root.textContent, /could not start.*The rest of this page still works/);
});
