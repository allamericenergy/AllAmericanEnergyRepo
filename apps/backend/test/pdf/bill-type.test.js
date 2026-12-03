import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractBillFields } from '../../src/pdf/bill-fields.js';

for (const [text, expected] of [
  ['Electric Service Charges', 'Power'],
  ['Usage: 850 kWh', 'Power'],
  ['Natural Gas Usage: 120 CCF', 'Gas'],
  ['Usage: 42 therms', 'Gas'],
  ['Water Usage (CCF): 120', 'Water'],
  ['Usage: 500 gallons', 'Water'],
  ['aquarionwater.com', 'Water']
]) {
  test(`identifies ${expected} from ${text}`, () => {
    const result = extractBillFields([{ pageNumber: 2, text }]);
    assert.equal(result.bill.billType, expected);
    assert.deepEqual(result.extraction.sources.billType, { pageNumber: 2, text });
  });
}

for (const text of ['Usage: 120 CCF', 'Usage: 25 m3', 'Eversource', 'Account Number: 123456']) {
  test(`does not guess bill type from ${text}`, () => {
    const result = extractBillFields([{ pageNumber: 1, text }]);
    assert.equal(result.bill.billType, null);
    assert.ok(result.extraction.issues.some(issue => issue.field === 'billType' && issue.code === 'NOT_FOUND'));
  });
}

test('mixed gas and power bills require review', () => {
  const result = extractBillFields(['Electric Service: 800 kWh', 'Gas Service: 30 therms'].map(text => ({ pageNumber: 1, text })));
  assert.equal(result.bill.billType, null);
  assert.ok(result.extraction.issues.some(issue => issue.field === 'billType' && issue.code === 'AMBIGUOUS'));
});
