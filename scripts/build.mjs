#!/usr/bin/env node
// Build both agentic websites into dist/<site>/ ready for static hosting.
//
//   node scripts/build.mjs                 # local dev origins
//   KILN_BASE=https://kiln.example/ UNITS_BASE=https://units.example/ node scripts/build.mjs
//   node scripts/build.mjs --check         # build + strict validation, non-zero exit on any problem
//
// For each site it: substitutes {{KILN_BASE}} {{UNITS_BASE}} {{KILN_ORIGIN}}
// {{UNITS_ORIGIN}}, compiles every *.hocon to the published resolved
// <name>.network.json, copies the Kiln runtime into ./kiln/, writes
// .well-known metadata, _headers (CORS) and .nojekyll, then validates the
// manifest and network against MVP Profile 0.3 using the runtime's own
// validator and the site's real action registry.
// SPDX-License-Identifier: Apache-2.0

import { readFile, writeFile, mkdir, rm, readdir, stat, copyFile } from 'node:fs/promises';
import { join, dirname, extname, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseHocon, resolveCommondefs } from '../kiln/hocon.js';
import { validateManifest, validateNetwork, selectNetwork, checkSecureUrl } from '../kiln/validate.js';
import { createActionRegistry } from '../kiln/actions.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const CHECK = args.includes('--check');
const outArg = args.find((a) => a.startsWith('--out='));
const OUT = outArg ? outArg.slice(6) : join(ROOT, 'dist');

function base(v, fallback) {
  const s = (v || fallback).trim();
  const checked = checkSecureUrl(s);
  if (!checked.ok) throw new Error(checked.reason);
  const u = checked.url;
  if (u.search || u.hash) throw new Error(`${s}: a site base must not have a query or fragment`);
  return u.href.endsWith('/') ? u.href : `${u.href}/`;
}

export const CONFIG = {
  KILN_BASE: base(process.env.KILN_BASE, 'http://127.0.0.1:8080/'),
  UNITS_BASE: base(process.env.UNITS_BASE, 'http://localhost:8081/'),
};
CONFIG.KILN_ORIGIN = new URL(CONFIG.KILN_BASE).origin;
CONFIG.UNITS_ORIGIN = new URL(CONFIG.UNITS_BASE).origin;
if (CONFIG.KILN_ORIGIN === CONFIG.UNITS_ORIGIN) {
  throw new Error('Kiln and Units Desk need distinct origins for the two-site demonstration.');
}
CONFIG.REPO_URL = (process.env.REPO_URL || './kiln/README.md').trim();

const SITES = {
  kiln: {
    actions: async (dir) => (await import(pathToFileURL(join(dir, 'site-actions.js')).href)).createKilnActions({}).definitions,
  },
  units: {
    actions: async (dir) => (await import(pathToFileURL(join(dir, 'site-actions.js')).href)).createUnitsActions({}),
  },
};

const TEXT = new Set(['.html', '.js', '.mjs', '.json', '.hocon', '.css', '.txt', '.md', '.svg', '']);

function substitute(text) {
  return text.replace(/\{\{(KILN_BASE|UNITS_BASE|KILN_ORIGIN|UNITS_ORIGIN|REPO_URL)\}\}/g, (_, k) => CONFIG[k]);
}

async function copyTree(src, dst, { replace }) {
  await mkdir(dst, { recursive: true });
  for (const name of await readdir(src)) {
    if (name === '.DS_Store') continue;
    const s = join(src, name);
    const d = join(dst, name);
    if ((await stat(s)).isDirectory()) await copyTree(s, d, { replace });
    else if (replace && TEXT.has(extname(name))) await writeFile(d, substitute(await readFile(s, 'utf8')));
    else await copyFile(s, d);
  }
}

async function listFiles(dir) {
  const out = [];
  for (const name of await readdir(dir)) {
    const p = join(dir, name);
    if ((await stat(p)).isDirectory()) out.push(...await listFiles(p));
    else out.push(p);
  }
  return out;
}

const HEADERS = `# Netlify / Cloudflare Pages headers. Agent files must be readable cross-origin (MVP 3.3/3.4).
/*
  Access-Control-Allow-Origin: *
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(), microphone=(), geolocation=()
/*.json
  Cache-Control: public, max-age=300
`;

