import assert from 'node:assert/strict';
import test from 'node:test';
import { fillLocationFromCity } from '../../src/pdf/city-location.js';

const result = (bill) => ({ bill: { ...bill }, fields: [], issues: [], requiredFields: ['city', 'state', 'zip'] });
const rows = (list) => async () => list;

test('fills the state and the only zip code from the city', async () => {
  const out = await fillLocationFromCity(result({ city: 'Montgomery' }), rows([{ stateCode: 'AL', stateName: 'Alabama', zipCode: '36104' }]));
  assert.equal(out.bill.state, 'AL');
  assert.equal(out.bill.zip, '36104');
  assert.deepEqual(out.missingFields, []);
  assert.equal(out.fields.length, 2);
});

test('uses the first zip of a city with several and says so', async () => {
  const out = await fillLocationFromCity(result({ city: 'Hartford', state: 'CT' }), rows([
    { stateCode: 'CT', stateName: 'Connecticut', zipCode: '06103' }, { stateCode: 'CT', stateName: 'Connecticut', zipCode: '06101' }
  ]));
  assert.equal(out.bill.zip, '06101');
  assert.match(out.issues[0].message, /2 zip codes/);
});

test('leaves the state empty when the city is in several states', async () => {
  const out = await fillLocationFromCity(result({ city: 'Springfield' }), rows([
    { stateCode: 'IL', stateName: 'Illinois', zipCode: '62701' }, { stateCode: 'MA', stateName: 'Massachusetts', zipCode: '01101' }
  ]));
  assert.equal(out.bill.state, undefined);
  assert.equal(out.bill.zip, undefined);
  assert.equal(out.issues.length, 1);
});

test('the bill state narrows a city that exists in several states', async () => {
  const out = await fillLocationFromCity(result({ city: 'Springfield', state: 'Illinois' }), rows([
    { stateCode: 'IL', stateName: 'Illinois', zipCode: '62701' }, { stateCode: 'MA', stateName: 'Massachusetts', zipCode: '01101' }
  ]));
  assert.equal(out.bill.state, 'Illinois');
  assert.equal(out.bill.zip, '62701');
});

test('does nothing without a city, when both are present, or when the lookup fails', async () => {
  let calls = 0;
  const lookup = async () => { calls += 1; throw new Error('db down'); };
  assert.equal((await fillLocationFromCity(result({ state: 'AL' }), lookup)).bill.zip, undefined);
  assert.equal((await fillLocationFromCity(result({ city: 'X', state: 'AL', zip: '36104' }), lookup)).bill.zip, '36104');
  const failed = await fillLocationFromCity(result({ city: 'Nowhere' }), lookup);
  assert.deepEqual(failed.bill, { city: 'Nowhere' });
  assert.equal(calls, 1);
});
