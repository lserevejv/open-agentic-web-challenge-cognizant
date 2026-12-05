// Units Desk: exact unit conversions.
// Every factor below is exact by definition (SI, the 1959 international
// yard and pound, US customary and UK imperial volume definitions, the
// international nautical mile). No measured or estimated values.
// SPDX-License-Identifier: Apache-2.0

export const CATEGORIES = {
  length: {
    base: 'metre',
    units: {
      m: [1, 'metre', ['m', 'meter', 'meters', 'metre', 'metres'], 'metric', 'SI base unit'],
      km: [1000, 'kilometre', ['km', 'kilometer', 'kilometers', 'kilometre', 'kilometres', 'kms'], 'metric', '1000 m'],
      cm: [0.01, 'centimetre', ['cm', 'centimeter', 'centimeters', 'centimetre', 'centimetres'], 'metric', '1/100 m'],
      mm: [0.001, 'millimetre', ['mm', 'millimeter', 'millimeters', 'millimetre', 'millimetres'], 'metric', '1/1000 m'],
      in: [0.0254, 'inch', ['in', 'inch', 'inches', '"'], 'imperial', '2.54 cm exactly (1959 international inch)'],
      ft: [0.3048, 'foot', ['ft', 'foot', 'feet', "'"], 'imperial', '12 in = 0.3048 m exactly'],
      yd: [0.9144, 'yard', ['yd', 'yard', 'yards'], 'imperial', '3 ft = 0.9144 m exactly (1959 international yard)'],
      mi: [1609.344, 'mile', ['mi', 'mile', 'miles'], 'imperial', '1760 yd = 1609.344 m exactly (international mile)'],
      nmi: [1852, 'nautical mile', ['nmi', 'nautical mile', 'nautical miles'], 'nautical', '1852 m exactly (international nautical mile)'],
    },
  },
  mass: {
    base: 'kilogram',
    units: {
      kg: [1, 'kilogram', ['kg', 'kilogram', 'kilograms', 'kilo', 'kilos', 'kgs'], 'metric', 'SI base unit'],
      g: [0.001, 'gram', ['g', 'gram', 'grams', 'gramme', 'grammes'], 'metric', '1/1000 kg'],
      mg: [0.000001, 'milligram', ['mg', 'milligram', 'milligrams'], 'metric', '1/1000 g'],
      t: [1000, 'tonne', ['t', 'tonne', 'tonnes', 'metric ton', 'metric tons'], 'metric', '1000 kg'],
      lb: [0.45359237, 'pound', ['lb', 'lbs', 'pound', 'pounds'], 'imperial', '0.45359237 kg exactly (1959 international pound)'],
      oz: [0.028349523125, 'ounce', ['oz', 'ounce', 'ounces'], 'imperial', '1/16 lb = 28.349523125 g exactly (avoirdupois)'],
      st: [6.35029318, 'stone', ['st', 'stone', 'stones'], 'imperial', '14 lb = 6.35029318 kg exactly'],
    },
  },
  volume: {
    base: 'litre',
    units: {
      l: [1, 'litre', ['l', 'liter', 'liters', 'litre', 'litres'], 'metric', '1 dm³ exactly'],
      ml: [0.001, 'millilitre', ['ml', 'milliliter', 'milliliters', 'millilitre', 'millilitres'], 'metric', '1 cm³'],
      m3: [1000, 'cubic metre', ['m3', 'm³', 'cubic meter', 'cubic meters', 'cubic metre', 'cubic metres'], 'metric', '1000 L'],
      us_gal: [3.785411784, 'US gallon', ['us_gal', 'gal', 'gallon', 'gallons', 'us gallon', 'us gallons'], 'us', '231 in³ = 3.785411784 L exactly'],
      us_qt: [0.946352946, 'US quart', ['us_qt', 'qt', 'quart', 'quarts'], 'us', '1/4 US gallon'],
      us_pt: [0.473176473, 'US pint', ['us_pt', 'pint', 'pints', 'us pint', 'us pints'], 'us', '1/8 US gallon'],
      us_cup: [0.2365882365, 'US cup', ['us_cup', 'cup', 'cups'], 'us', '8 US fl oz (customary cup)'],
      us_floz: [0.0295735295625, 'US fluid ounce', ['us_floz', 'fl oz', 'floz', 'fluid ounce', 'fluid ounces'], 'us', '1/128 US gallon'],
      tbsp: [0.01478676478125, 'US tablespoon', ['tbsp', 'tablespoon', 'tablespoons'], 'us', '1/2 US fl oz'],
      tsp: [0.00492892159375, 'US teaspoon', ['tsp', 'teaspoon', 'teaspoons'], 'us', '1/6 US fl oz'],
      imp_gal: [4.54609, 'imperial gallon', ['imp_gal', 'imperial gallon', 'imperial gallons', 'uk gallon', 'uk gallons'], 'imperial', '4.54609 L exactly'],
      imp_pt: [0.56826125, 'imperial pint', ['imp_pt', 'imperial pint', 'imperial pints', 'uk pint', 'uk pints'], 'imperial', '1/8 imperial gallon'],
    },
  },
  area: {
    base: 'square metre',
    units: {
      m2: [1, 'square metre', ['m2', 'm²', 'square meter', 'square meters', 'square metre', 'square metres', 'sqm'], 'metric', 'SI derived unit'],
      km2: [1e6, 'square kilometre', ['km2', 'km²', 'square kilometer', 'square kilometers', 'square kilometre', 'square kilometres'], 'metric', '10⁶ m²'],
      ha: [10000, 'hectare', ['ha', 'hectare', 'hectares'], 'metric', '10 000 m²'],
      acre: [4046.8564224, 'acre', ['acre', 'acres', 'ac'], 'imperial', '4046.8564224 m² exactly (international acre)'],
      ft2: [0.09290304, 'square foot', ['ft2', 'ft²', 'sq ft', 'square foot', 'square feet', 'sqft'], 'imperial', '(0.3048 m)²'],
      in2: [0.00064516, 'square inch', ['in2', 'in²', 'sq in', 'square inch', 'square inches'], 'imperial', '(0.0254 m)²'],
      mi2: [2589988.110336, 'square mile', ['mi2', 'mi²', 'sq mi', 'square mile', 'square miles'], 'imperial', '(1609.344 m)²'],
    },
  },
  speed: {
    base: 'metre per second',
    units: {
      m_s: [1, 'metre per second', ['m_s', 'm/s', 'mps', 'meters per second', 'metres per second'], 'metric', 'SI derived unit'],
      km_h: [1 / 3.6, 'kilometre per hour', ['km_h', 'km/h', 'kph', 'kmh', 'kilometers per hour', 'kilometres per hour'], 'metric', '1000 m / 3600 s'],
      mph: [0.44704, 'mile per hour', ['mph', 'mi/h', 'miles per hour'], 'imperial', '1609.344 m / 3600 s = 0.44704 m/s exactly'],
      kn: [1852 / 3600, 'knot', ['kn', 'kt', 'knot', 'knots'], 'nautical', '1 nautical mile per hour'],
    },
  },
  data: {
    base: 'byte',
    units: {
      bit: [0.125, 'bit', ['bit', 'bits'], 'metric', '1/8 byte'],
      B: [1, 'byte', ['B', 'byte', 'bytes'], 'metric', '8 bits'],
      kB: [1000, 'kilobyte', ['kB', 'KB', 'kilobyte', 'kilobytes'], 'metric', '1000 bytes (SI prefix)'],
      MB: [1e6, 'megabyte', ['MB', 'megabyte', 'megabytes'], 'metric', '10⁶ bytes (SI prefix)'],
      GB: [1e9, 'gigabyte', ['GB', 'gigabyte', 'gigabytes'], 'metric', '10⁹ bytes (SI prefix)'],
      TB: [1e12, 'terabyte', ['TB', 'terabyte', 'terabytes'], 'metric', '10¹² bytes (SI prefix)'],
      KiB: [1024, 'kibibyte', ['KiB', 'kibibyte', 'kibibytes'], 'binary', '2¹⁰ bytes (IEC prefix)'],
      MiB: [1048576, 'mebibyte', ['MiB', 'mebibyte', 'mebibytes'], 'binary', '2²⁰ bytes (IEC prefix)'],
      GiB: [1073741824, 'gibibyte', ['GiB', 'gibibyte', 'gibibytes'], 'binary', '2³⁰ bytes (IEC prefix)'],
    },
  },
  temperature: {
    base: 'kelvin',
    units: {
      C: [null, 'degree Celsius', ['C', '°C', 'c', 'celsius', 'centigrade', 'degc', 'degrees celsius'], 'metric', 'K − 273.15'],
      F: [null, 'degree Fahrenheit', ['F', '°F', 'f', 'fahrenheit', 'degf', 'degrees fahrenheit'], 'imperial', '°C × 9/5 + 32'],
      K: [null, 'kelvin', ['K', 'kelvin', 'kelvins'], 'metric', 'SI base unit'],
    },
  },
};

