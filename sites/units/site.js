// Units Desk page script. The converter works on its own; the assistant is
// an enhancement mounted afterwards and the page keeps working if it fails.
// SPDX-License-Identifier: Apache-2.0

import { CATEGORIES, definition } from './units.js';
import { createUnitsActions, getFavourites } from './site-actions.js';

const $ = (id) => document.getElementById(id);
const actions = createUnitsActions({ onChange: renderFavourites });
const byName = Object.fromEntries(actions.map((a) => [a.name, a]));

function option(value, label) {
  const o = document.createElement('option');
  o.value = value;
  o.textContent = label;
  return o;
}

function fillUnits() {
  const cat = CATEGORIES[$('category').value];
  const ids = Object.entries(cat.units);
  $('from').replaceChildren(...ids.map(([id, [, name]]) => option(id, `${name} (${id})`)));
  $('to').replaceChildren(...ids.map(([id, [, name]]) => option(id, `${name} (${id})`)));
  if (ids[1]) $('to').value = ids[1][0];
}

function show(result) {
  $('result').textContent = result.ok === false ? `Can't convert: ${result.reason}` : result.summary;
  const d = definition($('from').value);
  $('definition').textContent = d.ok ? d.summary : '';
}

function convertNow(ev) {
  ev?.preventDefault();
  show(byName.convert.run({ value: Number($('value').value), from: $('from').value, to: $('to').value }, {}));
}

function renderFavourites() {
  const favs = getFavourites();
  const list = $('favourites');
  if (!favs.length) {
    const li = document.createElement('li');
    li.className = 'muted';
    li.textContent = 'Nothing pinned yet.';
    list.replaceChildren(li);
    return;
  }
  list.replaceChildren(...favs.map((f) => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = `${f.from} → ${f.to}`;
    b.addEventListener('click', () => {
      const cat = Object.keys(CATEGORIES).find((c) => CATEGORIES[c].units[f.from]);
      $('category').value = cat;
      fillUnits();
      $('from').value = f.from;
      $('to').value = f.to;
      convertNow();
    });
    li.append(b);
    return li;
  }));
}

$('category').replaceChildren(...Object.keys(CATEGORIES).map((c) => option(c, c[0].toUpperCase() + c.slice(1))));
fillUnits();
$('category').addEventListener('change', () => { fillUnits(); convertNow(); });
$('converter').addEventListener('submit', convertNow);
$('pin').addEventListener('click', () => {
  const r = byName.save_favourite.run({ from: $('from').value, to: $('to').value });
  if (r.ok === false) $('result').textContent = r.reason;
});
$('clear').addEventListener('click', () => {
  byName.clear_favourites.run({});
});
renderFavourites();
convertNow();
$('network-url').textContent = new URL('units_desk', document.baseURI).href;

// Progressive enhancement: the assistant.
import('./kiln/ui.js')
  .then(({ mountAssistant }) => mountAssistant($('assistant'), {
    actions,
    greeting: 'Hi! I convert units exactly and explain how units are defined. Try “Convert 5 miles to km”.',
    privateContextFields: [
      { key: 'preferred_units', label: 'Preferred system (metric, imperial or us)', placeholder: 'metric', help: 'Used when you do not say which unit to convert to.' },
    ],
  }))
  .catch((e) => console.warn('Assistant unavailable:', e));
