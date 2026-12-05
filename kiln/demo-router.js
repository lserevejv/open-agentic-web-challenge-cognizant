// Kiln runtime: the "demo script" router.
//
// MVP section 4 lets a site publish default inference that works without a
// visitor key. Kiln's default is deliberately NOT an AI model: it is a small,
// deterministic keyword script that speaks the same chat-completions
// interface. It picks a tool by keyword overlap, fills arguments from the
// text, and turns tool results into a plain reply. Because it drives the real
// engine, every runtime feature (delegation, site actions, confirmations,
// consent, peer loading, budgets, receipts) can be tried and tested with no
// key and no cost. The UI always labels it as a script.
// SPDX-License-Identifier: Apache-2.0

const STOP = new Set(('the and for are but not you your with this that from what which when where who how can could would should ' +
  'about into than then them they there their have has had was were will just also more most some any all each other our out ' +
  'use used using does did done please tell show give make want need like site page agent agents network networks website tool tools peer ' +
  'request requests visitor caller answer answers question questions only one two its it\'s here via').split(/\s+/));

export const DEMO_LABEL = 'Kiln demo script (not an AI model)';

export function tokens(text) {
  return String(text || '').toLowerCase().match(/[a-z0-9]+/g)?.filter((t) => t.length >= 3 && !STOP.has(t)).map(stem) || [];
}

function stem(t) {
  if (t.length > 5 && t.endsWith('ing')) return t.slice(0, -3);
  if (t.length > 4 && t.endsWith('es')) return t.slice(0, -2);
  if (t.length > 3 && t.endsWith('s')) return t.slice(0, -1);
  return t;
}

export function createDemoRouter() {
  return {
    kind: 'demo',
    label: DEMO_LABEL,
    origin: null,
    model: 'kiln-demo-script',
    secrets: () => [],
    async complete({ messages, tools = [], onText }) {
      const last = messages[messages.length - 1];
      let content;
      if (last?.role === 'tool') {
        content = summarise(messages);
        onText?.(content);
        return { content, toolCalls: [] };
      }
      const text = requestText(last?.content);
      const choice = chooseTool(text, tools);
      if (choice) {
        return { content: '', toolCalls: [{ id: `demo_${Math.random().toString(36).slice(2, 10)}`, name: choice.name, arguments: JSON.stringify(choice.args) }] };
      }
      content = help(tools);
      onText?.(content);
      return { content, toolCalls: [] };
    },
  };
}

export function requestText(content) {
  if (typeof content !== 'string') return '';
  const trimmed = content.trim();
  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed);
      if (typeof obj.request === 'string') return obj.request;
      return Object.values(obj).filter((v) => typeof v === 'string').join(' ');
    } catch { /* plain text */ }
  }
  return content;
}

export function chooseTool(text, tools) {
  // URLs are arguments, not intent: leave them out of keyword matching.
  const words = new Set(tokens(String(text || '').replace(/https?:\/\/\S+/gi, ' ')));
  if (!words.size) return null;
  const scored = [];
  tools.forEach((t, order) => {
    const fn = t.function || t;
    const nameTokens = new Set(tokens(String(fn.name).replace(/[_-]+/g, ' ')));
    const descTokens = new Set(tokens(fn.description));
    let score = 0;
    for (const w of words) {
      if (nameTokens.has(w)) score += 3;
      else if (descTokens.has(w)) score += 1;
    }
    if (score >= 2) scored.push({ fn, score, order });
  });
  scored.sort((a, b) => b.score - a.score || a.order - b.order);
  for (const { fn } of scored) {
    const args = fillArgs(text, fn.parameters);
    if (args) return { name: fn.name, args };
  }
  return null;
}

const FREE_TEXT = new Set(['request', 'query', 'question', 'text', 'message', 'topic', 'prompt', 'input']);

export function fillArgs(text, schema) {
  const props = schema?.properties || {};
  const required = new Set(schema?.required || []);
  const args = {};
  const url = text.match(/https?:\/\/[^\s"'<>)]+/i)?.[0]?.replace(/[.,;]+$/, '');
  const conv = text.match(/([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*([^\s\d]+(?:\s(?:oz|ounces?))?)\s+(?:to|in|into|as)\s+([^\s\d?!,]+(?:\s(?:oz|ounces?))?)/i);
  const pair = conv ? null : text.match(/"?([A-Za-z°/²³_]+)"?\s+(?:to|into|->|→)\s+"?([A-Za-z°/²³_]+)"?/i);
  const number = text.match(/-?\d+(?:\.\d+)?/)?.[0];
  const quoted = text.match(/"([^"]{1,120})"|“([^”]{1,120})”/);
  for (const [name, p] of Object.entries(props)) {
    const type = Array.isArray(p?.type) ? p.type[0] : p?.type;
    let v;
    if (Array.isArray(p?.enum)) {
      const lower = text.toLowerCase();
      v = p.enum.find((e) => typeof e === 'string' && new RegExp(`\\b${e.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(lower));
    } else if (type === 'number' || type === 'integer') {
      const n = name === 'value' && conv ? conv[1] : number;
      if (n !== undefined) v = type === 'integer' ? Math.trunc(Number(n)) : Number(n);
    } else if (type === 'string' || type === undefined) {
      if (/url/i.test(name)) v = url;
      else if (name === 'from' && (conv || pair)) v = conv ? conv[2].trim() : pair[1];
      else if (name === 'to' && (conv || pair)) v = conv ? conv[3].trim() : pair[2];
      else if (FREE_TEXT.has(name)) v = text;
      else if (required.has(name)) v = quoted ? (quoted[1] || quoted[2]) : text.slice(0, 80);
    } else if (type === 'boolean' && required.has(name)) {
      v = false;
    }
    if (v === undefined) {
      if (required.has(name)) return null;
      continue;
    }
    args[name] = v;
  }
  return args;
}

export function summarise(messages) {
  let start = messages.length - 1;
  while (start > 0 && messages[start - 1].role === 'tool') start--;
  const parts = [];
  for (const m of messages.slice(start)) {
    let obj;
    try { obj = JSON.parse(m.content); } catch { parts.push(String(m.content)); continue; }
    parts.push(describe(obj));
  }
  return parts.filter(Boolean).join('\n\n') || 'Done.';
}

function describe(obj) {
  if (!obj || typeof obj !== 'object') return String(obj);
  if (obj.status === 'declined_by_user') return 'You chose not to go ahead, so nothing was changed.';
  if (obj.status === 'unknown_outcome') return `I can't tell whether that went through (${obj.error}). Please check the page before trying again.`;
  if (obj.error) return `That didn't work: ${obj.error}`;
  if (typeof obj.answer === 'string') return obj.answer;
  const r = obj.result !== undefined ? obj.result : obj;
  let out;
  if (typeof r === 'string') out = r;
  else if (r && typeof r.summary === 'string') out = r.summary;
  else if (r && typeof r.text === 'string') out = r.text;
  else out = JSON.stringify(r, null, 2).slice(0, 900);
  if (obj.receipt?.request_id) out += `\n(receipt ${obj.receipt.request_id.slice(0, 8)})`;
  return out;
}

function help(tools) {
  const lines = tools.slice(0, 8).map((t) => {
    const fn = t.function || t;
    return `• ${String(fn.description || fn.name).split(/(?<=\.)\s/)[0]}`;
  });
  return [
    "I'm Kiln's demo script, not an AI model, so I can only route requests by keywords.",
    lines.length ? 'Here is what I can reach:' : '',
    ...lines,
    'For free-form answers, add your own model in ⚙ AI model settings.',
  ].filter(Boolean).join('\n');
}