export async function buildSite(name, problems) {
  const src = join(ROOT, 'sites', name);
  const out = join(OUT, name);
  await rm(out, { recursive: true, force: true });
  await copyTree(src, out, { replace: true });
  await copyTree(join(ROOT, 'kiln'), join(out, 'kiln'), { replace: false });
  await copyFile(join(ROOT, 'LICENSE'), join(out, 'kiln', 'LICENSE.txt'));
  await writeFile(join(out, '_headers'), HEADERS);
  await writeFile(join(out, '.nojekyll'), '');

  const manifest = JSON.parse(await readFile(join(out, 'agent-manifest.json'), 'utf8'));
  const mv = validateManifest(manifest);
  problems.push(...mv.errors.map((e) => `${name}: manifest: ${e}`));
  problems.push(...mv.warnings.map((e) => `${name}: manifest warning: ${e}`));

  const registry = createActionRegistry(await SITES[name].actions(out), { origin: name });
  const declared = new Set(manifest.actions?.agentTools || []);
  for (const n of registry.names) if (!declared.has(n)) problems.push(`${name}: action ${n} is not listed in manifest actions.agentTools`);
  for (const n of declared) if (!registry.names.has(n)) problems.push(`${name}: manifest lists action ${n} but site-actions.js does not define it`);
  for (const n of manifest.actions?.shared || []) {
    const d = registry.get(n);
    if (!d || !d.share || d.effect !== 'read') problems.push(`${name}: manifest shares ${n} but it is not a shared read action`);
  }

  const summary = [];
  for (const file of (await readdir(out)).filter((f) => f.endsWith('.hocon'))) {
    const netName = file.replace(/\.hocon$/, '');
    let network;
    try {
      network = resolveCommondefs(parseHocon(await readFile(join(out, file), 'utf8')));
    } catch (e) {
      problems.push(`${name}: ${file}: ${e.message}`);
      continue;
    }
    const entry = selectNetwork(manifest, netName);
    if (!entry) { problems.push(`${name}: ${file} has no manifest entry named "${netName}"`); continue; }
    if (entry.hocon !== `./${netName}.network.json`) problems.push(`${name}: manifest hocon for ${netName} should be ./${netName}.network.json`);
    const v = validateNetwork(network, { frontMan: entry.front_man, siteActions: registry.names, strictSiteActions: true });
    problems.push(...v.errors.map((e) => `${name}: ${netName}: ${e}`));
    problems.push(...v.warnings.map((e) => `${name}: ${netName} warning: ${e}`));
    const used = new Set(v.capabilities.siteActions.map((s) => s.action));
    for (const n of registry.names) if (!used.has(n)) problems.push(`${name}: action ${n} is defined but no agent lists website_${n}`);
    const ms = network.metadata?.sample_queries;
    if (JSON.stringify(ms) !== JSON.stringify(entry.sample_queries)) problems.push(`${name}: manifest sample_queries differ from the network metadata`);
    await writeFile(join(out, `${netName}.network.json`), `${JSON.stringify(network, null, 2)}\n`);
    summary.push(`${netName}: ${v.agents.size} agents, front ${v.front}, ${v.capabilities.siteActions.length} site action refs, ${v.capabilities.peers.length} peer refs`);
  }

  const siteBase = name === 'kiln' ? CONFIG.KILN_BASE : CONFIG.UNITS_BASE;
  const first = manifest.networks[0];
  await mkdir(join(out, '.well-known'), { recursive: true });
  await writeFile(join(out, '.well-known', 'kiln.json'), `${JSON.stringify({
    protocol: 'kiln/1',
    profile: 'worldwide-agentic-web-mvp/0.3',
    manifest: `${siteBase}agent-manifest.json`,
    networks: manifest.networks.map((n) => ({ name: n.name, url: `${siteBase}${n.name}`, definition: new URL(n.hocon, siteBase).href })),
    bridge: manifest.actions?.bridge ? new URL(manifest.actions.bridge, siteBase).href : null,
  }, null, 2)}\n`);
  // Optional A2A-style Agent Card (MVP 3.3). Informational; MVP loaders use agent-manifest.json.
  await writeFile(join(out, '.well-known', 'agent-card.json'), `${JSON.stringify({
    name: manifest.brand,
    description: first.description,
    url: siteBase,
    version: '1.0.0',
    provider: { organization: manifest.brand, url: siteBase },
    capabilities: { streaming: false, pushNotifications: false },
    defaultInputModes: ['text/plain'],
    defaultOutputModes: ['text/plain'],
    skills: manifest.networks.map((n) => ({ id: n.name, name: n.name, description: n.description, tags: n.tags || [], examples: n.sample_queries || [] })),
    'x-agentic-web': { manifest: `${siteBase}agent-manifest.json`, note: 'Agent networks run in the visitor\'s browser via the published manifest; there is no hosted A2A endpoint.' },
  }, null, 2)}\n`);

  for (const f of await listFiles(out)) {
    if (!TEXT.has(extname(f))) continue;
    const text = await readFile(f, 'utf8');
    if (/\{\{[A-Z_]+\}\}/.test(text)) problems.push(`${name}: unreplaced placeholder in ${relative(out, f)}`);
  }
  return { name, out, summary };
}

async function main() {
  const problems = [];
  const results = [];
  for (const name of Object.keys(SITES)) results.push(await buildSite(name, problems));
  console.log(`Kiln build  KILN_BASE=${CONFIG.KILN_BASE}  UNITS_BASE=${CONFIG.UNITS_BASE}`);
  for (const r of results) {
    console.log(`  ${r.name} -> ${relative(ROOT, r.out) || r.out}`);
    for (const s of r.summary) console.log(`    ${s}`);
  }
  const errors = problems.filter((p) => !p.includes('warning:'));
  const warnings = problems.filter((p) => p.includes('warning:'));
  for (const w of warnings) console.log(`  WARN ${w}`);
  for (const e of errors) console.log(`  FAIL ${e}`);
  if (errors.length || (CHECK && warnings.length)) {
    console.log(`${errors.length} error(s), ${warnings.length} warning(s)`);
    process.exit(1);
  }
  console.log(CHECK ? 'check passed: 0 errors, 0 warnings' : 'build ok');
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
