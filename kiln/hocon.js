// Kiln runtime: a strict HOCON subset parser for *published* agent networks.
//
// The MVP profile (section 2) makes Neuro SAN HOCON canonical, and says the
// published form must not depend on local includes, environment
// substitutions or publisher-only paths. So this parser supports the data
// subset of HOCON and refuses `include` and `${...}` with a clear error.
//
// Supported: comments (# and //), braces-optional root object, quoted and
// unquoted keys, dotted key paths, ':' '=' or '{' after a key, commas or
// newlines as separators, trailing commas, JSON strings, triple-quoted
// strings, unquoted strings, numbers, true/false/null, arrays, objects,
// duplicate-key object merging.
// SPDX-License-Identifier: Apache-2.0

export class HoconError extends Error {
  constructor(message, line, column) {
    super(`HOCON line ${line}, column ${column}: ${message}`);
    this.name = 'HoconError';
    this.line = line;
    this.column = column;
  }
}

const NUMBER_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const UNQUOTED_STOP = new Set(['{', '}', '[', ']', ',', ':', '=', '\n', '"', '#']);

export function parseHocon(text) {
  if (typeof text !== 'string') throw new TypeError('parseHocon expects a string');
  let i = 0;
  const src = text.replace(/^﻿/, '');

  function position(at = i) {
    let line = 1;
    let col = 1;
    for (let k = 0; k < at && k < src.length; k++) {
      if (src[k] === '\n') { line++; col = 1; } else { col++; }
    }
    return [line, col];
  }
  function fail(message, at = i) {
    const [line, col] = position(at);
    throw new HoconError(message, line, col);
  }
  function startsWith(s) { return src.startsWith(s, i); }

  // Skip spaces, tabs, comments; optionally newlines too.
  function skip(newlines = true) {
    for (;;) {
      const c = src[i];
      if (c === ' ' || c === '\t' || c === '\r' || (newlines && c === '\n')) { i++; continue; }
      if (c === '#' || startsWith('//')) {
        while (i < src.length && src[i] !== '\n') i++;
        continue;
      }
      break;
    }
  }
  // Skip separators between fields/elements: commas and newlines.
  function skipSeparators() {
    let sawComma = false;
    for (;;) {
      skip(true);
      if (src[i] === ',') {
        if (sawComma) fail('two commas in a row');
        sawComma = true;
        i++;
        continue;
      }
      break;
    }
  }

  function parseQuoted() {
    if (startsWith('"""')) {
      const end = src.indexOf('"""', i + 3);
      if (end < 0) fail('unterminated triple-quoted string');
      // HOCON allows extra quotes before the closing """; keep them in the value.
      let close = end;
      while (src[close + 3] === '"') close++;
      const value = src.slice(i + 3, close);
      i = close + 3;
      return value;
    }
    const start = i;
    i++;
    let out = '';
    while (i < src.length) {
      const c = src[i];
      if (c === '"') { i++; return out; }
      if (c === '\n') fail('newline inside a quoted string (use """ for multi-line text)');
      if (c === '\\') {
        const n = src[i + 1];
        const map = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
        if (n in map) { out += map[n]; i += 2; continue; }
        if (n === 'u') {
          const hex = src.slice(i + 2, i + 6);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail('bad \\u escape');
          out += String.fromCharCode(parseInt(hex, 16));
          i += 6;
          continue;
        }
        fail(`bad escape \\${n}`);
      }
      out += c;
      i++;
    }
    fail('unterminated string', start);
  }

  function parseKey() {
    skip(true);
    if (src[i] === '"') return [parseQuoted()];
    const start = i;
    while (i < src.length && !UNQUOTED_STOP.has(src[i]) && src[i] !== ' ' && src[i] !== '\t' && src[i] !== '\r' && !startsWith('//') && !startsWith('+=')) i++;
    const raw = src.slice(start, i);
    if (!raw) fail('expected a key');
    if (raw.includes('$')) fail('substitutions are not allowed in keys');
    return raw.split('.').map((p) => {
      if (!p) fail(`empty segment in key path "${raw}"`, start);
      return p;
    });
  }

  function parseUnquoted() {
    const start = i;
    while (i < src.length && !UNQUOTED_STOP.has(src[i]) && !startsWith('//')) {
      if (startsWith('${')) fail('substitutions (${...}) are not allowed in a published network; resolve them before publishing');
      i++;
    }
    const raw = src.slice(start, i).trim();
    if (!raw) fail('expected a value');
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    if (raw === 'null') return null;
    if (NUMBER_RE.test(raw)) return Number(raw);
    return raw;
  }

  function parseValue() {
    skip(true);
    const c = src[i];
    if (c === '{') { i++; return parseObjectBody('}'); }
    if (c === '[') { i++; return parseArray(); }
    if (c === '"') {
      const s = parseQuoted();
      // Reject value concatenation such as "a" "b" on one line.
      skip(false);
      if (src[i] === '"' ) fail('string concatenation is not supported; use one string');
      return s;
    }
    if (startsWith('${')) fail('substitutions (${...}) are not allowed in a published network; resolve them before publishing');
    if (c === undefined) fail('unexpected end of input');
    return parseUnquoted();
  }

  function parseArray() {
    const out = [];
    for (;;) {
      skipSeparators();
      if (src[i] === ']') { i++; return out; }
      if (i >= src.length) fail('unterminated array');
      out.push(parseValue());
      skip(false);
      if (src[i] !== ',' && src[i] !== '\n' && src[i] !== ']' && src[i] !== '#' && !startsWith('//') && src[i] !== '\r') {
        fail('expected , or ] after an array element');
      }
    }
  }

  function assignPath(obj, path, value) {
    let target = obj;
    for (let k = 0; k < path.length - 1; k++) {
      const key = path[k];
      if (!target[key] || typeof target[key] !== 'object' || Array.isArray(target[key])) target[key] = {};
      target = target[key];
    }
    const last = path[path.length - 1];
    if (isPlainObject(target[last]) && isPlainObject(value)) {
      target[last] = mergeObjects(target[last], value);
    } else {
      target[last] = value;
    }
  }

  function parseObjectBody(closer) {
    const obj = {};
    for (;;) {
      skipSeparators();
      if (closer && src[i] === closer) { i++; return obj; }
      if (i >= src.length) {
        if (closer) fail('unterminated object');
        return obj;
      }
      if (/^include\b/.test(src.slice(i, i + 8)) && !/^include\s*[:=]/.test(src.slice(i, i + 20))) {
        fail('include is not allowed in a published network; inline the included file first');
      }
      const path = parseKey();
      skip(false);
      let value;
      if (startsWith('+=')) fail('+= is not supported in a published network');
      if (src[i] === ':' || src[i] === '=') {
        i++;
        value = parseValue();
      } else if (src[i] === '{') {
        i++;
        value = parseObjectBody('}');
      } else {
        fail(`expected : or = or { after key "${path.join('.')}"`);
      }
      assignPath(obj, path, value);
      skip(false);
      const c = src[i];
      if (!(c === ',' || c === '\n' || c === '\r' || c === '#' || startsWith('//') || c === undefined || (closer && c === closer))) {
        fail('expected a newline or comma after a field');
      }
    }
  }

  skip(true);
  let result;
  if (src[i] === '{') {
    i++;
    result = parseObjectBody('}');
  } else if (src[i] === '[') {
    fail('the root of a network must be an object');
  } else {
    result = parseObjectBody(null);
  }
  skipSeparators();
  if (i < src.length) fail('unexpected content after the root object');
  return result;
}

