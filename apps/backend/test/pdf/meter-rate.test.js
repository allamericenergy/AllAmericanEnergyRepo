import assert from 'node:assert/strict';
import test from 'node:test';
import { fillRateFromMeters } from '../../src/pdf/meter-rate.js';

const result = (bill) => ({ bill: { ...bill }, fields: [], issues: [], requiredFields: ['accountNumber', 'rate'] });
const rows = (list) => async () => list;
const ameren = (rate, meter = 'M1') => ({ utility: 'Ameren Illinois', meter, rate });

test('fills the rate set on the account\'s meters for the bill utility', async () => {
  const out = await fillRateFromMeters(result({ accountNumber: '12-345', utility: 'AMEREN ILLINOIS COMPANY' }), rows([
    ameren('GDS-3 General Delivery'), { utility: 'CNG', meter: 'X', rate: 'Other' }
  ]));
  assert.equal(out.bill.rate, 'GDS-3 General Delivery');
  assert.deepEqual(out.missingFields, []);
  assert.equal(out.fields[0].key, 'rate');
});

test('keeps a rate read from the bill and ignores accounts without one', async () => {
  let calls = 0;
  const lookup = async () => { calls += 1; return []; };
  assert.equal((await fillRateFromMeters(result({ accountNumber: '1', rate: 'D5' }), lookup)).bill.rate, 'D5');
  assert.equal((await fillRateFromMeters(result({ utility: 'X' }), lookup)).bill.rate, undefined);
  assert.equal(calls, 0);
});

test('the bill meter picks between meters with different rates', async () => {
  const out = await fillRateFromMeters(result({ accountNumber: '1', utility: 'Ameren Illinois', meter: 'm-2' }), rows([ameren('A', 'M1'), ameren('B', 'M2')]));
  assert.equal(out.bill.rate, 'B');
});

test('leaves the rate empty, with a note, when the meters disagree', async () => {
  const out = await fillRateFromMeters(result({ accountNumber: '1', utility: 'Ameren Illinois' }), rows([ameren('A', 'M1'), ameren('B', 'M2')]));
  assert.equal(out.bill.rate, undefined);
  assert.match(out.issues[0].message, /2 different rates/);
});

test('needs the utility to match and survives a failing lookup', async () => {
  assert.equal((await fillRateFromMeters(result({ accountNumber: '1', utility: 'CenterPoint' }), rows([ameren('A')]))).bill.rate, undefined);
  const failed = await fillRateFromMeters(result({ accountNumber: '1' }), async () => { throw new Error('db'); });
  assert.deepEqual(failed.bill, { accountNumber: '1' });
});