const INDEX = new Map();
for (const [category, { units }] of Object.entries(CATEGORIES)) {
  for (const [id, [, name, aliases]] of Object.entries(units)) {
    for (const a of [id, name, ...aliases]) {
      const key = a.toLowerCase();
      // Case-sensitive ids (B vs bit, KiB) keep their exact case as a separate key.
      if (!INDEX.has(a)) INDEX.set(a, { category, id });
      if (!INDEX.has(key)) INDEX.set(key, { category, id });
    }
  }
}

export function findUnit(text) {
  if (typeof text !== 'string') return null;
  const t = text.trim().replace(/\.$/, '');
  return INDEX.get(t) || INDEX.get(t.toLowerCase()) || INDEX.get(t.toLowerCase().replace(/^degrees?\s+/, '')) || null;
}

function toKelvin(v, id) {
  if (id === 'K') return v;
  if (id === 'C') return v + 273.15;
  return (v - 32) * 5 / 9 + 273.15;
}
function fromKelvin(k, id) {
  if (id === 'K') return k;
  if (id === 'C') return k - 273.15;
  return (k - 273.15) * 9 / 5 + 32;
}

/** Round away binary floating-point noise while keeping up to 12 significant digits. */
export function tidy(n) {
  if (!Number.isFinite(n)) return n;
  return Number(Number(n).toPrecision(12));
}