function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function mergeObjects(a, b) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) {
    out[k] = isPlainObject(out[k]) && isPlainObject(v) ? mergeObjects(out[k], v) : v;
  }
  return out;
}

/**
 * Apply Neuro SAN `commondefs` once, the way a build step does before
 * publishing: `{key}` placeholders in strings inside `tools` are replaced by
 * `replacement_strings[key]`, and a string equal to a key of
 * `replacement_values` is replaced by that value. Unknown `{...}` text is left
 * alone (instructions often contain JSON examples). Returns a new object
 * without `commondefs`.
 */
export function resolveCommondefs(network) {
  if (!isPlainObject(network)) return network;
  const defs = isPlainObject(network.commondefs) ? network.commondefs : {};
  const strings = isPlainObject(defs.replacement_strings) ? defs.replacement_strings : {};
  const values = isPlainObject(defs.replacement_values) ? defs.replacement_values : {};
  const keys = Object.keys(strings);
  const re = keys.length ? new RegExp(`\\{(${keys.map(escapeRe).join('|')})\\}`, 'g') : null;

  function walk(v) {
    if (typeof v === 'string') {
      if (Object.prototype.hasOwnProperty.call(values, v)) return structuredClone(values[v]);
      return re ? v.replace(re, (_, k) => String(strings[k])) : v;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (isPlainObject(v)) {
      const o = {};
      for (const [k, child] of Object.entries(v)) o[k] = walk(child);
      return o;
    }
    return v;
  }

  const out = {};
  for (const [k, v] of Object.entries(network)) {
    if (k === 'commondefs') continue;
    out[k] = k === 'tools' ? walk(v) : v;
  }
  return out;
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
