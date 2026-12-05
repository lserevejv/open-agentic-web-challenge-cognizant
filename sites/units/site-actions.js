// Units Desk: the page's operations, exposed to agents as website_* tools.
// The page's own buttons call the same functions.
// SPDX-License-Identifier: Apache-2.0

import { convert, definition, listUnits, CATEGORIES } from './units.js';

const FAV_KEY = 'unitsdesk.favourites.v1';
const memory = new Map();
const store = {
  get(k) { try { return globalThis.localStorage?.getItem(k) ?? memory.get(k) ?? null; } catch { return memory.get(k) ?? null; } },
  set(k, v) { memory.set(k, v); try { globalThis.localStorage?.setItem(k, v); } catch { /* memory only */ } },
  remove(k) { memory.delete(k); try { globalThis.localStorage?.removeItem(k); } catch { /* ignore */ } },
};

export function getFavourites() {
  try { return JSON.parse(store.get(FAV_KEY) || '[]'); } catch { return []; }
}

/** @param {{onChange?: () => void}} [opts] */
export function createUnitsActions({ onChange } = {}) {
  const categories = Object.keys(CATEGORIES);
  return [
    {
      name: 'convert',
      effect: 'read',
      share: true,
      privateContext: ['preferred_units'],
      description: 'Convert a value between units of length, mass, volume, area, speed, data size or temperature, using exact definitions. Omit "to" to use the visitor\'s preferred system.',
      parameters: {
        type: 'object',
        properties: {
          value: { type: 'number', description: 'The number to convert.' },
          from: { type: 'string', description: 'Unit to convert from, e.g. "mi", "miles", "°F", "GiB".', maxLength: 40 },
          to: { type: 'string', description: 'Unit to convert to, e.g. "km". Optional.', maxLength: 40 },
        },
        required: ['value', 'from'],
        additionalProperties: false,
      },
      run(args, ctx) {
        const pref = ctx?.privateContext?.preferred_units;
        const r = convert(args.value, args.from, args.to, pref);
        if (!r.ok) return r;
        return {
          ...r,
          exact_definitions: true,
          used_preferred_units: !args.to && !!pref,
          received_private_context: Object.keys(ctx?.privateContext || {}),
        };
      },
    },
    {
      name: 'unit_definition',
      effect: 'read',
      share: true,
      description: 'Look up how a unit is defined (for example what a nautical mile or a US cup is exactly).',
      parameters: {
        type: 'object',
        properties: { unit: { type: 'string', description: 'Unit name or symbol (a short phrase containing it also works).', maxLength: 120 } },
        required: ['unit'],
        additionalProperties: false,
      },
      run: (args) => definition(args.unit),
    },
    {
      name: 'list_units',
      effect: 'read',
      share: true,
      description: 'List the units this desk knows, optionally for one category.',
      parameters: {
        type: 'object',
        properties: { category: { type: 'string', enum: categories, description: 'Optional category.' } },
        additionalProperties: false,
      },
      run: (args) => listUnits(args.category),
    },
    {
      name: 'save_favourite',
      effect: 'write',
      description: 'Pin a conversion (from unit, to unit) to the favourites list on this page.',
      parameters: {
        type: 'object',
        properties: {
          from: { type: 'string', maxLength: 40 },
          to: { type: 'string', maxLength: 40 },
        },
        required: ['from', 'to'],
        additionalProperties: false,
      },
      summarize: (a) => `Pin "${a.from} → ${a.to}" to your favourites on this page.`,
      run(args) {
        const check = convert(1, args.from, args.to);
        if (!check.ok) return check;
        const favs = getFavourites();
        if (favs.some((f) => f.from === check.from && f.to === check.to)) return { ok: false, reason: 'already a favourite' };
        if (favs.length >= 12) return { ok: false, reason: 'favourites are full (12); clear some first' };
        favs.push({ from: check.from, to: check.to });
        store.set(FAV_KEY, JSON.stringify(favs));
        onChange?.();
        return { saved: { from: check.from, to: check.to }, count: favs.length, summary: `Pinned ${check.from} → ${check.to}.` };
      },
    },
    {
      name: 'clear_favourites',
      effect: 'irreversible',
      description: 'Remove every pinned conversion from this page.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      summarize: () => 'Delete all pinned conversions on this page.',
      run() {
        const n = getFavourites().length;
        store.remove(FAV_KEY);
        onChange?.();
        return { removed: n, summary: `Removed ${n} favourite(s).` };
      },
    },
  ];
}
