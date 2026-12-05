// SPDX-License-Identifier: Apache-2.0
async function checkPage(scenario) {
  const $ = selector => document.querySelector(selector);
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const wait = async fn => {
    for (let i = 0; i < 100; i++) {
      if (fn()) return;
      await sleep(50);
    }
    throw new Error('Expected page state timed out');
  };
  try {
    if (document.documentElement.scrollWidth > innerWidth + 1) throw new Error('Page overflow at this viewport');
    if (scenario === 'units') {
      $('#category').value = 'temperature';
      $('#category').dispatchEvent(new Event('change'));
      $('#from').value = 'F';
      $('#to').value = 'C';
      $('#value').value = '-40';
      $('#converter').requestSubmit();
      if (!$('#result').textContent.includes('-40 °F = -40 °C')) throw new Error($('#result').textContent);
    } else {
      $('#run-transfer').click();
      await wait(() => $('dialog[open]'));
      if (!$('dialog[open]').textContent.includes('http://localhost:8081')) throw new Error('Peer origin missing');
      if (scenario !== 'consent') {
        Array.from($('dialog[open]').querySelectorAll('button')).find(b => b.textContent === 'Allow for this session').click();
        await wait(() => $('#run-state').textContent !== 'Running');
        if ($('#answer').textContent !== '5 mi = 8.04672 km' || $('#download').hidden) throw new Error($('#run-detail').textContent);
        const record = JSON.parse($('#record-json').textContent);
        if (record.result.value !== 8.04672 || !/^[a-f0-9]{64}$/.test(record.definition.sha256)) throw new Error('Invalid execution record');
        if (scenario === 'inspection') {
          $('#inspect-form').requestSubmit();
          await wait(() => $('#report .verdict'));
          if (!$('#report').textContent.includes('units_clerk') || !/[a-f0-9]{64}/.test($('#report').textContent)) throw new Error('Incomplete inspection');
          $('.bench[aria-labelledby="fire-h"]').scrollIntoView({behavior:'instant'});
        }
      }
    }
    window.captureState = 'ok';
  } catch (e) { window.captureState = e.message; }
}
