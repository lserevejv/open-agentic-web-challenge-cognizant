// Kiln page script. The fire-test form, saved list and check list work on
// their own; the assistant is mounted afterwards as an enhancement.
// SPDX-License-Identifier: Apache-2.0

import { createKilnActions, getReports } from './site-actions.js';

import { drawSection } from './schematic.js';
import { downloadJSON, executeHandoff } from './handoff.js';

const $ = (id) => document.getElementById(id);
let assistant = null;
let fallbackRuntime = null;

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined) e.append(k instanceof Node ? k : String(k));
  return e;
}

const { definitions, api } = createKilnActions({
  getRuntime: () => assistant?.runtime || fallbackRuntime,
  onChange: (what, data) => {
    if (what === 'report') renderReport(data);
    if (what === 'report-error') renderError(data);
    if (what === 'reports') renderSaved();
  },
});

function renderError({ url, error }) {
  $('report').replaceChildren(el('p', {}, el('span', { class: 'verdict verdict-error' }, 'could not test')), el('p', {}, `${url}: ${error}`));
}

function renderReport(r) {
  const cls = `verdict verdict-${r.verdict.replace(/\s+/g, '-')}`;
  const list = (items, c) => (items.length ? el('ul', c ? { class: c } : {}, items.map((i) => el('li', {}, i))) : el('span', { class: 'muted' }, 'none'));
  $('report').replaceChildren(
    el('p', {}, el('span', { class: cls }, r.verdict), ' ', el('strong', {}, r.network), ` at ${r.origin}`),
    r.description ? el('p', { class: 'muted' }, r.description) : null,
    el('dl', {},
      el('dt', {}, 'Front agent'), el('dd', {}, r.front || 'missing'),
      el('dt', {}, 'Agents'), el('dd', {}, list(r.agents.map((a) => `${a.name} → ${a.calls.map((c) => c.label).join(', ') || 'no tools'}`))),
      el('dt', {}, 'Definition SHA-256'), el('dd', {}, el('code', {}, r.definition.sha256)),
      el('dt', {}, 'Errors'), el('dd', {}, list(r.errors, 'errors')),
      el('dt', {}, 'Limits elsewhere'), el('dd', {}, list(r.limits)),
      el('dt', {}, 'Warnings'), el('dd', {}, list(r.warnings)),
      el('dt', {}, 'Declared router'), el('dd', {}, r.declared_router ? `${r.declared_router} (informational; Kiln uses yours)` : 'none'),
      el('dt', {}, 'HTTPS'), el('dd', {}, r.https ? 'yes' : 'no (only acceptable on localhost)')),
    el('button', { type: 'button', onclick: () => downloadJSON('kiln-inspection.json', r) }, 'Download inspection JSON ↓'), ' ',
    r.errors.length ? null : el('button', { type: 'button', onclick: () => talkTo(r.url) }, `Talk to ${r.network} here`),
  );
}

function talkTo(url) {
  if (!assistant) {
    $('report').append(el('p', { class: 'muted' }, 'The assistant is still loading; try again in a moment.'));
    return;
  }
  assistant.addTarget(url);
  $('assistant').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderSaved() {
  const reports = getReports();
  $('saved').replaceChildren(...(reports.length
    ? reports.map((r) => el('li', {}, el('strong', {}, r.title), ` · ${r.verdict} · `, el('code', {}, r.url), el('br'), el('span', { class: 'muted' }, new Date(r.saved_at).toLocaleString())))
    : [el('li', { class: 'muted' }, 'No saved reports yet. Fire-test a network, then ask the assistant to save the report.')]));
}

const examples = [
  ['Units Desk (second origin)', new URL('units_desk', '{{UNITS_BASE}}').href],
  ['Kiln itself', new URL('kiln_guide', document.baseURI).href],

];
$('examples').replaceChildren(...examples.map(([label, url]) => el('button', { type: 'button', onclick: () => { $('inspect-url').value = url; } }, label)));

$('inspect-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const url = $('inspect-url').value.trim();
  $('report').replaceChildren(el('p', { class: 'muted' }, `Testing ${url}…`));
  if (!assistant && !fallbackRuntime) {
    // Keep the fire test usable even if the assistant failed to load.
    const { KilnRuntime, loadSite, createActionRegistry, createLocalRouter, ConsentLedger } = await import('./kiln/index.js');
    const site = await loadSite({ manifestUrl: './agent-manifest.json', actions: createActionRegistry(definitions, { origin: location.origin }) });
    const consent = new ConsentLedger({ selfOrigin: location.origin, ask: async (req) => (window.confirm(`Allow this page to contact ${req.origin}?\n\n${req.purpose}`) ? 'once' : 'deny') });
    fallbackRuntime = new KilnRuntime({ site, router: createLocalRouter(), consent });
  }
  await api.inspect(url);
});

renderSaved();
$('network-url').textContent = new URL('kiln_guide', document.baseURI).href;

import('./kiln/ui.js')
  .then(({ mountAssistant }) => mountAssistant($('assistant'), {
    actions: definitions,
    greeting: 'Choose an example, inspect a network by URL, or ask to save your latest inspection.',
    privateContextFields: [
      { key: 'preferred_units', label: 'Preferred units (metric, imperial or us)', placeholder: 'metric', help: 'This site allows only this field to reach Units Desk.' },
      { key: 'project_notes', label: 'Private notes', placeholder: 'never leaves this tab', help: 'No agent or other site ever receives this.' },
    ],
  }))
  .then((a) => { assistant = a; $('run-transfer').disabled = false; })
   .catch((e) => { $('answer').textContent = 'Runtime unavailable'; $('run-detail').textContent = e.message; });

drawSection($('schematic'));
let receipt = null;
$('download').addEventListener('click', () => {
  if (receipt) downloadJSON('kiln-handoff.json', receipt);
});
$('transfer').addEventListener('submit', async event => {
  event.preventDefault();
  if (!assistant || $('run-transfer').disabled) return;
  $('run-transfer').disabled = true;
  receipt = null;
  $('download').hidden = true;
  $('record-view').hidden = true;
  $('record-view').open = false;
  $('record-json').textContent = '';
  $('run-state').textContent = 'Running';
  $('answer').textContent = 'Calling Units Desk…';
  $('run-detail').textContent = 'Follow the contact prompt to continue.';
  const [from, to] = $('pair').value.split('/');
  const value = $('measure').valueAsNumber;
  try {
    receipt = await executeHandoff(assistant.runtime, examples[0][1], value, from, to);
    $('run-state').textContent = 'Completed';
    $('answer').textContent = `${value} ${from} = ${receipt.result.value} ${to}`;
    $('run-detail').textContent = receipt.agents.map(a => a.name).join(' → ') + ' → website_convert';
    $('record-json').textContent = JSON.stringify(receipt, null, 2);
    $('record-view').hidden = false;
    $('download').hidden = false;
  } catch (error) {
    $('run-state').textContent = 'Stopped';
    $('answer').textContent = 'No confirmed result';
    $('run-detail').textContent = error.message;
  } finally {
    $('run-transfer').disabled = false;
  }
});