const DEFAULT_TARGET = {
  length: { metric: 'km', imperial: 'mi', us: 'mi' },
  mass: { metric: 'kg', imperial: 'lb', us: 'lb' },
  volume: { metric: 'l', imperial: 'imp_gal', us: 'us_gal' },
  area: { metric: 'm2', imperial: 'ft2', us: 'ft2' },
  speed: { metric: 'km_h', imperial: 'mph', us: 'mph' },
  data: { metric: 'MB', imperial: 'MB', us: 'MB' },
  temperature: { metric: 'C', imperial: 'F', us: 'F' },
};

/**
 * Convert value from one unit to another. If `to` is missing, use the
 * visitor's preferred system when known.
 * @returns {{ok: true, value: number, from: string, to: string, result: number, summary: string, category: string} | {ok: false, reason: string}}
 */
export function convert(value, from, to, preferredSystem) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return { ok: false, reason: 'value must be a finite number' };
  const a = findUnit(from);
  if (!a) return { ok: false, reason: `unknown unit "${from}"` };
  let b = to ? findUnit(to) : null;
  if (to && !b) return { ok: false, reason: `unknown unit "${to}"` };
  if (!b) {
    const system = ['metric', 'imperial', 'us'].includes(preferredSystem) ? preferredSystem : null;
    if (!system) return { ok: false, reason: 'say which unit to convert to' };
    let id = DEFAULT_TARGET[a.category][system];
    if (id === a.id) id = DEFAULT_TARGET[a.category][system === 'metric' ? 'imperial' : 'metric'];
    b = { category: a.category, id };
  }
  if (a.category !== b.category) return { ok: false, reason: `cannot convert ${a.category} (${a.id}) to ${b.category} (${b.id})` };
  const cat = CATEGORIES[a.category];
  let result;
  if (a.category === 'temperature') {
    const k = toKelvin(value, a.id);
    if (k < 0) return { ok: false, reason: 'that is below absolute zero' };
    result = fromKelvin(k, b.id);
  } else {
    result = (value * cat.units[a.id][0]) / cat.units[b.id][0];
  }
  if (!Number.isFinite(result)) return { ok:false, reason:'the result exceeds the numeric range supported by this browser' };
  result = tidy(result);
  const sym = (id) => (a.category === 'temperature' ? (id === 'K' ? ' K' : ` °${id}`) : ` ${id}`);
  return {
    ok: true,
    category: a.category,
    value,
    from: a.id,
    to: b.id,
    result,
    summary: `${value}${sym(a.id)} = ${result}${sym(b.id)}`,
  };
}

/** Find the longest known unit name that appears as a whole phrase in free text. */
export function findUnitInText(text) {
  if (typeof text !== 'string') return null;
  const lower = ` ${text.toLowerCase().replace(/[?!.,;:()]/g, ' ')} `;
  let best = null;
  for (const key of INDEX.keys()) {
    if (key.length < 2 || key !== key.toLowerCase()) continue;
    if (lower.includes(` ${key} `) && (!best || key.length > best.length)) best = key;
  }
  return best ? INDEX.get(best) : null;
}

export function definition(unit) {
  const u = findUnit(unit) || findUnitInText(unit);
  if (!u) return { ok: false, reason: `unknown unit "${unit}"` };
  const [factor, name, aliases, system, def] = CATEGORIES[u.category].units[u.id];
  const base = CATEGORIES[u.category].base;
  return {
    ok: true,
    unit: u.id,
    name,
    category: u.category,
    system,
    definition: def,
    in_base_units: factor === null ? null : `1 ${name} = ${tidy(factor)} ${base}${factor === 1 ? '' : 's'}`,
    also_written: aliases.slice(0, 6),
    summary: `${name} (${u.id}): ${def}.${factor !== null && factor !== 1 ? ` 1 ${u.id} = ${tidy(factor)} ${base}s.` : ''}`,
  };
}

export function listUnits(category) {
  const cats = category ? [category] : Object.keys(CATEGORIES);
  const out = {};
  for (const c of cats) {
    if (!CATEGORIES[c]) return { ok: false, reason: `unknown category "${c}"; try ${Object.keys(CATEGORIES).join(', ')}` };
    out[c] = Object.entries(CATEGORIES[c].units).map(([id, [, name]]) => `${id} (${name})`);
  }
  return { ok: true, categories: out, summary: Object.entries(out).map(([c, u]) => `${c}: ${u.join(', ')}`).join('\n') };
}
