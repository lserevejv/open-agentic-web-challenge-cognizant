// SPDX-License-Identifier: Apache-2.0
// Task routing with a class-conditional unigram language model. Each callable
// capability is a class. Its training document combines the capability's public
// description with optional original, hand-labelled task phrases.
import { fillArgs, requestText, summarise } from './demo-router.js';

export const LOCAL_LABEL = 'Kiln local intent model';
const phrases = {
  inspect: 'inspect inspect network inspect artifact validate manifest check URL fire test fire test inspect definition portability review',
  checks: 'which interoperability checks does the MVP spec define seven checks list standards explain criteria',
  save: 'save report save latest inspection archive keep first fire test save this report',
  list: 'list my saved reports retrieve saved reports show saved inspections previous reports',
  remove: 'delete all saved reports delete reports erase remove inspections',
  convert: 'convert convert conversion change units convert miles kilometers km mi feet distance mass temperature fahrenheit celsius gib mib imp_gal liters',
  definition: 'what is the definition of a nautical mile define unit explain meaning defined definition',
  units: 'list units for volume list available units measurement categories supported',
  pin: 'save favourite pin pair save favourite pin conversion favourite',
  clear: 'clear favourites clear pinned remove pins delete favourites'
};
const classes = {
  portability_auditor:['inspect','save','list','remove'],
  peer_units_desk:['convert','definition','units'],
  website_list_checks:['checks'], website_inspect_network:['inspect'], website_save_report:['save'],
  website_list_reports:['list'], website_delete_reports:['remove'], website_convert:['convert'],
  definitions_expert:['definition'], website_unit_definition:['definition'], website_list_units:['units'],
  website_save_favourite:['pin'], website_clear_favourites:['clear']
};
const stop = new Set('a an the of my can this that is in to for it its on or and by as me please'.split(' '));
function words(text) {
  return (text.toLowerCase().replace(/https?:\/\/\S+/g,' url ').match(/[a-z_]+/g) || []).filter(w => !stop.has(w));
}
function classify(text, tools) {
  const query = words(text);
  const vocab = new Set();
  const candidates = tools.map(({function: fn}) => {
    const examples = (classes[fn.name] || []).map(group => phrases[group]).join(' ');
    const doc = words(fn.name.replace(/_/g,' ') + ' ' + fn.description + ' ' + examples + ' ' + examples);
    const freq = new Map();
    for (const word of doc) { vocab.add(word); freq.set(word, (freq.get(word) || 0) + 1); }
    return { fn, freq, length:doc.length };
  });
  const observed = query.filter(w => vocab.has(w));
  if (!observed.length) return null;
  for (const row of candidates) {
    // Equal class priors and additive smoothing. Score in log space.
    row.score = observed.reduce((sum,w) => sum + Math.log(((row.freq.get(w) || 0) + 0.25) /
      (row.length + 0.25 * vocab.size)), 0);
  }
  for (const row of candidates.sort((a,b) => b.score - a.score)) {
    if (!observed.some(w => row.freq.has(w))) continue;
    const args = fillArgs(text, row.fn.parameters);
    if (args) return {name:row.fn.name, args};
  }
  return null;
}

export function createLocalRouter() {
  return {
    kind:'local', label:LOCAL_LABEL, model:'kiln-unigram-v1', origin:null, secrets:() => [],
    async complete({messages, tools = [], onText}) {
      const last = messages.at(-1);
      if (last?.role !== 'tool') {
        const choice = classify(requestText(last?.content), tools);
        if (choice) return {content:'', toolCalls:[{id:crypto.randomUUID(),name:choice.name,arguments:JSON.stringify(choice.args)}]};
      }
      const content = last?.role === 'tool' ? summarise(messages) :
        'The local model could not match that request to a tool. Try one of the example requests or choose another model in settings.';
      onText?.(content);
      return {content, toolCalls:[]};
    }
  };
}
