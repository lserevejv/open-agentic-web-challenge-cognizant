// SPDX-License-Identifier: Apache-2.0
// Only the explicit public fields from this conversion are exported.
export async function executeHandoff(runtime, peerUrl, amount, from, to) {
  if (!Number.isFinite(amount)) throw new Error('Enter a finite number.');
  const reads = [];
  const result = await runtime.ask(`Convert ${amount} ${from} to ${to}`, { onPeerRead: entry => reads.push(entry) });
  const events = runtime.trace.events.filter(e => e.run === result.runId);
  const peer = new URL(peerUrl);
  const event = reads.find(e => e.action === 'convert' && e.origin === peer.origin &&
    e.network === 'units_desk' && e.result?.value === amount && e.result.from === from &&
    e.result.to === to && Number.isFinite(e.result.result));
  if (!event) {
    const problem = events.find(e => e.type === 'error')?.message;
    throw new Error(problem || (result.text && result.text.slice(0, 240)) || 'The peer did not return a matching conversion.');
  }
  return {
    format: 'kiln.handoff.v1', recorded_at: new Date().toISOString(), run_id: result.runId,
    caller: runtime.site.origin, peer: peerUrl, definition: { url: event.definitionUrl, sha256: event.definitionSha256 }, action: 'website_convert',
    request: {value: amount, from, to}, result: {value: event.result.result, unit: to},
    agents: events.filter(e => e.type === 'agent_start').map(e => ({name:e.agent, network:e.network, origin:e.origin})),
    router: events.find(e => e.type === 'run_start')?.router,
    counters: result.counters
  };
}

export function downloadJSON(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2) + '\n'], {type:'application/json'});
  const href = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}
