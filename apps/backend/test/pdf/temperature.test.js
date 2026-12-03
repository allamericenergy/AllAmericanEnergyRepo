import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractBillFields } from '../../src/pdf/bill-fields.js';
import { extractLatestTemperature } from '../../src/pdf/temperature.js';

const rows = (...texts) => texts.map(text => ({ pageNumber: 1, text }));

for (const label of ['Avg. Temp.', 'Average Temperature']) {
  test(`Usage History recognizes ${label} with inline values`, () => {
    assert.deepEqual(extractLatestTemperature(rows('Usage History', 'Nov Dec Jan', `${label} (F): 45 30 25`)).value,
      { month: 'Jan', value: 25, unit: '°F' });
  });
  test(`Usage History recognizes ${label} on its own line`, () => {
    assert.deepEqual(extractLatestTemperature(rows('Usage History', 'Nov Dec Jan', label, '45 30 25')).value,
      { month: 'Jan', value: 25, unit: null });
  });
}

test('latest temperature follows month order across year rollover, not maximum value', () => {
  const result = extractBillFields(rows('Usage History', 'Nov Dec Jan', 'Usage: 100 200 300', 'Average Temperature (F): 50 40 32'));
  assert.deepEqual(result.bill.temperature, { month: 'Jan', value: 32, unit: '°F' });
  assert.equal(result.extraction.sources.temperature.column, 3);
});

test('descending history uses first month and preserves negative Celsius', () => {
  assert.deepEqual(extractLatestTemperature(rows('Mar Feb Jan', 'Temp (C): −2.5 0 3')).value,
    { month: 'Mar', value: -2.5, unit: '°C' });
});

test('13-month history uses the last occurrence of the repeated month', () => {
  assert.deepEqual(extractLatestTemperature(rows('Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec Jan',
    'Temperature °F: 30 32 40 50 60 70 80 79 65 55 40 32 0')).value,
  { month: 'Jan', value: 0, unit: '°F' });
});

test('temperature label on its own line reads the printed series', () => {
  assert.deepEqual(extractLatestTemperature(rows('Average Temperature (F)', 'Nov Dec Jan', '45 30 25')).value,
    { month: 'Jan', value: 25, unit: '°F' });
});

test('does not invent a temperature unit', () => {
  assert.deepEqual(extractLatestTemperature(rows('Nov Dec', 'Temperature: 10 5')).value,
    { month: 'Dec', value: 5, unit: null });
});

test('incomplete, unclear or conflicting histories require review', () => {
  for (const data of [
    rows('Nov Dec Jan', 'Temperature (F): 40 30'),
    rows('Jan Apr Feb', 'Temperature (F): 40 30 20'),
    rows('Nov Dec', 'Temperature (F): 40 30', 'Temperature (F): 40 31'),
    [...rows('Nov Dec'), { pageNumber: 2, text: 'Temperature (F): 40 30' }]
  ]) {
    const result = extractLatestTemperature(data);
    assert.equal(result.value, null);
    assert.equal(result.issue.field, 'temperature');
  }
});

test('usage values and unlabelled graph axes are not temperatures', () => {
  const result = extractBillFields(rows('History', 'Nov Dec Jan', '100 200 300', 'Usage: 300 kWh'));
  assert.equal(result.bill.temperature, null);
  assert.equal(result.bill.billType, 'Power');
});
