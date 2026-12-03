import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { latestTemperatureFromOcr } from '../../src/pdf/latest-temperature-ocr.js';
import { temperatureSeriesFromOcr } from '../../src/pdf/temperature-chart-ocr.js';
import { mergeChartTemperature, temperatureOcrRegions } from '../../src/pdf/chart-temperature-extractor.js';
import { createApp } from '../../src/pdf/app.js';

function chart(months = ['Nov', 'Dec', 'Jan'], values = ['40°', '30°', '25°']) {
  const word = (text, index, y) => ({ text, confidence: 90, bbox: { x0: 100 + index * 60, x1: 130 + index * 60, y0: y, y1: y + 20 } });
  return { blocks: [{ paragraphs: [{ lines: [
    { text: months.join(' '), bbox: { y0: 100, y1: 120 }, words: months.map((text, i) => word(text, i, 100)) },
    { text: `Avg. Temp. ${values.join(' ')}`, bbox: { y0: 150, y1: 170 }, words: values.map((text, i) => word(text, i, 150)) }
  ] }] }] };
}

test('OCR chooses latest chronological column and preserves unspecified unit', () => {
  assert.deepEqual(latestTemperatureFromOcr(chart(), 1).value, { month: 'Jan', value: 25, unit: null });
  assert.equal(latestTemperatureFromOcr(chart(['Mar', 'Feb', 'Jan'], ['0°', '10°', '20°']), 1).value.value, 0);
});
test('OCR rejects uncertain latest value, unclear months and misaligned columns', () => {
  const low = chart(); low.blocks[0].paragraphs[0].lines[1].words[2].confidence = 20;
  assert.equal(latestTemperatureFromOcr(low, 1), null);
  assert.equal(latestTemperatureFromOcr(chart(['Jan', 'Apr', 'Feb']), 1), null);
  const shifted = chart(); shifted.blocks[0].paragraphs[0].lines[1].words[2].bbox.x0 += 60;
  shifted.blocks[0].paragraphs[0].lines[1].words[2].bbox.x1 += 60;
  assert.equal(latestTemperatureFromOcr(shifted, 1), null);
});
test('OCR ignores unreadable older values when latest month is clear', () => {
  assert.equal(latestTemperatureFromOcr(chart(undefined, ['B&°', '30°', '58°']), 1).value.value, 58);
});
test('position matching returns every month and does not use chart bar heights', () => {
  const result = temperatureSeriesFromOcr(chart(['Nov', 'Dec', 'Jan'], ['40°', '30°', '25°']), 1);
  assert.deepEqual(result.values.map(({ month, value }) => ({ month, value })), [
    { month: 'Nov', value: 40 }, { month: 'Dec', value: 30 }, { month: 'Jan', value: 25 }
  ]);
  assert.deepEqual(result.latest, { month: 'Jan', value: 25, unit: null, confidence: 90 });
});
test('an image-based chart is found from its Usage History heading', () => {
  assert.deepEqual(temperatureOcrRegions([{ pageNumber: 1, text: 'Usage History - Total Monthly kWh', y: 195, cells: [{ x: 32 }] }]), [
    { pageNumber: 1, x: 32, y: 315, height: 58, psm: '6', detectedBy: 'usage-history-chart' }
  ]);
});
test('pages are scanned when an embedded chart has no PDF text layer', () => {
  assert.deepEqual(temperatureOcrRegions([], 2), [
    { pageNumber: 1, x: 0, y: 100, height: 310, psm: '11', detectedBy: 'rendered-page-chart-scan' },
    { pageNumber: 2, x: 0, y: 100, height: 310, psm: '11', detectedBy: 'rendered-page-chart-scan' }
  ]);
});

test('chart merge can only add temperature fields and preserves invoice values', () => {
  const invoice = {
    bill: { accountNumber: 'A-123', totalAmount: 91.25, usage: 700, temperature: null, temperatureHistory: null },
    extraction: { status: 'needs_review', sources: { totalAmount: { method: 'text' } },
      issues: [{ field: 'temperature', code: 'MISSING' }, { field: 'meterNumber', code: 'MISSING' }] },
  };
  const merged = mergeChartTemperature(invoice, {
    temperature: { month: 'Oct', value: 58, unit: null },
    temperatureHistory: [{ month: 'Oct', value: 58, unit: null }],
    source: { method: 'local-ocr-position-matching' }, issues: [], totalAmount: 0,
  });
  assert.equal(merged.bill.accountNumber, 'A-123');
  assert.equal(merged.bill.totalAmount, 91.25);
  assert.equal(merged.bill.usage, 700);
  assert.equal(merged.extraction.sources.totalAmount.method, 'text');
  assert.deepEqual(merged.bill.temperature, { month: 'Oct', value: 58, unit: null });
  assert.deepEqual(merged.extraction.issues, [{ field: 'meterNumber', code: 'MISSING' }]);
  assert.equal(invoice.bill.temperature, null, 'the completed invoice result is not mutated');
});

test('chart OCR failure leaves all financial fields intact', () => {
  const invoice = { bill: { totalAmount: 44.10, charges: [{ amount: 44.10 }], temperature: null },
    extraction: { status: 'complete', sources: {}, issues: [] } };
  const merged = mergeChartTemperature(invoice, { temperature: null, temperatureHistory: null, source: null,
    issues: [{ field: 'temperature', code: 'OCR_UNAVAILABLE', message: 'Review chart.' }] });
  assert.equal(merged.bill.totalAmount, 44.10);
  assert.deepEqual(merged.bill.charges, [{ amount: 44.10 }]);
  assert.equal(merged.extraction.status, 'needs_review');
  assert.equal(merged.extraction.issues[0].code, 'OCR_UNAVAILABLE');
});

for (const expected of [58, 59]) {
  test(`private sample returns October ${expected} through the extraction API`, async t => {
    const path = process.env[`PDF_TEMPERATURE_${expected}`];
    if (!path) return t.skip('Set the private sample path to run OCR verification.');
    const server = createApp().listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const form = new FormData();
      form.append('pdf', new Blob([await readFile(path)], { type: 'application/pdf' }), 'sample.pdf');
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/pdf/extract`, { method: 'POST', body: form });
      const result = await response.json();
      assert.equal(response.status, 200);
      assert.deepEqual(result.bill.temperature, { month: 'Oct', value: expected, unit: null });
      assert.equal(result.extraction.sources.temperature.method, 'local-ocr-position-matching');
      assert.equal(result.bill.temperatureHistory.length, 13);
      assert.deepEqual(result.bill.temperatureHistory.at(-1), { month: 'Oct', value: expected, unit: null });
      assert.equal(result.extraction.issues.some(issue => issue.field === 'temperature'), false);
      assert.equal(result.bill.billType, 'Power');
    } finally { await new Promise(resolve => server.close(resolve)); }
  });
}
